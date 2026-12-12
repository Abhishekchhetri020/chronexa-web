import { legacyCardSpan } from "./card_patterns.js";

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

function parallelPatterns(lesson) {
  if (lesson.cardPatterns?.length) return lesson.cardPatterns;
  const span = legacyCardSpan(lesson);
  const count = Number(lesson.periodsPerWeek) / span;
  return Number.isInteger(span) && span > 0 && Number.isInteger(count) && count > 0
    ? [Array(count).fill(span)] : [];
}

export function parallelLessonShape(lesson) {
  const spans = parallelPatterns(lesson)[0];
  return spans ? { span: spans[0], count: spans.length, spans } : null;
}

export function matchingParallelShapes(lessons) {
  if (lessons.length < 2) return null;
  const spans = parallelPatterns(lessons[0]).find(choice => lessons.slice(1).every(lesson =>
    parallelPatterns(lesson).some(other => other.join("+") === choice.join("+"))));
  return spans ? { span: spans[0], count: spans.length, spans } : null;
}

export function parallelMembers(relation, lessonsById) {
  return [...new Set(relation.lessonids || [])].map(id => lessonsById.get(id)).filter(Boolean);
}

export function validParallelShape(relation, members) {
  if (new Set(relation.lessonids || []).size !== members.length) return null;
  return matchingParallelShapes(members);
}

export function mixedParallelMismatch(school) {
  const lessons = new Map(school.lessons.map(lesson => [lesson.id, lesson]));
  return (school.relations || []).some(relation => {
    if (relation.disabled || relation.typ !== "n_18") return false;
    const members = parallelMembers(relation, lessons);
    return members.length > 1 && members.some(lesson => lesson.cardPatterns?.length)
      && !validParallelShape(relation, members);
  });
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
