// Replays past timesheet-import pay runs through public/pay-core.js.
//
//   node tests/pay-core-replay.test.js <fixture-dir>
//
// The fixture holds real worker pay data, so it is NEVER kept in this repo:
// export it to a scratch folder (runs.json, current.json) and pass its path.
// With no path the test skips. No network, no npm.
//
// For each imported run, the shifts are rebuilt from what the run stored in
// day_breakdown (date, clock window, block, sleepover active hours, travel km).
// The worker is rebuilt with the rates the run itself recorded on each row, on
// top of today's profile, so a rate edited since doesn't count as a failure.
// gets_ph_rate is taken from the run too: before 2026-12-20 every worker was
// paid public holidays, and the run's own day types say which rule applied.
//
// A run matches when gross, tax, super and net agree to the cent and every
// stored row amount agrees with its priced line. A run that differs is
// explained only when the difference is a known rule change:
//   pre-lunch: an ordinary shift over 5h with no unpaid_break_mins stored,
//              priced before the 27 Nov 2026 unpaid lunch rule.
//   active-day: a sleepover whose stored active_date differs from today's
//              placement, priced before the 2026-09-18 block active windows.
//   rate drift: a run from before rows stored their rate, priced at a rate
//              the worker's profile no longer holds.
// Anything else fails.
//
// Phase 1 check: the same rebuilt runs also go through the OLD functions, taken
// from index.html at the baseline commit (PAY_CORE_BASELINE, default b354378,
// the last commit before pay-core.js). Every priced line, gross and total
// must be identical between old and new, whatever the history says.
'use strict';
const fs = require('fs'), path = require('path');
const core = require(path.join(__dirname, '..', 'public', 'pay-core.js'));

const dir = process.argv[2];
if (!dir) { console.log('SKIP: pass the fixture folder (runs.json, current.json)'); process.exit(0); }
const runs = JSON.parse(fs.readFileSync(path.join(dir, 'runs.json'), 'utf8'));
const cur = JSON.parse(fs.readFileSync(path.join(dir, 'current.json'), 'utf8'));
const empById = Object.fromEntries(cur.emps.map(e => [e.id, e]));

const OLD = require('./pay-core-baseline.js')();
// Strip shift references so old and new lines compare by value.
const plain = priced => JSON.stringify({
  gross: priced.gross, hourly: priced.hourlyGross, travel: priced.travelAmt, km: priced.travelKm,
  sleep: { count: priced.sleepPay.count, flat: priced.sleepPay.flatSum, active: priced.sleepPay.activeSum, total: priced.sleepPay.total },
  lines: priced.lines.map(l => [l.date, l.dayType, l.kind, l.hrs, l.rate, l.amt, l.clockHrs, l.breakMins, l.label])
});

const cents = n => Math.round((+n || 0) * 100);
const RATE_FIELD = { weekday: 'pay_rate', saturday: 'sat_rate', sunday: 'sun_rate', holiday: 'ph_rate' };

function rebuild(run) {
  const rows = run.rows || [];
  const shiftRows = rows.filter(r => r.date && !/_meta$/.test(r.t || ''));
  const travel = rows.find(r => r.t === 'travel_meta');
  const emp = Object.assign({}, empById[run.employee_id] || {});
  let sawHoliday = false, sawRates = false;
  shiftRows.forEach(r => {
    if (r.t === 'holiday' || r.atype === 'holiday') sawHoliday = true;
    if (!r.sl && r.rate != null && RATE_FIELD[r.t]) { emp[RATE_FIELD[r.t]] = r.rate; sawRates = true; }
    if (r.sl && r.arate != null && RATE_FIELD[r.atype]) { emp[RATE_FIELD[r.atype]] = r.arate; sawRates = true; }
    if (r.sl && r.flat != null) emp.sleepover_flat_rate = r.flat;
  });
  emp.gets_ph_rate = sawHoliday;
  const shifts = shiftRows.map((r, i) => {
    const sleep = !!r.sl || r.kind === 'sleepover';
    return {
      date: r.date, in: r.st, out: r.et, included: true,
      duration: +(r.clk != null ? r.clk : r.hrs) || 0,
      shiftKind: sleep ? 'sleepover' : (r.kind || 'standard'),
      shiftTypeId: r.blk || null,
      activeMins: sleep ? Math.round((+r.ahrs || 0) * 60) : 0,
      travelKm: i === 0 && travel ? +travel.km || 0 : 0,
      _row: r
    };
  });
  return { emp, shifts, sawRates };
}

let ok = 0, explained = 0, failed = 0, rowChecks = 0, sameAsOld = 0, notSameAsOld = 0;
const lines = [];
runs.forEach(run => {
  const { emp, shifts, sawRates } = rebuild(run);
  const priced = core.priceTimesheetRun(emp, shifts, cur.blocks);

  OLD.S.emps = [emp]; OLD.S.scheduleBlocks = cur.blocks;
  const oldPriced = OLD.tsPriceRun(emp, shifts);
  const oldTot = OLD.tsTotals(shifts, emp);
  if (plain(oldPriced) === plain(priced) && JSON.stringify(oldTot) === JSON.stringify(core.tsTotals(shifts, emp))) sameAsOld++;
  else { notSameAsOld++; lines.push('  PHASE 1 DIFF ' + run.id.slice(0, 8) + ': old and new pricing disagree'); }
  const p = core.payTaxSuperNet(priced.gross, cents(run.tax_withheld) > 0, cents(run.super_amount) > 0, run.period_end);
  const tot = core.tsTotals(shifts, emp);
  const hrs = +(tot.wd + tot.sat + tot.sun + tot.ph).toFixed(2);

  const problems = [];
  if (cents(p.gross) !== cents(run.gross_pay)) problems.push('gross ' + p.gross + ' vs ' + run.gross_pay);
  if (cents(p.tax) !== cents(run.tax_withheld)) problems.push('tax ' + p.tax + ' vs ' + run.tax_withheld);
  if (cents(p.sup) !== cents(run.super_amount)) problems.push('super ' + p.sup + ' vs ' + run.super_amount);
  if (cents(p.net) !== cents(run.net_pay)) problems.push('net ' + p.net + ' vs ' + run.net_pay);
  if (cents(hrs) !== cents(run.hours_worked)) problems.push('hours ' + hrs + ' vs ' + run.hours_worked);

  // Row by row: each stored amount against the line that priced its shift.
  shifts.forEach(s => {
    const r = s._row;
    if (r.amt == null) return;
    rowChecks++;
    let got;
    if (s.shiftKind === 'sleepover') {
      const ps = priced.sleepPay.perShift.find(x => x.shift === s);
      got = ps ? ps.payAmt : null;
    } else {
      const l = priced.lines.find(x => x.kind === 'ordinary' && x.shift === s);
      got = l ? l.amt : null;
    }
    if (cents(got) !== cents(r.amt)) problems.push(r.date + ' row ' + r.amt + ' vs ' + got);
  });

  const activeDay = priced.sleepPay.perShift.some(ps => ps.shift._row.adate && ps.shift._row.adate !== ps.activeDate);
  const preLunch = shifts.some(s => s.shiftKind !== 'sleepover' && core.unpaidBreakMinsFor(s.duration) > 0 && s._row.brk == null);
  const tag = run.period_end + ' ' + run.id.slice(0, 8) + (sawRates ? '' : ' (no stored rates)');
  if (!problems.length) { ok++; return; }
  const why = [preLunch && 'pre-lunch', activeDay && 'active-day', !sawRates && 'rate drift'].filter(Boolean);
  if (why.length) { explained++; lines.push('  explained (' + why.join(', ') + ') ' + tag + ': ' + problems.join('; ')); return; }
  failed++; lines.push('  FAIL ' + tag + ': ' + problems.join('; '));
});

// Manual runs: tax and super as payTaxSuperNet would give them.
let manualOk = 0, manualBad = 0;
(cur.manual || []).forEach(m => {
  const p = core.payTaxSuperNet(+m.g, cents(m.t) > 0, cents(m.s) > 0, m.period_end);
  if (cents(p.tax) === cents(m.t) && cents(p.sup) === cents(m.s) && cents(p.net) === cents(m.n)) manualOk++;
  else { manualBad++; lines.push('  FAIL manual ' + m.period_end + ': tax ' + p.tax + '/' + m.t + ' super ' + p.sup + '/' + m.s); }
});

console.log(lines.join('\n'));
console.log('imported runs: ' + ok + ' match to the cent, ' + explained + ' explained by a rule change, ' + failed + ' unexplained (' + rowChecks + ' stored row amounts checked)');
console.log('phase 1: ' + sameAsOld + ' of ' + runs.length + ' runs priced identically by the old index.html functions and pay-core.js');
console.log('manual runs: ' + manualOk + ' match, ' + manualBad + ' differ');
process.exit(failed || manualBad || notSameAsOld ? 1 : 0);
