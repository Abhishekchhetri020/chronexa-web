import {groupBlocks} from "./bulk_ops.js";
import {checkPlacement} from "../../solver/constraints.js";
import {check as checkRelations} from "../../solver/relation_enforcer.js";
import {cardPeriodReader,occurrenceSpan} from "../../solver/card_patterns.js";
import {holidayBlockedCells, lessonSliceIndexes} from "../../solver/time_off.js";
import {classPeriodClosed, periodClockInterval, schedulingView} from "../../solver/weekday_bells.js";
import {scopeByTerms, selectableTerms} from "./term_scope.js";

const dayNames=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const locationName=(day,p)=>dayNames[day]+" P"+p;

function inferTermCount(school) {
  let n = Array.isArray(school.terms) ? school.terms.length : 0;
  for (const d of school.termsDefs || []) {
    const raw = String(d?.bits ?? d?.terms ?? (Array.isArray(d?.vals) ? d.vals.join(",") : ""));
    for (const g of raw.split(",")) n = Math.max(n, g.trim().length);
  }
  return Math.max(1, n);
}

export function scopedMove(school, {mode, a, b, start, end, length, delta, ids, lockPolicy = "block", termId = "all"}) {
  const s=schedulingView(school);
  const lessons=new Map(s.lessons.map(l=>[l.id,l]));
  const blocks=groupBlocks(s.cards.filter(c=>c.day!=null && c.period!=null),lessons);
  const errors=new Set(), warnings=new Set(), moves=[], skippedLocked=[], changed=new Map();
  const days=s.daysPerWeek || 6;
  const bellPeriods=s.bell?.periods || [];
  const teachingPeriods=new Set(bellPeriods.filter(p=>p && p.isTeaching!==false).map(p=>Number(p.index)));
  const max=Math.max(0,...bellPeriods.map(p=>p.index)) || s.periodsPerDay || 8;
  const holidayCells=holidayBlockedCells(s);
  const termCount=inferTermCount(s);
  const activeTermLessonIds = termId && termId !== "all"
    ? scopeByTerms(s, { termFilter: termId }).lessonIds
    : null;
  function cardSlices(card, lesson) {
    const base = lesson || {};
    const effective = (card?.weeks || card?.terms)
      ? {
          ...base,
          ...(card.weeks ? { weeksDefId: undefined, weekMask: undefined, weeks: card.weeks } : {}),
          ...(card.terms ? { termsDefId: undefined, termMask: undefined, terms: card.terms } : {}),
        }
      : base;
    return lessonSliceIndexes(s, effective);
  }
  function intervalsOverlap(ivA, ivB) {
    return ivA && ivB ? (ivA[0] < ivB[1] && ivB[0] < ivA[1]) : false;
  }
  const shift=mode==="shift", swapDay=mode==="days";
  if (!ids.size) errors.add("Select at least one class.");
  if (a<0 || a>=days || (!shift && (b<0 || b>=days))) errors.add("Choose a valid day.");
  if (!shift && a===b && (swapDay || Math.abs(start-end)<length)) errors.add("The two ranges overlap.");
  if (!swapDay && (start<1 || start>max || (!shift && (length<1 || end<1 ||
    end+length-1>max || start+length-1>max)))) errors.add("Choose ranges inside the timetable.");
  function target(d,p) {
    if (shift) return d===a && p>=start ? [d,p+delta] : [d,p];
    if (swapDay) return [d===a?b:d===b?a:d,p];
    if (d===a && p>=start && p<start+length) return [b,end+p-start];
    if (d===b && p>=end && p<end+length) return [a,start+p-end];
    return [d,p];
  }
  for (const block of blocks) {
    const l=block.lesson;
    if (!l?.classIds?.some(id=>ids.has(id))) continue;
    if (activeTermLessonIds && !activeTermLessonIds.has(l.id)) continue;
    const n=Math.max(block.span,occurrenceSpan(l,block.rows[0]));
    const points=Array.from({length:n},(_,i)=>target(block.day,block.start+i));
    if (points.every(([d,p],i)=>d===block.day && p===block.start+i)) continue;
    const [d,p]=points[0];
    const name=[s._idx?.subjectById[l.subjectId]?.name || l.subjectId,...l.classIds.map(id=>s._idx?.classById[id]?.name || id)].join(" · ");
    const label=name+" · "+locationName(block.day,block.start);
    if (block.locked || l.fixedDay!=null || l.fixedPeriod!=null) {
      if (lockPolicy === "skip") {
        skippedLocked.push(label+" (kept in place)");
        continue;
      }
      errors.add(label+" is locked or fixed.");
    }
    if (l.classIds.some(id=>!ids.has(id))) errors.add(label+" is joined. Include every listed class.");
    if (points.some(([day,period],i)=>day!==d || period!==p+i)) errors.add(label+" would split a block. Select the full length.");
    if (p<1 || p+n-1>max) errors.add(label+" would leave the timetable.");
    const destPeriods = Array.from({length:n},(_,i)=>p+i);
    const hasCustomClassBell = (l.classIds || []).some(cid => {
      const cls = s._idx?.classById?.[cid] || s.classes?.find(c => c.id === cid);
      return !!(cls && cls.bellId);
    });
    if (!hasCustomClassBell && teachingPeriods.size && destPeriods.some(per=>!teachingPeriods.has(per))) {
      errors.add(label+" would land on a non-teaching break period.");
    }
    for (const cid of l.classIds || []) {
      if (destPeriods.some(per => classPeriodClosed(s, cid, d, per))) {
        const cname = s._idx?.classById?.[cid]?.name || s.classes?.find(c => c.id === cid)?.name || cid;
        errors.add(label+" would land on a closed or break period for "+cname+".");
      }
    }
    if (holidayCells.size && l) {
      const blockedDay = cardSlices(block.rows[0], l).some(sl =>
        holidayCells.has(`${Math.floor(sl / termCount)}|${sl % termCount}|${d}`));
      if (blockedDay) errors.add(label+" would land on a holiday.");
    }
    const lessonSlices = new Set(cardSlices(block.rows[0], l));
    for (const duty of s.classroomsupervisions||[]) {
      if (duty.day !== d || !l.teacherIds?.includes(duty.teacherId ?? duty.teacherid)) continue;
      if (duty.termsDefId || duty.terms || duty.weeksDefId || duty.weeks) {
        const dutySlices = lessonSliceIndexes(s, {
          termsDefId: duty.termsDefId, terms: duty.terms,
          weeksDefId: duty.weeksDefId, weeks: duty.weeks,
        });
        if (!dutySlices.some(sl => lessonSlices.has(sl))) continue;
      }
      const dutyIv = periodClockInterval(s, null, d, duty.period);
      const hitsDuty = destPeriods.some(per => {
        if (dutyIv && (l.classIds || []).length) {
          const anyTimed = (l.classIds || []).some(cid => periodClockInterval(s, cid, d, per));
          if (anyTimed) return (l.classIds || []).some(cid => intervalsOverlap(periodClockInterval(s, cid, d, per), dutyIv));
        }
        return duty.period === per;
      });
      if (hitsDuty) errors.add(label+" conflicts with supervision.");
    }
    moves.push(label+" → "+locationName(d,p)+(n>1?" × "+n:""));
    for (const c of block.rows) changed.set(c,{...c,day:d,period:p+c.period-block.start});
  }
  for (const r of s.relations||[]) {
    if (r.disabled || r.typ!=="n_18") continue;
    for (const block of blocks) {
      if (!r.lessonids?.includes(block.lessonId) || !changed.has(block.rows[0])) continue;
      for (const id of r.lessonids) {
        const peer=blocks.find(x=>x.lessonId===id && x.day===block.day && x.start===block.start);
        if (!peer || !changed.has(peer.rows[0])) errors.add("A parallel lesson would be left behind. Include its classes and full block.");
      }
    }
  }
  const cards=s.cards.map(c=>changed.get(c)||c);
  // Two periods of one lesson must never share a slot. The placement check
  // skips a lesson's own cards, so a kept (locked) one would go unnoticed.
  const periodsOf=cardPeriodReader(cards), taken=new Map();
  const moved=new Set(changed.values());
  for (const c of cards) {
    if (c.day==null || c.period==null) continue;
    const lesson = lessons.get(c.lessonId);
    const slices = cardSlices(c, lesson);
    for (const p of periodsOf(lesson,c)) {
      for (const sl of slices) {
        const key=[c.lessonId,c.day,p,sl].join("|");
        const other=taken.get(key);
        if (other && other !== c && (moved.has(c) || moved.has(other))) {
          errors.add(locationName(c.day,p)+" · "+
            (s._idx?.subjectById[lesson?.subjectId]?.name || "This lesson")+" already has a card there that stays in place.");
        }
        taken.set(key,c);
      }
    }
  }
  if (!errors.size) {
    const after={...s,cards};
    for (const c of changed.values()) {
      const issues=checkPlacement(after,c.lessonId,c.day,c.period,c.classroomId,c);
      for (const text of issues.hard) errors.add(locationName(c.day,c.period)+" · "+text);
      for (const text of issues.soft) warnings.add(locationName(c.day,c.period)+" · "+text);
      const rel=checkRelations(after,c.lessonId,c.day,c.period,c);
      for (const text of rel.hard) errors.add(locationName(c.day,c.period)+" · "+text);
      for (const text of rel.soft) warnings.add(locationName(c.day,c.period)+" · "+text);
    }
  }
  return {moves,skippedLocked,cards,errors:[...errors],warnings:[...warnings]};
}

export function openScopedMoves() {
  const school=window.APP.school;
  const {el,openSheet,closeSheet}=window.EntityDialog;
  const choice=(name,options)=>el("select",{"aria-label":name},...options.map(([v,t])=>new Option(t,v)));
  const modes=choice("Operation",[["shift","Shift from a period"],["days","Swap days"],["slots","Swap ranges"]]);
  const days=dayNames.slice(0,school.daysPerWeek||6).map((n,i)=>[i,n]);
  const periods=window.Editor.displayPeriods(school).filter(p=>!p.synthetic).map(p=>[p.index,"P"+p.index]);
  const a=choice("First day",days), b=choice("Second day",days);
  b.selectedIndex=Math.min(1,days.length-1);
  const start=choice("Start period",periods),end=choice("Second period",periods);
  const length=choice("Range length",periods.map((_,i)=>[i+1,(i+1)+" periods"]));
  const delta=choice("Direction",[[1,"Later by one period"],[-1,"Earlier by one period"]]);
  const lockPolicy=choice("Locked cards",[["block","Block if any card is locked"],["skip","Keep locked cards in place"]]);
  const terms=selectableTerms(school);
  const termSelect=terms.length
    ? choice("Term scope",[["all","All terms"],...terms.map(t=>[t.id,t.name])])
    : null;
  const search=el("input",{type:"search",placeholder:"Filter classes","aria-label":"Filter classes"});
  const controls=el("div",{class:"cx-tile-actions"},modes,a,start,b,end,length,delta,lockPolicy,termSelect);
  const list=el("div",{class:"cx-move-list"});
  const summary=el("p",{role:"status"});
  const report=el("div",{"aria-live":"polite"});
  const button=(label,onclick)=>el("button",{type:"button",class:"chrx-btn",onclick},label);
  const apply=button("Apply moves",()=>{
    if (window.APP.school!==school || snapshot()!==stamp) return reset("Timetable changed. Preview again.");
    window.APP.mutate("Move lessons by class",s=>{s.cards=plan.cards});
    closeSheet();
    window.dispatchEvent(new CustomEvent("entity:changed",{detail:{entity:"cards"}}));
  });
  apply.classList.add("chrx-btn--primary");
  const ids=new Set();
  let plan,stamp;
  const snapshot=()=>JSON.stringify(school,(key,v)=>key==="_idx"?undefined:v);
  function reset(text=""){
    plan=null;
    apply.disabled=true;
    report.replaceChildren(text);
    summary.textContent=ids.size+" of "+school.classes.length+" selected";
    b.hidden=modes.value==="shift";
    start.hidden=modes.value==="days";
    end.hidden=length.hidden=modes.value!=="slots";
    delta.hidden=modes.value!=="shift";
  }
  function preview(){
    reset();
    stamp=snapshot();
    plan=scopedMove(school,{mode:modes.value,a:+a.value,b:+b.value,start:+start.value,end:+end.value,length:+length.value,delta:+delta.value,ids,lockPolicy:lockPolicy.value,termId:termSelect?termSelect.value:"all"});
    if (!plan.errors.length && plan.moves.length) {
      // Compare whole-school checks as well as the changed destinations.
      const scan=window.VerificationPro.collectViolations;
      const before=scan(school);
      const counts=new Map();
      const key=v=>JSON.stringify([v.severity,v.entity,v.type,v.message]);
      for(const v of before) counts.set(key(v),(counts.get(key(v))||0)+1);
      for(const v of scan({...school,cards:plan.cards})) {
        if(counts.get(key(v))) counts.set(key(v),counts.get(key(v))-1);
        else (v.severity==="hard"?plan.errors:plan.warnings).push(v.entity+" · "+v.message);
      }
    }
    const skippedNote = plan.skippedLocked?.length ? " · "+plan.skippedLocked.length+" locked kept" : "";
    report.replaceChildren(el("strong",null,plan.moves.length+" blocks · "+plan.errors.length+" blockers · "+plan.warnings.length+" warnings"+skippedNote),
      ...plan.errors.map(x=>el("p",null,"Blocked · "+x)),...plan.warnings.map(x=>el("p",null,"Review · "+x)),
      ...(plan.skippedLocked||[]).map(x=>el("p",null,"Kept · "+x)),
      el("ol",null,...plan.moves.map(x=>el("li",null,x))));
    apply.disabled=!plan.moves.length || !!plan.errors.length;
  }
  const matching=()=>school.classes.filter(c=>c.name.toLowerCase().includes(search.value.trim().toLowerCase()));
  function render(){
    list.replaceChildren(...matching().map(c=>{
      const box=el("input",{type:"checkbox",onchange:()=>{if(box.checked) ids.add(c.id);else ids.delete(c.id);reset()}});
      box.checked=ids.has(c.id);
      return el("label",null,box," "+c.name);
    }));
  }
  controls.onchange=()=>reset();
  search.oninput=render;
  render();reset();
  openSheet(el("div",null,controls,el("p",null,"Include the starting period. Choose whether locked/fixed cards block the batch or stay in place. Joined classes and parallel groups must move together."),
    el("div",{class:"cx-tile-actions"},search,button("Select filtered",()=>{matching().forEach(c=>ids.add(c.id));render();reset()}),
    button("Clear all",()=>{ids.clear();render();reset()}),summary),list,
    el("div",{class:"chrx-ent-form__foot"},button("Cancel",closeSheet),button("Preview moves",preview),apply),report),
    {title:"Move lessons by class"});
}
