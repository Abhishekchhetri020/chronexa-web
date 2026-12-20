// aSc's file format has no place for some Chronexa data (class bells, rooms per
// card, supervision duties, students…). The exporter writes what the standard
// tables would lose into one <cx:extras> element, and the importer restores it.
// Files without such data are written exactly as before.
const RECORD_FIELDS = {
  lessons: ["classGroupMap", "divisionGroupIds", "classroomIdsByCard", "classroomIdsExpansion", "classroomIdsExpanded",
    "conditional", "allowNoTeacher", "tags", "wildcardTeacher", "wildcardRoom", "maxstudents", "preferredRoomId", "requiredRoomIds", "customValues"],
  classes: ["bellId", "color", "divisions", "constraints", "customValues"],
  teachers: ["color", "constraints", "maxGapsPerDay", "maxConsecutivePeriods", "customValues"],
  classrooms: ["color", "constraints", "maxConcurrentLessons", "needsSupervision", "roomType", "customValues"],
  subjects: ["color", "constraints", "contractWeight", "allowNoTeacher", "customValues"],
};
const SCHOOL_FIELDS = ["bells", "classroomsupervisions", "globals", "students", "seminars", "studentSubjects", "studentsubjects", "coursegroups",
  "optionBlocks", "holidays", "tags", "grades", "customFields", "savedViews", "settings"];

const isEmpty = v => v == null || v === "" || (typeof v === "object" && !Object.keys(v).length);

function lost(source, restored, fields) {
  const out = {};
  for (const field of fields) {
    const value = source[field];
    if (!isEmpty(value) && JSON.stringify(value) !== JSON.stringify(restored?.[field])) out[field] = value;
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
  return Object.keys(extras).length ? extras : null;
}

/** Restore known fields only: the file may come from anywhere. */
export function applyExtras(result, text) {
  let extras;
  try { extras = JSON.parse(text); } catch { return; }
  if (!extras || typeof extras !== "object") return;
  const restore = (target, data, fields) => {
    if (target && data && typeof data === "object") for (const f of fields) if (Object.hasOwn(data, f)) target[f] = data[f];
  };
  restore(result, extras.school, SCHOOL_FIELDS);
  const index = { lessons: "lessonById", classes: "classById", teachers: "teacherById", classrooms: "classroomById", subjects: "subjectById" };
  for (const [table, fields] of Object.entries(RECORD_FIELDS)) {
    const rows = extras[table];
    if (!rows || typeof rows !== "object") continue;
    for (const record of result[table] || []) {
      if (!Object.hasOwn(rows, record.id)) continue;
      restore(record, rows[record.id], fields);
      // The grid reads lessons and classes through separate indexed copies.
      const indexed = result._idx?.[index[table]]?.[record.id];
      if (indexed !== record) restore(indexed, rows[record.id], fields);
    }
  }
}
