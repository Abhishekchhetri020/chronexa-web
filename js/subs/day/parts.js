/* Pieces used by the board, the list and the side panel. */
import { tidyName } from "../../ui/editor/card_labels.js";
import { esc, fam, icon } from "../core/kit.js";
import { isDone } from "./model.js";

export const cap = t => String(t || "").replace(/^./, c => c.toUpperCase());

/** One lesson as a block. `long` is the wide form for the phone list. */
export function block(d, s, { open = false, long = false, lead = "" } = {}) {
  const joined = s.mergedWithKey && d.slots.find(x => x.slotKey === s.mergedWithKey);
  const done = isDone(s), extra = !s.absentTeacherId && s.status === "PENDING";
  const noRoom = s.roomChange && !s.newRoomId && s.status !== "CANCELLED";
  const state = s.status === "CANCELLED" ? "cancel" : s.status === "SHIFTED" ? "moved" : s.status === "RESCHEDULE" ? "later"
    : done ? (s.status === "SUPERVISED" ? "watch" : "done") : extra ? (noRoom ? "room" : "moved") : "open";
  const taker = done ? d.name(s.substituteTeacherId) : "";
  const asUsual = s.extra ? s.teacher : s.newRoomId ? s.newRoom : s.changed?.teacherId ? d.name(s.changed.teacherId) : s.changed?.roomId ? d.school._idx?.classroomById?.[s.changed.roomId]?.name || "New room" : s.lessonChange ? "Changed" : "As usual";
  const who = state === "cancel" ? "Cancelled" : state === "room" ? "Needs a room" : state === "moved" ? (s.movedFrom != null ? `Moved from period ${s.movedFrom}` : asUsual)
    : state === "later" ? "Move it instead" : done ? taker : "Needs someone";
  const notes = [
    state === "watch" ? "Only watches" : "",
    joined ? `Joined with ${joined.classSection}` : "",
    done && s.movedFrom != null ? `From period ${s.movedFrom}` : "",
    state === "open" && s.movedFrom != null ? `From period ${s.movedFrom}` : "",
    s.extra ? "Extra lesson" : "",
    s.roomChange && state !== "room" && state !== "cancel" ? (s.newRoomId ? (extra ? "New room" : `Room ${s.newRoom}`) : "Needs a room") : "",
  ].filter(Boolean);
  const work = s.status === "CANCELLED" ? "" : s.classWork || "";
  const label = `${s.classSection}, ${s.subject}, period ${s.period}. ${done ? `${taker} takes it` : who}${notes.length ? `. ${notes.join(". ")}` : ""}${work ? `. Class work: ${work}` : ""}`;
  return `<button type="button" class="dy-block is-${state}${long ? " is-long" : ""}${open ? " is-picked" : ""}" ${fam(d.school, s.subjectId)} data-act="slot" data-slot="${esc(s.slotKey)}" data-period="${s.period}" data-k="slot:${esc(s.slotKey)}" aria-label="${esc(label)}" title="${esc(label)}" aria-expanded="${open}">${lead}
    <span class="dy-what"><b>${esc(d.brief(s.classIds || [s.classId]) || "No class")}</b><span>${esc(long ? tidyName(s.subject) : d.short(s.subjectId) || s.subject)}</span></span>
    <span class="dy-who"${done ? ` data-drag="s:${esc(s.slotKey)}"` : ""}>${joined ? icon("join", 14) : s.movedFrom != null ? icon("move", 14) : ""}<span>${esc(who)}</span></span>
    ${notes.length ? `<span class="dy-note">${esc(notes.join(", "))}</span>` : ""}${work ? `<span class="dy-work">${esc(work)}</span>` : ""}</button>`;
}

const SAY = { lesson: "teaches", cover: "covers", duty: "duty in", off: "not available in", away: "away in", free: "free in", cancel: "cancelled in" };
/** A whole day in one row: a cell per period. */
export function strip(d, cellOf, now) {
  const cells = d.periods.map(p => ({ p, ...cellOf(p) }));
  const by = {};
  for (const c of cells) (by[c.kind] ||= []).push(c.p);
  const said = Object.entries(by).map(([k, ps]) => `${SAY[k]} ${ps.join(", ")}`).join("; ");
  // Cells carry short forms; the full subject names are still read out and shown on hover.
  const full = cells.filter(c => c.full).map(c => `Period ${c.p} is ${c.full}`).join(". ");
  return `<span class="dy-strip" style="--n:${cells.length}"><span class="sb-sr">Periods: ${esc(said)}.${full ? ` ${esc(full)}.` : ""}</span>${cells.map(c =>
    `<span aria-hidden="true" class="is-${c.kind}${c.p === now ? " is-now" : ""}" title="${esc(`Period ${c.p}: ${c.full || c.label || (c.kind === "free" ? "free" : c.kind)}`)}"><i>${c.p}</i><em>${esc(c.label)}</em></span>`).join("")}</span>`;
}
