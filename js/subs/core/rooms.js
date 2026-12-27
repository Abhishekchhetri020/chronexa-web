/* Rooms out of use: the record, and which other rooms are free for a lesson.
 *
 *   school.roomOut = [{ id, date, untilDate, roomId, periods, reason }]
 *
 * A record keeps one room out of use from `date` to `untilDate` (inclusive;
 * the same as `date` when absent) during `periods` ("all", "3-5" or a number).
 * The room in use on a date comes from the timetable, never changed here. */
import { effectiveDayRows, timetableCardId } from "../../ui/substitution/planner_model.js";

const isYmd = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** The period range a record names: null for all periods, else [first, last]. */
export function periodRangeOf(value) {
  if (value == null || value === "" || value === "all") return null;
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(String(value).trim());
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a <= b ? [a, b] : [b, a];
  }
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? [n, n] : null;
}

function validPeriods(value) {
  if (value == null || value === "" || value === "all") return "all";
  const text = String(value).trim();
  if (/^\d+$/.test(text) && Number(text) > 0) return text;
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(text);
  if (m && Number(m[1]) > 0 && Number(m[2]) > 0 && Number(m[1]) <= Number(m[2])) return `${m[1]}-${m[2]}`;
  return null;
}

const roomName = (school, roomId) => {
  const room = (school?.classrooms || []).find((r) => r && r.id === roomId);
  return room?.name || room?.short || roomId || "";
};

const normalised = (school, rec) => {
  if (!rec || typeof rec !== "object" || !isYmd(rec.date) ||
      typeof rec.roomId !== "string" || !rec.roomId) return null;
  const untilDate = isYmd(rec.untilDate) && rec.untilDate >= rec.date ? rec.untilDate : rec.date;
  const periods = validPeriods(rec.periods) ?? "all";
  return {
    id: String(rec.id || `roomout_${rec.date}_${rec.roomId}`),
    date: rec.date,
    untilDate,
    roomId: rec.roomId,
    room: roomName(school, rec.roomId),
    periods,
    reason: String(rec.reason || "").trim(),
  };
};

/** The first record that keeps this room out of use at this date and period, or null. */
export function roomOutAt(school, date, period, roomId) {
  if (!school || !isYmd(date) || !roomId) return null;
  const list = Array.isArray(school.roomOut) ? school.roomOut : [];
  for (const raw of list) {
    const rec = normalised(school, raw);
    if (!rec || rec.roomId !== roomId) continue;
    if (date < rec.date || date > rec.untilDate) continue;
    const range = periodRangeOf(rec.periods);
    if (range && !(Number(period) >= range[0] && Number(period) <= range[1])) continue;
    return rec;
  }
  return null;
}

/**
 * listRoomOut(school, date?) → records with the room name filled in, oldest first.
 * With a date only the records in use on that date are returned.
 */
export function listRoomOut(school, date) {
  const list = (Array.isArray(school?.roomOut) ? school.roomOut : [])
    .map((rec) => normalised(school, rec))
    .filter(Boolean)
    .filter((rec) => !isYmd(date) || (date >= rec.date && date <= rec.untilDate));
  return list.sort((a, b) => a.date.localeCompare(b.date) ||
    String(a.room).localeCompare(String(b.room)) || a.roomId.localeCompare(b.roomId));
}

/**
 * recordRoomOut(school, { date, untilDate?, roomId, periods?, reason? }) → the record.
 * The same room and start date is replaced. Throws a plain sentence for bad input.
 */
export function recordRoomOut(school, input = {}) {
  if (!school || typeof school !== "object") throw new Error("There is no school to change.");
  const { date, untilDate, roomId, periods, reason } = input;
  if (!isYmd(date)) throw new Error("Choose a valid date.");
  if (typeof roomId !== "string" || !roomId) throw new Error("Choose a room.");
  if (untilDate != null && untilDate !== "" && (!isYmd(untilDate) || untilDate < date)) {
    throw new Error("The last date is before the first.");
  }
  const keptPeriods = validPeriods(periods);
  if (keptPeriods == null) throw new Error("Choose periods such as 3 to 5.");

  const list = Array.isArray(school.roomOut) ? school.roomOut.slice() : [];
  const at = list.findIndex((rec) => rec && rec.date === date && rec.roomId === roomId && validPeriods(rec.periods) === keptPeriods);
  const record = {
    id: (at >= 0 && list[at].id) || `roomout_${date}_${roomId}${keptPeriods === "all" ? "" : `_${keptPeriods.replace(/\s+/g, "")}`}`,
    date,
    untilDate: isYmd(untilDate) && untilDate >= date ? untilDate : date,
    roomId,
    periods: keptPeriods,
    reason: String(reason ?? "").trim(),
  };
  if (at >= 0) list[at] = record; else list.push(record);
  school.roomOut = list;
  return normalised(school, record);
}

/**
 * removeRoomOut(school, { id?, date?, roomId? }) → how many records were removed.
 * Give an id, or a date and a room, or just a date to clear that day.
 */
export function removeRoomOut(school, { id, date, roomId } = {}) {
  if (!school || typeof school !== "object") return 0;
  const all = Array.isArray(school.roomOut) ? school.roomOut : [];
  const hit = (rec) => {
    if (!rec || typeof rec !== "object") return false;
    if (id != null) return rec.id === id;
    if (!isYmd(date)) return false;
    return rec.date === date && (roomId == null || rec.roomId === roomId);
  };
  const rest = all.filter((rec) => !hit(rec));
  school.roomOut = rest;
  return all.length - rest.length;
}

/* ── Which rooms can a lesson move to ─────────────────────────────────────── */

const lessonOfSlot = (school, slot) => {
  const lessons = school.lessons || [];
  const byId = lessons.find((l) => l && l.id === slot.lessonId);
  if (byId) return byId;
  const card = (school.cards || []).find((c) => c && timetableCardId(c) === slot.cardId);
  const lessonId = card && String(card.lessonId || "").replace(/#\d+$/, "");
  return lessons.find((l) => l && l.id === lessonId) || null;
};

function studentCountOf(school, slot) {
  const ids = slot.classIds?.length ? slot.classIds : [slot.classId].filter(Boolean);
  let total = 0, known = 0;
  for (const classId of ids) {
    const cls = (school.classes || []).find((c) => c && c.id === classId);
    const n = Number(cls?.studentCount);
    if (Number.isFinite(n) && n >= 0) { total += n; known++; }
  }
  if (known) return total;
  const lesson = lessonOfSlot(school, slot);
  const n = Number(lesson?.studentCount);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A room allowed for this subject: the lesson's own allowed rooms and kind, and optional subject room rules. */
function allowedFor(school, slot, room) {
  const lesson = lessonOfSlot(school, slot);
  const requiredIds = lesson?.requiredRoomIds;
  if (Array.isArray(requiredIds) && requiredIds.length && !requiredIds.includes(room.id)) return false;
  const neededType = lesson?.requiredRoomType;
  if (neededType && room.roomType && room.roomType !== neededType) return false;
  const subject = (school.subjects || []).find((s) => s && s.id === slot.subjectId);
  if (subject?.roomType && room.roomType && room.roomType !== subject.roomType) return false;
  if (Array.isArray(subject?.roomIds) && subject.roomIds.length && !subject.roomIds.includes(room.id)) return false;
  return true;
}

/**
 * roomCandidates(school, plan, slot) → rooms that are free in the slot's period,
 * best first: [{ roomId, room, score, why, warnings }].
 *
 * Only free rooms are returned: not used by another lesson that period and not
 * out of use. Points, in order: big enough +40, allowed for this subject +30,
 * same kind of room +20, in the same building +10. Reasons and warnings are
 * short plain sentences. Choosing one never touches who teaches.
 */
export function roomCandidates(school, plan, slot) {
  if (!school || !plan || !slot) return [];
  const period = Number(slot.period);
  const day = plan.day;
  const rooms = Array.isArray(school.classrooms) ? school.classrooms : [];
  const originalId = slot.classroomId;
  const original = rooms.find((r) => r && r.id === originalId) || null;

  const occupied = new Set();
  for (const row of effectiveDayRows(school, plan)) {
    if (row.card.day !== day || Number(row.card.period) !== period) continue;
    const cardId = row.card.cardId || timetableCardId(row.card);
    if (slot.cardId && cardId === slot.cardId) continue;   // this lesson leaves its own room
    if (row.card.classroomId) occupied.add(row.card.classroomId);
  }

  const size = studentCountOf(school, slot);
  const out = [];
  for (const room of rooms) {
    if (!room || typeof room.id !== "string" || !room.id) continue;
    if (room.id === originalId) continue;
    if (occupied.has(room.id)) continue;
    if (roomOutAt(school, plan.date, period, room.id)) continue;

    const why = [];
    const warnings = [];
    let score = 0;

    const capacity = Number(room.capacity);
    if (size != null && Number.isFinite(capacity) && capacity >= 0) {
      if (capacity >= size) { score += 40; why.push(`seats ${size} students`); }
      else warnings.push(`only seats ${capacity} of ${size}`);
    }
    if (allowedFor(school, slot, room)) {
      score += 30;
      why.push("allowed for this subject");
    } else {
      warnings.push("not one of the rooms allowed for this subject");
    }
    if (room.roomType && original?.roomType) {
      if (room.roomType === original.roomType) { score += 20; why.push("same kind of room"); }
      else warnings.push("a different kind of room");
    }
    if (room.buildingId && original?.buildingId) {
      if (room.buildingId === original.buildingId) { score += 10; why.push("in the same building"); }
      else warnings.push("in another building");
    }
    out.push({ roomId: room.id, room: room.name || room.short || room.id, score, why, warnings });
  }
  return out.sort((a, b) => b.score - a.score ||
    String(a.room).localeCompare(String(b.room)) || a.roomId.localeCompare(b.roomId));
}
