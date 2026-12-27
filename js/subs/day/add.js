/* "Add to today": the things that are not a teacher being away. A room that
 * cannot be used, a lesson changed for one date, an extra lesson, and a date
 * that runs as another weekday. */
import { tidyName } from "../../ui/editor/card_labels.js";
import { esc, icon, plural, DAYS, addDays, dateToDay, dayOf, longDate } from "../core/kit.js";
import { listRoomOut, recordRoomOut, removeRoomOut, roomCandidates } from "../core/rooms.js";
import { recordDayRun, removeDayRun } from "../../ui/substitution/date_rules.js";

const Sub = () => window.Substitution;
const byName = new Intl.Collator("en", { numeric: true }).compare;
const named = list => [...(list || [])].map(x => ({ id: x.id, name: x.name || x.abbr || "Unnamed" })).sort((a, b) => byName(a.name, b.name));
const option = (value, label, now) => `<option value="${esc(value)}"${String(value) === String(now ?? "") ? " selected" : ""}>${esc(label)}</option>`;
const select = (label, f, now, any, rows, need = false) => `<label class="dy-field">${label}<select class="sb-input" aria-label="${esc(label)}" data-in="f" data-f="${f}" data-k="f:${f}"${need ? " required" : ""}>${any === null ? "" : option("", any, now)}${rows.map(([v, t]) => option(v, t, now)).join("")}</select></label>`;
const text = (label, f, now, hint, type = "text", extra = "") => `<label class="dy-field">${label}<input class="sb-input" aria-label="${esc(label)}" type="${type}" data-in="f" data-f="${f}" data-k="f:${f}" value="${esc(now ?? "")}" placeholder="${esc(hint)}" maxlength="200"${extra}></label>`;
const head = (title, sub) => `<header class="dy-ph"><div><h2 id="dy-panel-title" tabindex="-1" data-k="ptitle">${title}</h2>${sub ? `<p>${sub}</p>` : ""}</div>
  <button type="button" class="dy-x" data-act="close" data-k="close" aria-label="Close">${icon("close", 20)}</button></header>`;
const body = html => `<div class="dy-pb">${html}</div>`;

export const CHOICES = [
  ["away", "Teacher away", "Their lessons get a free teacher."],
  ["room", "Room not usable", "Its lessons move to a free room."],
  ["change", "Change a lesson", "Another teacher, room, subject or period, for this date."],
  ["extra", "Extra lesson", "A lesson the timetable does not have."],
  ["weekday", "This day runs as another weekday", "A Saturday that follows Monday, say."],
];

function menu() {
  return head("Add to today", "") + body(`<ul class="dy-choices">${CHOICES.map(([id, title, why]) =>
    `<li><button type="button" data-act="add" data-id="${id}" data-k="add:${id}"><span><b>${title}</b><small>${why}</small></span>${icon("right", 18)}</button></li>`).join("")}</ul>`);
}

/* ── Rooms ── */
/** The rooms one lesson can move to, or the one it has moved to. */
export function roomRow(d, slot, keep = 3) {
  if (slot.newRoomId) return `<div class="dy-rooms"><p>${icon("check", 16)}<span>Now in <b>${esc(slot.newRoom)}</b></span></p><button type="button" class="sb-link" data-act="unroom" data-id="${esc(slot.slotKey)}" data-k="unroom:${esc(slot.slotKey)}">Choose another room</button></div>`;
  const rooms = roomCandidates(d.school, d.plan, slot).slice(0, keep);
  return rooms.length ? `<div class="dy-rooms"><div class="dy-nums">${rooms.map((r, i) => `<button type="button" class="sb-btn${i ? "" : " is-dark"}" data-act="room" data-id="${esc(r.roomId)}" data-slot-key="${esc(slot.slotKey)}" data-k="room:${esc(slot.slotKey)}:${i}" title="${esc([...r.why, ...r.warnings].join(", "))}">${esc(r.room)}</button>`).join("")}</div>
    ${rooms[0].warnings.length ? `<small>${esc(rooms[0].room)}: ${esc(rooms[0].warnings.join(", "))}</small>` : rooms[0].why.length ? `<small>${esc(rooms[0].room)}: ${esc(rooms[0].why.join(", "))}</small>` : ""}</div>`
    : `<p class="dy-warn">${icon("alert", 14)}<span>No room is free in period ${slot.period}. Move or cancel the lesson.</span></p>`;
}
function roomPanel(ctx, d, state) {
  const f = state.form, S = d.school;
  const out = listRoomOut(S, d.date);
  const periods = d.periods.map(p => [p, `Period ${p}`]);
  const blocks = out.map(r => {
    const mine = d.slots.filter(s => s.roomChange && s.classroomId === r.roomId && s.status !== "CANCELLED");
    const waiting = mine.filter(s => !s.newRoomId).length;
    return `<section class="dy-out" aria-label="${esc(`${r.room} is not usable`)}"><div class="dy-outhead"><p><b>${esc(r.room)}</b><small>${r.periods === "all" ? "All day" : `Period ${esc(String(r.periods).replace("-", " to "))}`}${r.untilDate > d.date ? `, until ${longDate(r.untilDate, true)}` : ""}${r.reason ? `, ${esc(r.reason)}` : ""}</small></p>
      <button type="button" class="sb-btn" data-act="roomback" data-id="${esc(r.id)}" data-k="roomback:${esc(r.id)}">Usable again</button></div>
      ${waiting > 1 ? `<button type="button" class="sb-btn is-main" data-act="roomall" data-id="${esc(r.roomId)}" data-k="roomall:${esc(r.roomId)}">Give all ${waiting} the best room</button>` : ""}
      ${mine.length ? `<ul>${mine.map(s => `<li><b>Period ${s.period}, ${esc(d.brief(s.classIds || [s.classId]))} <span>${esc(tidyName(s.subject))}</span></b>${roomRow(d, s)}</li>`).join("")}</ul>` : `<p class="dy-empty">No lessons were in it at these times.</p>`}</section>`;
  }).join("");
  const form = `<form class="dy-addform" data-form="roomout">${out.length ? "<h3>Another room</h3>" : ""}
    ${select("Room", "roomId", f.roomId, "Choose a room", named(S.classrooms).map(r => [r.id, r.name]), true)}
    <div class="dy-two">${select("From", "from", f.from, "Whole day", periods)}${f.from ? select("To", "to", f.to || f.from, null, periods.filter(([p]) => p >= Number(f.from))) : ""}</div>
    ${text("Why (optional)", "reason", f.reason, "Painting")}
    ${text("Also the days until (optional)", "until", f.until, "", "date", ` min="${addDays(d.date, 1)}"`)}
    <button type="submit" class="sb-btn ${out.length ? "is-dark" : "is-main"}" data-k="roomsave">Mark not usable</button></form>`;
  return head("Room not usable", `${esc(d.title())}`) + body((S.classrooms || []).length ? blocks + form : `<p class="dy-empty">This timetable has no rooms. Add rooms in the timetable and bring it again.</p>`);
}

/* ── A lesson changed for one date ── */
function lessonsOf(d, classId) {
  return [...d.slots, ...Sub().lessonOptions(d.school, d.plan)]
    .filter(s => (s.classIds || []).includes(classId) && s.status !== "CANCELLED")
    .sort((a, b) => a.period - b.period);
}
function changePanel(ctx, d, state) {
  const f = state.form, list = f.classId ? lessonsOf(d, f.classId) : [];
  return head("Change a lesson", `For ${esc(d.title())} only`) + body(`${select("Class", "classId", f.classId, "Choose a class", named(d.school.classes).map(c => [c.id, c.name]))}
    ${f.classId ? list.length ? `<p>Which lesson?</p><ul class="dy-choices">${list.map(s => `<li><button type="button" data-act="slot" data-slot="${esc(s.slotKey)}" data-k="pick:${esc(s.slotKey)}"><span><b>Period ${s.period}, ${esc(tidyName(s.subject))}</b><small>${esc(s.absentTeacherId ? `${d.name(s.absentTeacherId)} is away` : s.teacherIds.map(d.name).join(", "))}</small></span>${icon("right", 18)}</button></li>`).join("")}</ul>` : `<p class="dy-empty">This class has no lessons on this day.</p>` : ""}`);
}
/** The form inside a lesson's own panel. */
export function changeForm(d, state, slot) {
  const f = state.form, now = key => f[key] ?? "";
  const teacherId = now("teacherId") || (slot.teacherIds?.length === 1 ? slot.teacherIds[0] : "");
  const changes = changesOf(slot, f);
  const problem = Object.keys(changes).length ? Sub().lessonChangeProblem(d.school, d.plan, slot, changes) : null;
  return `<form class="dy-ask dy-addform" data-form="change">
    ${select("Teacher", "teacherId", teacherId, slot.teacherIds?.length > 1 ? "As usual" : null, named(d.school.teachers).map(t => [t.id, d.absentAt(t.id, slot.period) ? `${t.name} (away)` : d.cell(t.id, slot.period).kind === "free" ? `${t.name} (free)` : t.name]))}
    ${select("Room", "roomId", f.roomId ?? slot.classroomId, "No room", named(d.school.classrooms).map(r => [r.id, r.name]))}
    ${select("Subject", "subjectId", f.subjectId ?? slot.subjectId, null, named(d.school.subjects).map(s => [s.id, tidyName(s.name)]))}
    ${select("Period", "period", f.period ?? slot.period, null, d.periods.map(p => [p, `Period ${p}`]))}
    ${text("Note (optional)", "note", f.note ?? slot.note, "Bring the lab record")}
    ${problem ? `<p class="dy-warn" role="alert">${icon("alert", 16)}<span>${esc(problem)}</span></p>` : ""}
    <button type="submit" class="sb-btn is-dark" data-k="changesave"${problem ? " disabled" : ""}>Save the change</button></form>`;
}
/** Only what differs from the lesson as it now stands. */
function changesOf(slot, f) {
  const now = { teacherId: slot.teacherIds?.length === 1 ? slot.teacherIds[0] : "", roomId: slot.classroomId || "", subjectId: slot.subjectId || "", period: String(slot.period), note: slot.note || "" };
  const out = {};
  for (const [k, v] of Object.entries(now)) if (f[k] !== undefined && String(f[k]) !== String(v)) out[k] = k === "period" ? Number(f[k]) : f[k];
  return out;
}

/* ── An extra lesson ── */
const extraInput = f => ({ classIds: [f.classId, f.classId2].filter(Boolean), subjectId: f.subjectId, teacherId: f.teacherId, roomId: f.roomId || "", period: Number(f.period), note: f.note || "" });
function extraPanel(ctx, d, state) {
  const f = state.form, S = d.school, classes = named(S.classes).map(c => [c.id, c.name]);
  const free = id => f.period && d.cell(id, Number(f.period)).kind === "free";
  const teachers = named(S.teachers).sort((a, b) => !!free(b.id) - !!free(a.id)).map(t => [t.id, free(t.id) ? `${t.name} (free)` : t.name]);
  const ready = f.classId && f.subjectId && f.teacherId && f.period;
  const problem = ready ? Sub().extraLessonProblem(S, d.plan, extraInput(f)) : null;
  return head("Extra lesson", `${esc(d.title())} only`) + body(`<form class="dy-addform" data-form="extra">
    ${select("Period", "period", f.period, "Choose a period", d.periods.map(p => [p, `Period ${p}`]), true)}
    ${select("Class", "classId", f.classId, "Choose a class", classes, true)}
    ${f.classId ? select("Together with (optional)", "classId2", f.classId2, "No other class", classes.filter(([id]) => id !== f.classId)) : ""}
    ${select("Subject", "subjectId", f.subjectId, "Choose a subject", named(S.subjects).map(s => [s.id, tidyName(s.name)]), true)}
    ${select("Teacher", "teacherId", f.teacherId, "Choose a teacher", teachers, true)}
    ${(S.classrooms || []).length ? select("Room (optional)", "roomId", f.roomId, "No room", named(S.classrooms).map(r => [r.id, r.name])) : ""}
    ${text("Note (optional)", "note", f.note, "Doubt clearing")}
    ${problem ? `<p class="dy-warn" role="alert">${icon("alert", 16)}<span>${esc(problem)}</span></p>` : ""}
    <button type="submit" class="sb-btn is-main" data-k="extrasave"${problem ? " disabled" : ""}>Add the lesson</button></form>`);
}

/* ── Another weekday ── */
export const runsAs = (school, date) => (dayOf(school, date) === dateToDay(date) ? "" : DAYS[dayOf(school, date)]);
export const weekdaysTaught = school => [...new Set((school.cards || []).map(c => Number(c.day)))].filter(n => n >= 0 && n < 7).sort();
function weekdayPanel(ctx) {
  const S = ctx.school, date = ctx.date, own = dateToDay(date), now = dayOf(S, date);
  return head("Runs as another weekday", esc(longDate(date))) + body(`<p>Choose whose timetable the school follows on this date.</p>
    <div class="dy-days" role="group" aria-label="Weekday to follow">${weekdaysTaught(S).map(n => `<button type="button" class="sb-btn" data-act="runas" data-id="${n}" data-k="runas:${n}" aria-pressed="${n === now}">${DAYS[n]}</button>`).join("")}</div>
    ${now !== own ? `<button type="button" class="sb-link" data-act="runas" data-id="${own}" data-k="runas:own">Back to its own day, ${DAYS[own]}</button>` : ""}`);
}

export function panel(ctx, d, state) {
  const what = state.open.what;
  if (what === "weekday") return weekdayPanel(ctx);
  if (!d) return "";
  return what === "room" ? roomPanel(ctx, d, state) : what === "change" ? changePanel(ctx, d, state) : what === "extra" ? extraPanel(ctx, d, state) : menu();
}

/* ── What the buttons and forms do ── */
export function actions(h) {
  const ctx = () => h.ctx(), state = () => h.state();
  const find = (plan, key) => plan.slots.find(s => s.slotKey === key);
  const acts = {
    add: what => {
      if (what === "away") return h.teacherAway();
      h.show({ type: "add", what: what || "" });
    },
    runas: day => {
      const n = Number(day), date = ctx().date, own = dateToDay(date);
      ctx().edit(n === own ? "Back to its own day" : `Run as ${DAYS[n]}`, school => {
        if (n === own) removeDayRun(school, { date }); else recordDayRun(school, { date, day: n });
      });
      h.close();
      h.toast(n === own ? `${DAYS[own]} follows its own timetable.` : `This date now follows ${DAYS[n]}.`, { undo: true });
    },
    room: (roomId, button) => {
      const key = button.dataset.slotKey;
      let name = "";
      ctx().change("Choose a room", plan => { const s = find(plan, key); if (!s) return false; Sub().setRoom(ctx().school, plan, key, roomId); name = s.newRoom; });
      h.toast(`Moved to ${name}.`, { undo: true });
      h.focus("ptitle");
    },
    unroom: key => { ctx().change("Choose another room", plan => { Sub().setRoom(ctx().school, plan, key, null); }); h.focus("ptitle"); },
    roomall: roomId => {
      let done = 0, left = 0;
      ctx().change("Move every lesson", plan => {
        for (const s of plan.slots) if (s.roomChange && s.classroomId === roomId && !s.newRoomId && s.status !== "CANCELLED") {
          const best = roomCandidates(ctx().school, plan, s)[0];
          if (best) { Sub().setRoom(ctx().school, plan, s.slotKey, best.roomId); done++; } else left++;
        }
        return done > 0;
      });
      h.toast(`${plural(done, "lesson")} moved.${left ? ` No room was free for ${left}.` : ""}`, { undo: done > 0, tone: left ? "bad" : "" });
      h.focus("ptitle");
    },
    roomback: id => { ctx().edit("Room usable again", school => { removeRoomOut(school, { id }); }); h.toast("The room is usable again.", { undo: true }); h.focus("ptitle"); },
    takeback: () => {
      const key = state().open.key;
      let extra = false;
      ctx().change("Take it back", plan => {
        const s = find(plan, key);
        if (!s) return false;
        extra = !!s.extra;
        return extra ? Sub().takeBackExtraLesson(plan, key) : Sub().takeBackLessonChange(ctx().school, plan, key);
      });
      if (extra) h.close();
      h.toast(extra ? "The extra lesson is gone." : "The lesson is as the timetable has it.", { undo: true });
    },
  };
  const submit = {
    roomout: () => {
      const f = state().form, date = ctx().date;
      const periods = f.from ? (f.to && f.to !== f.from ? `${f.from}-${f.to}` : String(f.from)) : "all";
      try {
        if (!f.roomId) throw new Error("Choose a room.");
        ctx().edit("Room not usable", school => { recordRoomOut(school, { date, untilDate: f.until || undefined, roomId: f.roomId, periods, reason: f.reason || "" }); });
      } catch (error) { return h.toast(error.message, { tone: "bad" }); }
      state().form = {};
      h.paint();
      h.toast("Marked. Now give its lessons a room.", { undo: true });
      h.focus("ptitle");
    },
    change: () => {
      const key = state().open.key;
      let said = null, now = key;
      ctx().change("Change a lesson", plan => {
        const shown = find(plan, key) || Sub().lessonOptions(ctx().school, plan).find(s => s.slotKey === key);
        if (!shown) return false;
        const done = Sub().changeLesson(ctx().school, plan, find(plan, key) || key, changesOf(shown, state().form));
        if (!done.ok) { said = done.reason; return false; }
        now = done.slot?.slotKey || key;
      });
      if (said) return h.toast(said, { tone: "bad" });
      h.show({ type: "slot", key: now });
      h.toast("Lesson changed.", { undo: true });
    },
    extra: () => {
      const input = extraInput(state().form);
      let said = null, label = "";
      ctx().change("Add an extra lesson", plan => {
        const done = Sub().addExtraLesson(ctx().school, plan, input);
        if (!done.ok) { said = done.reason; return false; }
        label = `${done.slot.classSection}, period ${done.slot.period}`;
      });
      if (said) return h.toast(said, { tone: "bad" });
      h.close();
      h.toast(`Extra lesson added: ${label}.`, { undo: true });
    },
  };
  return { acts, submit };
}
