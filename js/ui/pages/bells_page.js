/* The school day: every schedule drawn to scale, which weekday follows which,
 * and what the school is called. Nothing is written until Save, and then as
 * one undo step. */
import { gridSizeError } from "../entities/school_grid.js";
import { newBreak, periodsBefore, problemIn, readSchedules, toClock, toMin, usedBy, writeSchedules } from "../entities/bell_schedules.js";
import { classesNoGapsOn } from "../../solver/constraints.js";
import { DAY_FULL } from "./model.js";
import { esc, plural, btn, more } from "./parts.js";
import "../entities/dialog_shell.js";

const LABEL = "Edit the school day";
const uid = p => window.EntityDialog.uid(p);
const lengthOf = it => it.start != null && it.end != null ? it.end - it.start : null;
const clone = v => JSON.parse(JSON.stringify(v));
const yearNow = () => { const y = new Date().getFullYear(); return `${y}/${(y + 1) % 100}`; };
/** A plain name on the page for the names files carry. */
const titleOf = s => s.isDefault && /^(school )?default$/i.test(s.name) ? "Usual day" : s.name || "Unnamed";

function readAbout(S) {
  const s = S.settings || {};
  return { schoolName: S.schoolName || "", year: s.year || yearNow(), days: S.daysPerWeek || s.daysPerWeek || 6,
    noGaps: classesNoGapsOn(S), oneBuilding: !!s.classInOneBuildingPerDay, transfer: s.transferTimePeriods || 0 };
}
/** What is being changed. It stays while other pages are looked at. */
let draft = null, dirty = false, sel = null, problem = "", drag = null;
function start(S) {
  const d = readSchedules(S, uid);
  draft = { ...d, about: readAbout(S), was: JSON.stringify(readAbout(S)) };
  dirty = false; problem = "";
  const at = sel && draft.schedules.find(s => s.id === sel.s);
  sel = at ? { ...sel, i: Math.min(sel.i, line(at).length - 1) } : { s: draft.schedules[0].id, i: 0 };
}
/** The timetable changed: read it again, unless something here is unsaved. */
export function forgetBells() { if (!dirty) draft = null; }
export function resetBells() { draft = null; dirty = false; sel = null; }
export const bellsUnsaved = () => dirty;
// Changes here are kept while other pages are looked at, but not past a reload.
addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

const schedule = () => draft.schedules.find(s => s.id === sel.s) || draft.schedules[0];
/** One day in order. Breaks belong to the usual day. */
function line(s) {
  if (!s.isDefault) return [...s.periods];
  const sorted = [...draft.breaks].sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9)), at = b => periodsBefore(s.periods, b.start);
  return [-1, ...s.periods.keys()].flatMap(i => [...(i < 0 ? [] : [s.periods[i]]), ...sorted.filter(b => at(b) === i + 1)]);
}
const chosen = () => line(schedule())[sel.i];
const choose = it => { sel.i = Math.max(0, line(schedule()).indexOf(it)); };

function shiftAfter(s, it, delta) {
  if (!delta) return;
  const day = line(s);
  for (const x of day.slice(day.indexOf(it) + 1)) { if (x.start != null) x.start += delta; if (x.end != null) x.end += delta; }
}
function setStart(s, it, v) {
  const delta = v != null && it.start != null ? v - it.start : 0;
  shiftAfter(s, it, delta);
  if (delta && it.end != null) it.end += delta;
  it.start = v;
}
function setEnd(s, it, v) { shiftAfter(s, it, v != null && it.end != null ? v - it.end : 0); it.end = v; }
/** Give every period one length; breaks and gaps stay as long as they are. */
function layOut(s, from, each) {
  const day = line(s), gaps = day.map((it, i) => i && it.start != null && day[i - 1].end != null ? Math.max(0, it.start - day[i - 1].end) : 0);
  let t = from;
  day.forEach((it, i) => { const n = it.kind === "p" ? each : lengthOf(it) || 15; it.start = t + gaps[i]; it.end = t = it.start + n; });
}

/* ── Drawing ───────────────────────────────────────────────────────────── */
function scale() {
  const all = draft.schedules.flatMap(line).filter(it => lengthOf(it) > 0);
  if (!all.length) return { from: 480, to: 840 };
  const from = Math.min(...all.map(it => it.start)), to = Math.max(...all.map(it => it.end));
  return drag ? { from: Math.min(from, drag.scale.from), to: Math.max(to, drag.scale.to) } : { from, to };
}
const calm = t => t === t.toUpperCase() && t.length > 3 ? t[0] + t.slice(1).toLowerCase() : t;
const nameOf = it => it.kind === "b" ? calm(it.name || "Break") : it.teaching ? it.label : it.label || "Free";
const called = it => it.kind === "b" ? nameOf(it).toLowerCase() : /^\d+$/.test(it.label) ? `period ${it.label}` : /^\d/.test(it.label) ? `${it.label} period` : it.label;
const say = it => `${called(it)}, ${it.start == null ? "no time yet" : `${toClock(it.start)} to ${toClock(it.end)}, ${plural(lengthOf(it), "minute")}`}${it.kind === "p" && !it.teaching ? ", no lessons" : ""}`;

function block(s, it, i, at) {
  const n = lengthOf(it), big = s === draft.schedules[0], off = it.kind === "b" || !it.teaching;
  const place = n > 0 ? `left:${100 * (it.start - at.from) / (at.to - at.from)}%;width:${100 * n / (at.to - at.from)}%` : `left:${i * 9}%;width:9%`;
  const wide = 1300 * n / (at.to - at.from), text = off && wide < 62 ? `<span class="is-tall">${n} min</span>`
    : off ? `<b>${esc(nameOf(it))}</b><small>${n ? `${n} min` : ""}</small>`
    : `<strong>${esc(nameOf(it))}</strong><b>${it.start == null ? "No time" : toClock(it.start)}</b>${big && n ? `<small>${n} min</small>` : ""}`;
  const bKind = it.kind === "b" ? "break" : !it.teaching ? "free" : "period";
  const alt = it.kind === "p" ? Math.max(0, s.periods.indexOf(it)) % 2 : 0;
  return `<div class="pg-slot ${off ? "is-off" : ""}" data-kind="${bKind}" data-alt="${alt}" style="${place}"><button type="button" data-go="slot" data-s="${esc(s.id)}" data-i="${i}" aria-pressed="${s.id === sel.s && i === sel.i}"><span class="pg-sr">${esc(say(it))}</span>${text.replace(/<(span|b|small|strong)\b/g, '<$1 aria-hidden="true"')}</button>${n > 0 ? `<i data-edge="${i}" data-s="${esc(s.id)}" aria-hidden="true"></i>` : ""}</div>`;
}
function day(s, S, at) {
  const list = line(s), last = list.findLast(it => it.end != null), breaks = list.filter(it => it.kind === "b" || !it.teaching).length;
  const use = usedBy(S, s, draft.weekdays);
  const who = s.isDefault ? "" : [use.days.length && use.days.map(d => DAY_FULL[d]).join(", "), use.classes.length && plural(use.classes.length, "class", "classes")].filter(Boolean).join(" and ");
  const hours = [];
  for (let t = Math.ceil(at.from / 60) * 60; t <= at.to; t += 60) hours.push(t);
  return `<section class="pg-dayline ${s === draft.schedules[0] ? "is-usual" : ""}"><div class="pg-dayline-h"><h2>${esc(titleOf(s))}</h2><p class="pg-mute">${plural(list.length - breaks, "period")}${breaks ? `, ${plural(breaks, "break")}` : ""}${last ? `, ends ${toClock(last.end)}` : ""}.${s.isDefault ? "" : who ? ` Used by ${esc(who)}.` : " Nobody uses it yet."}</p></div>
  <div class="pg-track-scroll"><div class="pg-track-in">${s === draft.schedules[0] ? `<div class="pg-hours" aria-hidden="true">${hours.map(t => `<span style="left:${100 * (t - at.from) / (at.to - at.from)}%">${toClock(t)}</span>`).join("")}</div>` : ""}<div class="pg-track">${list.map((it, i) => block(s, it, i, at)).join("")}</div></div></div></section>`;
}
const days = S => { const at = scale(); return draft.schedules.map(s => day(s, S, at)).join(""); };

const field = (label, input, cls = "") => `<label class="pg-field ${cls}"><span>${label}</span>${input}</label>`;
const time = (key, v) => `<input type="time" data-in="${key}" value="${toClock(v)}">`;
const number = (key, v, min, max, extra = "") => `<input type="number" data-in="${key}" value="${v ?? ""}" min="${min}" max="${max}" ${extra}>`;
const tick = (key, on, label) => `<label class="pg-tick"><input type="checkbox" data-in="${key}"${on ? " checked" : ""}><span>${label}</span></label>`;

function selected(S) {
  const s = schedule(), it = chosen(), lengths = new Set(s.periods.map(lengthOf)), first = line(s).find(x => x.start != null);
  const use = usedBy(S, s, draft.weekdays), busy = use.classes.length || use.days.length || use.others;
  const many = draft.schedules.length > 1;
  return `<section><h2>Selected: ${it ? esc(called(it)) : "nothing"}${many ? `<small>${esc(titleOf(s))}</small>` : ""}</h2>
  ${it ? `<div class="pg-fields is-four">${field("Name", `<input data-in="name" value="${esc(it.kind === "b" ? it.name : it.label)}" maxlength="${it.kind === "b" ? 30 : 12}">`)}${field("Starts", time("start", it.start))}${field("Ends", time("end", it.end))}${field("Minutes", number("minutes", lengthOf(it), 1, 240))}</div>
  <p class="pg-mute">Everything after it moves along.</p>
  ${it.kind === "p" ? `${tick("teaching", it.teaching, "Lessons can be placed here")}${it.teaching ? "" : tick("itemTransfer", it.transfer, "Long enough to change building")}` : `${tick("itemTransfer", it.transfer, "Long enough to change building")}${field("Text on printed timetables", `<input data-in="printtext" value="${esc(it.printtext)}" placeholder="${esc(it.name)}">`)}`}
  <div class="pg-row">${it.kind === "p" && s.isDefault ? btn("Add a break after it", "add-break") : ""}${it.kind === "b" ? btn("Remove break", "drop-break") : ""}${btn("Add a period", "add-period")}${s.periods.length > 1 ? btn("Remove last period", "drop-period") : ""}</div>` : btn("Add a period", "add-period")}
  <h3>${many ? `All of ${esc(titleOf(s))}` : "The whole day"}</h3><div class="pg-fields is-four">${many || !s.isDefault ? field("Schedule name", `<input data-in="schedule" value="${esc(s.name)}" maxlength="40">`) : ""}${field("Day starts", time("from", first?.start))}${field("Every period", number("each", lengths.size === 1 ? [...lengths][0] : null, 1, 240, 'placeholder="Mixed"'))}</div>
  ${s.isDefault ? "" : `<div class="pg-row">${btn("Delete this schedule", "drop-schedule", {}, "").replace(">", busy ? " disabled>" : ">")}${busy ? `<span class="pg-mute">Give its days and classes another schedule first.</span>` : ""}</div>`}</section>`;
}
function about(S) {
  const a = draft.about, years = [...new Set([a.year, ...[1, 0, -1].map(n => { const y = new Date().getFullYear() + n; return `${y}/${(y + 1) % 100}`; })])];
  const terms = (S.terms || []).length, weeks = (S.weeks || S.weeksDefs || []).length;
  const link = (label, id) => `<button type="button" data-go="open" data-id="${id}">${label}</button>`;
  return `<section><h2>About the school</h2><div class="pg-fields is-wide">${field("School name", `<input data-in="schoolName" value="${esc(a.schoolName)}" maxlength="120">`)}${field("School year", `<select data-in="year">${years.map(y => `<option${y === a.year ? " selected" : ""}>${esc(y)}</option>`).join("")}</select>`)}
  <div class="pg-field"><span>Terms and weeks</span><button type="button" class="pg-asinput" data-go="open" data-id="terms">${terms > 1 ? plural(terms, "term") : "One term"}, ${weeks > 1 ? `${plural(weeks, "different week")}` : "every week the same"}</button></div>${field("Days a week", number("days", a.days, 1, 7))}</div>
  ${tick("noGaps", a.noGaps, "Classes have no free period in the middle of a day")}${tick("oneBuilding", a.oneBuilding, "Each class stays in one building all day")}
  <div class="pg-fields is-wide">${field("Free periods needed to change building", number("transfer", a.transfer, 0, 5))}</div>
  <div class="pg-row">${more([link("Weeks", "weeks"), link("Names of the days", "days"), link("Holidays", "holidays"), link("Buildings", "buildings"), link("Own fields", "custom-fields")]).replace(">More<", ">More about the school<")}</div></section>`;
}

export function bellsPage(m) {
  if (!draft) start(m.S);
  const usual = draft.schedules[0];
  const main = `<div class="pg-head"><div><h1 tabindex="-1">The school day</h1><p class="pg-mute">Drawn to scale, so a short break looks short. Drag an edge to change a time.</p></div><div class="pg-row">${dirty ? `<span class="pg-unsaved">Not saved yet</span><button type="button" class="pg-link" data-go="discard">Forget these changes</button>` : ""}${btn("Add a schedule", "add-schedule")}${btn("Save", "save", {}, "is-main").replace(">", dirty ? ">" : " disabled>")}</div></div>
  <p class="pg-wrong" role="status">${esc(problem)}</p><div class="pg-schedules">${days(m.S)}</div>
  <section class="pg-weekdays"><h2>Which day uses which schedule</h2><div>${DAY_FULL.slice(0, draft.about.days).map((d, i) => {
    const has = draft.weekdays[i] || "";
    return `<label class="${has && has !== usual.id ? "is-other" : ""}"><b>${d}</b><select data-in="weekday${i}" data-day="${i}"><option value="">As usual</option>${draft.schedules.filter(s => s !== usual || has === s.id).map(s => `<option value="${esc(s.id)}"${has === s.id ? " selected" : ""}>${esc(titleOf(s))}</option>`).join("")}</select></label>`;
  }).join("")}</div><p class="pg-mute">${draft.schedules.length > 1 ? "On such a day every class follows that schedule. A period it leaves out takes no lessons." : "Add a schedule first, for example a short Saturday. Then give it to a day here."}</p></section>
  <div class="pg-halves">${selected(m.S)}${about(m.S)}</div>`;
  return { main };
}

/* ── What the controls do ──────────────────────────────────────────────── */
const touched = ctx => { dirty = true; problem = ""; ctx.render(); };
export const bellsGo = {
  slot: (d, view, ctx) => { sel = { s: d.s, i: Number(d.i) }; ctx.render(); },
  open: (d, view, ctx) => ctx.fire("app:open-entity", { kind: d.id }),
  discard: (d, view, ctx) => { draft = null; dirty = false; ctx.render(); },
  "add-break": (d, view, ctx) => {
    const s = schedule(), it = chosen(), list = line(s), next = list[list.indexOf(it) + 1];
    const gap = next?.start != null && it.end != null ? next.start - it.end : 0, n = gap > 0 ? gap : 15;
    const b = newBreak(it.end, it.end == null ? null : it.end + n);
    if (gap <= 0) shiftAfter(s, it, n);
    draft.breaks.push(b); choose(b); touched(ctx);
  },
  "drop-break": (d, view, ctx) => {
    const s = schedule(), it = chosen(), at = sel.i;
    shiftAfter(s, it, -(lengthOf(it) || 0));
    draft.breaks.splice(draft.breaks.indexOf(it), 1); sel.i = Math.max(0, at - 1); touched(ctx);
  },
  "add-period": (d, view, ctx) => {
    const s = schedule(), last = line(s).findLast(it => it.end != null), n = s.periods.map(lengthOf).findLast(v => v > 0) || 40;
    const index = Math.max(0, ...s.periods.map(p => p.index)) + 1, from = last ? last.end : 480;
    const p = { kind: "p", src: null, index, label: String(index), start: from, end: from + n, teaching: true, transfer: false };
    s.periods.push(p); choose(p); touched(ctx);
  },
  "drop-period": (d, view, ctx) => { const s = schedule(); s.periods.pop(); sel.i = Math.min(sel.i, line(s).length - 1); touched(ctx); },
  "add-schedule": (d, view, ctx) => {
    let n = 2, name = "Short day";
    while (draft.schedules.some(s => s.name === name)) name = `Short day ${n++}`;
    const from = schedule(), s = { src: null, id: uid("bell"), isDefault: false, name, short: "", periods: clone(from.periods) };
    draft.schedules.push(s); sel = { s: s.id, i: 0 }; touched(ctx);
    ctx.focus('[data-in="schedule"]');
    document.activeElement?.select?.();
  },
  "drop-schedule": (d, view, ctx) => { draft.schedules.splice(draft.schedules.indexOf(schedule()), 1); sel = { s: draft.schedules[0].id, i: 0 }; touched(ctx); },
  save: (d, view, ctx) => {
    if (!dirty) return ctx.render();
    const S = window.APP.school, a = draft.about, wrong = problemIn(draft), usual = draft.schedules.find(s => s.isDefault).periods;
    problem = !a.schoolName.trim() ? "Give the school a name." : wrong ? wrong.text : gridSizeError(S, a.days, usual.length);
    if (problem) { if (wrong?.schedule) sel = { s: wrong.schedule.id, i: 0 }; ctx.render(); ctx.top(); return; }
    const aboutToo = JSON.stringify(a) !== draft.was, saved = draft;
    dirty = false; draft = null;
    window.APP.mutate(LABEL, s => {
      writeSchedules(s, saved, uid);
      if (!aboutToo) return;
      s.schoolName = a.schoolName.trim(); s.daysPerWeek = a.days;
      s.settings = { ...s.settings, year: a.year, daysPerWeek: a.days, classesNoGaps: a.noGaps, classInOneBuildingPerDay: a.oneBuilding, transferTimePeriods: a.transfer };
      // Older versions saved a blank here, which the solver read as "the afternoon starts at period 0".
      if (s.settings.afternoonStartsAt === "") delete s.settings.afternoonStartsAt;
    });
    window.APP.audit?.append?.({ entity: "bells", op: "edit", schedules: saved.schedules.map(s => s.name) });
    window.AutoSave?.save({ autoRestore: true });
    ctx.say("The school day is saved.", "ok");
  },
};

export function bellsInput(el, view, ctx) {
  const key = el.dataset.in, it = key && draft && chosen();
  // Save must be ready for a click that comes straight from this box.
  if (key) root.querySelector('[data-go="save"]').disabled = false;
  if (key === "name" && it) { it[it.kind === "b" ? "name" : "label"] = el.value; }
  else if (key === "printtext") it.printtext = el.value;
  else if (key === "schedule") schedule().name = el.value;
  else if (key === "schoolName") draft.about.schoolName = el.value;
  else return;
  if (!dirty) touched(ctx);
}
export function bellsChange(el, view, ctx) {
  // A time box reports every key. Wait until the person is done with it.
  if (el.type === "time") return;
  apply(el, ctx);
}
function apply(el, ctx) {
  const key = el.dataset.in, s = schedule(), it = chosen(), a = draft.about, n = parseInt(el.value, 10);
  if (el.dataset.day != null) { if (el.value) draft.weekdays[el.dataset.day] = el.value; else delete draft.weekdays[el.dataset.day]; }
  else if (key === "start") setStart(s, it, toMin(el.value));
  else if (key === "end") setEnd(s, it, toMin(el.value));
  else if (key === "minutes") { if (n > 0 && it.start != null) setEnd(s, it, it.start + n); }
  else if (key === "teaching") { it.teaching = el.checked; if (el.checked) it.transfer = false; }
  else if (key === "itemTransfer") it.transfer = el.checked;
  else if (key === "from") { const first = line(s).find(x => x.start != null), v = toMin(el.value); if (v != null) first ? setStart(s, first, v) : layOut(s, v, 40); }
  else if (key === "each") { if (n > 0) layOut(s, line(s).find(x => x.start != null)?.start ?? 480, n); }
  else if (key === "year") a.year = el.value;
  else if (key === "days") { if (n >= 1 && n <= 7) a.days = n; }
  else if (key === "transfer") a.transfer = Math.min(5, Math.max(0, n || 0));
  else if (key === "noGaps" || key === "oneBuilding") a[key] = el.checked;
  else if (!["name", "printtext", "schedule", "schoolName"].includes(key)) return;
  if (it) choose(it);
  touched(ctx);
}

/** Drag the right edge of a block: its end moves, the rest of the day follows. */
let root = null;
export function bellsWire(frame, ctx) {
  root = frame;
  const was = el => ({ start: chosen()?.start, end: chosen()?.end, from: line(schedule()).find(x => x.start != null)?.start })[el.dataset.in];
  const done = e => { const el = e.target; if (ctx.is("bells") && draft && el.type === "time" && toMin(el.value) !== was(el)) apply(el, ctx); };
  root.addEventListener("focusout", done);
  root.addEventListener("keydown", e => { if (e.key === "Enter") done(e); });
  root.addEventListener("pointerdown", e => {
    const edge = e.target.closest?.("[data-edge]");
    if (!edge || e.button) return;
    e.preventDefault();
    const s = draft.schedules.find(x => x.id === edge.dataset.s), it = line(s)[Number(edge.dataset.edge)], at = scale();
    drag = { s, it, end: it.end, x: e.clientX, scale: at, perPx: (at.to - at.from) / edge.closest(".pg-track").offsetWidth };
    sel = { s: s.id, i: Number(edge.dataset.edge) };
    const move = ev => {
      const to = Math.max(it.start + 5, Math.round((drag.end + (ev.clientX - drag.x) * drag.perPx) / 5) * 5);
      if (to === it.end) return;
      setEnd(s, it, to);
      root.querySelector(".pg-schedules").innerHTML = days(window.APP.school);
    };
    const stop = () => { removeEventListener("pointermove", move); const moved = it.end !== drag.end; drag = null; moved ? touched(ctx) : ctx.render(); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop, { once: true });
  });
}

// The grid redraws on entity:changed; undo and redo only say the school changed.
document.addEventListener("app:school-changed", ({ detail }) => {
  if (detail?.label === LABEL) document.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "bells", source: "bell-times" } }));
});
export const BellTimes = window.BellTimes = { open: () => window.ChrxPages.open("bells") };
export const SchoolSettings = window.SchoolSettings = { open: () => window.ChrxPages.open("bells") };
