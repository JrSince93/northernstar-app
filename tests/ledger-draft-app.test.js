// The app side of Ledger drafts, in public/index.html.   Run:  node tests/ledger-draft-app.test.js
//
// Pulls the REAL functions out of index.html by name (no copies), with
// pay-core.js and ts-core.js loaded first as the page does, and a stubbed
// Supabase client and DOM. Checks: a draft blocks on name guesses until each is
// confirmed; Approve refuses a draft that is no longer pending; Approve creates
// the runs through the existing path, tags them, then marks the draft approved
// guarded on pending; a failed run leaves the draft pending; Reject; the wage
// limit alert; the Payroll banner escapes what it shows. Made-up data.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const extractFn = name => {
  const m = new RegExp('^(?:async\\s+)?function\\s+' + name + '\\s*\\(', 'm').exec(HTML);
  if (!m) throw new Error('function not found: ' + name);
  return HTML.slice(m.index, HTML.indexOf('\n}\n', m.index) + 2);
};
const varLine = name => { const m = new RegExp('^var\\s+' + name + '\\s*=.*$', 'm').exec(HTML); if (!m) throw new Error('var not found: ' + name); return m[0]; };

function makeCtx() {
  const els = {}, toasts = [], writes = [];
  const el = id => els[id] || (els[id] = { id, style: {}, innerHTML: '', textContent: '', checked: false, disabled: false, value: '' });
  const db = { draftStatus: 'pending', failInsertFor: null, runSeq: 0 };
  const builder = table => {
    const st = { table, op: 'select', filters: [], row: null };
    const api = {
      select() { return api; }, eq(k, v) { st.filters.push([k, v]); return api; }, order() { return api; },
      insert(r) { st.op = 'insert'; st.row = r; return api; }, update(r) { st.op = 'update'; st.row = r; return api; },
      maybeSingle() { return api.then ? run().then(r => ({ data: r.data && r.data[0] || null, error: r.error })) : null; },
      then(res, rej) { return run().then(res, rej); }
    };
    const run = async () => {
      writes.push(JSON.parse(JSON.stringify(st)));
      if (table === 'pay_run_drafts' && st.op === 'select') return { data: [{ status: db.draftStatus }], error: null };
      if (table === 'pay_run_drafts' && st.op === 'update') {
        const guard = st.filters.find(f => f[0] === 'status');
        if (guard && guard[1] !== db.draftStatus) return { data: [], error: null };
        db.draftStatus = st.row.status; return { data: [{ id: 'd1' }], error: null };
      }
      if (table === 'pay_runs' && st.op === 'insert') {
        if (db.failInsertFor === st.row.employee_id) return { data: null, error: { message: 'boom' } };
        return { data: [Object.assign({ id: 'run-' + (++db.runSeq) + '-0000-0000' }, st.row)], error: null };
      }
      if (table === 'transactions' && st.op === 'insert') return { data: [Object.assign({ id: 'tx' }, st.row)], error: null };
      return { data: [], error: null };
    };
    // maybeSingle needs run in scope
    api.maybeSingle = () => run().then(r => ({ data: r.data && r.data[0] || null, error: r.error }));
    return api;
  };
  const ctx = {
    console, Math, Date, JSON, String, Number, Object, Array, parseInt, parseFloat, isNaN, isFinite, RegExp,
    S: { emps: [], participants: [], scheduleBlocks: [], tsNameMap: [], runs: [], tx: [], payRunDrafts: [], staff: { id: 'u-admin' }, role: 'admin' },
    eid: el, fmt: n => '$' + (+n).toFixed(2), showToast: (m, k) => toasts.push([m, k]),
    renderPR() {}, renderDash() {}, renderCB() {}, nav() {}, scheduleWisePayrunRechecks() {}, refreshTsCard() {}, prompt: () => 'wrong file',
    ctSaveNameMap: async () => true, tod: () => '2026-12-23',
    sb2: { from: builder }, isAdmin: () => ctx.S.role === 'admin'
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', 'pay-core.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', 'ts-core.js'), 'utf8'), ctx);
  vm.runInContext([
    varLine('MONTHS'), varLine('TS_DAY_TYPE_BY_LABEL'), 'var _tsEnriched=[];var _tsDraft=null;var _tsStage=2;',
    ...['sortRuns', 'nextFriday', 'tsDowLabel', 'tsDayType', 'tsPriceRun', 'tsBlockerCount', 'tsCreatePayRuns', 'closeTsImport',
        'ctNormName', 'ctMatchEmployee', 'ctMatchParticipant', 'ctMatchShiftType', 'ctEnrichResults', 'tsSetEmployee',
        'tsEsc', 'tsDmy', 'renderPrDrafts', 'tsRenderDraftNote', 'tsConfirmEmployee', 'tsLimitAlerts', 'tsRenderLimitAlerts',
        'tsLedgerFigure', 'tsRejectDraft'].filter(n => !/^ctNormName$/.test(n)).map(extractFn)
  ].join('\n'), ctx);
  return { ctx, els, toasts, writes, db, el };
}

const LITA = 'p-lita';
const emps = [
  { id: 'e1', name: 'Ann Lee', active: true, pay_rate: 40, sat_rate: 45, sun_rate: 60, ph_rate: 84.95, sleepover_flat_rate: 160, gets_ph_rate: false, pay_type: 'hourly', employment_type: 'Contractor' },
  { id: 'e2', name: 'Bo Kim', active: true, pay_rate: 35, sat_rate: 40, sun_rate: 60, ph_rate: 35, sleepover_flat_rate: 160, gets_ph_rate: false, pay_type: 'hourly', employment_type: 'Contractor' }
];
const blocks = [{ id: 'b-eve', participant_id: LITA, start_time: '17:00:00', end_time: '21:00:00', days_of_week: [1, 2, 3, 4, 5], tolerance_mins: 60, shift_kind: 'standard', active: true, hourly_rate_source: 'employee', flat_rate_source: 'employee' }];
const H = ['First name', 'Last name', 'Job', 'Start Date', 'Start time', 'End Date', 'End time', 'Shift hours', 'Record your Travel(Km)'];
const rows = [H, ['Ann', 'Lee'], ['', '', 'Lita', '14/12/2026', '17:00', '14/12/2026', '21:00', '4', '10'],
  ['Bo', 'Kim'], ['', '', 'Lita', '15/12/2026', '17:00', '15/12/2026', '21:00', '4', '']];
const draft = { id: 'd1', period_start: '2026-12-14', period_end: '2026-12-27', file_name: 'NSS_TIMESHEETS_2026-12-14_2026-12-27.xlsx', rows,
  preview: { workers: [{ employee_id: 'e1', gross: 169.9 }, { employee_id: 'e2', gross: 999 }] }, blocking_count: 1,
  alerts: [{ participant: '<b>LITA</b>', total: 309.9, limit: 300, over: true }], submitted_at: '2026-12-23T01:00:00Z' };

function setup(opts) {
  const t = makeCtx();
  const S = t.ctx.S;
  S.emps = emps; S.scheduleBlocks = blocks;
  S.participants = [{ id: LITA, name: 'LITA LEE MCKENZIE', fortnight_wage_limit: (opts && opts.limit) || 300 }];
  S.tsNameMap = [{ connecteam_name: 'bo kim', employee_id: 'e2', ignored: false }];
  vm.runInContext('_tsDraft=' + JSON.stringify(draft) + ';_tsEnriched=ctEnrichResults(xlParseRows(_tsDraft.rows,_tsDraft.file_name));', t.ctx);
  return t;
}
const run = (t, code) => vm.runInContext(code, t.ctx);

let passed = 0;
const tests = [];
const check = (name, fn) => tests.push([name, fn]);

check('a draft blocks on a name-guessed worker; Confirm clears it and saves the match', async () => {
  const t = setup();
  assert.strictEqual(run(t, 'tsBlockerCount()'), 1, 'Ann is a guess');
  run(t, '_tsDraft=null'); assert.strictEqual(run(t, 'tsBlockerCount()'), 0, 'a hand-dropped file does not block on guesses');
  run(t, '_tsDraft=' + JSON.stringify(draft));
  let saved = null; t.ctx.ctSaveNameMap = async (n, id) => { saved = [n, id]; return true; };
  run(t, 'tsConfirmEmployee(0)');
  assert.deepStrictEqual(saved, ['ann lee', 'e1']);
  assert.strictEqual(run(t, 'tsBlockerCount()'), 0);
});
check('Approve refuses a draft that is no longer pending, and creates nothing', async () => {
  const t = setup(); run(t, 'tsConfirmEmployee(0)'); t.db.draftStatus = 'rejected';
  await run(t, 'tsCreatePayRuns()');
  assert.ok(!t.writes.some(w => w.table === 'pay_runs'), 'no pay run');
  assert.ok(/no longer pending/.test(t.toasts[0][0]));
});
check('Approve refuses while issues remain', async () => {
  const t = setup();
  await run(t, 'tsCreatePayRuns()');
  assert.ok(!t.writes.some(w => w.table === 'pay_runs'));
});
check('Approve: runs created by the existing path, tagged, then the draft approved guarded on pending', async () => {
  const t = setup(); run(t, 'tsConfirmEmployee(0)');
  await run(t, 'tsCreatePayRuns()');
  const ins = t.writes.filter(w => w.table === 'pay_runs' && w.op === 'insert');
  assert.strictEqual(ins.length, 2);
  ins.forEach(w => {
    assert.deepStrictEqual([w.row.status, w.row.wise_status], ['processed', 'pending']);
    const meta = w.row.day_breakdown.find(r => r.type === 'import_meta');
    assert.deepStrictEqual([meta.source, meta.via, meta.draft_id], ['connecteam', 'ledger', 'd1']);
  });
  assert.strictEqual(ins[0].row.gross_pay, 169.9); // 4h x40 + 10 km
  const ap = t.writes.find(w => w.table === 'pay_run_drafts' && w.op === 'update');
  assert.deepStrictEqual([ap.row.status, ap.row.reviewed_by, ap.row.pay_run_ids.length], ['approved', 'u-admin', 2]);
  assert.ok(ap.filters.some(f => f[0] === 'status' && f[1] === 'pending'), 'guarded on pending');
  const lastRun = t.writes.map(w => w.table).lastIndexOf('pay_runs');
  assert.ok(t.writes.indexOf(ap) > lastRun, 'approved only after the runs');
  assert.strictEqual(t.db.draftStatus, 'approved');
  assert.ok(!t.writes.some(w => /wise/i.test(w.table)), 'nothing touches Wise');
});
check('a failed run leaves the draft pending and says so', async () => {
  const t = setup(); run(t, 'tsConfirmEmployee(0)'); t.db.failInsertFor = 'e2';
  await run(t, 'tsCreatePayRuns()');
  assert.ok(!t.writes.some(w => w.table === 'pay_run_drafts' && w.op === 'update'));
  assert.strictEqual(t.db.draftStatus, 'pending');
  assert.ok(/Draft left pending/.test(t.toasts.map(x => x[0]).join(' ')));
});
check('Reject marks it rejected with the reason, guarded on pending', async () => {
  const t = setup(); t.ctx.S.payRunDrafts = [draft];
  await run(t, 'tsRejectDraft("d1")');
  const up = t.writes.find(w => w.table === 'pay_run_drafts' && w.op === 'update');
  assert.deepStrictEqual([up.row.status, up.row.review_note, up.row.reviewed_by], ['rejected', 'wrong file', 'u-admin']);
  assert.ok(up.filters.some(f => f[0] === 'status' && f[1] === 'pending'));
  assert.strictEqual(t.ctx.S.payRunDrafts.length, 0);
});
check('wage limit alert: over, with the amount; warning only', () => {
  const t = setup();
  const a = run(t, 'tsLimitAlerts()');
  assert.strictEqual(a.length, 1);
  assert.deepStrictEqual([a[0].t.total, a[0].over], [309.9, true]); // 160 + 9.90 + 140
  run(t, 'tsRenderLimitAlerts("ts-limit-alerts")');
  assert.ok(/over by \$9\.90/.test(t.el('ts-limit-alerts').innerHTML));
  const u = setup({ limit: 6500 }); run(u, 'tsRenderLimitAlerts("x")');
  assert.ok(/\$6190\.10 left/.test(u.el('x').innerHTML));
});
check('Stage 3 shows Ledger\'s figure and flags a difference', () => {
  const t = setup();
  assert.ok(!/≠/.test(run(t, 'tsLedgerFigure("e1",169.9)')));
  assert.ok(/≠/.test(run(t, 'tsLedgerFigure("e2",140)')));
  run(t, '_tsDraft=null'); assert.strictEqual(run(t, 'tsLedgerFigure("e1",169.9)'), '');
});
check('Payroll banner: admin only, escapes names', () => {
  const t = setup(); t.ctx.S.payRunDrafts = [draft];
  run(t, 'renderPrDrafts()');
  const h = t.el('pr-drafts').innerHTML;
  assert.ok(/14\/12\/2026 – 27\/12\/2026/.test(h) && /&lt;b&gt;LITA/.test(h) && !/<b>LITA/.test(h));
  t.ctx.S.role = 'office_manager'; run(t, 'renderPrDrafts()');
  assert.strictEqual(t.el('pr-drafts').innerHTML, '');
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); passed++; console.log('  ok  ' + name); }
    catch (e) { console.log('  FAIL ' + name + '\n       ' + (e.stack || e.message).split('\n').slice(0, 3).join('\n       ')); process.exitCode = 1; }
  }
  console.log(passed + ' checks passed');
})();
