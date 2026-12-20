import { weekdayBell } from "./weekday_bells.js";

function minutes(text, n) {
  const match = /^(\d{1,2}):(\d\d)/.exec(text);
  return match ? Number(match[1])*60 + Number(match[2]) : Number.isFinite(n) ? n : null;
}
export function clockText(m) {
  return String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
}

// Atomic intervals between bell boundaries. A common key means two resources
// are occupied simultaneously. Endpoints only touching never share a key.
// Weekday times override class times. Breaks and missing teaching periods
// remain independent domain exclusions in each engine.
export function resourceClock(school) {
  if (!school.classes?.some(c=>c.bellId) || !school.bells?.length) return null;
  const bells = new Map(school.bells.map(b=>[b.id,b]));
  const base = school.bell?.periods ? school.bell : bells.get(school.bell) || school.bells[0];
  const profiles = new Map(school.classes.map(c=>[c.id,bells.get(c.bellId)||base]));
  const used = new Set([base,...profiles.values()]);
  if (used.size===1) return null;
  const days = new Map();
  const find = (b,p)=>b?.periods?.find((r,i)=>Number(r.index ?? i+1)===p);
  function forDay(day) {
    if (days.has(day)) return days.get(day);
    const override = weekdayBell(school,day);
    const bounds = new Set(), data = new Map(), known = new Map();
    for (const b of used) {
      const rows = new Map();
      data.set(b,rows);
      for (const [i,row] of (b.periods||[]).entries()) {
        const p=Number(row.index ?? i+1);
        const alt=find(override,p);
        const start=minutes(alt?.starttime,alt?.startMin) ?? minutes(row.starttime,row.startMin);
        const end=minutes(alt?.endtime,alt?.endMin) ?? minutes(row.endtime,row.endMin);
        if (start==null || end==null || start>=end) continue;
        bounds.add(start); bounds.add(end);
        rows.set(p,{start,end,label:(override?.name || b.name || "School")+" P"+p+" "+clockText(start)+"–"+clockText(end)});
      }
    }
    const cuts=[...bounds].sort((a,b)=>a-b);
    for (const rows of data.values()) for (const [p,row] of rows) {
      row.keys=cuts.filter(t=>t>=row.start && t<row.end);
      if (!known.has(p)) known.set(p,new Set());
      for (const t of row.keys) known.get(p).add(t);
    }
    const result={data,known};
    days.set(day,result);
    return result;
  }
  function read(ids,day,p) {
    const {data,known}=forDay(day);
    const keys=new Set(), labels=new Set();
    for (const id of ids?.length ? ids : [null]) {
      const row=data.get(profiles.get(id)||base)?.get(p);
      // Old files sometimes have only the period number. Conservatively
      // reserve the known intervals for that number across profiles.
      for (const key of row?.keys || known.get(p) || [-p]) keys.add(key);
      labels.add(row?.label || "P"+p+" (time unavailable)");
    }
    return {keys:[...keys],label:[...labels].join(" / ")};
  }
  return read;
}

export function resourceSlots(clock,ids,covered) {
  if (!clock) return covered;
  const keys = new Set();
  for (const [day,p] of covered) for (const t of clock(ids,day,p).keys) keys.add(t);
  return Array.from(keys,t=>[covered[0][0],t]);
}

export function clockTable(school, lessons, days, ppd) {
  const clock=resourceClock(school);
  if (!clock) return null;
  const tables=new Map();
  return lessons.map(l=>{
    const key=JSON.stringify(l.classIds);
    if (!tables.has(key)) tables.set(key,Array.from({length:days*ppd},(_,s)=>
      clock(l.classIds,Math.floor(s/ppd),1+s%ppd).keys));
    return tables.get(key);
  });
}
