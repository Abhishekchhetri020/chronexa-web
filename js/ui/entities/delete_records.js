// Deleting a record must not leave lessons, cards or rules pointing at nothing.
// A class or subject takes its own lessons along; a teacher or room is only
// taken off them. One set of rules for every manager, so the question asked
// first and what then happens always agree.
const RELATION_LISTS = {
  teachers: ["teacherids", "teacher2ids"], classes: ["classids", "class2ids"],
  subjects: ["subjectids", "subject2ids"], classrooms: ["classroomids", "classroom2ids"],
};
const LESSON_ROOMS = ["requiredRoomIds", "_lessonRoomIds", "classroomIds", "classroomIdsExpanded"];
const HOME_ROOMS = ["classroomIds", "_classroomIds"];
const CLASS_TEACHER = ["teacherId", "_teacherId", "classTeacherId", "teacherid", "classteacher", "classTeacher"];

const PRINT_FILTER_KEYS = { teachers: "teachers", classes: "classes", subjects: "subjects", classrooms: "rooms" };
const keep = (list, test) => { for (let i = (list || []).length - 1; i >= 0; i--) if (!test(list[i])) list.splice(i, 1); };
const names = (list, gone) => Array.isArray(list) && list.some((id) => gone.has(id));
const without = (list, gone) => list.filter((id) => !gone.has(id));

function plan(school, kind, ids) {
  const gone = new Set(ids), lessons = school.lessons || [];
  const usesRoom = (l) => gone.has(l.preferredRoomId) || LESSON_ROOMS.some((k) => names(l[k], gone))
    || (l.classroomIdsByCard || []).some((list) => names(list, gone)) || Object.keys(l.roomTiers || {}).some((id) => gone.has(id));
  const touched = lessons.filter((l) => kind === "lessons" ? gone.has(l.id) : kind === "subjects" ? gone.has(l.subjectId)
    : kind === "teachers" ? names(l.teacherIds, gone) : kind === "classes" ? names(l.classIds, gone) : usesRoom(l));
  const removed = touched.filter((l) => kind === "lessons" || kind === "subjects" || (kind === "classes" && !without(l.classIds, gone).length));
  const removedIds = new Set(removed.map((l) => l.id));
  const cards = (school.cards || []).filter((c) => removedIds.has(c.lessonId));
  // An emptied list would mean "all of them", so such a rule goes as a whole.
  const relations = (school.relations || []).filter((r) => (RELATION_LISTS[kind] || []).some((k) => names(r[k], gone) && !without(r[k], gone).length)
    || (names(r.lessonids, removedIds) && without(r.lessonids, removedIds).length < (r.typ === "n_18" ? 2 : 1)));
  return { gone, removedIds, removed, kept: touched.filter((l) => !removedIds.has(l.id)), cards, relations,
    roomCards: kind === "classrooms" ? (school.cards || []).filter((c) => gone.has(c.classroomId) || names(c._cardRoomIds, gone)) : [] };
}

const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const listed = (parts) => parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts.at(-1) : parts[0];

/** The question to ask before deleting. */
export function describeDeletion(school, kind, rows) {
  const p = plan(school, kind, rows.map((r) => r.id)), one = rows.length === 1;
  const name = rows[0].name || [rows[0].firstName, rows[0].lastName].filter(Boolean).join(" ") || rows[0].short || rows[0].abbr;
  const text = [`Delete ${one ? name || "this " + (kind === "classes" ? "class" : kind.slice(0, -1)) : count(rows.length, "item")}?`];
  const also = [];
  if (kind !== "lessons" && p.removed.length) also.push(count(p.removed.length, "lesson"));
  if (p.cards.length) also.push(count(p.cards.length, "placed card"));
  if (p.relations.length) also.push(count(p.relations.length, "rule"));
  if (also.length) text.push(`This also deletes ${listed(also)}.`);
  if (p.kept.length) {
    const stay = `${count(p.kept.length, "lesson")} ${p.kept.length === 1 ? "stays" : "stay"}`;
    text.push(kind === "classes" ? `${count(p.kept.length, "joint lesson")} ${p.kept.length === 1 ? "stays" : "stay"} for the other classes.`
      : `${stay} without ${one ? "this " + kind.replace(/s$/, "").replace("classroom", "room") : "them"}.`);
  }
  if (also.length || p.kept.length) text.push("Undo brings everything back.");
  return text.join("\n\n");
}

/** Delete records and everything that only made sense with them. Call inside APP.mutate. */
export function deleteRecords(school, kind, ids) {
  const p = plan(school, kind, ids), { gone, removedIds } = p;
  if (kind !== "lessons") keep(school[kind], (x) => !gone.has(x.id));
  keep(school.lessons, (l) => !removedIds.has(l.id));
  keep(school.cards, (c) => !removedIds.has(c.lessonId));
  const ruleGone = new Set(p.relations);
  keep(school.relations, (r) => !ruleGone.has(r));
  for (const r of school.relations || []) {
    for (const k of RELATION_LISTS[kind] || []) if (names(r[k], gone)) r[k] = without(r[k], gone);
    if (names(r.lessonids, removedIds)) r.lessonids = without(r.lessonids, removedIds);
  }
  if (kind === "teachers") {
    for (const l of p.kept) l.teacherIds = without(l.teacherIds, gone);
    for (const c of school.classes || []) for (const k of CLASS_TEACHER) if (gone.has(c[k])) c[k] = undefined;
    keep(school.classroomsupervisions, (d) => !gone.has(d.teacherId ?? d.teacherid));
  }
  if (kind === "classes") {
    const groups = new Set((school.groups || []).filter((g) => gone.has(g.classId ?? g.classid)).map((g) => g.id));
    keep(school.groups, (g) => !groups.has(g.id));
    keep(school.divisions, (d) => !gone.has(d.classId ?? d.classid));
    for (const d of school.divisions || []) if (names(d.groupids, groups)) d.groupids = without(d.groupids, groups);
    for (const l of p.kept) {
      l.classIds = without(l.classIds, gone);
      if (names(l.groupIds, groups)) l.groupIds = without(l.groupIds, groups);
      if (l.classGroupMap) l.classGroupMap = Object.fromEntries(Object.entries(l.classGroupMap).filter(([id]) => !gone.has(id)));
    }
    for (const s of school.students || []) if (gone.has(s.classId)) s.classId = undefined;
    for (const id of gone) if (school.subjectDailyLimit) delete school.subjectDailyLimit[id];
  }
  if (kind === "subjects") {
    keep(school.studentSubjects, (e) => !gone.has(e.subjectId));
    for (const r of school.classrooms || []) if (names(r.allowedSubjectIds, gone)) r.allowedSubjectIds = without(r.allowedSubjectIds, gone);
    for (const caps of Object.values(school.subjectDailyLimit || {})) for (const id of gone) if (caps && typeof caps === "object") delete caps[id];
    for (const g of school.coursegroups || []) if (names(g.subjectids, gone)) g.subjectids = without(g.subjectids, gone);
    for (const b of school.optionBlocks || []) if (names(b.subjectIds, gone)) b.subjectIds = without(b.subjectIds, gone);
  }
  if (kind === "classrooms") {
    for (const l of p.kept) {
      if (gone.has(l.preferredRoomId)) l.preferredRoomId = undefined;
      for (const k of LESSON_ROOMS) if (names(l[k], gone)) l[k] = without(l[k], gone);
      if (l.classroomIdsByCard) l.classroomIdsByCard = l.classroomIdsByCard.map((list) => without(list || [], gone));
      if (l.roomTiers) l.roomTiers = Object.fromEntries(Object.entries(l.roomTiers).filter(([id]) => !gone.has(id)));
    }
    for (const c of p.roomCards) {
      if (c._cardRoomIds) c._cardRoomIds = without(c._cardRoomIds, gone);
      if (gone.has(c.classroomId)) c.classroomId = c._cardRoomIds?.[0];
    }
    for (const x of [...(school.teachers || []), ...(school.classes || []), ...(school.subjects || [])]) {
      for (const k of HOME_ROOMS) if (names(x[k], gone)) x[k] = without(x[k], gone);
    }
    keep(school.classroomsupervisions, (d) => !gone.has(d.classroomId ?? d.classroomid));
  }
  // Saved views and print layouts keep ids; drop the ones that just went.
  for (const view of school.savedViews || []) {
    for (const key of ["selectedEntityId", "selectedClassId"]) if (gone.has(view[key])) view[key] = null;
    for (const [perspective, id] of Object.entries(view.focusRowByPerspective || {})) {
      if (gone.has(id)) delete view.focusRowByPerspective[perspective];
    }
  }
  const filterKey = PRINT_FILTER_KEYS[kind];
  const cleanFilters = (filters) => {
    if (!filterKey || !names(filters?.[filterKey], gone)) return;
    filters[filterKey] = without(filters[filterKey], gone);
  };
  for (const report of school.printReports || []) {
    cleanFilters(report?.reportSnapshot?.style?.filters);
    cleanFilters(report?.filters);
  }
  return p;
}
