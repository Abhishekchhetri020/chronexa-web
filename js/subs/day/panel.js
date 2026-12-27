/* The side panel: one lesson, one away teacher, or who is free in a period. */
import { tidyName } from "../../ui/editor/card_labels.js";
import { esc, icon, fam, plural, REASONS, addDays, teacher } from "../core/kit.js";
import { isDone, isOpen } from "./model.js";
import { strip, cap } from "./parts.js";
import { roomRow, changeForm } from "./add.js";
import { ways } from "./ways.js";

const P = () => window.SmartPlanner;

export function slotOf(d, key) {
  return d.slots.find(s => s.slotKey === key) || window.Substitution.lessonOptions(d.school, d.plan).find(s => s.slotKey === key) || null;
}
export function candidates(d, slot) {
  const list = P().rankCandidates(d.school, d.plan, slot, { allowSwap: true, rows: d.rows }).filter(c => c.teacherId !== slot.substituteTeacherId);
  const never = id => !!d.school.coverRules?.teachers?.[id]?.never;
  return list.sort((a, b) => !!a.alreadyInSlot - !!b.alreadyInSlot || never(a.teacherId) - never(b.teacherId));
}
export function reason(d, c, slot) {
  const said = { "on duty": "on duty today", "co-teaches this class": "already in this class", "covered previous period": "had this class last period", "class teacher": "their class teacher" };
  const many = (slot.classIds || []).length > 2;
  const why = (c.why || []).filter(w => w !== "adjacent lesson").map(w => said[w] || (w === `teaches ${slot.subject}` ? `teaches ${tidyName(slot.subject)}` : null) || (many && w === `teaches ${slot.classSection}` ? "teaches these classes" : w));
  if (!why.length) return (c.why || []).length ? "Free next to a lesson" : "Free this period";
  return cap(why.slice(0, 3).join(", "));
}
export function warning(d, c) {
  const out = d.ruleWarnings(c.teacherId);
  for (const w of c.warnings || []) {
    if (/above preferred daily/.test(w)) out.push(`Already has ${plural(c.today, "cover")} today`);
    else if (/consecutive/.test(w)) out.push(`Would be ${c.prospectiveStreak} periods in a row`);
    else if (/early-years/.test(w)) out.push(`Class teacher of ${c.motherClass}, best kept with them`);
    else if (/cannot be asked/.test(w)) out.push("Cannot be asked at this time");
  }
  return [...new Set(out)].join(". ");
}

const head = (title, sub, attrs = "") => `<header class="dy-ph"${attrs}><div><h2 id="dy-panel-title" tabindex="-1" data-k="ptitle">${title}</h2>${sub}</div>
  <button type="button" class="dy-x" data-act="close" data-k="close" aria-label="Close">${icon("close", 20)}</button></header>`;

function person(d, c, slot) {
  const swap = c.alreadyInSlot, warn = warning(d, c);
  return `<li><button type="button" class="dy-cand" data-act="assign" data-id="${esc(c.teacherId)}" data-drag="t:${esc(c.teacherId)}" data-k="cand:${esc(c.teacherId)}">
    <span class="dy-cn"><b>${esc(c.teacher)}</b><span class="dy-do">${swap ? "Swap" : "Choose"}</span></span>
    <span class="dy-why">${esc(swap ? `Now covering ${swap.classSection}. ${reason(d, c, slot)}` : reason(d, c, slot))}</span>
    <span class="dy-load">${esc(d.loadText(c.teacherId))}</span>
    ${warn ? `<span class="dy-warn">${icon("alert", 14)}<span>${esc(warn)}</span></span>` : ""}
    ${strip(d, p => d.cell(c.teacherId, p), slot.period)}</button></li>`;
}

function cannot(d, t, slot) {
  if (d.absentAt(t.id, slot.period)) return "Away";
  const c = d.cell(t.id, slot.period);
  if (c.kind === "lesson") return `Teaching ${c.label}`;
  if (c.kind === "duty") return "Has supervision duty";
  return "Not available this period";
}

/** The candidates or, while a name is typed, everyone who matches it. */
export function people(d, state, slot, match) {
  const cands = candidates(d, slot), q = state.q.trim();
  if (q) {
    const found = match(d.school.teachers || [], q).slice(0, 8), by = new Map(cands.map(c => [c.teacherId, c]));
    return found.length ? `<ul class="dy-cands">${found.map(t => by.has(t.id) ? person(d, by.get(t.id), slot)
      : `<li class="dy-cant"><b>${esc(t.name || t.abbr)}</b><span>${t.id === slot.substituteTeacherId ? "Already chosen" : esc(cannot(d, t, slot))}</span></li>`).join("")}</ul>`
      : `<p class="dy-empty">No teacher matches “${esc(q)}”.</p>`;
  }
  const free = cands.filter(c => !c.alreadyInSlot), busy = cands.filter(c => c.alreadyInSlot);
  const shown = state.all ? free : free.slice(0, 5);
  return `${free.length ? `<ul class="dy-cands">${shown.map(c => person(d, c, slot)).join("")}</ul>` : `<p class="dy-empty">Nobody is free in period ${slot.period}. Move the lesson, join it with another class, or cancel it.</p>`}
    ${free.length > shown.length ? `<button type="button" class="sb-link" data-act="all" data-k="all">Show all ${free.length} free teachers</button>` : ""}
    ${busy.length ? `<h3>Already covering period ${slot.period}</h3><ul class="dy-cands">${busy.map(c => person(d, c, slot)).join("")}</ul>` : ""}`;
}

export const mates = (d, slot) => d.slots.filter(s => s !== slot && s.slotKey !== slot.slotKey && s.period === slot.period && needsMate(s));
/** Somebody free who breaks no rule and can simply be asked. */
const goodChoice = (d, slot) => candidates(d, slot).some(c => !c.alreadyInSlot && !c.cannotAsk && !warning(d, c) && !d.school.coverRules?.teachers?.[c.teacherId]?.never);
const needsMate = s => !!s.absentTeacherId && !["CANCELLED", "SHIFTED"].includes(s.status);

function ask(d, state, slot) {
  if (state.ask === "move") {
    const members = d.slots.filter(s => s.cardId === slot.cardId);
    const all = d.periods.filter(p => p !== slot.period).map(p => [p, (members.length ? members : [slot]).map(x => window.Substitution.shiftConflict(d.school, d.plan, x, p)).find(Boolean)]);
    const free = all.filter(x => !x[1]), no = all.filter(x => x[1]);
    return `<div class="dy-ask"><p>${free.length ? "Move it to period" : "Every other period is taken."}</p><div class="dy-nums">${free.map(([p]) => `<button type="button" class="sb-btn" data-act="move" data-id="${p}" data-k="move:${p}">${p}</button>`).join("")}</div>
      ${no.length ? `<details><summary class="sb-link" data-k="whynot">Why not the others?</summary><ul>${no.map(([p, why]) => `<li><b>${p}</b> ${esc(why.replaceAll(/\bP(\d+)/g, "period $1"))}</li>`).join("")}</ul></details>` : ""}</div>`;
  }
  if (state.ask === "join") {
    const m = mates(d, slot);
    return `<div class="dy-ask"><p>${m.length ? "One teacher takes both. Join it with" : `No other class needs cover in period ${slot.period}.`}</p><div class="dy-nums">${m.map(s => `<button type="button" class="sb-btn" data-act="join" data-id="${esc(s.slotKey)}" data-k="join:${esc(s.slotKey)}">${esc(s.classSection)}, ${esc(s.subject)}</button>`).join("")}</div></div>`;
  }
  if (state.ask === "cancel") return `<form class="dy-ask" data-form="cancel"><label for="dy-why">Why is it cancelled?</label><input class="sb-input" id="dy-why" data-in="why" data-k="why" maxlength="300" required value="${esc(state.why)}" placeholder="School assembly"><button type="submit" class="sb-btn is-dark" data-k="docancel">Cancel the lesson</button></form>`;
  return "";
}

export function lessonPanel(d, state, slot, match) {
  const done = isDone(slot), cancelled = slot.status === "CANCELLED", extra = !slot.absentTeacherId;
  const added = !!slot.extra, changed = !!slot.lessonChange;
  const room = d.school._idx?.classroomById?.[slot.classroomId]?.name;
  const takes = !extra && !cancelled && slot.status !== "SHIFTED";
  const joined = slot.mergedWithKey && d.slots.find(s => s.slotKey === slot.mergedWithKey);
  const keep = d.keepWhy(slot);
  const persists = !extra && (done || cancelled || slot.status === "RESCHEDULE" || slot.movedFrom != null || joined) || slot.movedFrom != null || cancelled;
  const act = (id, label, on) => `<button type="button" class="sb-btn" data-act="${id}" data-k="act:${id}"${on === undefined ? "" : ` aria-expanded="${on}"`}>${label}</button>`;
  return `${head(`${esc(d.brief(slot.classIds || [slot.classId]) || "No class")} <span>${esc(tidyName(slot.subject))}</span>`,
    `<p>Period ${slot.period}${d.time(slot.classId, slot.period) ? `, ${esc(d.time(slot.classId, slot.period))}` : ""}${room ? `, ${esc(room)}` : ""}</p>
     ${(slot.classIds || []).length > 3 ? `<p>${esc(slot.classSection)}</p>` : ""}
     <p class="dy-away">${added ? `Extra lesson, ${esc(slot.teacher)}` : extra ? `${esc((slot.teacherIds || []).map(d.name).join(", "))} teaches it` : `${esc(d.name(slot.absentTeacherId))} is away`}</p>`, ` ${fam(d.school, slot.subjectId)}`)}
  <div class="dy-pb">
    <div class="dy-classday"><h3>${esc(d.classes([slot.classId]))}'s day</h3>${strip(d, p => d.classCell(slot.classId, p), slot.period)}</div>
    ${cancelled ? "" : `<label class="dy-field">Work for the class<input class="sb-input" data-in="work" data-k="work" data-work="${esc(slot.cardId)}" maxlength="300" placeholder="Exercise 4.2, or read chapter 3"></label>`}
    ${done ? `<div class="dy-now">${icon("check", 18)}<p><b>${esc(d.name(slot.substituteTeacherId))}</b><span>${esc(slot.status === "SUPERVISED" ? "Only watches the class" : "Takes this lesson")}${joined ? `, joined with ${esc(joined.classSection)}` : ""}</span></p></div>
      <div class="dy-row">${slot.chain ? act("unchain", "Take back the chain") : `${act("watch", slot.status === "SUPERVISED" ? "Teaches the lesson" : "Only watches the class")}${act("clear", "Take this name off")}`}</div>` : ""}
    ${cancelled ? `<div class="dy-now is-off"><p><b>Cancelled</b><span>${esc(slot.cancellationReason || "No reason given")}</span></p></div><div class="dy-row">${act("uncancel", "Bring the lesson back")}</div>` : ""}
    ${keep ? `<p class="dy-warn">${icon("alert", 16)}<span>Do not give this lesson to just anyone: ${esc(keep)}</span></p>` : ""}
    ${changed && slot.changeText ? `<p class="dy-changed">${esc(slot.changeText)}</p>` : ""}
    ${slot.roomChange && !cancelled ? `<div class="dy-roombox"><h3>${esc(slot.roomReason || "Its room is not usable")}</h3>${roomRow(d, slot, 4)}</div>` : ""}
    ${takes ? `<div class="dy-find"><label class="sb-sr" for="dy-q">Find any teacher</label>${icon("search", 18)}<input class="sb-input" id="dy-q" type="search" data-in="q" data-k="q" placeholder="Find any teacher by name" autocomplete="off" value="${esc(state.q)}"></div>
      <h3>${done ? "Change to" : "Best free teachers"}</h3><div id="dy-people">${people(d, state, slot, match)}</div>
      ${!done && !extra && !state.q.trim() && !goodChoice(d, slot) ? ways(d, slot) : ""}` : ""}
    ${added ? `<div class="dy-row">${act("takeback", "Take it back")}</div>` : ""}
    ${cancelled || added ? "" : `<h3>Change the lesson</h3><div class="dy-row">${extra ? act("ask-change", "Teacher, room or subject", state.ask === "change") : ""}${changed ? act("takeback", "Take it back") : ""}${act("ask-move", "Move to another period", state.ask === "move")}
      ${slot.status === "SHIFTED" || extra ? "" : joined ? act("split", "Separate the two classes") : act("ask-join", "Join with another class", state.ask === "join")}${act("ask-cancel", "Cancel the lesson", state.ask === "cancel")}</div>${state.ask === "change" && extra ? changeForm(d, state, slot) : ask(d, state, slot)}`}
    ${persists ? `<label class="dy-notebox">Note for the teacher<textarea class="sb-input" rows="2" data-in="note" data-k="note" data-note="${esc(slot.slotKey)}" maxlength="500" placeholder="Page 42, exercise 3"></textarea></label>` : ""}
  </div>`;
}

export function teacherPanel(d, state, id) {
  const range = /^(\d+)\s*-\s*(\d+)$/.exec(d.plan.absentPeriods[id] || "");
  const first = d.periods[0], last = d.periods.at(-1);
  const [a, b] = range ? [Number(range[1]), Number(range[2])] : [first, last];
  const mode = state.part || (!range ? "all" : a === first ? "late" : b === last ? "early" : "some");
  const opts = (list, now) => list.map(p => `<option value="${p}"${p === now ? " selected" : ""}>Period ${p}</option>`).join("");
  const type = d.plan.absentTypes[id];
  const gone = d.slots.filter(s => s.absentTeacherId === id);
  return `${head(esc(d.name(id)), `<p>Away, ${plural(gone.length, "lesson")} on this day</p>`)}
  <div class="dy-pb">
    <div class="dy-day"><h3>Their day</h3>${strip(d, p => d.absentAt(id, p) ? { kind: "away", label: d.classes([...new Set(gone.filter(s => s.period === p).map(s => s.classId))]) } : d.cell(id, p))}</div>
    <label class="dy-field">Reason<select class="sb-input" data-in="type" data-k="type">${[...new Set([...REASONS, type])].map(r => `<option${r === type ? " selected" : ""}>${esc(r)}</option>`).join("")}</select></label>
    <fieldset class="dy-parts"><legend>How much of the day</legend>${[["all", "Whole day"], ["late", "Comes late"], ["early", "Leaves early"], ["some", "Chosen periods"]].map(([v, t]) =>
      `<button type="button" data-act="part" data-id="${v}" data-k="part:${v}" aria-pressed="${mode === v}">${t}</button>`).join("")}</fieldset>
    ${mode === "late" ? `<label class="dy-field">Comes in after<select class="sb-input" data-in="late" data-k="late">${opts(d.periods.slice(0, -1), range && a === first ? b : d.periods[0])}</select></label>` : ""}
    ${mode === "early" ? `<label class="dy-field">Gone from<select class="sb-input" data-in="early" data-k="early">${opts(d.periods.slice(1), range && b === last ? a : d.periods[Math.ceil(d.periods.length / 2)])}</select></label>` : ""}
    ${mode === "some" ? `<div class="dy-two"><label class="dy-field">Away from<select class="sb-input" data-in="from" data-k="from">${opts(d.periods, a)}</select></label><label class="dy-field">to<select class="sb-input" data-in="to" data-k="to">${opts(d.periods, b)}</select></label></div>` : ""}
    <form class="dy-until" data-form="until"><label class="dy-field">Away until<input class="sb-input" type="date" data-in="until" data-k="until" min="${addDays(d.date, 1)}" value="${esc(state.until)}" required></label><button type="submit" class="sb-btn" data-k="plan">Plan every day</button></form>
    <button type="button" class="sb-btn is-bad" data-act="back" data-id="${esc(id)}" data-k="back">Is here after all</button>
  </div>`;
}

export function freePanel(d, state, period) {
  const free = d.free(period).map(t => ({ t, l: d.load(t.id) })).sort((x, y) => (x.l.today + x.l.covers) - (y.l.today + y.l.covers) || x.l.week - y.l.week);
  const open = d.open.filter(s => s.period === period);
  return `${head(`Free in period ${period}`, `<p>${plural(free.length, "teacher")}${open.length ? `, ${plural(open.length, "lesson")} still open. Drag a name onto it, or press Give.` : ""}</p>`)}
  <div class="dy-pb">${free.length ? `<ul class="dy-cands">${free.map(({ t }) => `<li><div class="dy-cand is-free" data-drag="t:${esc(t.id)}">
      <span class="dy-cn"><b>${esc(t.name || t.abbr)}</b></span><span class="dy-load">${esc(d.loadText(t.id))}</span>
      ${d.ruleWarnings(t.id).map(w => `<span class="dy-warn">${icon("alert", 14)}<span>${esc(w)}</span></span>`).join("")}
      ${strip(d, p => d.cell(t.id, p), period)}
      ${open.length ? `<span class="dy-row">${open.map(s => `<button type="button" class="sb-btn" data-act="give" data-id="${esc(t.id)}" data-slot-key="${esc(s.slotKey)}" data-k="give:${esc(t.id)}:${esc(s.slotKey)}">Give ${esc(s.classSection)}</button>`).join("")}</span>` : ""}</div></li>`).join("")}</ul>`
    : `<p class="dy-empty">Nobody is free in this period.</p>`}</div>`;
}
export { isOpen };
