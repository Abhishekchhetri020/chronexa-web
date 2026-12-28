import { cardFills } from "../solver/card_patterns.js";
// aSc's file format has no place for some Chronexa data (class bells, rooms per
// card, supervision duties, students…). The exporter writes what the standard
// tables would lose into one <cx:extras> element, and the importer restores it.
// Files without such data are written exactly as before.
const RECORD_FIELDS = {
  lessons: ["classGroupMap", "divisionGroupIds", "classroomIdsByCard", "classroomIdsExpansion", "classroomIdsExpanded",
    "conditional", "allowNoTeacher", "tags", "wildcardTeacher", "wildcardRoom", "maxstudents", "preferredRoomId", "requiredRoomIds",
    "studentIds", "seminarStudentIds", "customValues"],
  classes: ["bellId", "color", "divisions", "constraints", "customValues"],
  teachers: ["color", "constraints", "maxGapsPerDay", "maxConsecutivePeriods", "customValues"],
  classrooms: ["color", "constraints", "maxConcurrentLessons", "needsSupervision", "roomType", "customValues"],
  subjects: ["color", "constraints", "contractWeight", "allowNoTeacher", "customValues"],
};
const SCHOOL_FIELDS = ["bell", "bells", "weekdayBellIds", "classroomsupervisions", "globals", "students", "seminars", "seminarMaxGaps", "studentSubjects", "studentsubjects", "coursegroups",
  "optionBlocks", "holidays", "tags", "grades", "customFields", "savedViews", "printReports", "settings"];

// The standard lesson row has one room list, read back as required rooms. Where
// the school set only a preferred room, the file says so with a null.
const CLEARED_FIELDS = ["requiredRoomIds", "_lessonRoomIds"];
// A placed card without a room would otherwise reopen in its lesson's room.
// A card without weeks and terms, as Generate makes it, is written with "1" for both.
const cardKey = c => [c.lessonId, c.day, c.period, c.weeks || "1", c.terms || "1"].join("|");
const roomless = cards => (cards || []).filter(c => c.day != null && c.period != null && !c.classroomId).map(cardKey);

const isEmpty = v => v == null || v === "" || (typeof v === "object" && !Object.keys(v).length);

function lost(source, restored, fields) {
  const out = {};
  for (const field of fields) {
    const value = source[field];
    if (!isEmpty(value) && JSON.stringify(value) !== JSON.stringify(restored?.[field])) out[field] = value;
  }
  if (source.preferredRoomId) for (const field of CLEARED_FIELDS) {
    if (isEmpty(source[field]) && !isEmpty(restored?.[field])) out[field] = null;
  }
  return Object.keys(out).length ? out : null;
}

/** Everything in `school` that `reopened` (the exported file, read back) lacks, or null. */
export function collectExtras(school, reopened) {
  const extras = {};
  const own = lost(school, reopened, SCHOOL_FIELDS);
  if (own) extras.school = own;
  for (const [table, fields] of Object.entries(RECORD_FIELDS)) {
    const byId = new Map((reopened[table] || []).map(r => [r.id, r]));
    for (const record of school[table] || []) {
      const data = byId.has(record.id) && lost(record, byId.get(record.id), fields);
      if (data) (extras[table] ||= {})[record.id] = data;
    }
  }
  const already = new Set(roomless(reopened.cards));
  const cards = [...new Set(roomless(school.cards))].filter(key => !already.has(key));
  if (cards.length) extras.cardsWithoutRoom = cards;
  return Object.keys(extras).length ? extras : null;
}

/** Restore known fields only: the file may come from anywhere. */
export function applyExtras(result, text) {
  let extras;
  try { extras = JSON.parse(text); } catch { return; }
  if (!extras || typeof extras !== "object") return;
  const restore = (target, data, fields) => {
    if (target && data && typeof data === "object") for (const f of fields) if (Object.hasOwn(data, f)) target[f] = data[f] ?? undefined;
  };
  restore(result, extras.school, SCHOOL_FIELDS);
  const index = { lessons: "lessonById", classes: "classById", teachers: "teacherById", classrooms: "classroomById", subjects: "subjectById" };
  for (const [table, fields] of Object.entries(RECORD_FIELDS)) {
    const rows = extras[table];
    if (!rows || typeof rows !== "object") continue;
    for (const record of result[table] || []) {
      if (!Object.hasOwn(rows, record.id)) continue;
      const all = table === "lessons" ? [...fields, "_lessonRoomIds"] : fields;
      restore(record, rows[record.id], all);
      // The grid reads lessons and classes through separate indexed copies.
      const indexed = result._idx?.[index[table]]?.[record.id];
      if (indexed !== record) restore(indexed, rows[record.id], all);
    }
  }
  if (Array.isArray(extras.cardsWithoutRoom)) {
    // Files saved before p390 left weeks and terms empty in the key.
    const keys = new Set(extras.cardsWithoutRoom.map(key => String(key).replace(/\|\|$/, "|1|1")));
    for (const card of result.cards || []) {
      if (!card.classroomId || card._cardRoomIds?.length || !keys.has(cardKey(card))) continue;
      const inRoom = result._idx?.cardsByRoom?.[card.classroomId];
      const own = e => e.lessonId === card.lessonId && cardFills(result.cards, result._idx.lessonById, card, e.day, e.period);
      for (let i = (inRoom?.length || 0) - 1; i >= 0; i--) if (own(inRoom[i])) inRoom.splice(i, 1);
      card.classroomId = undefined;
    }
  }
}
