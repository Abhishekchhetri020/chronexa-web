/* The day: away teachers down the side, periods across. On a phone, a list. */
import { esc, icon, plural } from "../core/kit.js";
import { isDone, isOpen } from "./model.js";
import { block } from "./parts.js";

const has = (s, id) => (s.teacherIds || []).includes(id);
const inRow = (s, id) => s.absentTeacherId === id || ((!s.absentTeacherId || s.status === "CANCELLED") && has(s, id));
/** Lessons changed for a reason other than one of the rows: a class on a trip, a moved period. */
export const loose = d => d.slots.filter(s => !d.away.some(id => inRow(s, id)));

export function summary(d) {
  const need = d.need.length, open = d.open.length;
  const gone = d.slots.filter(s => s.status === "CANCELLED").length;
  let line = !d.away.length ? (d.slots.length ? "Nobody is away" : "") : open ? `${open} of ${need} still ${open === 1 ? "needs" : "need"} someone`
    : need ? (need === 1 ? "The 1 lesson is covered" : `All ${need} covered`) : "No lessons need cover";
  const rooms = d.slots.filter(s => s.roomChange && !s.newRoomId && s.status !== "CANCELLED").length;
  const rest = [rooms ? `${plural(rooms, "lesson")} ${rooms === 1 ? "needs" : "need"} a room` : "", gone ? `${plural(gone, "lesson")} cancelled` : ""].filter(Boolean).join(", ");
  return `<p class="dy-sum${open ? " is-open" : ""}" role="status">${open ? icon("alert", 20) : need ? icon("check", 20) : ""}<span>${esc(line)}</span>${rest ? `<small>${esc(rest)}</small>` : ""}</p>
    ${open ? `<button type="button" class="sb-btn is-main dy-go" data-act="fill" data-k="fill">Fill the rest</button>`
    : d.slots.length || Object.keys(d.plan.actingCT || {}).length ? `<button type="button" class="sb-btn is-main dy-go" data-act="notice" data-k="notice">${icon("notice", 18)}Make the notice</button>` : ""}`;
}

function who(d, id, picked) {
  return `<button type="button" class="dy-name" data-act="teacher" data-id="${esc(id)}" data-k="teacher:${esc(id)}" aria-expanded="${picked}" title="Reason, part of the day, or here after all">
    <b>${esc(d.name(id))}</b><small>${esc(d.plan.absentTypes[id])}<span aria-hidden="true">, </span><span class="dy-part">${esc(d.partText(id).toLowerCase())}</span></small></button>`;
}

function cellHtml(d, id, p, openKey) {
  const mine = d.slots.filter(s => s.period === p && inRow(s, id));
  if (mine.length) return mine.map(s => block(d, s, { open: s.slotKey === openKey })).join("");
  const out = d.slots.find(s => s.movedFrom === p && has(s, id));
  if (out) return `<span class="dy-idle">Moved to period ${out.period}</span>`;
  const c = d.cell(id, p);
  if (c.kind === "lesson") return `<span class="dy-idle is-in"><b>${esc(c.label)}</b>teaches</span>`;
  return c.kind === "away" ? `<span class="dy-none" title="No lesson"><span class="sb-sr">No lesson</span></span>` : `<span class="dy-idle is-in">In school</span>`;
}

export function table(d, state) {
  const openKey = state.open?.type === "slot" ? state.open.key : "";
  const extra = loose(d);
  return `<table class="dy-table" style="--n:${d.periods.length}"><caption class="sb-sr">Lessons of the teachers who are away, period by period</caption>
    <thead><tr><th scope="col" class="dy-corner">Away</th>${d.periods.map(p => `<th scope="col"><b>${p}</b><small>${esc(d.time(null, p))}</small></th>`).join("")}</tr></thead>
    <tbody>${d.away.map(id => {
      const any = d.periods.some(p => d.slots.some(s => s.period === p && inRow(s, id)));
      return `<tr><th scope="row">${who(d, id, state.open?.type === "teacher" && state.open.id === id)}</th>${any
        ? d.periods.map(p => `<td class="${d.absentAt(id, p) ? "" : "is-here"}">${cellHtml(d, id, p, openKey)}</td>`).join("")
        : `<td colspan="${d.periods.length}"><span class="dy-nolessons">No lessons to cover on this day</span></td>`}</tr>`;
    }).join("")}${extra.length ? `<tr class="dy-loose"><th scope="row"><span class="dy-name"><b>Other changes</b><small>Nobody away</small></span></th>${d.periods.map(p =>
      `<td>${extra.filter(s => s.period === p).map(s => block(d, s, { open: s.slotKey === openKey })).join("")}</td>`).join("")}</tr>` : ""}</tbody></table>`;
}

export function list(d, state) {
  const openKey = state.open?.type === "slot" ? state.open.key : "";
  const item = (s, lead) => `<li>${block(d, s, { open: s.slotKey === openKey, long: true, lead: `<span class="dy-for">${esc(lead)}</span>` })}</li>`;
  const forWhom = s => s.absentTeacherId ? `for ${d.name(s.absentTeacherId)}` : s.extra ? "Extra" : s.roomChange && !s.lessonChange ? "Room" : "Changed";
  const byTeacher = state.listBy === "teacher";
  const toggle = `<div class="dy-toggle" role="group" aria-label="List by">${[["period", "By period"], ["teacher", "By teacher"]].map(([v, t]) =>
    `<button type="button" data-act="listby" data-id="${v}" data-k="by:${v}" aria-pressed="${state.listBy === v}">${t}</button>`).join("")}</div>`;
  if (byTeacher) {
    const groups = d.away.map(id => {
      const mine = d.slots.filter(s => inRow(s, id));
      return `<section><h2>${who(d, id, state.open?.type === "teacher" && state.open.id === id)}</h2>${mine.length
        ? `<ul>${mine.map(s => item(s, `Period ${s.period}`)).join("")}</ul>` : `<p class="dy-nolessons">No lessons to cover on this day</p>`}</section>`;
    });
    const extra = loose(d);
    if (extra.length) groups.push(`<section><h2 class="dy-h">Other changes</h2><ul>${extra.map(s => item(s, `Period ${s.period}`)).join("")}</ul></section>`);
    return toggle + groups.join("");
  }
  const names = d.away.map(d.name).join(", ");
  const line = d.away.length ? `<button type="button" class="dy-awayline" data-act="listby" data-id="teacher" data-k="awayline" aria-label="${esc(`Away: ${names}. Open to change a reason or part of the day`)}"><b>Away</b><span>${esc(names)}</span>${icon("right", 18)}</button>` : "";
  return `${toggle}${line}
    ${d.periods.filter(p => d.slots.some(s => s.period === p)).map(p => `<section><h2 class="dy-h">Period ${p} <small>${esc(d.time(null, p))}</small></h2>
    <ul>${d.slots.filter(s => s.period === p).map(s => item(s, forWhom(s))).join("")}</ul></section>`).join("")}`;
}

export function freeRow(d, state) {
  return `<h2 class="dy-h">Free now</h2><div class="dy-freerow" style="--n:${d.periods.length}">${d.periods.map(p => {
    const n = d.free(p).length, open = d.open.filter(s => s.period === p).length;
    const on = state.open?.type === "free" && state.open.period === p;
    return `<button type="button" data-act="free" data-id="${p}" data-k="free:${p}" aria-expanded="${on}" aria-label="${esc(`Period ${p}: ${plural(n, "teacher")} free${open ? `, ${open} still open` : ""}`)}"><small aria-hidden="true">P${p}</small><b aria-hidden="true">${n}</b><span aria-hidden="true">free</span></button>`;
  }).join("")}</div>`;
}

/** Nobody is away: who is free through the day, those with the least to do first. */
export function calm(d, state) {
  const shown = matchMedia("(max-width: 767px)").matches ? 4 : 8; // the day view redraws when this changes
  const loads = new Map();
  const load = id => { if (!loads.has(id)) loads.set(id, d.load(id)); return loads.get(id); };
  return `<div class="dy-calm"><h2>Everyone is in</h2><p>Type the name of anyone who is away. Their lessons get a free teacher at once.</p></div>
    <h2 class="dy-h">Free teachers today <small>Press a period to see everyone</small></h2><div class="dy-calmlist">${d.periods.map(p => {
      const free = d.free(p).sort((a, b) => (load(a.id).today - load(b.id).today) || (load(a.id).week - load(b.id).week));
      return `<button type="button" data-act="free" data-id="${p}" data-k="free:${p}" aria-expanded="${state.open?.type === "free" && state.open.period === p}" aria-label="${esc(`Period ${p}: ${plural(free.length, "teacher")} free`)}">
        <span class="dy-cp">Period ${p}<small>${esc(d.time(null, p))}</small></span><span class="dy-count"><b>${free.length}</b> free</span><span class="dy-names">${esc(free.slice(0, shown).map(t => t.name || t.abbr).join(", "))}${free.length > shown ? ` <span class="dy-more">and ${free.length - shown} more</span>` : ""}</span>${icon("right", 18)}</button>`;
    }).join("")}</div>`;
}
export { isDone, isOpen };
