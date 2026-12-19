import { classEducationViolations } from "../../solver/constraints.js";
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

// Compare complete schedules in the same units across JS and CP-SAT.
// Count teaching gaps, consecutive teaching beyond four and the range
// of each teacher's daily loads, excluding non-teaching periods.
export function scheduleCost(school, rows) {
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  const days = Number(school.daysPerWeek || 5);
  if (!Number.isInteger(days) || days < 1 || days > 32) return Infinity;
  const loads = new Map();
  let penalty = 0;
  for (const card of rows) {
    const l = lessons.get(card.lessonId);
    if (!l || !Number.isInteger(card.period) || card.period < 1 || card.period > 32 ||
        !Number.isInteger(card.day) || card.day < 0 || card.day >= days) return Infinity;
    const span = card.span || legacyCardSpan(l);
    if (!Number.isInteger(span) || span < 1 || span > 32) return Infinity;
    for (const id of l.teacherIds || []) {
      if (!loads.has(id)) loads.set(id, Array.from({ length: days }, () => new Set()));
      const periods = loads.get(id)[card.day];
      if (!periods) return Infinity;
      for (let k = 0; k < span; k++) periods.add(card.period + k);
    }
  }
  for (const week of loads.values()) {
    const counts = week.map(d => d.size);
    penalty += Math.max(...counts) - Math.min(...counts);
    week.forEach((busy, day) => {
      if (!busy.size) return;
      const bell = school.bells?.find(b => b.id === school.weekdayBellIds?.[day]) || school.bell;
      const breaks = new Set(bell?.periods?.filter(p => p.isTeaching === false).map(p => p.index));
      let run = 0;
      const end = Math.max(...busy);
      for (let i = Math.min(...busy); i <= end; i++) {
        if (busy.has(i)) { if (++run > 4) penalty++; }
        else { run = 0; if (!breaks.has(i)) penalty += 2; }
      }
    });
  }
  return penalty;
}

export function verifiedComplete(school, result, verifier) {
  if (!result?.stats || result.status === "ERROR" || result.stats.unplaced !== 0 ||
      result.stats.hardConflicts || result.stats.unenforcedRelations?.length ||
      result.stats.scrubbedConflicts || result.stats.placed !== result.assignment?.length ||
      !coversAllLessons(school, result.assignment) || !verifier?.collectViolations) return false;
  const locks = (school.cards || []).filter(c => c.locked && c.day != null && c.period != null);
  if (locks.some(c => !result.assignment.some(a => a.lessonId === c.lessonId &&
    a.day === c.day && a.period === c.period && (!c.span || a.span === c.span) &&
    (!c.classroomId || a.classroomId === c.classroomId)))) return false;
  try {
    return !verifier.collectViolations({ ...school, cards: result.assignment }).some(v => v.severity === "hard");
  } catch { return false; }
}

export function classGapCount(school, cards) {
  return classEducationViolations({ ...school, cards })
    .reduce((n, issue) => n + (issue.typ === "education-block" ? issue.count : 0), 0);
}

// A missing rule, lock or card must never win by having a cheaper score.
export function preferDraft(school, draft, polished, verifier) {
  if (!verifiedComplete(school, draft, verifier)) return false;
  if (!verifiedComplete(school, polished, verifier)) return true;
  // Preserve a gap-free class day even if a competing result improves
  // teacher idle time. The shared checker respects per-class opt-outs.
  const delta = classGapCount(school, polished.assignment) - classGapCount(school, draft.assignment);
  if (delta) return delta > 0;
  const before = scheduleCost(school, draft.assignment);
  const after = scheduleCost(school, polished.assignment);
  return after >= before;
}

export function qualitySummary(displayPenalty, placedCount) {
  const perCard = displayPenalty / Math.max(1, placedCount || 1);
  const pct = Math.max(15, Math.min(100, Math.round(100 - Math.min(85, Math.sqrt(Math.max(0, perCard)) * 1.4))));
  const word = pct >= 80 ? "Good" : (pct >= 60 ? "Fair" : "Needs work");
  return { pct, word };
}
