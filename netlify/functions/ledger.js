// Ledger: hands in the fortnight's Connecteam timesheet as a DRAFT pay run.
//
// The Hermes agent "Ledger" builds NSS_TIMESHEETS_YYYY-MM-DD_YYYY-MM-DD.xlsx
// and POSTs its rows here. This function parses, matches and prices them with
// the same code the import screen uses (public/ts-core.js, public/pay-core.js),
// stores one row in pay_run_drafts, and replies with hours, issues and the
// participant wage-limit alerts. It never creates pay runs and never talks to
// Wise: the operator reviews the draft in the app and presses Approve, which
// runs the app's existing import path.
//
// Order matters, as in wise.js: verify the caller before reading the body.
//   1. Authorization: Bearer <supabase access token>   (missing → 401)
//   2. token verified against Supabase /auth/v1/user    (invalid → 401)
//   3. role read from public.staff with the service key (not ledger/admin → 403)
//   4. body validated                                   (bad → 400)
//
// What Ledger gets back: per worker, hours by day type, sleepovers, active
// minutes, travel km and shift count; every review issue; one total per
// participant with a fortnight_wage_limit. Never a dollar figure per worker,
// never a rate, bank detail, TFN, super fund or payslip. The per-worker gross
// goes into pay_run_drafts.preview, which only the admin can read, so the
// review screen can set it beside its own figure.
//
// Request: POST JSON {file_name, rows, dry_run?}
//   file_name  NSS_TIMESHEETS_YYYY-MM-DD_YYYY-MM-DD.xlsx (the period comes from it)
//   rows       the "All Employees" sheet as an array of arrays, exactly as
//              XLSX.utils.sheet_to_json(sheet, {header:1, raw:false}) gives it
//   dry_run    true: reply with the same preview but store nothing
//
// Netlify env vars:
//   SUPABASE_SERVICE_ROLE_KEY (required) reads pricing inputs and writes the
//                             draft. Missing → the function refuses (503).
//   SUPABASE_URL / SUPABASE_ANON_KEY (optional) default to the public values
//                             already in index.html.
// Logs carry counts only: no names, hours or money.
'use strict';
const crypto = require('crypto');
const pay = require('../../public/pay-core.js');
const ts = require('../../public/ts-core.js');

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bhqjsqwbsbhjuhjwxwcp.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJocWpzcXdic2JoanVoand4d2NwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU4NzM3ODIsImV4cCI6MjA5MTQ0OTc4Mn0.K4X9VClrSfnvSSAZE1LMwQPWVo9fdycx1SyIJBSQ8Xw';

const ALLOWED_ROLES = ['ledger', 'admin']; // admin: to test the function by hand
const MAX_BODY_BYTES = 1 << 20;
const MAX_ROWS = 2000, MAX_COLS = 40, MAX_CELL = 300;
const FILE_RE = /^NSS_TIMESHEETS_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})(?: \(\d+\))?\.xlsx$/;

// Only the columns pricing and matching need. Never bank_bsb, bank_account,
// tax_file_number, super_fund, abn, email or phone.
const EMP_COLS = 'id,name,active,pay_rate,sat_rate,sun_rate,ph_rate,sleepover_flat_rate,gets_ph_rate,pay_type,employment_type';
const PT_COLS = 'id,name,fortnight_wage_limit';
const BLOCK_COLS = 'id,participant_id,name,start_time,end_time,days_of_week,shift_kind,rate_mode,hourly_rate_source,manual_hourly_rate,flat_rate_source,manual_flat_rate,tolerance_mins,active,flat_hours,active_hours,flat_start,flat_end,active_start,active_end';

// ── Pure part: rows + data → draft. No I/O, so tests call it directly. ──
// data: {emps, participants, scheduleBlocks, nameMap, existingRuns:[{employee_id}]}
function buildDraft(fileName, rows, data) {
  const m = FILE_RE.exec(fileName);
  const periodStart = m[1], periodEnd = m[2];
  const parsed = ts.xlParseRows(rows, fileName);
  const enriched = ts.tscEnrichResults(parsed, {
    nameMap: data.nameMap, emps: data.emps, participants: data.participants, scheduleBlocks: data.scheduleBlocks
  });
  const issues = ts.tscIssues(enriched, { guessBlocks: true });
  const empsById = Object.fromEntries(data.emps.map(e => [e.id, e]));
  const existing = new Set((data.existingRuns || []).map(r => r.employee_id));

  const workers = [], preview = [];
  enriched.forEach(er => {
    const name = er.employeeName || er.fileName || '';
    if (er.empMatch.status === 'ignored' || (er.error && !(er.shifts || []).length)) return;
    const emp = er.empMatch.employee_id ? empsById[er.empMatch.employee_id] : null;
    const inc = (er.shifts || []).filter(s => s.included);
    const tot = pay.tsTotals(inc, emp);
    const travelKm = +inc.reduce((a, s) => a + (+s.travelKm || 0), 0).toFixed(2);
    const salaried = !!emp && emp.pay_type === 'salary';
    const w = {
      name,
      matched: !!emp,
      guessed: er.empMatch.status === 'auto',
      salaried,
      shifts: inc.length,
      hours: {
        weekday: +tot.wd.toFixed(2), saturday: +tot.sat.toFixed(2), sunday: +tot.sun.toFixed(2),
        public_holiday: +tot.ph.toFixed(2), total: +(tot.wd + tot.sat + tot.sun + tot.ph).toFixed(2)
      },
      unpaid_lunch_shifts: tot.breakShifts,
      sleepovers: tot.sleep,
      active_mins: tot.activeMins,
      travel_km: travelKm
    };
    workers.push(w);
    if (emp && existing.has(emp.id)) {
      issues.push({ kind: 'existing_run', blocking: false, employee: name, date: null, job: null,
        detail: 'A pay run for this worker and fortnight already exists' });
    }
    // Admin-only preview: the gross the import screen would price before edits.
    preview.push({
      name, employee_id: emp ? emp.id : null, match: er.empMatch.status, salaried,
      gross: emp && !salaried && inc.length ? pay.priceTimesheetRun(emp, inc, data.scheduleBlocks).gross : null,
      hours: w.hours, sleepovers: w.sleepovers, shifts: w.shifts
    });
  });

  const periodWarn = ts.ctValidatePeriods(parsed);
  if (periodWarn) issues.push({ kind: 'period_mismatch', blocking: true, employee: '', date: null, job: null, detail: periodWarn });

  const alerts = (data.participants || []).filter(p => +p.fortnight_wage_limit > 0).map(p => {
    const t = ts.tscParticipantWageTotal(enriched, p.id, empsById, data.scheduleBlocks);
    const limit = +p.fortnight_wage_limit;
    return { kind: 'participant_wage_limit', participant: p.name, participant_id: p.id, limit,
      total: t.total, over: t.total > limit, shifts: t.shifts, sleepovers: t.sleepovers, travel_km: t.travelKm,
      salaried_shifts: t.salariedShifts, unpriced_shifts: t.unpricedShifts };
  }).filter(a => a.shifts > 0 || a.unpriced_shifts > 0 || a.salaried_shifts > 0);

  return {
    period_start: periodStart, period_end: periodEnd,
    workers, issues, blocking_count: issues.filter(i => i.blocking).length, alerts,
    preview: { workers: preview, priced_with: 'pay-core.js' }
  };
}

// What Ledger sees: everything except the admin-only preview.
function replyFor(draft, extra) {
  return Object.assign({
    period_start: draft.period_start, period_end: draft.period_end,
    workers: draft.workers, issues: draft.issues, blocking_count: draft.blocking_count,
    alerts: draft.alerts.map(a => ({ participant: a.participant, limit: a.limit, total: a.total, over: a.over,
      shifts: a.shifts, unpriced_shifts: a.unpriced_shifts, salaried_shifts: a.salaried_shifts }))
  }, extra || {});
}

// Shape and size checks, before any parsing.
function validateBody(body) {
  if (!body || typeof body !== 'object') return 'Body must be a JSON object';
  if (typeof body.file_name !== 'string' || !FILE_RE.test(body.file_name)) return 'file_name must look like NSS_TIMESHEETS_YYYY-MM-DD_YYYY-MM-DD.xlsx';
  const m = FILE_RE.exec(body.file_name);
  if (!(m[2] >= m[1])) return 'file_name period ends before it starts';
  if (!Array.isArray(body.rows) || body.rows.length < 2) return 'rows must be the sheet as an array of arrays, header first';
  if (body.rows.length > MAX_ROWS) return 'Too many rows';
  for (const r of body.rows) {
    if (!Array.isArray(r) || r.length > MAX_COLS) return 'Each row must be an array of at most ' + MAX_COLS + ' cells';
    for (const c of r) {
      if (c !== null && typeof c !== 'string' && typeof c !== 'number') return 'Cells must be text, numbers or empty';
      if (typeof c === 'string' && c.length > MAX_CELL) return 'A cell is too long';
    }
  }
  if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') return 'dry_run must be true or false';
  return null;
}

const rowsHash = (fileName, rows) => crypto.createHash('sha256').update(JSON.stringify([fileName.replace(/ \(\d+\)(?=\.xlsx$)/, ''), rows])).digest('hex');

exports.handler = async (event) => {
  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Content-Type': 'application/json' };
  const send = (statusCode, obj) => ({ statusCode, headers, body: JSON.stringify(obj) });
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (event.httpMethod !== 'POST') return send(405, { error: 'POST only' });

  // ── 1. token ──
  const h = event.headers || {};
  const authHeader = h.authorization || h.Authorization || '';
  const token = /^Bearer\s+(.+)$/i.test(authHeader) ? authHeader.replace(/^Bearer\s+/i, '').trim() : '';
  if (!token) return send(401, { error: 'Sign in required' });

  // ── 2. verify ──
  let userId;
  try {
    const who = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!who.ok) return send(401, { error: 'Invalid or expired session' });
    const user = await who.json();
    userId = user && user.id;
    if (!userId) return send(401, { error: 'Invalid or expired session' });
  } catch (err) {
    console.error('[ledger] auth check failed:', err.message);
    return send(503, { error: 'Could not verify session' });
  }

  // ── 3. role ──
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    console.error('[ledger] SUPABASE_SERVICE_ROLE_KEY is not set — refusing');
    return send(503, { error: 'Could not check your access level' });
  }
  const svc = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const rest = async (pathAndQuery, init) => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, Object.assign({}, init, { headers: Object.assign({}, svc, (init && init.headers) || {}) }));
    const text = await res.text();
    let data = null; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    return { ok: res.ok, status: res.status, data };
  };
  let role;
  try {
    const r = await rest(`staff?select=role&id=eq.${encodeURIComponent(userId)}`);
    if (!r.ok) { console.error('[ledger] staff lookup HTTP', r.status); return send(503, { error: 'Could not check your access level' }); }
    role = Array.isArray(r.data) && r.data[0] ? r.data[0].role : null;
  } catch (err) {
    console.error('[ledger] staff lookup failed:', err.message);
    return send(503, { error: 'Could not check your access level' });
  }
  if (ALLOWED_ROLES.indexOf(role) === -1) return send(403, { error: 'Not allowed' });

  // ── 4. body ──
  if (Buffer.byteLength(event.body || '', event.isBase64Encoded ? 'base64' : 'utf8') > MAX_BODY_BYTES) return send(413, { error: 'Body too large' });
  let body;
  try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '')); }
  catch (_) { return send(400, { error: 'Body must be JSON' }); }
  const bad = validateBody(body);
  if (bad) return send(400, { error: bad });
  const [, periodStart, periodEnd] = FILE_RE.exec(body.file_name);

  // ── pricing inputs, in the order the app loads them ──
  let data;
  try {
    const [emps, pts, blocks, nameMap, runs, drafts] = await Promise.all([
      rest(`employees?select=${EMP_COLS}&order=name.asc`),
      rest(`participants?select=${PT_COLS}&order=name.asc`),
      rest(`schedule_blocks?select=${BLOCK_COLS}&order=created_at.asc`),
      rest(`timesheet_name_map?select=connecteam_name,employee_id,ignored&order=created_at.asc`),
      rest(`pay_runs?select=employee_id&period_start=eq.${periodStart}&period_end=eq.${periodEnd}`),
      rest(`pay_run_drafts?select=id,status,file_sha256&period_start=eq.${periodStart}&period_end=eq.${periodEnd}&status=in.(pending,approved)`)
    ]);
    const failed = [['employees', emps], ['participants', pts], ['schedule_blocks', blocks], ['timesheet_name_map', nameMap], ['pay_runs', runs], ['pay_run_drafts', drafts]]
      .filter(([, r]) => !r.ok).map(([n, r]) => n + ' ' + r.status);
    if (failed.length) { console.error('[ledger] load failed:', failed.join(', ')); return send(503, { error: 'Could not load the data needed to price the timesheet' }); }
    data = { emps: emps.data, participants: pts.data, scheduleBlocks: blocks.data, nameMap: nameMap.data, existingRuns: runs.data, drafts: drafts.data };
  } catch (err) {
    console.error('[ledger] load failed:', err.message);
    return send(503, { error: 'Could not load the data needed to price the timesheet' });
  }

  let draft;
  try { draft = buildDraft(body.file_name, body.rows, data); }
  catch (err) {
    console.error('[ledger] build failed:', err.message);
    return send(422, { error: 'Could not read this timesheet' });
  }
  console.log('[ledger] %s %s–%s: %d workers, %d issues (%d blocking), %d alerts%s', role, periodStart, periodEnd,
    draft.workers.length, draft.issues.length, draft.blocking_count, draft.alerts.length, body.dry_run ? ', dry run' : '');

  if (body.dry_run) return send(200, replyFor(draft, { stored: false, dry_run: true }));

  const sha = rowsHash(body.file_name, body.rows);
  const approved = data.drafts.find(d => d.status === 'approved');
  if (approved) return send(409, replyFor(draft, { stored: false, error: 'This fortnight was already approved. Ask the operator before handing in another file.', draft_id: approved.id }));
  const same = data.drafts.find(d => d.file_sha256 === sha);
  if (same) return send(200, replyFor(draft, { stored: false, already_received: true, draft_id: same.id, status: same.status }));

  // A newer file replaces the pending one for the same fortnight.
  const sup = await rest(`pay_run_drafts?period_start=eq.${periodStart}&period_end=eq.${periodEnd}&status=eq.pending`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ status: 'superseded' }) });
  if (!sup.ok) { console.error('[ledger] supersede HTTP', sup.status); return send(503, { error: 'Could not store the draft' }); }

  const ins = await rest('pay_run_drafts?select=id,status,submitted_at', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({
      period_start: periodStart, period_end: periodEnd, file_name: body.file_name, file_sha256: sha, source: 'ledger',
      rows: body.rows, preview: draft.preview, issues: draft.issues, blocking_count: draft.blocking_count,
      alerts: draft.alerts, status: 'pending', submitted_by: userId
    })
  });
  if (!ins.ok) {
    const code = ins.data && ins.data.code;
    console.error('[ledger] insert HTTP', ins.status, code || '');
    if (code === '23505') return send(409, replyFor(draft, { stored: false, error: 'Another file for this fortnight arrived at the same time. Try again.' }));
    return send(503, { error: 'Could not store the draft' });
  }
  const row = Array.isArray(ins.data) ? ins.data[0] : ins.data;
  return send(201, replyFor(draft, { stored: true, draft_id: row.id, status: row.status, submitted_at: row.submitted_at,
    superseded: Array.isArray(sup.data) ? sup.data.length : 0 }));
};

exports._buildDraft = buildDraft;
exports._replyFor = replyFor;
exports._validateBody = validateBody;
exports._rowsHash = rowsHash;
