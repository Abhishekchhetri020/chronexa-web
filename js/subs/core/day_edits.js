/* Changes to a lesson for one date, and extra lessons for one date.
 *
 * The timetable itself never changes. Records kept with the workspace:
 *   school.lessonChanges = [{ id, date, cardId, period?, roomId?, subjectId?,
 *                              teacherId?, note? }]
 *   school.extraLessons  = [{ id, date, period, classIds, subjectId,
 *                              teacherIds, classroomId?, note? }]
 * Records for one date are written from the day's plan (see main.js).
 * Bad records are ignored safely.
 *
 * Clash checks return null when the change is clear, or one short plain
 * sentence saying what blocks it. */
import { effectiveDayRows, timetableCardId, teacherOffAt } from "../../ui/substitution/planner_model.js";
import { absentAt, dayOf, teachingPeriods } from "../../ui/substitution/lifecycle_model.js";
import { roomOutAt } from "./rooms.js";

const isYmd = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const goodPeriod = (value) => Number.isInteger(Number(value)) && Number(value) > 0;

const teacherOf = (school, id) => (school.teachers || []).find((t) => t && t.id === id) || null;
const teacherName = (school, id) => {
  const t = teacherOf(school, id);
  return t?.name || t?.abbr || id;
};
const className = (school, id) =>
  (school.classes || []).find((c) => c && c.id === id)?.name || id;
const roomName = (school, id) => {
  const r = (school.classrooms || []).find((x) => x && x.id === id);
  return r?.name || r?.short || id;
};
const subjectName = (school, id) => {
  const s = (school.subjects || []).find((x) => x && x.id === id);
  return s?.name || s?.abbr || id;
};

/** The valid lesson changes for one date. */
export function lessonChangesOn(school, date) {
  if (!isYmd(date)) return [];
  const list = Array.isArray(school?.lessonChanges) ? school.lessonChanges : [];
  const out = [];
  for (const rec of list) {
    if (!rec || typeof rec !== "object" || rec.date !== date ||
        typeof rec.cardId !== "string" || !rec.cardId) continue;
    const change = {};
    if (goodPeriod(rec.period)) change.period = Number(rec.period);
    if (typeof rec.roomId === "string" && rec.roomId) change.roomId = rec.roomId;
    if (typeof rec.subjectId === "string" && rec.subjectId) change.subjectId = rec.subjectId;
    if (typeof rec.teacherId === "string" && rec.teacherId) change.teacherId = rec.teacherId;
    if (typeof rec.note === "string" && rec.note.trim()) change.note = rec.note.trim();
    if (!Object.keys(change).length) continue;
    out.push({ id: String(rec.id || `change_${date}_${rec.cardId}`), date, cardId: rec.cardId, ...change });
  }
  return out;
}

/** The valid extra lessons for one date. */
export function extraLessonsOn(school, date) {
  if (!isYmd(date)) return [];
  const list = Array.isArray(school?.extraLessons) ? school.extraLessons : [];
  const out = [];
  for (const rec of list) {
    if (!rec || typeof rec !== "object" || rec.date !== date) continue;
    if (typeof rec.id !== "string" || !rec.id || !goodPeriod(rec.period)) continue;
    const classIds = (Array.isArray(rec.classIds) ? rec.classIds : []).filter((id) => typeof id === "string" && id);
    const teacherIds = (Array.isArray(rec.teacherIds) ? rec.teacherIds : []).filter((id) => typeof id === "string" && id);
    if (!classIds.length || !teacherIds.length) continue;
    out.push({
      id: rec.id,
      date,
      period: Number(rec.period),
      classIds: [...new Set(classIds)],
      subjectId: typeof rec.subjectId === "string" ? rec.subjectId : "",
      teacherIds: [...new Set(teacherIds)],
      classroomId: typeof rec.classroomId === "string" ? rec.classroomId : "",
      note: typeof rec.note === "string" ? rec.note.trim() : "",
    });
  }
  return out;
}

/** The extra lesson's id on the day's plan and on its saved row. */
export const extraCardId = (extra) => `extra::${extra.id}`;

const effectiveRoomOf = (row) => row.card.classroomId || "";

/**
 * lessonChangeProblem(school, plan, slot, changes)
 *   → null when the change is clear, or one plain sentence saying what blocks it.
 * `changes` is { teacherId?, roomId?, subjectId?, period?, note? }; only the
 * keys given are checked.
 */
export function lessonChangeProblem(school, plan, slot, changes = {}) {
  if (!school || !plan) return "There is no day to change.";
  if (!slot || slot.extra || !slot.cardId) return "That lesson cannot be changed here.";
  const rows = effectiveDayRows(school, plan);
  const cardId = slot.cardId;
  const own = rows.find((row) => timetableCardId(row.card) === cardId);
  if (!own) return "That lesson is not on this day.";
  const period = changes.period != null && changes.period !== "" ? Number(changes.period) : Number(slot.period);
  if (!teachingPeriods(school).includes(period)) return "Choose a teaching period.";
  const moved = period !== Number(own.card.period);
  const others = rows.filter((row) => timetableCardId(row.card) !== cardId);
  const classes = own.classIds || [];
  if (moved) {
    for (const classId of classes) {
      if (others.some((row) => Number(row.card.period) === period && (row.classIds || []).includes(classId))) {
        return `${className(school, classId)} already has a lesson in period ${period}.`;
      }
    }
  }
  const teacherIds = changes.teacherId ? [changes.teacherId] : own.teacherIds || [];
  for (const teacherId of teacherIds) {
    const name = teacherName(school, teacherId);
    if (changes.teacherId) {
      if (absentAt(plan, teacherId, period)) return `${name} is absent in period ${period}.`;
      if (teacherOffAt(teacherOf(school, teacherId), plan.day, period)) return `${name} is not available in period ${period}.`;
    }
    if ((moved || changes.teacherId) &&
        others.some((row) => Number(row.card.period) === period && (row.teacherIds || []).includes(teacherId))) {
      return `${name} already teaches in period ${period}.`;
    }
  }
  const roomId = changes.roomId !== undefined && changes.roomId !== null ? changes.roomId : (moved ? effectiveRoomOf(own) : "");
  if (roomId && (moved || changes.roomId)) {
    const name = roomName(school, roomId);
    if (roomOutAt(school, plan.date, period, roomId)) return `${name} is out of use in period ${period}.`;
    if (others.some((row) => Number(row.card.period) === period && effectiveRoomOf(row) === roomId)) {
      return `${name} is already in use in period ${period}.`;
    }
  }
  return null;
}

/**
 * extraLessonProblem(school, plan, input)
 *   → null when an extra lesson fits, or one plain sentence saying what blocks it.
 * `input` is { classIds | classId, subjectId, teacherId, roomId?, period, note? }.
 */
export function extraLessonProblem(school, plan, input = {}) {
  if (!school || !plan) return "There is no day to change.";
  const date = input.date || plan.date;
  if (!isYmd(date)) return "Choose a valid date.";
  const day = date === plan.date ? plan.day : dayOf(school, date);
  const period = Number(input.period);
  if (!teachingPeriods(school).includes(period)) return "Choose a teaching period.";
  const classIds = [...new Set((Array.isArray(input.classIds) ? input.classIds : [input.classId]).filter(Boolean))];
  if (!classIds.length) return "Choose a class.";
  const subjectId = input.subjectId || "";
  if (!subjectId) return "Choose a subject.";
  const teacherId = input.teacherId || (Array.isArray(input.teacherIds) ? input.teacherIds[0] : "");
  if (!teacherId) return "Choose a teacher.";
  const roomId = input.roomId || "";

  const view = date === plan.date ? plan : { ...plan, date, day, slots: [] };
  const rows = effectiveDayRows(school, view);
  for (const classId of classIds) {
    if (rows.some((row) => Number(row.card.period) === period && (row.classIds || []).includes(classId))) {
      return `${className(school, classId)} already has a lesson in period ${period}.`;
    }
  }
  const name = teacherName(school, teacherId);
  if (absentAt(view, teacherId, period)) return `${name} is absent in period ${period}.`;
  if (teacherOffAt(teacherOf(school, teacherId), day, period)) return `${name} is not available in period ${period}.`;
  if (rows.some((row) => Number(row.card.period) === period && (row.teacherIds || []).includes(teacherId))) {
    return `${name} already teaches in period ${period}.`;
  }
  if (roomId) {
    if (roomOutAt(school, date, period, roomId)) return `${roomName(school, roomId)} is out of use in period ${period}.`;
    if (rows.some((row) => Number(row.card.period) === period && effectiveRoomOf(row) === roomId)) {
      return `${roomName(school, roomId)} is already in use in period ${period}.`;
    }
  }
  return null;
}

/** The plain words on a changed lesson row: "Teacher changed to Asha Rao, Room changed to Lab 1". */
export function changeTextOf(school, changed = {}) {
  const parts = [];
  if (changed.teacherId) parts.push(`Teacher changed to ${teacherName(school, changed.teacherId)}`);
  if (changed.roomId) parts.push(`Room changed to ${roomName(school, changed.roomId)}`);
  if (changed.subjectId) parts.push(`Subject changed to ${subjectName(school, changed.subjectId)}`);
  if (changed.period != null) parts.push(`Moved to period ${changed.period}`);
  if (changed.note) parts.push(`Note: ${changed.note}`);
  return parts.join(", ") || "Lesson changed";
}
