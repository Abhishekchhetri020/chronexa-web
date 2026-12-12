// A lesson that draws from several divisions of the same class cannot share
// a slot with another lesson of that class. Disjointness is known only within
// a single division. Groups belonging to other classes are independent.
export function subgroupDivision(lesson, classId, groupsById) {
  let division;
  const groupIds = new Set();
  for (const id of lesson.groupIds || []) {
    const group = groupsById.get(id);
    if (group?.classId !== classId) continue;
    const tag = group.divisionTag | 0;
    if (group.entireClass || (division !== undefined && tag !== division)) return null;
    division = tag;
    groupIds.add(id);
  }
  return groupIds.size ? { division, groupIds } : null;
}

export function parallelLessonShape(lesson) {
  const span = Number(lesson.periodsPerCard) || (lesson.isLabDouble ? 2 : 1);
  const count = Number(lesson.periodsPerWeek) / span;
  return Number.isInteger(span) && span > 0 && Number.isInteger(count) && count > 0
    ? { span, count } : null;
}

export function matchingParallelShapes(lessons) {
  if (lessons.length < 2) return null;
  const shape = parallelLessonShape(lessons[0]);
  return shape && lessons.every(lesson => {
    const other = parallelLessonShape(lesson);
    return other?.span === shape.span && other.count === shape.count;
  }) ? shape : null;
}

export function parallelMembers(relation, lessonsById) {
  return [...new Set(relation.lessonids || [])].map(id => lessonsById.get(id)).filter(Boolean);
}

export function validParallelShape(relation, members) {
  if (new Set(relation.lessonids || []).size !== members.length) return null;
  return matchingParallelShapes(members);
}

export function parallelBreakBoundaries(school) {
  // aSc break index is the period after the break. Bell slots marked as
  // non-teaching are already excluded by each solver's normal span checks.
  return (school.breaks || []).map(entry => Number(entry.index)).filter(index => Number.isInteger(index) && index > 1);
}

export function crossesParallelBreak(boundaries, period, span) {
  return boundaries.some(index => period < index && period + span > index);
}

export function parallelCalendarScope(school, lesson, card) {
  return ["weeks", "terms"].map(field => {
    const def = (school[`${field}Defs`] || []).find(entry => entry.id === lesson[`${field}DefId`]);
    const bits = card?.[field] ?? def?.bits ?? def?.[field] ?? def?.vals?.join(",") ?? lesson[field];
    const active = new Set();
    for (const row of String(bits || "").split(",")) {
      [...row.trim()].forEach((bit, i) => { if (bit === "1") active.add(i); });
    }
    return active.size ? active : null;
  });
}

export function overlappingParallelScope(left, right) {
  const overlap = left.map((active, axis) => {
    const other = right[axis];
    return active && other ? new Set([...active].filter(slice => other.has(slice))) : (active || other);
  });
  return overlap.some(axis => axis?.size === 0) ? null : overlap;
}

export function parallelRelation(classId, lessons) {
  return {
    typ: "n_18",
    classids: [classId],
    lessonids: lessons.map(lesson => lesson.id),
    subjectids: [...new Set(lessons.map(lesson => lesson.subjectId).filter(Boolean))],
  };
}
