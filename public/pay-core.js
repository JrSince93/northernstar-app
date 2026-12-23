// Wage pricing shared by the app (public/index.html, loaded before its main
// script) and by server code (require). One copy of the rules: change them here
// or not at all.
//
// Keep this file free of S, the DOM and the network. Everything a rule needs
// comes in as an argument, so the same inputs price the same everywhere.
// This file is served publicly: never put a secret or worker data in it.
//
// Dates are 'YYYY-MM-DD' strings or local-midnight Dates built from their parts,
// never instants, so the server's time zone doesn't change a day type.

// ── Dates and times ──
function fmtDate(d) {
  // Use local date to avoid UTC offset issues
  var y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0');
  return y+'-'+m+'-'+day;
}

function getTimeMinutes(value){
  if(!value) return null;
  var parts = String(value).split(':');
  if(parts.length < 2) return null;
  return parseInt(parts[0]||0)*60 + parseInt(parts[1]||0);
}

// ── Victoria public holidays (source: business.vic.gov.au) ──
var VIC_HOLIDAYS = {
  // 2025
  '2025-01-01': "New Year's Day",
  '2025-01-27': "Australia Day",
  '2025-03-10': "Labour Day",
  '2025-04-18': "Good Friday",
  '2025-04-19': "Saturday before Easter",
  '2025-04-20': "Easter Sunday",
  '2025-04-21': "Easter Monday",
  '2025-04-25': "ANZAC Day",
  '2025-06-09': "King's Birthday",
  '2025-09-26': "AFL Grand Final Friday",
  '2025-11-04': "Melbourne Cup",
  '2025-12-25': "Christmas Day",
  '2025-12-26': "Boxing Day",
  // 2026
  '2026-01-01': "New Year's Day",
  '2026-01-26': "Australia Day",
  '2026-03-09': "Labour Day",
  '2026-04-03': "Good Friday",
  '2026-04-04': "Saturday before Easter",
  '2026-04-05': "Easter Sunday",
  '2026-04-06': "Easter Monday",
  '2026-04-25': "ANZAC Day",
  '2026-06-08': "King's Birthday",
  '2026-09-25': "AFL Grand Final Friday",
  '2026-11-03': "Melbourne Cup",
  '2026-12-25': "Christmas Day",
  '2026-12-26': "Boxing Day",
  '2026-12-28': "Boxing Day (observed)",
  // 2027
  '2027-01-01': "New Year's Day",
  '2027-01-26': "Australia Day",
  '2027-03-08': "Labour Day",
  '2027-03-26': "Good Friday",
  '2027-03-27': "Saturday before Easter",
  '2027-03-28': "Easter Sunday",
  '2027-03-29': "Easter Monday",
  '2027-04-25': "ANZAC Day",
  '2027-04-26': "ANZAC Day (observed Monday)",
  '2027-06-14': "King's Birthday",
  '2027-09-24': "AFL Grand Final Friday",
  '2027-11-02': "Melbourne Cup",
  '2027-12-25': "Christmas Day",
  '2027-12-26': "Boxing Day",
  '2027-12-27': "Christmas Day (observed Monday)",
  // 2028
  '2028-01-01': "New Year's Day",
  '2028-01-03': "New Year's Day (observed Monday)",
  '2028-01-26': "Australia Day",
  '2028-03-13': "Labour Day"
};

// ── Wage constants and the unpaid lunch ──
// SCHADS Award: flat allowance per overnight shift (not per hour).
var SCHADS_SLEEPOVER_ALLOWANCE = 58.69;
// Minimum overtime hours paid for any active work performed during a sleepover shift.
var SCHADS_SLEEPOVER_ACTIVE_MIN_HRS = 1;
// Employee travel reimbursement rate ($/km) — paid to the WORKER for logged
// driving, applied to import + manual pay runs. Deliberately separate from the
// NDIS participant-plan travel BILLING rates in _buildInvLines/blRate (which
// bill the participant's plan, a different concept — do not merge them).
var EMPLOYEE_TRAVEL_KM_RATE = 0.99;
// Unpaid lunch: an ordinary (non-sleepover) shift of MORE than 5 clock hours
// has 30 minutes deducted from paid hours, at that shift's own day rate.
// Judged per shift, never per day. Exactly 5.00h gets nothing. Payroll only:
// NDIS invoicing does not read this.
var UNPAID_BREAK_THRESHOLD_HRS = 5;
var UNPAID_BREAK_MINS = 30;
// Minutes of unpaid lunch for one ordinary shift of clockHrs. Compared in
// whole minutes so float noise can't push exactly 5.00h over the line.
function unpaidBreakMinsFor(clockHrs){
  var mins=Math.round((parseFloat(clockHrs)||0)*60);
  return mins>UNPAID_BREAK_THRESHOLD_HRS*60?UNPAID_BREAK_MINS:0;
}
// Paid hours for one ordinary shift after the unpaid lunch.
function paidHrsAfterBreak(clockHrs){
  var h=parseFloat(clockHrs)||0;
  return +(h-unpaidBreakMinsFor(h)/60).toFixed(2);
}

// ── THE public-holiday rule for wages ──
// employees.gets_ph_rate ("Gets public holiday rate" on the profile) decides
// whether a worker's pay sees public holidays at all. Ticked: a holiday is
// day type 'holiday' (ph_rate, or 2.25x when blank). Not ticked: the day of the
// week alone decides. Every wage path asks wageDayType; don't test VIC_HOLIDAYS
// directly in pay code. NDIS invoicing never calls this: it bills the price
// guide's public holiday rate whatever the worker is paid.
function empGetsPhRate(emp){ return !!emp && emp.gets_ph_rate===true; }
function wageDayType(emp, date){
  var t = getDayTypeForDate(date);
  if(t!=='holiday' || empGetsPhRate(emp)) return t;
  var d = date.getDay();
  return d===6 ? 'saturday' : d===0 ? 'sunday' : 'weekday';
}

// Calendar day type. Pay code must use wageDayType above instead.
function getDayTypeForDate(date){
  if(!date) return 'weekday';
  var ds = fmtDate(date);
  if(VIC_HOLIDAYS[ds]) return 'holiday';
  var d = date.getDay();
  if(d===6) return 'saturday';
  if(d===0) return 'sunday';
  return 'weekday';
}

// The same rule for a timesheet shift's 'YYYY-MM-DD' date.
function tsWageDayType(dateStr,emp){
  if(VIC_HOLIDAYS[dateStr]&&empGetsPhRate(emp))return 'holiday';
  var p=dateStr.split('-');var d=new Date(parseInt(p[0]),parseInt(p[1])-1,parseInt(p[2]));
  var dow=d.getDay();
  if(dow===6)return 'saturday';
  if(dow===0)return 'sunday';
  return 'weekday';
}

// ── Rates ──
function getEmployeeDayRate(emp, dayType){
  if(!emp) return 0;
  var base = parseFloat(emp.pay_rate)||0;
  if(dayType==='holiday') return parseFloat(emp.ph_rate)||+(base*2.25).toFixed(2);
  if(dayType==='saturday') return parseFloat(emp.sat_rate)||+(base*1.5).toFixed(2);
  if(dayType==='sunday') return parseFloat(emp.sun_rate)||+(base*2).toFixed(2);
  return base;
}

function resolveSleepoverFlatRate(emp){
  if(emp && emp.sleepover_flat_rate!==null && emp.sleepover_flat_rate!==undefined && emp.sleepover_flat_rate!==''){
    var v=parseFloat(emp.sleepover_flat_rate);
    if(!isNaN(v)) return v;
  }
  return SCHADS_SLEEPOVER_ALLOWANCE;
}

// emp is the worker the block is being priced for, or null for none.
function blockRateForEmp(block, emp){
  if(!block) return {hourly:null,flat:null};
  var hourly = null;
  var flat = null;
  if(block.hourly_rate_source==='manual') hourly = parseFloat(block.manual_hourly_rate)||null;
  else if(emp){ hourly = parseFloat(emp.pay_rate)||null; }
  if(block.flat_rate_source==='manual') flat = parseFloat(block.manual_flat_rate)||null;
  else if(emp){ flat = resolveSleepoverFlatRate(emp); }
  return {hourly:hourly, flat:flat};
}

function sleepoverActiveSegmentDay(date, startTime, endTime, activeHrs, activeStart, activeEnd){
  // Returns the calendar day the active segment of a sleepover-style shift
  // actually falls on — which is what decides the day-type rate it prices at.
  //
  // When the caller knows where the active window really sits (a block's
  // active_start/active_end, persisted since 2026-09-18-schedule-block-split-
  // times), that window is used as configured. Only when those are absent —
  // legacy blocks saved before that migration, or an imported shift with no
  // matched block — does this fall back to assuming the active segment sits at
  // the START of the shift. That matches how the operator actually rosters
  // these (every live sleepover block has active_start = start_time), so an
  // unconfigured 21:00–06:00 Saturday sleepover prices its active hour at the
  // Saturday rate rather than Sunday's.
  //
  // Either way, a segment straddling midnight lands on the day holding the
  // majority of it, and a tie goes to the later (handover) day.
  var activeDay = new Date(date);
  if(!(activeHrs>0)) return activeDay;
  var startAbs = getTimeMinutes(startTime)||0;
  var endAbs = getTimeMinutes(endTime)||0;
  if(endAbs<=startAbs) endAbs += 1440;
  var segStartAbs, segEndAbs;
  var aStart = getTimeMinutes(activeStart);
  var aEnd = getTimeMinutes(activeEnd);
  if(aStart!==null && aEnd!==null){
    // Configured window, placed on the shift's own timeline: an active window
    // whose clock time falls before the shift starts belongs to the next day.
    segStartAbs = aStart;
    if(segStartAbs < startAbs) segStartAbs += 1440;
    segEndAbs = aEnd;
    if(segEndAbs <= segStartAbs) segEndAbs += 1440;
  } else {
    segStartAbs = startAbs;
    segEndAbs = startAbs + activeHrs*60;
  }
  var minsAfterMidnight = Math.max(0, segEndAbs - Math.max(segStartAbs, 1440));
  var minsBeforeMidnight = Math.max(0, Math.min(segEndAbs, 1440) - segStartAbs);
  if(minsAfterMidnight >= minsBeforeMidnight) activeDay.setDate(activeDay.getDate()+1);
  return activeDay;
}

// ── Timesheet pricing ──
// Per-employee hour/sleepover totals from included shifts.
function tsTotals(shifts,emp){
  // Buckets hold PAID hours: an ordinary shift over 5h loses its 30 min unpaid
  // lunch from the bucket of its own start date. breakMins/breakShifts let the
  // review card and Stage 3 show why paid hours sit below the clock window.
  var tot={wd:0,sat:0,sun:0,ph:0,sleep:0,activeMins:0,breakMins:0,breakShifts:0};
  shifts.forEach(function(s){
    if(!s.included)return;
    if(s.shiftKind==='sleepover'){tot.sleep++;tot.activeMins+=s.activeMins||0;return;}
    var brk=unpaidBreakMinsFor(s.duration);
    var paid=paidHrsAfterBreak(s.duration);
    if(brk>0){tot.breakMins+=brk;tot.breakShifts++;}
    var dt=tsWageDayType(s.date,emp);
    if(dt==='holiday')tot.ph+=paid;
    else if(dt==='saturday')tot.sat+=paid;
    else if(dt==='sunday')tot.sun+=paid;
    else tot.wd+=paid;
  });
  return tot;
}

// Prices imported sleepover shifts with the same model as manual pay runs:
// per shift, an inactive FLAT component plus active hours at the employee's
// ordinary rate for the calendar day the active segment actually falls on.
// Rate resolution is one-off against THIS file's matched employee (manual $
// on the block wins; employee-sourced falls back to the employee's profile).
// Nothing is ever written back to assigned_employee_ids.
function priceSleepoverShifts(shifts, emp, scheduleBlocks){
  var flatSum=0, activeSum=0, count=0, perShift=[];
  (shifts||[]).forEach(function(s){
    if(s.shiftKind!=='sleepover'||s.included===false)return;
    count++;
    var block=s.shiftTypeId?(scheduleBlocks||[]).find(function(b){return b.id===s.shiftTypeId;}):null;
    var flatAmt=null;
    if(block){
      var r=blockRateForEmp(block, emp);
      if(r.flat!=null)flatAmt=parseFloat(r.flat)||0;
    }
    if(flatAmt==null)flatAmt=resolveSleepoverFlatRate(emp);
    var mins=parseFloat(s.activeMins)||0;
    var activeHrs=mins>0?Math.max(SCHADS_SLEEPOVER_ACTIVE_MIN_HRS,+(mins/60).toFixed(2)):0;
    var dp=String(s.date||'').split('-');
    var startDay=dp.length===3?new Date(parseInt(dp[0]),parseInt(dp[1])-1,parseInt(dp[2])):null;
    // Where the shift matched a schedule block, that block's configured active
    // window positions the segment — measured against THIS shift's real
    // clock-in/out, not the block's nominal times. Unmatched shifts (and blocks
    // predating the split-times columns) keep the end-anchored fallback.
    // Duration still comes from s.activeMins: it is operator-editable in the
    // Stage 2 review, so it must not be overwritten from the block here.
    var activeDay=(startDay&&!isNaN(startDay.getTime()))
      ?sleepoverActiveSegmentDay(startDay,s['in'],s.out,activeHrs,
                                 block?block.active_start:null, block?block.active_end:null)
      :null;
    var activeType=activeDay?wageDayType(emp,activeDay):'weekday';
    var activeRate=getEmployeeDayRate(emp,activeType);
    var activeAmt=+(activeHrs*activeRate).toFixed(2);
    flatSum+=flatAmt;activeSum+=activeAmt;
    perShift.push({shift:s,flatAmt:+flatAmt.toFixed(2),activeHrs:activeHrs,activeRate:activeRate,
      activeDate:activeDay?fmtDate(activeDay):(s.date||null),activeType:activeType,activeAmt:activeAmt,
      payAmt:+(flatAmt+activeAmt).toFixed(2)});
  });
  return {count:count,flatSum:+flatSum.toFixed(2),activeSum:+activeSum.toFixed(2),
    total:+(flatSum+activeSum).toFixed(2),perShift:perShift};
}

function tsDayTypeName(dayType){
  if(dayType==='holiday') return 'Public Holiday';
  if(dayType==='saturday') return 'Saturday';
  if(dayType==='sunday') return 'Sunday';
  return 'Weekday';
}

// THE single pricing authority for timesheet-import pay runs. Stage 3's figure
// and the gross_pay tsCreatePayRuns inserts both come from here, so what the
// operator approves is what lands in the database — and the returned lines are
// what the payslip renders, so the lines always sum to the gross.
//
// Every ordinary hour prices at getEmployeeDayRate(emp, dayType), the same
// resolver the manual day grid and genPayslip use. That is what fixes PH hours
// silently billing at pay_rate*2.25 while the employee profile carried a
// ph_rate override. No inline multipliers live in this file any more.
//
// Sleepovers go through priceSleepoverShifts (block-resolved flat
// allowance + active hours at the ordinary rate of the day the active segment
// actually falls on). Travel is km * EMPLOYEE_TRAVEL_KM_RATE, folded into gross.
function priceTimesheetRun(emp, includedShifts, scheduleBlocks){
  var shifts=(includedShifts||[]).filter(function(s){ return s && s.included!==false; });
  var lines=[];
  var hourlyGross=0;

  shifts.forEach(function(s){
    if(s.shiftKind==='sleepover') return; // priced below, as flat + active
    var clockHrs=parseFloat(s.duration)||0;
    if(!(clockHrs>0)) return;
    // Unpaid lunch: over 5 clock hours pays 30 min less, at this shift's rate.
    var breakMins=unpaidBreakMinsFor(clockHrs);
    var hrs=paidHrsAfterBreak(clockHrs);
    var dayType=tsWageDayType(s.date,emp);
    var rate=getEmployeeDayRate(emp,dayType);
    var amt=+(hrs*rate).toFixed(2);
    lines.push({date:s.date,dayType:dayType,kind:'ordinary',hrs:+hrs,rate:rate,amt:amt,
      clockHrs:clockHrs,breakMins:breakMins,
      label:tsDayTypeName(dayType)+(breakMins?' ('+clockHrs.toFixed(1)+'h less '+breakMins+' min unpaid lunch)':''),shift:s});
    hourlyGross+=amt;
  });

  var sleepPay=priceSleepoverShifts(shifts, emp, scheduleBlocks);
  sleepPay.perShift.forEach(function(ps){
    var totHrs=parseFloat(ps.shift.duration)||0;
    lines.push({date:ps.shift.date,dayType:'flat',kind:'sleepover_flat',
      hrs:+Math.max(0,totHrs-ps.activeHrs).toFixed(2),rate:null,amt:ps.flatAmt,
      label:'Sleepover (inactive)',shift:ps.shift,perShift:ps});
    if(ps.activeHrs>0){
      lines.push({date:ps.activeDate,dayType:ps.activeType,kind:'sleepover_active',
        hrs:ps.activeHrs,rate:ps.activeRate,amt:ps.activeAmt,
        label:'Sleepover active — '+tsDayTypeName(ps.activeType),shift:ps.shift,perShift:ps});
    }
  });

  var travelKm=shifts.reduce(function(a,s){ return a+(parseFloat(s.travelKm)||0); },0);
  var travelAmt=+(travelKm*EMPLOYEE_TRAVEL_KM_RATE).toFixed(2);
  if(travelAmt>0){
    lines.push({date:null,dayType:null,kind:'travel',hrs:null,rate:EMPLOYEE_TRAVEL_KM_RATE,
      amt:travelAmt,label:'Travel — '+(+travelKm.toFixed(1))+'km'});
  }

  hourlyGross=+hourlyGross.toFixed(2);
  return {lines:lines,hourlyGross:hourlyGross,sleepPay:sleepPay,
    travelKm:+travelKm.toFixed(2),travelAmt:travelAmt,
    gross:+(hourlyGross+sleepPay.total+travelAmt).toFixed(2)};
}

// ── Tax, super and net ──
function getSuperRate(periodEnd){
  // Superannuation Guarantee: 11.5% for periods ending before 1 Jul 2026, 12% from 1 Jul 2026.
  return (periodEnd && periodEnd >= '2026-07-01') ? 0.12 : 0.115;
}
function paygCalc(a){
  if(a<=18200)return 0;
  if(a<=45000)return(a-18200)*0.19;
  if(a<=135000)return 5092+(a-45000)*0.325;
  if(a<=190000)return 29467+(a-135000)*0.37;
  return 50067+(a-190000)*0.45;
}

// One fortnight's tax, super and net from its gross. PAYG and super are 0 when
// their switch is off, which is the default for contractors.
function payTaxSuperNet(gross, paygOn, superOn, periodEnd){
  var annualEq=gross*26;
  var tax=paygOn?+(paygCalc(annualEq)/26).toFixed(2):0;
  var sup=superOn?+(gross*getSuperRate(periodEnd)).toFixed(2):0;
  return {gross:gross,tax:tax,sup:sup,net:+(gross-tax).toFixed(2)};
}

if(typeof module!=='undefined' && module.exports){
  module.exports = {
    VIC_HOLIDAYS: VIC_HOLIDAYS,
    SCHADS_SLEEPOVER_ALLOWANCE: SCHADS_SLEEPOVER_ALLOWANCE,
    SCHADS_SLEEPOVER_ACTIVE_MIN_HRS: SCHADS_SLEEPOVER_ACTIVE_MIN_HRS,
    EMPLOYEE_TRAVEL_KM_RATE: EMPLOYEE_TRAVEL_KM_RATE,
    UNPAID_BREAK_THRESHOLD_HRS: UNPAID_BREAK_THRESHOLD_HRS,
    UNPAID_BREAK_MINS: UNPAID_BREAK_MINS,
    fmtDate: fmtDate,
    getTimeMinutes: getTimeMinutes,
    unpaidBreakMinsFor: unpaidBreakMinsFor,
    paidHrsAfterBreak: paidHrsAfterBreak,
    empGetsPhRate: empGetsPhRate,
    wageDayType: wageDayType,
    getDayTypeForDate: getDayTypeForDate,
    tsWageDayType: tsWageDayType,
    getEmployeeDayRate: getEmployeeDayRate,
    resolveSleepoverFlatRate: resolveSleepoverFlatRate,
    blockRateForEmp: blockRateForEmp,
    sleepoverActiveSegmentDay: sleepoverActiveSegmentDay,
    tsDayTypeName: tsDayTypeName,
    tsTotals: tsTotals,
    priceSleepoverShifts: priceSleepoverShifts,
    priceTimesheetRun: priceTimesheetRun,
    getSuperRate: getSuperRate,
    paygCalc: paygCalc,
    payTaxSuperNet: payTaxSuperNet
  };
}
