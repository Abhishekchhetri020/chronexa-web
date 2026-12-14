import { cardsByLesson, legacyCardSpan, lessonSpans, remainingCardSpans } from "../../solver/card_patterns.js";

// Cloud CP-SAT emits consecutive rows for every occupied period of a
// legacy lesson. The editor stores just its start. Pattern rows already
// carry an explicit span. Never collapse an ambiguous group of rows.
export function cloudSessionResult(school, result) {
  const rows = result?.assignment;
  const count = result?.stats?.placed;
  if (!Array.isArray(rows) || !Number.isInteger(count) || count < 0) return null;
  if (rows.length === count) return result;
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  const assignment = [];
  for (let i = 0; i < rows.length;) {
    const start = rows[i];
    const lesson = lessons.get(start?.lessonId);
    if (!lesson) return null;
    const span = (start.span || lesson.cardPatterns?.length) ? 1 : legacyCardSpan(lesson);
    if (!Number.isInteger(span) || span < 1 || i + span > rows.length) return null;
    for (let j = 1; j < span; j++) {
      const row = rows[i + j];
      if (!row || row.span || row.lessonId !== start.lessonId || row.day !== start.day ||
          row.period !== start.period + j || row.classroomId !== start.classroomId ||
          row.weeks !== start.weeks || row.terms !== start.terms) return null;
    }
    assignment.push(start);
    i += span;
  }
  return assignment.length === count ? { ...result, assignment } : null;
}

// Equal total counts can conceal a duplicated lesson and an omitted one.
export function coversAllLessons(school, assignment) {
  if (!Array.isArray(assignment) || !school?.lessons) return false;
  const groups = cardsByLesson(assignment);
  if (assignment.some(c => !c?.lessonId || c.day == null || c.period == null)) return false;
  for (const lesson of school.lessons) {
    const rows = groups.get(lesson.id) || [];
    groups.delete(lesson.id);
    if (lesson.cardPatterns?.length) {
      if (!lesson.cardPatterns.some(pattern => remainingCardSpans(pattern, rows)?.length === 0)) return false;
    } else if (rows.length !== lessonSpans(lesson).length ||
        rows.some(c => c.span != null && Number(c.span) !== legacyCardSpan(lesson))) return false;
  }
  return groups.size === 0;
}
