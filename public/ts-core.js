// Timesheet import rules shared by the app (public/index.html, loaded after
// pay-core.js and before its main script) and by server code (require), so the
// Ledger function and the import screen read, match and flag a Connecteam file
// the same way. Everything a rule needs comes in as an argument.
//
// Keep this file free of S, the DOM and the network. It is served publicly:
// never put a secret or worker data in it. Never redefine one of its names in
// index.html: the later definition would silently win. index.html keeps thin
// ct* wrappers that pass in app state (ctMatchEmployee, ctEnrichResults, ...).

// pay-core.js: globals in the browser, required in Node.
var tscPay = (typeof module!=='undefined' && module.exports) ? require('./pay-core.js') : null;
function tscP(name){ return tscPay ? tscPay[name] : (typeof window!=='undefined' ? window[name] : undefined); }

// ── Reading the sheet ──

// Normalise a sheet date cell to YYYY-MM-DD. VERIFIED against the sample files:
// sheet_to_json({raw:false}) returns the cell's DISPLAY format, which in the
// Connecteam template is DD/MM/YYYY — dateNF does not override it. Handle
// DD/MM/YYYY, ISO, and Date objects defensively.
function xlNormDate(v){
  if(v==null||v==='')return '';
  if(v instanceof Date){
    return v.getFullYear()+'-'+String(v.getMonth()+1).padStart(2,'0')+'-'+String(v.getDate()).padStart(2,'0');
  }
  var s=String(v).trim();
  var dmy=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(dmy)return dmy[3]+'-'+dmy[2].padStart(2,'0')+'-'+dmy[1].padStart(2,'0');
  var iso=s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(iso)return iso[1]+'-'+iso[2]+'-'+iso[3];
  return '';
}

// Normalise a time cell to HH:MM. Samples give 'HH:MM' strings already;
// defensively also handle H:MM and Excel numeric day-fractions.
function xlNormTime(v){
  if(v==null||v==='')return '';
  if(typeof v==='number'&&isFinite(v)){
    var mins=Math.round(v*24*60);
    return String(Math.floor(mins/60)).padStart(2,'0')+':'+String(mins%60).padStart(2,'0');
  }
  var m=String(v).trim().match(/^(\d{1,2}):(\d{2})/);
  if(m)return m[1].padStart(2,'0')+':'+m[2];
  return '';
}

// Parse a sheet (array-of-arrays) into one result per employee block.
function xlParseRows(rows, fileName){
  var mk=function(err){return {fileName:fileName,employeeName:null,periodStart:null,periodEnd:null,rawShifts:[],incomplete:[],error:err};};
  if(!rows||!rows.length)return [mk('Empty sheet')];
  var header=rows[0].map(function(h){return String(h==null?'':h).trim();});
  var col={};
  ['First name','Last name','Job','Start Date','Start time','End Date','End time','Shift hours','Record your Travel(Km)'].forEach(function(name){
    col[name]=header.indexOf(name);
  });
  // End Date is mandatory — midnight-crossing is a direct field read with it.
  // Without it, fail loudly rather than falling back to duration inference.
  if(col['End Date']===-1){
    return [mk('Missing "End Date" column — re-export using the current Connecteam template')];
  }
  var missing=['First name','Last name','Job','Start Date','Start time','End time','Shift hours'].filter(function(n){return col[n]===-1;});
  if(missing.length){
    return [mk('Missing column(s): '+missing.join(', ')+' — re-export using the current Connecteam template')];
  }
  // Period from the filename pattern; fall back to min/max Start Date.
  var periodStart=null,periodEnd=null;
  var fm=String(fileName||'').match(/NSS_TIMESHEETS_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})/);
  if(fm){periodStart=fm[1];periodEnd=fm[2];}
  else{
    var ds=[];
    rows.slice(1).forEach(function(r){var d=xlNormDate(r[col['Start Date']]);if(d)ds.push(d);});
    ds.sort();
    if(ds.length){periodStart=ds[0];periodEnd=ds[ds.length-1];}
  }
  var results=[],cur=null;
  var cell=function(r,name){var i=col[name];return i===-1?'':String(r[i]==null?'':r[i]).trim();};
  rows.slice(1).forEach(function(r){
    var first=cell(r,'First name'),last=cell(r,'Last name');
    if(first||last){
      // Employee header row → new block
      cur={fileName:fileName,employeeName:(first+' '+last).trim(),periodStart:periodStart,periodEnd:periodEnd,rawShifts:[],incomplete:[],error:null};
      results.push(cur);
      return;
    }
    if(!cur)return; // stray shift row before any header — ignore
    var startDate=xlNormDate(r[col['Start Date']]);
    if(!startDate)return; // blank spacer row
    var job=cell(r,'Job');
    var inT=xlNormTime(r[col['Start time']]);
    var endDate=xlNormDate(r[col['End Date']]);
    var outT=xlNormTime(r[col['End time']]);
    var shiftHrs=cell(r,'Shift hours');
    if(!endDate||!outT||!shiftHrs){
      // Still clocked in at export time — surface, never crash or silently drop.
      cur.incomplete.push({job:job,date:startDate,startTime:inT});
      return;
    }
    var kmRaw=col['Record your Travel(Km)']===-1?'':cell(r,'Record your Travel(Km)');
    cur.rawShifts.push({
      date:startDate,job:job,'in':inT,out:outT,
      crossesMidnight:endDate!==startDate,
      travelKm:parseFloat(kmRaw)||0
    });
  });
  if(!results.length)return [mk('No employee rows found in sheet')];
  return results;
}

// Validate that all parsed results share the same period; return a warning string or null.
function ctValidatePeriods(results){
  var periods=[];
  results.forEach(function(r){
    if(r.periodStart&&r.periodEnd){
      var key=r.periodStart+'|'+r.periodEnd;
      if(periods.indexOf(key)===-1)periods.push(key);
    }
  });
  if(periods.length>1){
    return 'Files span multiple periods: '+periods.map(function(p){
      var pp=p.split('|');return pp[0]+' – '+pp[1];
    }).join(', ')+'. Verify all files are from the same fortnight.';
  }
  return null;
}

function ctNormName(name){
  return String(name||'').toLowerCase().replace(/\s+/g,' ').trim();
}

// Local-time date arithmetic — adds n days to 'YYYY-MM-DD', no UTC parsing.
function ctAddDay(dateStr,n){
  var p=dateStr.split('-');
  var d=new Date(parseInt(p[0]),parseInt(p[1])-1,parseInt(p[2])+n);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}

// Duration in decimal hours; handles overnight (out ≤ in after midnight).
function ctShiftDuration(inTime,outTime,crossesMidnight){
  var ip=inTime.split(':').map(Number);
  var op=outTime.split(':').map(Number);
  var inM=ip[0]*60+ip[1];
  var outM=op[0]*60+op[1];
  if(crossesMidnight||outM<=inM)outM+=1440;
  return(outM-inM)/60;
}

function ctTimeToMins(hhmm){
  var p=hhmm.split(':').map(Number);return p[0]*60+p[1];
}

// ── Matching ──

// Returns {status:'mapped'|'ignored'|'auto'|'unknown', employee_id, candidate, candidates}
// nameMap: timesheet_name_map rows. emps: employees with at least id and name.
function tscMatchEmployee(normalizedName, nameMap, emps){
  // 1. Check saved name map
  var saved=(nameMap||[]).find(function(m){return m.connecteam_name===normalizedName;});
  if(saved){
    if(saved.ignored)return{status:'ignored',employee_id:null};
    return{status:'mapped',employee_id:saved.employee_id};
  }
  // 2. Auto-match against employees
  var nameToks=normalizedName.split(' ').filter(function(t){return t.length>0;});
  var candidates=(emps||[]).filter(function(e){
    var en=ctNormName(e.name);
    if(en===normalizedName)return true;
    // First + last token match (middle initials in filename or employee record)
    var et=en.split(' ').filter(function(t){return t.length>0;});
    if(nameToks.length>=2&&et.length>=2){
      if(nameToks[0]===et[0]&&nameToks[nameToks.length-1]===et[et.length-1])return true;
    }
    return false;
  });
  if(candidates.length===1)return{status:'auto',employee_id:candidates[0].id,candidate:candidates[0]};
  return{status:'unknown',employee_id:null,candidates:candidates};
}

// Case-insensitive token overlap between job string and participant names.
// Tokens shorter than 3 chars are considered trivial (filters out "A", "Mc" etc.).
function tscMatchParticipant(jobStr, participants){
  var jobToks=jobStr.toLowerCase().split(/\s+/).filter(function(t){return t.length>2;});
  if(!jobToks.length)return{status:'none',participantId:null,candidates:[]};
  var matches=[];
  (participants||[]).forEach(function(p){
    var ptToks=p.name.toLowerCase().split(/\s+/);
    var hit=jobToks.some(function(jt){return ptToks.indexOf(jt)!==-1;});
    if(hit)matches.push(p);
  });
  if(matches.length===1)return{status:'confident',participantId:matches[0].id,candidates:matches};
  if(matches.length>1)return{status:'ambiguous',participantId:null,candidates:matches};
  return{status:'none',participantId:null,candidates:[]};
}

// Match a shift against a participant's active schedule blocks.
// Returns {status:'confident'|'suggested'|'unmatched', shiftTypeId, shiftKind}
function tscMatchShiftType(shift, participantId, blocks){
  // A block that doesn't run on the shift's actual day of week is not a
  // candidate at all, no matter how well its time window lines up.
  var dowIdx=null;
  if(shift&&shift.date){
    var dp=String(shift.date).split('-');
    if(dp.length===3){
      var dd=new Date(parseInt(dp[0]),parseInt(dp[1])-1,parseInt(dp[2]));
      if(!isNaN(dd.getTime()))dowIdx=dd.getDay();
    }
  }
  var types=(blocks||[]).filter(function(t){
    if(t.participant_id!==participantId||t.active===false)return false;
    if(dowIdx!==null&&(!Array.isArray(t.days_of_week)||t.days_of_week.indexOf(dowIdx)===-1))return false;
    return true;
  });
  if(!types.length)return{status:'unmatched',shiftTypeId:null,shiftKind:null};

  var sInM=ctTimeToMins(shift['in']);
  var sOutM=ctTimeToMins(shift.out);
  // Normalise overnight shift
  if(shift.crossesMidnight||sOutM<=sInM)sOutM+=1440;

  var scored=types.map(function(t){
    var tStart=ctTimeToMins(t.start_time);
    var tEnd=ctTimeToMins(t.end_time);
    if(tEnd<=tStart)tEnd+=1440; // overnight type window

    // Try shift at ±24h offsets to handle cross-midnight alignment
    var best=null;
    [-1440,0,1440].forEach(function(offset){
      var si=sInM+offset,so=sOutM+offset;
      var sd=Math.abs(si-tStart),ed=Math.abs(so-tEnd);
      if(!best||sd+ed<best.startDelta+best.endDelta)best={startDelta:sd,endDelta:ed};
    });
    return{type:t,startDelta:best.startDelta,endDelta:best.endDelta,total:best.startDelta+best.endDelta};
  });
  scored.sort(function(a,b){return a.total-b.total;});

  // Confident: best candidate has both deltas within its own tolerance
  var confident=scored.filter(function(sc){
    var tol=parseInt(sc.type.tolerance_mins)||60;
    return sc.startDelta<=tol&&sc.endDelta<=tol;
  });
  if(confident.length>0){
    var w=confident[0];
    return{status:'confident',shiftTypeId:w.type.id,shiftKind:w.type.shift_kind};
  }

  // Suggested: exactly one type within 3× its tolerance
  var suggested=scored.filter(function(sc){
    var tol=parseInt(sc.type.tolerance_mins)||60;
    return sc.startDelta<=tol*3&&sc.endDelta<=tol*3;
  });
  if(suggested.length===1){
    return{status:'suggested',shiftTypeId:suggested[0].type.id,shiftKind:suggested[0].type.shift_kind};
  }

  return{status:'unmatched',shiftTypeId:null,shiftKind:null};
}

// Parsed results → enriched import items:
// [{fileName, employeeName, periodStart, periodEnd, empMatch, shifts:[...], incomplete, error}]
// Each shift: {date, job, in, out, crossesMidnight, duration, included, warning,
//              participantId, participantStatus, participantCandidates,
//              shiftTypeId, shiftTypeStatus, shiftKind, activeMins, travelKm}
// data: {nameMap, emps, participants, scheduleBlocks}
function tscEnrichResults(parsedResults, data){
  data=data||{};
  var activeFloorMins=tscP('SCHADS_SLEEPOVER_ACTIVE_MIN_HRS')*60;
  // Detect duplicate employees across files
  var nameCount={};
  parsedResults.forEach(function(pr){
    if(!pr.employeeName)return;
    var n=ctNormName(pr.employeeName);
    nameCount[n]=(nameCount[n]||0)+1;
  });

  return parsedResults.map(function(pr){
    var normName=ctNormName(pr.employeeName||'');
    var empMatch=tscMatchEmployee(normName, data.nameMap, data.emps);

    // Flag duplicate exports (same employee in 2+ files)
    if(nameCount[normName]>1){
      empMatch.dupError=true;
    }

    // Excel rows are already complete shifts (own Start Date + End Date), so
    // they pass straight through — no midnight re-stitching needed.
    var merged=pr.rawShifts||[];

    var shifts=merged.map(function(s){
      var dur=ctShiftDuration(s['in'],s.out,s.crossesMidnight);
      // Zero / negative duration → flag, exclude by default
      var warning=null;
      if(dur<=0){warning='zero-duration';}

      var ptRes=tscMatchParticipant(s.job, data.participants);
      var stRes={status:'unmatched',shiftTypeId:null,shiftKind:null};
      if(ptRes.status==='confident'&&ptRes.participantId){
        stRes=tscMatchShiftType(s,ptRes.participantId,data.scheduleBlocks);
      }

      return{
        date:s.date,
        job:s.job,
        'in':s['in'],
        out:s.out,
        crossesMidnight:s.crossesMidnight,
        duration:dur,
        included:!warning,
        warning:warning,
        participantId:ptRes.status==='confident'?ptRes.participantId:null,
        participantStatus:ptRes.status,
        participantCandidates:ptRes.candidates||[],
        shiftTypeId:stRes.shiftTypeId,
        shiftTypeStatus:stRes.status,
        shiftKind:stRes.shiftKind,
        // Sleepover matches default to the SCHADS 1-hour active floor;
        // editable per shift in the Stage 2 review screen.
        activeMins:stRes.shiftKind==='sleepover'?activeFloorMins:0,
        // Employee travel reimbursement km carried from the Excel row.
        travelKm:parseFloat(s.travelKm)||0
      };
    });

    return{
      fileName:pr.fileName,
      employeeName:pr.employeeName,
      periodStart:pr.periodStart,
      periodEnd:pr.periodEnd,
      empMatch:empMatch,
      shifts:shifts,
      // Still-clocked-in rows surfaced by the Excel parser (informational only).
      incomplete:pr.incomplete||[],
      error:pr.error||null
    };
  });
}

// Re-run only shift-type matching. Operator decisions are never overwritten:
// a shift marked one-off, or one whose block was picked by hand (manualPick).
function tscRematchShiftTypes(enrichedResults, blocks){
  var activeFloorMins=tscP('SCHADS_SLEEPOVER_ACTIVE_MIN_HRS')*60;
  enrichedResults.forEach(function(er){
    (er.shifts||[]).forEach(function(s){
      if(!s.participantId)return;
      if(s.shiftTypeStatus==='oneoff'||s.manualPick)return;
      var stRes=tscMatchShiftType(s,s.participantId,blocks);
      s.shiftTypeId=stRes.shiftTypeId;
      s.shiftTypeStatus=stRes.status;
      s.shiftKind=stRes.shiftKind;
      if(stRes.shiftKind==='sleepover'&&!s.activeMins)s.activeMins=activeFloorMins;
    });
  });
}

// ── Review: what stops a run, what needs a look ──

// Every issue the review screen raises, as data. Blocking issues must be fixed
// before pay runs can be created; the others are shown for a look.
//   blocking: employee_unmatched, employee_duplicate, participant_unmatched,
//             block_unmatched, and employee_guessed when opts.guessBlocks
//             (a Ledger draft: a name-guessed worker needs the operator to confirm)
//   warning:  block_suggested, zero_duration, long_shift, not_clocked_out,
//             file_error, ignored
// Each: {kind, blocking, employee, date, job, detail}
var TSC_LONG_SHIFT_HRS = 16;
function tscIssues(enriched, opts){
  opts=opts||{};
  var out=[];
  var add=function(kind,blocking,er,s,detail){
    out.push({kind:kind,blocking:!!blocking,employee:er.employeeName||er.fileName||'',
      date:s?s.date||null:null,job:s?s.job||null:null,detail:detail||null});
  };
  (enriched||[]).forEach(function(er){
    if(er.empMatch&&er.empMatch.status==='ignored'){add('ignored',false,er,null,'Always ignored');return;}
    if(er.error&&!(er.shifts||[]).length){add('file_error',false,er,null,er.error);return;}
    var m=er.empMatch||{};
    if(m.dupError){add('employee_duplicate',true,er,null,'Same worker appears twice');return;}
    if(!m.employee_id)add('employee_unmatched',true,er,null,'No employee matches this name');
    else if(m.status==='auto'&&!m.confirmed)add('employee_guessed',!!opts.guessBlocks,er,null,'Matched by name guess');
    (er.shifts||[]).forEach(function(s){
      if(s.warning==='zero-duration')add('zero_duration',false,er,s,'Zero-length shift, left out');
      if(!s.included)return;
      // ctShiftDuration reads a clock-out at or before the clock-in as the next
      // day, so a same-time punch comes out as 24 hours. Flag anything that long.
      if(s.shiftKind!=='sleepover'&&(+s.duration||0)>=TSC_LONG_SHIFT_HRS)add('long_shift',false,er,s,'Shift of '+(+s.duration).toFixed(2)+'h: check the clock times');
      if(!s.participantId)add('participant_unmatched',true,er,s,s.participantStatus==='ambiguous'?'More than one participant matches':'No participant matches');
      else if(!s.shiftTypeId&&s.shiftTypeStatus!=='oneoff')add('block_unmatched',true,er,s,'No schedule block matches');
      else if(s.shiftTypeStatus==='suggested'&&!s.manualPick)add('block_suggested',false,er,s,'Schedule block is a near match');
    });
    (er.incomplete||[]).forEach(function(inc){
      add('not_clocked_out',false,er,{date:inc.date,job:inc.job},'Not clocked out'+(inc.startTime?' (from '+inc.startTime+')':''));
    });
  });
  return out;
}

// ── A participant's fortnightly wage total ──
// Gross wages on every included shift matched to one participant, across all
// workers: ordinary hours after unpaid lunch, sleepover flat + active, and the
// travel km logged on those shifts. Super is not part of gross. Salaried
// workers are not priced from timesheets, so their shifts are counted apart.
// empsById: {id: employee row with rate columns}. Returns
// {total, hours, sleepovers, travelKm, shifts, salariedShifts, unpricedShifts}
function tscParticipantWageTotal(enriched, participantId, empsById, blocks){
  var priceRun=tscP('priceTimesheetRun');
  var r={total:0,hours:0,sleepovers:0,travelKm:0,shifts:0,salariedShifts:0,unpricedShifts:0};
  (enriched||[]).forEach(function(er){
    var mine=(er.shifts||[]).filter(function(s){ return s.included!==false && s.participantId===participantId; });
    if(!mine.length)return;
    var emp=er.empMatch&&er.empMatch.employee_id?(empsById||{})[er.empMatch.employee_id]:null;
    if(!emp||(er.empMatch&&er.empMatch.dupError)){ r.unpricedShifts+=mine.length; return; }
    if(emp.pay_type==='salary'){ r.salariedShifts+=mine.length; return; }
    var priced=priceRun(emp, mine, blocks);
    priced.lines.forEach(function(l){
      if(l.kind==='travel')return; // re-priced below from these shifts' km
      r.total+=l.amt;
      if(l.kind==='ordinary')r.hours+=l.hrs;
    });
    r.sleepovers+=priced.sleepPay.count;
    r.travelKm+=priced.travelKm;
    r.total+=priced.travelAmt;
    r.shifts+=mine.length;
  });
  r.total=+r.total.toFixed(2); r.hours=+r.hours.toFixed(2); r.travelKm=+r.travelKm.toFixed(2);
  return r;
}

if(typeof module!=='undefined' && module.exports){
  module.exports = {
    xlNormDate: xlNormDate,
    xlNormTime: xlNormTime,
    xlParseRows: xlParseRows,
    ctValidatePeriods: ctValidatePeriods,
    ctNormName: ctNormName,
    ctAddDay: ctAddDay,
    ctShiftDuration: ctShiftDuration,
    ctTimeToMins: ctTimeToMins,
    tscMatchEmployee: tscMatchEmployee,
    tscMatchParticipant: tscMatchParticipant,
    tscMatchShiftType: tscMatchShiftType,
    tscEnrichResults: tscEnrichResults,
    tscRematchShiftTypes: tscRematchShiftTypes,
    tscIssues: tscIssues,
    tscParticipantWageTotal: tscParticipantWageTotal
  };
}
