// Loads the wage and timesheet-import functions as they were in index.html before pay-core.js
// existed, so tests can price the same inputs both ways. Baseline commit:
// PAY_CORE_BASELINE, default b354378 (the last commit before the move).
// Returns a vm context holding the old globals; set ctx.S.emps and
// ctx.S.scheduleBlocks before calling ctx.tsPriceRun.
'use strict';
const path = require('path'), vm = require('vm'), cp = require('child_process');

module.exports = function loadBaseline() {
  const base = process.env.PAY_CORE_BASELINE || 'b354378';
  const html = cp.execSync('git show ' + base + ':public/index.html',
    { cwd: path.join(__dirname, '..'), maxBuffer: 64 << 20 }).toString();
  const fn = name => {
    const m = new RegExp('^function\\s+' + name + '\\s*\\(', 'm').exec(html);
    if (!m) throw new Error('baseline function not found: ' + name);
    return html.slice(m.index, html.indexOf('\n}\n', m.index) + 2);
  };
  const v = name => {
    const m = new RegExp('^var\\s+' + name + '\\s*=', 'm').exec(html);
    if (!m) throw new Error('baseline var not found: ' + name);
    const end = name === 'VIC_HOLIDAYS' ? html.indexOf('\n};', m.index) + 3 : html.indexOf('\n', m.index);
    return html.slice(m.index, end);
  };
  const ctx = { S: { emps: [], scheduleBlocks: [], participants: [], tsNameMap: [] }, console };
  vm.createContext(ctx);
  vm.runInContext([
    ...['VIC_HOLIDAYS', 'SCHADS_SLEEPOVER_ALLOWANCE', 'SCHADS_SLEEPOVER_ACTIVE_MIN_HRS', 'EMPLOYEE_TRAVEL_KM_RATE',
        'UNPAID_BREAK_THRESHOLD_HRS', 'UNPAID_BREAK_MINS', 'TS_DAY_TYPE_BY_LABEL'].map(v),
    ...['fmtDate', 'getTimeMinutes', 'unpaidBreakMinsFor', 'paidHrsAfterBreak', 'empGetsPhRate', 'wageDayType',
        'getDayTypeForDate', 'getEmployeeDayRate', 'resolveSleepoverFlatRate', 'resolveBlockRate',
        'sleepoverActiveSegmentDay', 'tsDayType', 'tsTotals', 'tsComputeSleepoverPay', 'tsDayTypeName', 'tsPriceRun',
        'getSuperRate', 'paygCalc',
        // timesheet parser and matchers (now ts-core.js); they read S.tsNameMap,
        // S.emps, S.participants and S.scheduleBlocks
        'xlNormDate', 'xlNormTime', 'xlParseRows', 'ctValidatePeriods', 'ctNormName', 'ctAddDay',
        'ctShiftDuration', 'ctTimeToMins', 'ctMatchEmployee', 'ctMatchParticipant', 'ctMatchShiftType',
        'ctEnrichResults', 'ctRematchShiftTypes'].map(fn)
  ].join('\n'), ctx);
  return ctx;
};
