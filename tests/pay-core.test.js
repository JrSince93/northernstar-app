// pay-core.js rules on made-up cases.   Run:  node tests/pay-core.test.js
//
// Two kinds of check, no network, no npm, no worker data:
//  1. Hand-worked expected figures for the rules (unpaid lunch at exactly 5h
//     and 5h01, the per-worker public holiday rule, sleepover active-hour
//     placement and its 1h floor, travel, PAYG brackets, both super rates).
//  2. Every case priced again by the OLD index.html functions (the baseline
//     commit before pay-core.js, see pay-core-baseline.js), and required to be
//     identical, line by line.
'use strict';
const path = require('path'), assert = require('assert');
const core = require(path.join(__dirname, '..', 'public', 'pay-core.js'));
const OLD = require('./pay-core-baseline.js')();

let passed = 0;
const check = (name, fn) => { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('  FAIL ' + name + '\n       ' + e.message); process.exitCode = 1; } };

const ticked = { id: 'a', pay_rate: 40, sat_rate: 45, sun_rate: 60, ph_rate: 84.95, sleepover_flat_rate: 160, gets_ph_rate: true };
const unticked = Object.assign({}, ticked, { id: 'b', gets_ph_rate: false });
const blank = { id: 'c', pay_rate: 40, sleepover_flat_rate: null, gets_ph_rate: true }; // multipliers + SCHADS allowance
const blocks = [
  { id: 'start', shift_kind: 'sleepover', flat_rate_source: 'employee', hourly_rate_source: 'employee', active_start: '21:00:00', active_end: '22:00:00' },
  { id: 'end', shift_kind: 'sleepover', flat_rate_source: 'employee', hourly_rate_source: 'employee', active_start: '05:00:00', active_end: '06:00:00' },
  { id: 'manual', shift_kind: 'sleepover', flat_rate_source: 'manual', manual_flat_rate: 175, hourly_rate_source: 'employee', active_start: null, active_end: null }
];
const sh = (date, inT, outT, duration, extra) => Object.assign({ date, in: inT, out: outT, duration, included: true, shiftKind: 'standard' }, extra || {});
const sleep = (date, blk, mins) => sh(date, '21:00', '06:00', 9, { shiftKind: 'sleepover', shiftTypeId: blk, activeMins: mins });

const price = (emp, shifts) => core.priceTimesheetRun(emp, shifts, blocks);
const plain = p => JSON.stringify({ g: p.gross, h: p.hourlyGross, t: p.travelAmt, k: p.travelKm, s: [p.sleepPay.count, p.sleepPay.flatSum, p.sleepPay.activeSum, p.sleepPay.total],
  l: p.lines.map(l => [l.date, l.dayType, l.kind, l.hrs, l.rate, l.amt, l.clockHrs, l.breakMins, l.label]) });
const sameAsOld = (emp, shifts) => {
  OLD.S.emps = [emp]; OLD.S.scheduleBlocks = blocks;
  assert.strictEqual(plain(OLD.tsPriceRun(emp, shifts)), plain(price(emp, shifts)), 'old and new pricing differ');
  assert.strictEqual(JSON.stringify(OLD.tsTotals(shifts, emp)), JSON.stringify(core.tsTotals(shifts, emp)), 'old and new totals differ');
};

// ── Hand-worked figures ──
const cases = [
  // [name, emp, shifts, expected gross]
  ['exactly 5.00h weekday: no lunch', ticked, [sh('2026-12-22', '09:00', '14:00', 5)], 200],
  ['5h01 weekday: 30 min lunch, 4.52 paid', ticked, [sh('2026-12-22', '09:00', '14:01', 5 + 1 / 60)], 180.8],
  ['8h Saturday: 7.5h at the Saturday rate', ticked, [sh('2026-12-19', '09:00', '17:00', 8)], 337.5],
  ['4h Sunday', ticked, [sh('2026-12-20', '09:00', '13:00', 4)], 240],
  ['Christmas Day, ticked worker: PH rate', ticked, [sh('2026-12-25', '09:00', '13:00', 4)], 339.8],
  ['Christmas Day (Fri), unticked worker: weekday rate', unticked, [sh('2026-12-25', '09:00', '13:00', 4)], 160],
  ['Boxing Day (Sat), unticked worker: Saturday rate', unticked, [sh('2026-12-26', '09:00', '13:00', 4)], 180],
  ['blank rates: Sat 1.5x, Sun 2x, PH 2.25x', blank, [sh('2026-12-19', '09:00', '10:00', 1), sh('2026-12-20', '09:00', '10:00', 1), sh('2026-12-25', '09:00', '10:00', 1)], 60 + 80 + 90],
  ['Fri sleepover, active window at start: Friday rate', ticked, [sleep('2026-12-18', 'start', 60)], 200],
  ['Fri sleepover, active window at end: Saturday rate', ticked, [sleep('2026-12-18', 'end', 60)], 205],
  ['Fri sleepover, no block: start-anchored fallback', ticked, [sleep('2026-12-18', null, 60)], 200],
  ['sleepover with 30 active min: 1h floor', ticked, [sleep('2026-12-22', 'start', 30)], 200],
  ['sleepover with 0 active min: flat only', ticked, [sleep('2026-12-22', 'start', 0)], 160],
  ['manual block flat beats the profile', ticked, [sleep('2026-12-22', 'manual', 60)], 215],
  ['no profile flat: SCHADS allowance', blank, [sleep('2026-12-22', 'start', 60)], 58.69 + 40],
  ['Christmas Eve sleepover, active window at end: PH rate next day', ticked, [sleep('2026-12-24', 'end', 60)], 244.95],
  ['travel 23 km at $0.99', ticked, [sh('2026-12-22', '09:00', '13:00', 4, { travelKm: 23 })], 160 + 22.77],
  ['unticked shift is ignored', ticked, [sh('2026-12-22', '09:00', '13:00', 4, { included: false })], 0]
];
cases.forEach(([name, emp, shifts, want]) => check(name, () => {
  assert.strictEqual(price(emp, shifts).gross, +want.toFixed(2));
  sameAsOld(emp, shifts);
}));

check('a full mixed fortnight is identical old and new', () => {
  const f = [];
  for (let d = 14; d <= 27; d++) {
    const ds = '2026-12-' + String(d).padStart(2, '0');
    f.push(sh(ds, '10:00', '17:30', 7.5, { travelKm: d % 3 }), sleep(ds, d % 2 ? 'start' : 'end', d % 4 ? 60 : 90));
  }
  [ticked, unticked, blank].forEach(e => sameAsOld(e, f));
});

check('totals: paid hours by bucket, lunch counted', () => {
  const t = core.tsTotals([sh('2026-12-22', '09:00', '15:00', 6), sh('2026-12-19', '09:00', '13:00', 4), sleep('2026-12-20', 'start', 60)], ticked);
  assert.deepStrictEqual([t.wd, t.sat, t.sun, t.ph, t.sleep, t.activeMins, t.breakShifts], [5.5, 4, 0, 0, 1, 60, 1]);
});

// ── Tax, super, net ──
check('super 11.5% to 30 Jun 2026, 12% from 1 Jul 2026', () => {
  assert.strictEqual(core.getSuperRate('2026-06-30'), 0.115);
  assert.strictEqual(core.getSuperRate('2026-07-01'), 0.12);
  assert.strictEqual(OLD.getSuperRate('2026-06-30'), 0.115);
  assert.strictEqual(OLD.getSuperRate('2026-07-01'), 0.12);
});
check('PAYG on $2,000: 283.35 tax, super 240 from Jul 2026', () => {
  assert.deepStrictEqual(core.payTaxSuperNet(2000, true, true, '2026-07-05'), { gross: 2000, tax: 283.35, sup: 240, net: 1716.65 });
  assert.deepStrictEqual(core.payTaxSuperNet(2000, true, true, '2026-06-28'), { gross: 2000, tax: 283.35, sup: 230, net: 1716.65 });
});
check('contractor: PAYG and super off', () => {
  assert.deepStrictEqual(core.payTaxSuperNet(1234.56, false, false, '2026-12-06'), { gross: 1234.56, tax: 0, sup: 0, net: 1234.56 });
});
check('PAYG brackets identical old and new', () => {
  for (let a = 0; a <= 260000; a += 137) assert.strictEqual(core.paygCalc(a), OLD.paygCalc(a), 'at ' + a);
  [18200, 45000, 135000, 190000].forEach(a => { assert.strictEqual(core.paygCalc(a), OLD.paygCalc(a)); assert.strictEqual(core.paygCalc(a + 1), OLD.paygCalc(a + 1)); });
});
check('public holidays identical old and new', () => {
  assert.deepStrictEqual(Object.assign({}, OLD.VIC_HOLIDAYS), core.VIC_HOLIDAYS);
});

console.log(passed + ' checks passed');
