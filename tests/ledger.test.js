// netlify/functions/ledger.js.   Run:  node tests/ledger.test.js [fixture-dir]
//
// Network stubbed: every refusal path, dry run, store, supersede, same file
// twice, an approved fortnight, a race on insert. The reply is scanned so it
// never carries a dollar figure per worker, a rate, or a sensitive column, and
// the employee query is checked to name only pricing columns.
// With a fixture folder (real files, kept in scratch, see ts-core.test.js) the
// draft is built from each real file and its admin-only gross set beside the
// stored pay runs.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
const L = require(path.join(__dirname, '..', 'netlify', 'functions', 'ledger.js'));

let passed = 0;
const pending = [];
const check = (name, fn) => pending.push([name, fn]);

// ── Made-up data ──
const LITA = 'p-lita';
const data = {
  emps: [
    { id: 'e1', name: 'Ann Lee', active: true, pay_rate: 40, sat_rate: 45, sun_rate: 60, ph_rate: 84.95, sleepover_flat_rate: 160, gets_ph_rate: false, pay_type: 'hourly' },
    { id: 'e2', name: 'Bo Kim', active: true, pay_rate: 35, sat_rate: 40, sun_rate: 60, ph_rate: 35, sleepover_flat_rate: 160, gets_ph_rate: false, pay_type: 'hourly' },
    { id: 'e3', name: 'Cy Ode', active: true, pay_rate: 52000, pay_type: 'salary' }
  ],
  participants: [{ id: LITA, name: 'LITA LEE MCKENZIE', fortnight_wage_limit: 500 }, { id: 'p-abdi', name: 'Abdi Siyad', fortnight_wage_limit: null }],
  scheduleBlocks: [
    { id: 'b-eve', participant_id: LITA, start_time: '17:00:00', end_time: '21:00:00', days_of_week: [1, 2, 3, 4, 5], tolerance_mins: 60, shift_kind: 'standard', active: true, hourly_rate_source: 'employee', flat_rate_source: 'employee' },
    { id: 'b-slp', participant_id: LITA, start_time: '21:00:00', end_time: '06:00:00', days_of_week: [0, 1, 2, 3, 4, 5, 6], tolerance_mins: 60, shift_kind: 'sleepover', active: true, hourly_rate_source: 'employee', flat_rate_source: 'employee', active_start: '21:00:00', active_end: '22:00:00' }
  ],
  nameMap: [{ connecteam_name: 'bo kim', employee_id: 'e2', ignored: false }],
  existingRuns: []
};
const H = ['First name', 'Last name', 'Job', 'Start Date', 'Start time', 'End Date', 'End time', 'Shift hours', 'Record your Travel(Km)'];
const R = (job, sd, st, ed, et, hrs, km) => ['', '', job, sd, st, ed, et, hrs, km == null ? '' : String(km)];
const rows = [H,
  ['Ann', 'Lee'],
  R('Lita', '14/12/2026', '17:00', '14/12/2026', '21:00', '4', 10),
  R('Lita', '14/12/2026', '21:00', '15/12/2026', '06:00', '9'),
  ['Bo', 'Kim'],
  R('Lita', '16/12/2026', '17:00', '16/12/2026', '21:00', '4'),
  ['Cy', 'Ode'],
  R('Lita', '17/12/2026', '17:00', '17/12/2026', '21:00', '4')
];
const FILE = 'NSS_TIMESHEETS_2026-12-14_2026-12-27.xlsx';

const MONEY_KEYS = /^(gross|net|tax|super|sup|rate|rates|pay|pay_rate|amt|amount|pay_amt|flat_amt|active_rate|hourly|bank_bsb|bank_account|tax_file_number|super_fund|abn|email|phone|preview|payslip_path)$/i;
function moneyKeys(obj, at, out) {
  if (Array.isArray(obj)) obj.forEach((v, i) => moneyKeys(v, at + '[' + i + ']', out));
  else if (obj && typeof obj === 'object') Object.keys(obj).forEach(k => { if (MONEY_KEYS.test(k)) out.push(at + '.' + k); moneyKeys(obj[k], at + '.' + k, out); });
  return out;
}
// Ledger may see dollars only in the participant alert's total and limit.
const allowedMoney = p => /^\.alerts\[\d+\]\.(total|limit)$/.test(p);

check('body: rejects bad file names, shapes and sizes', () => {
  assert.ok(L._validateBody(null));
  assert.ok(L._validateBody({ file_name: 'timesheet.xlsx', rows }));
  assert.ok(L._validateBody({ file_name: 'NSS_TIMESHEETS_2026-12-27_2026-12-14.xlsx', rows }), 'period backwards');
  assert.ok(L._validateBody({ file_name: FILE, rows: [H] }));
  assert.ok(L._validateBody({ file_name: FILE, rows: [H, 'x'] }));
  assert.ok(L._validateBody({ file_name: FILE, rows: [H, [{}]] }));
  assert.ok(L._validateBody({ file_name: FILE, rows: [H, ['x'.repeat(301)]] }));
  assert.ok(L._validateBody({ file_name: FILE, rows: Array(2001).fill(H) }));
  assert.ok(L._validateBody({ file_name: FILE, rows, dry_run: 'yes' }));
  assert.strictEqual(L._validateBody({ file_name: FILE, rows }), null);
  assert.strictEqual(L._validateBody({ file_name: 'NSS_TIMESHEETS_2026-12-14_2026-12-27 (2).xlsx', rows, dry_run: true }), null);
});
check('draft: hours, guesses block, existing run flagged, Lita over her limit', () => {
  const d = L._buildDraft(FILE, rows, Object.assign({}, data, { existingRuns: [{ employee_id: 'e2' }] }));
  assert.deepStrictEqual([d.period_start, d.period_end], ['2026-12-14', '2026-12-27']);
  const ann = d.workers.find(w => w.name === 'Ann Lee');
  assert.deepStrictEqual([ann.guessed, ann.hours.total, ann.sleepovers, ann.active_mins, ann.travel_km], [true, 4, 1, 60, 10]);
  assert.strictEqual(d.workers.find(w => w.name === 'Bo Kim').guessed, false);
  assert.strictEqual(d.workers.find(w => w.name === 'Cy Ode').salaried, true);
  assert.deepStrictEqual(d.issues.filter(i => i.kind === 'employee_guessed').map(i => [i.employee, i.blocking]), [['Ann Lee', true], ['Cy Ode', true]]);
  assert.ok(d.issues.some(i => i.kind === 'existing_run' && i.employee === 'Bo Kim' && !i.blocking));
  assert.strictEqual(d.blocking_count, 2);
  // Lita: Ann 160 + 9.90 travel + sleepover 160 + 40 = 369.90; Bo 140 → 509.90 > 500. Cy salaried, apart.
  assert.deepStrictEqual(d.alerts.map(a => [a.participant, a.limit, a.total, a.over, a.salaried_shifts]), [['LITA LEE MCKENZIE', 500, 509.9, true, 1]]);
  assert.deepStrictEqual(d.preview.workers.map(w => w.gross), [369.9, 140, null]);
});
check('reply: no dollars per worker, no rates, no sensitive columns', () => {
  const r = L._replyFor(L._buildDraft(FILE, rows, data), { stored: true });
  const found = moneyKeys(r, '', []).filter(p => !allowedMoney(p));
  assert.deepStrictEqual(found, []);
  assert.ok(!('participant_id' in r.alerts[0]), 'no internal ids');
});
check('hash: same rows same hash, a "(2)" copy of the same file too, different rows differ', () => {
  assert.strictEqual(L._rowsHash(FILE, rows), L._rowsHash(FILE.replace('.xlsx', ' (2).xlsx'), rows));
  assert.notStrictEqual(L._rowsHash(FILE, rows), L._rowsHash(FILE, rows.slice(0, -1)));
  assert.ok(/^[0-9a-f]{64}$/.test(L._rowsHash(FILE, rows)));
});

// ── Handler, with fetch stubbed ──
function stub(opts) {
  const calls = [];
  global.fetch = async (url, init) => {
    init = init || {};
    calls.push({ url, method: init.method || 'GET', body: init.body, headers: init.headers });
    const json = (status, obj) => ({ ok: status < 400, status, json: async () => obj, text: async () => JSON.stringify(obj) });
    if (url.includes('/auth/v1/user')) return opts.user ? json(200, { id: 'u-ledger' }) : json(401, { msg: 'bad' });
    if (url.includes('/rest/v1/staff')) return json(200, opts.role ? [{ role: opts.role }] : []);
    if (url.includes('/rest/v1/employees')) return json(200, data.emps);
    if (url.includes('/rest/v1/participants')) return json(200, data.participants);
    if (url.includes('/rest/v1/schedule_blocks')) return json(200, data.scheduleBlocks);
    if (url.includes('/rest/v1/timesheet_name_map')) return json(200, data.nameMap);
    if (url.includes('/rest/v1/pay_runs')) return json(200, opts.runs || []);
    if (url.includes('/rest/v1/pay_run_drafts') && (init.method || 'GET') === 'GET') return json(200, opts.drafts || []);
    if (url.includes('/rest/v1/pay_run_drafts') && init.method === 'PATCH') return json(200, opts.superseded || []);
    if (url.includes('/rest/v1/pay_run_drafts') && init.method === 'POST') return opts.insertErr ? json(409, { code: '23505' }) : json(201, [{ id: 'd-new', status: 'pending', submitted_at: 'now' }]);
    throw new Error('unexpected fetch ' + url);
  };
  return calls;
}
const call = (body, hdr) => L.handler({ httpMethod: 'POST', headers: Object.assign({ authorization: 'Bearer tok-ledger' }, hdr || {}), body: typeof body === 'string' ? body : JSON.stringify(body) });

check('handler: no token 401, bad token 401, wrong role 403, GET 405', async () => {
  stub({ user: true, role: 'ledger' });
  assert.strictEqual((await call({}, { authorization: '' })).statusCode, 401);
  stub({ user: false });
  assert.strictEqual((await call({ file_name: FILE, rows })).statusCode, 401);
  for (const role of ['office_manager', 'accountant', 'ryan', null]) {
    stub({ user: true, role });
    assert.strictEqual((await call({ file_name: FILE, rows })).statusCode, 403, String(role));
  }
  assert.strictEqual((await L.handler({ httpMethod: 'GET', headers: {} })).statusCode, 405);
});
check('handler: refuses with no service key, before reading the body', async () => {
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const calls = stub({ user: true, role: 'ledger' });
  const r = await call('not json');
  process.env.SUPABASE_SERVICE_ROLE_KEY = k;
  assert.strictEqual(r.statusCode, 503);
  assert.ok(!calls.some(c => c.url.includes('/rest/v1/employees')));
});
check('handler: role is read with the service key, never the caller token', async () => {
  const calls = stub({ user: true, role: 'ledger' });
  await call({ file_name: FILE, rows, dry_run: true });
  const staff = calls.find(c => c.url.includes('/rest/v1/staff'));
  assert.strictEqual(staff.headers.Authorization, 'Bearer test-service-key');
});
check('handler: bad JSON 400, bad body 400', async () => {
  stub({ user: true, role: 'ledger' });
  assert.strictEqual((await call('nope')).statusCode, 400);
  assert.strictEqual((await call({ file_name: 'x.xlsx', rows })).statusCode, 400);
});
check('handler: employee query names only pricing columns', async () => {
  const calls = stub({ user: true, role: 'ledger' });
  await call({ file_name: FILE, rows, dry_run: true });
  const q = decodeURIComponent(calls.find(c => c.url.includes('/rest/v1/employees')).url);
  assert.ok(!/bank|tax_file|super_fund|abn|email|phone|select=\*/.test(q), q);
});
check('handler: dry run stores nothing', async () => {
  const calls = stub({ user: true, role: 'ledger' });
  const r = await call({ file_name: FILE, rows, dry_run: true });
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(JSON.parse(r.body).stored, false);
  assert.ok(!calls.some(c => c.method !== 'GET' && c.url.includes('pay_run_drafts')));
});
check('handler: stores, supersedes the older pending draft, reply has no worker money', async () => {
  const calls = stub({ user: true, role: 'ledger', superseded: [{ id: 'd-old' }] });
  const r = await call({ file_name: FILE, rows });
  assert.strictEqual(r.statusCode, 201);
  const b = JSON.parse(r.body);
  assert.deepStrictEqual([b.stored, b.draft_id, b.superseded], [true, 'd-new', 1]);
  assert.deepStrictEqual(moneyKeys(b, '', []).filter(p => !allowedMoney(p)), []);
  const ins = calls.find(c => c.method === 'POST' && c.url.includes('pay_run_drafts'));
  const row = JSON.parse(ins.body);
  assert.deepStrictEqual([row.status, row.source, row.submitted_by, row.blocking_count], ['pending', 'ledger', 'u-ledger', 2]);
  assert.ok(row.preview.workers.some(w => w.gross === 369.9), 'admin-only preview keeps the gross');
  const patchAt = calls.findIndex(c => c.method === 'PATCH'), postAt = calls.findIndex(c => c.method === 'POST');
  assert.ok(patchAt !== -1 && patchAt < postAt, 'supersede before insert');
  assert.ok(!calls.some(c => /pay_runs/.test(c.url) && c.method !== 'GET'), 'never writes pay_runs');
  assert.ok(!calls.some(c => /wise/i.test(c.url)), 'never calls Wise');
});
check('handler: same file again is "already received", nothing written', async () => {
  const sha = L._rowsHash(FILE, rows);
  const calls = stub({ user: true, role: 'ledger', drafts: [{ id: 'd1', status: 'pending', file_sha256: sha }] });
  const b = JSON.parse((await call({ file_name: FILE, rows })).body);
  assert.deepStrictEqual([b.already_received, b.draft_id, b.stored], [true, 'd1', false]);
  assert.ok(!calls.some(c => c.method !== 'GET'));
});
check('handler: an approved fortnight is refused, nothing written', async () => {
  const calls = stub({ user: true, role: 'ledger', drafts: [{ id: 'd1', status: 'approved', file_sha256: 'x' }] });
  const r = await call({ file_name: FILE, rows });
  assert.strictEqual(r.statusCode, 409);
  assert.ok(!calls.some(c => c.method !== 'GET'));
});
check('handler: insert race (23505) is 409, not 500', async () => {
  stub({ user: true, role: 'ledger', insertErr: true });
  assert.strictEqual((await call({ file_name: FILE, rows })).statusCode, 409);
});
check('handler: logs carry no names, hours or token', async () => {
  const logs = []; const ol = console.log, oe = console.error;
  console.log = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' '));
  stub({ user: true, role: 'ledger' });
  try { await call({ file_name: FILE, rows }); } finally { console.log = ol; console.error = oe; }
  const all = logs.join('\n');
  assert.ok(!/Ann|Bo Kim|Cy Ode|tok-ledger|test-service-key|LITA/i.test(all), all);
});

// ── Real files ──
const dir = process.argv[2];
if (dir) {
  const match = JSON.parse(fs.readFileSync(path.join(dir, 'match.json'), 'utf8'));
  const runsFile = path.join(dir, '..', 'replay', 'runs.json');
  const runs = fs.existsSync(runsFile) ? JSON.parse(fs.readFileSync(runsFile, 'utf8')) : [];
  const parts = match.participants.map(p => Object.assign({}, p, { fortnight_wage_limit: /lita/i.test(p.name) ? 6500 : null }));
  fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().forEach(f => {
    check('real file ' + f.replace('.json', '') + ': draft builds, reply carries no worker money', () => {
      const fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      const [ps, pe] = f.replace('.json', '').split('_');
      const stored = runs.filter(r => r.period_start === ps && r.period_end === pe);
      const d = L._buildDraft(fx.fileName, fx.rows, { emps: match.emps, participants: parts, scheduleBlocks: match.blocks, nameMap: match.nameMap, existingRuns: stored });
      const reply = L._replyFor(d, {});
      assert.deepStrictEqual(moneyKeys(reply, '', []).filter(p => !allowedMoney(p)), []);
      const eq = d.preview.workers.filter(w => w.gross != null && stored.some(r => r.employee_id === w.employee_id && Math.round(r.gross_pay * 100) === Math.round(w.gross * 100))).length;
      const lita = d.alerts[0];
      console.log('       ' + d.workers.length + ' workers, ' + d.blocking_count + ' blocking, ' + d.issues.filter(i => !i.blocking).length + ' warnings; preview gross = paid for ' + eq + ' of ' + stored.length + ' runs' +
        (lita ? '; Lita $' + lita.total.toFixed(2) + ' of $' + lita.limit + (lita.over ? ' OVER' : '') : ''));
    });
  });
}

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); passed++; console.log('  ok  ' + name); }
    catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; }
  }
  console.log(passed + ' checks passed');
})();
