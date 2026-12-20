import {weekdayBell} from "../../solver/weekday_bells.js";

function time(clock, minutes) {
  const parts=/^(\d\d?):(\d\d)/.exec(clock);
  return parts ? Number(parts[1])*60+Number(parts[2]) : Number.isFinite(minutes) ? minutes : NaN;
}

export function teachingLengths(school, classIds) {
  const schedules=new Map((school.bells||[]).map(b=>[b.id,b]));
  const base=school.bell?.periods ? school.bell : schedules.get(school.bell) || school.bells?.[0];
  const profiles=(school.classes||[]).filter(c=>classIds.has(c.id)).map(c=>schedules.get(c.bellId)||base);
  if(!profiles.length) profiles.push(base);
  const lengths=new Set();
  for(let day=0;day<(school.daysPerWeek || 5);day++){
    const override=weekdayBell(school,day);
    for(const profile of new Set(profiles)) {
      for(const [i,row] of (profile?.periods||[]).entries()){
        if(row.isTeaching===false) continue;
        const slot=override ? override.periods.find((p,j)=>Number(p.index??j+1)===Number(row.index??i+1)) : row;
        if(!slot || slot.isTeaching===false) continue;
        const duration=time(slot.endtime,slot.endMin)-time(slot.starttime,slot.startMin);
        if(duration>0) lengths.add(duration);
      }
    }
  }
  return [...lengths].sort((a,b)=>a-b);
}

// A planning aid only. Never convert without an explicit reference length,
// or round a fractional requirement to a larger/smaller weekly load.
export function weeklyMinutes(school,classSet,count) {
  const box=document.createElement("details");
  box.style.cssText="flex:1 1 100%;font-size:12px";
  box.innerHTML=`<summary style="cursor:pointer">Calculate from weekly minutes</summary>
    <p></p>
    <label>Minutes per week <input type="number" min="1" style="width:84px"></label>
    <label>Minutes per period <input type="number" min="1" style="width:72px"></label>
    <output aria-live="polite" style="display:block;margin:6px 0"></output>
    <button type="button" class="chrx-btn">Use period count</button>`;
  const [total,base]=box.querySelectorAll("input");
  const apply=box.querySelector("button");
  function update(){
    const n=total.valueAsNumber/base.valueAsNumber;
    apply.disabled=!(total.validity.valid && base.validity.valid && Number.isInteger(n) && n>=1 && n<=Number(count.max));
    box.querySelector("output").textContent= !Number.isFinite(n) ? "Enter both values to preview." :
      apply.disabled ? "Choose values that give 1–"+count.max+" whole periods. No rounding is applied." :
      n+" periods per week at "+base.value+" minutes each. Review the card pattern before saving.";
  }
  function refresh(){
    const lengths=teachingLengths(school,classSet);
    base.value=lengths.length===1?String(lengths[0]):"";
    box.querySelector("p").textContent=(lengths.length?"Known teaching lengths · "+lengths.join(", ")+" min. ":"No timed periods found. ")+
      "The timetable stores periods. Actual minutes depend on placement.";
    update();
  }
  box.oninput=update;
  apply.onclick=()=>{
    count.value=String(total.valueAsNumber/base.valueAsNumber);
    count.dispatchEvent(new Event("input",{bubbles:true}));
    count.focus();
  };
  refresh();
  return {box,refresh};
}
