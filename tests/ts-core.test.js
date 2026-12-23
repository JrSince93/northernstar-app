// Timesheet import rules in public/ts-core.js.
//
//   node tests/ts-core.test.js                    made-up cases only
//   node tests/ts-core.test.js <fixture-dir>      also real Connecteam files
//
// Made-up cases: the parser, the matchers, the review issues and a
// participant's wage total, each also run through the OLD index.html functions
// (pay-core-baseline.js) where they existed, and required to be identical.
//
// Real files hold worker data, so they are NEVER kept in this repo. The
// fixture folder (a scratch folder) holds <period>.json files, each
// {fileName, rows} exactly as sheet_to_json gives them, plus match.json
// ({nameMap, participants, emps, blocks}) and, for the end-to-end check,
// runs.json from the pay-core replay. With it, each file is:
//   1. parsed and matched by old and new, which must agree exactly;
//   2. priced as the import screen would before any Stage 2 edits, and set
//      beside the pay runs actually created for that period (reported: Stage 2
//      edits such as unticked shifts or changed active minutes explain gaps);
//   3. totalled for Lita, beside the wages her stored shift rows carry.
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const pay = require(path.join(__dirname, '..', 'public', 'pay-core.js'));
const ts = require(path.join(__dirname, '..', 'public', 'ts-core.js'));
const OLD = require('./pay-core-baseline.js')();

let passed = 0;
const check = (name, fn) => { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; } };
const strip = x => JSON.parse(JSON.stringify(x)); // drop vm-realm prototypes before comparing

function oldEnrich(rows, fileName, data) {
  OLD.S.tsNameMap = data.nameMap; OLD.S.emps = data.emps; OLD.S.participants = data.participants; OLD.S.scheduleBlocks = data.scheduleBlocks;
  const parsed = OLD.xlParseRows(rows, fileName);
  return { parsed: strip(parsed), enriched: strip(OLD.ctEnrichResults(parsed)), warn: OLD.ctValidatePeriods(parsed) };
}
function newEnrich(rows, fileName, data) {
  const parsed = ts.xlParseRows(rows, fileName);
  return { parsed: strip(parsed), enriched: strip(ts.tscEnrichResults(parsed, data)), warn: ts.ctValidatePeriods(parsed) };
}

// ── Made-up data ──
const LITA = 'p-lita', ABDI = 'p-abdi';
const emps = [
  { id: 'e1', name: 'Ann Lee', pay_rate: 40, sat_rate: 45, sun_rate: 60, ph_rate: 84.95, sleepover_flat_rate: 160, gets_ph_rate: false, pay_type: 'hourly' },
  { id: 'e2', name: 'Bo Kim', pay_rate: 35, sat_rate: 40, sun_rate: 60, ph_rate: 35, sleepover_flat_rate: 160, gets_ph_rate: false, pay_type: 'hourly' },
  { id: 'e3', name: 'Cy Ode', pay_rate: 52000, pay_type: 'salary' },
  { id: 'e4', name: 'Di Jo Ray', pay_rate: 35, pay_type: 'hourly' }
];
const participants = [{ id: LITA, name: 'LITA LEE MCKENZIE' }, { id: ABDI, name: 'Abdi Siyad' }];
const blocks = [
  { id: 'b-eve', participant_id: LITA, name: 'Evening', start_time: '17:00:00', end_time: '21:00:00', days_of_week: [1, 2, 3, 4, 5], tolerance_mins: 60, shift_kind: 'standard', active: true, hourly_rate_source: 'employee', flat_rate_source: 'employee' },
  { id: 'b-slp', participant_id: LITA, name: 'Sleepover', start_time: '21:00:00', end_time: '06:00:00', days_of_week: [0, 1, 2, 3, 4, 5, 6], tolerance_mins: 60, shift_kind: 'sleepover', active: true, hourly_rate_source: 'employee', flat_rate_source: 'employee', active_start: '21:00:00', active_end: '22:00:00' },
  { id: 'b-day', participant_id: ABDI, name: 'Day', start_time: '10:00:00', end_time: '17:30:00', days_of_week: [0, 1, 2, 3, 4, 5, 6], tolerance_mins: 60, shift_kind: 'standard', active: true, hourly_rate_source: 'employee', flat_rate_source: 'employee' },
  { id: 'b-off', participant_id: LITA, name: 'Old', start_time: '09:00:00', end_time: '12:00:00', days_of_week: [1], tolerance_mins: 60, shift_kind: 'standard', active: false }
];
const H = ['First name', 'Last name', 'Job', 'Start Date', 'Start time', 'End Date', 'End time', 'Shift hours', 'Record your Travel(Km)'];
const R = (job, sd, st, ed, et, hrs, km) => ['', '', job, sd, st, ed, et, hrs, km == null ? '' : String(km)];
const rows = [H,
  ['Ann', 'Lee'],
  R('Lita', '14/12/2026', '17:00', '14/12/2026', '21:00', '4', 12),   // Mon evening
  R('Lita', '14/12/2026', '21:00', '15/12/2026', '06:00', '9'),        // Mon sleepover
  R('Lita', '16/12/2026', '17:20', '16/12/2026', '20:40', '3.33'),     // Wed evening, inside tolerance
  R('Lita', '17/12/2026', '19:00', '17/12/2026', '23:30', '4.5'),      // Thu: near miss -> suggested? (2h off) else unmatched
  R('Lita', '18/12/2026', '17:00', '', '', ''),                         // still clocked in
  ['Bo', 'Kim'],
  R('Abdi Siyad', '19/12/2026', '10:00', '19/12/2026', '17:30', '7.5', 30), // Sat, 7.5h: lunch
  R('Somebody', '20/12/2026', '10:00', '20/12/2026', '14:00', '4'),         // no participant
  R('Elsewhere', '20/12/2026', '09:00', '20/12/2026', '09:00', '0'),        // same-time punch: reads as 24h
  ['Cy', 'Ode'],
  R('Lita', '15/12/2026', '17:00', '15/12/2026', '21:00', '4'),             // salaried
  ['Zed', 'Unknown'],
  R('Lita', '15/12/2026', '17:00', '15/12/2026', '21:00', '4'),             // no employee
  ['Di', 'Ray'],
  R('Lita', '16/12/2026', '17:00', '16/12/2026', '21:00', '4')              // first+last guess -> e4
];
const FILE = 'NSS_TIMESHEETS_2026-12-14_2026-12-27.xlsx';
const data = { nameMap: [{ connecteam_name: 'bo kim', employee_id: 'e2', ignored: false }], emps, participants, scheduleBlocks: blocks };

check('parse: period from filename, blocks per worker, clocked-in rows kept apart', () => {
  const p = ts.xlParseRows(rows, FILE);
  assert.strictEqual(p.length, 5);
  assert.deepStrictEqual([p[0].periodStart, p[0].periodEnd], ['2026-12-14', '2026-12-27']);
  assert.strictEqual(p[0].rawShifts.length, 4);
  assert.strictEqual(p[0].incomplete.length, 1);
  assert.strictEqual(p[0].rawShifts[1].crossesMidnight, true);
  assert.strictEqual(p[0].rawShifts[0].travelKm, 12);
});
check('parse: missing End Date column fails loudly', () => {
  const p = ts.xlParseRows([H.filter(h => h !== 'End Date')], FILE);
  assert.ok(/End Date/.test(p[0].error));
});
check('parse and enrich identical to the old index.html functions', () => {
  assert.deepStrictEqual(newEnrich(rows, FILE, data), oldEnrich(rows, FILE, data));
  const noMap = Object.assign({}, data, { nameMap: [] });
  assert.deepStrictEqual(newEnrich(rows, FILE, noMap), oldEnrich(rows, FILE, noMap));
  const ign = Object.assign({}, data, { nameMap: [{ connecteam_name: 'zed unknown', employee_id: null, ignored: true }] });
  assert.deepStrictEqual(newEnrich(rows, FILE, ign), oldEnrich(rows, FILE, ign));
});
check('matching: map wins, name guess is "auto", unknown stays unknown', () => {
  const e = ts.tscEnrichResults(ts.xlParseRows(rows, FILE), data);
  assert.deepStrictEqual(e.map(x => x.empMatch.status), ['auto', 'mapped', 'auto', 'unknown', 'auto']);
  assert.strictEqual(e[4].empMatch.employee_id, 'e4');
});
check('matching: day of week and inactive blocks respected', () => {
  const s = { date: '2026-12-14', in: '09:00', out: '12:00', crossesMidnight: false }; // Monday, only the inactive block fits
  assert.strictEqual(ts.tscMatchShiftType(s, LITA, blocks).status, 'unmatched');
  assert.strictEqual(ts.tscMatchShiftType({ date: '2026-12-19', in: '17:00', out: '21:00' }, LITA, blocks).status, 'unmatched'); // Sat: Evening is Mon-Fri
  assert.strictEqual(ts.tscMatchShiftType({ date: '2026-12-19', in: '21:00', out: '06:00', crossesMidnight: true }, LITA, blocks).shiftTypeId, 'b-slp');
});
check('rematch identical to old, and keeps operator picks', () => {
  const a = ts.tscEnrichResults(ts.xlParseRows(rows, FILE), data);
  const b = strip(oldEnrich(rows, FILE, data).enriched);
  a[0].shifts[3].shiftTypeStatus = 'oneoff'; b[0].shifts[3].shiftTypeStatus = 'oneoff';
  ts.tscRematchShiftTypes(a, blocks); OLD.S.scheduleBlocks = blocks; OLD.ctRematchShiftTypes(b);
  assert.deepStrictEqual(strip(a), strip(b));
  assert.strictEqual(a[0].shifts[3].shiftTypeStatus, 'oneoff');
});

const enriched = ts.tscEnrichResults(ts.xlParseRows(rows, FILE), data);
check('issues: the same blockers the review screen counts', () => {
  const iss = ts.tscIssues(enriched);
  const kinds = iss.map(i => i.kind + (i.blocking ? '!' : ''));
  // Ann: Thu shift has no block; Bo: no participant; zero length; Zed: no employee
  assert.ok(kinds.includes('employee_unmatched!'));
  assert.ok(kinds.includes('participant_unmatched!'));
  assert.ok(kinds.includes('long_shift'), 'a same-time punch is flagged');
  assert.ok(kinds.includes('not_clocked_out'));
  assert.ok(kinds.includes('employee_guessed'), 'guess is listed');
  assert.ok(!kinds.includes('employee_guessed!'), 'guess does not block a manual import');
  // Same count as tsBlockerCount would give: blockers only, one per item.
  const blockers = iss.filter(i => i.blocking).length;
  let n = 0;
  enriched.forEach(er => { if (er.empMatch.status === 'ignored') return; if (er.error && !er.shifts.length) return; if (er.empMatch.dupError) { n++; return; }
    if (!er.empMatch.employee_id) n++; er.shifts.forEach(s => { if (!s.included) return; if (!s.participantId) n++; if (!s.shiftTypeId && s.shiftTypeStatus !== 'oneoff') n++; }); });
  // tsBlockerCount counts a shift with no participant twice (no participant, so no block); tscIssues reports it once.
  const noPt = enriched.reduce((a, er) => a + er.shifts.filter(s => s.included && !s.participantId && er.empMatch.status !== 'ignored').length, 0);
  assert.strictEqual(blockers, n - noPt);
});
check('issues: a Ledger draft blocks on every name-guessed worker until confirmed', () => {
  const g = ts.tscIssues(enriched, { guessBlocks: true }).filter(i => i.kind === 'employee_guessed');
  assert.deepStrictEqual(g.map(i => [i.employee, i.blocking]), [['Ann Lee', true], ['Cy Ode', true], ['Di Ray', true]]);
  const conf = strip(enriched); conf[0].empMatch.confirmed = true;
  assert.strictEqual(ts.tscIssues(conf, { guessBlocks: true }).filter(i => i.kind === 'employee_guessed').length, 2);
});
check('same-time punch reads as 24 hours (existing rule, flagged not changed)', () => {
  assert.strictEqual(ts.ctShiftDuration('09:00', '09:00', false), 24);
  assert.strictEqual(OLD.ctShiftDuration('09:00', '09:00', false), 24);
});
check('Lita total: gross wages on her shifts, travel in, super out, salaried apart', () => {
  const byId = Object.fromEntries(emps.map(e => [e.id, e]));
  const t = ts.tscParticipantWageTotal(enriched, LITA, byId, blocks);
  // Ann: Mon 4h x40=160 (+12km = 11.88), Mon sleepover 160+1h x40=200, Wed 3.33h x40=133.2, Thu 4.5h x40=180 (no block, still hers)
  // Di: Wed 4h x35=140. Cy: salaried, counted apart. Zed: unmatched, counted apart.
  assert.strictEqual(t.total, +(160 + 11.88 + 200 + 133.2 + 180 + 140).toFixed(2));
  assert.deepStrictEqual([t.sleepovers, t.salariedShifts, t.unpricedShifts, t.travelKm], [1, 1, 1, 12]);
});
check('Lita total: matches pricing each worker\'s run and keeping her lines', () => {
  const byId = Object.fromEntries(emps.map(e => [e.id, e]));
  const t = ts.tscParticipantWageTotal(enriched, ABDI, byId, blocks);
  const bo = pay.priceTimesheetRun(byId.e2, enriched[1].shifts.filter(s => s.included && s.participantId === ABDI), blocks);
  assert.strictEqual(t.total, bo.gross); // 7h x40 Sat after lunch = 280, + 30km = 29.70
  assert.strictEqual(t.total, 309.7);
});

// ── Real files ──
const dir = process.argv[2];
if (!dir) { console.log(passed + ' checks passed (real files skipped: pass the fixture folder)'); return; }
const match = JSON.parse(fs.readFileSync(path.join(dir, 'match.json'), 'utf8'));
const realData = { nameMap: match.nameMap, emps: match.emps, participants: match.participants, scheduleBlocks: match.blocks };
const empsById = Object.fromEntries(match.emps.map(e => [e.id, e]));
const runsFile = path.join(dir, '..', 'replay', 'runs.json');
const runs = fs.existsSync(runsFile) ? JSON.parse(fs.readFileSync(runsFile, 'utf8')) : [];
const LITA_ID = (match.participants.find(p => /lita/i.test(p.name)) || {}).id;
const files = fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
const report = [];
files.forEach(f => {
  const fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const period = f.replace('.json', '');
  check('real file ' + period + ': parse and match identical old and new', () => {
    assert.deepStrictEqual(newEnrich(fx.rows, fx.fileName, realData), oldEnrich(fx.rows, fx.fileName, realData));
  });
  const enr = ts.tscEnrichResults(ts.xlParseRows(fx.rows, fx.fileName), realData);
  const iss = ts.tscIssues(enr, { guessBlocks: true });
  const count = k => iss.filter(i => i.kind === k).length;
  const [ps, pe] = period.split('_');
  const stored = runs.filter(r => r.period_start === ps && r.period_end === pe);
  let same = 0, diff = [];
  enr.forEach(er => {
    const emp = er.empMatch.employee_id && empsById[er.empMatch.employee_id];
    if (!emp || emp.pay_type === 'salary') return;
    const inc = er.shifts.filter(s => s.included);
    if (!inc.length) return;
    const g = pay.priceTimesheetRun(emp, inc, realData.scheduleBlocks).gross;
    const run = stored.find(r => r.employee_id === emp.id);
    if (!run) { diff.push(emp.id.slice(0, 4) + ': no stored run (' + g + ')'); return; }
    if (Math.round(g * 100) === Math.round(run.gross_pay * 100)) same++;
    else diff.push(emp.id.slice(0, 4) + ': file ' + g + ' vs paid ' + run.gross_pay + ' (shifts ' + inc.length + ' vs ' + (run.rows || []).filter(r => r.date && !/_meta$/.test(r.t || '')).length + ')');
  });
  const lita = LITA_ID ? ts.tscParticipantWageTotal(enr, LITA_ID, empsById, realData.scheduleBlocks) : null;
  const litaStored = stored.reduce((a, r) => a + (r.rows || []).filter(x => x.lita && x.amt != null).reduce((b, x) => b + (+x.amt), 0), 0);
  report.push('  ' + period + ': ' + enr.length + ' workers, blocking ' + iss.filter(i => i.blocking).length +
    ' (guessed ' + count('employee_guessed') + ', no employee ' + count('employee_unmatched') + ', no participant ' + count('participant_unmatched') + ', no block ' + count('block_unmatched') + ')' +
    ', warnings ' + iss.filter(i => !i.blocking).length +
    (stored.length ? '\n      runs: ' + same + ' of ' + stored.length + ' equal before Stage 2 edits' + (diff.length ? '; ' + diff.join('; ') : '') : '\n      runs: none stored for this period') +
    (lita ? '\n      Lita: $' + lita.total.toFixed(2) + ' (' + lita.shifts + ' shifts, ' + lita.sleepovers + ' sleepovers, ' + lita.travelKm + ' km' + (lita.salariedShifts ? ', ' + lita.salariedShifts + ' salaried shifts apart' : '') + ')' +
      (stored.length ? ', stored Lita rows $' + litaStored.toFixed(2) : '') + (lita.total > 6500 ? '  OVER 6,500' : '') : ''));
});
console.log(report.join('\n'));
console.log(passed + ' checks passed');
