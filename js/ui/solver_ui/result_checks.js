import { classEducationViolations } from "../../solver/constraints.js";
import { timeOffState, UNAVAILABLE } from "../../solver/time_off.js";
import { cardsByLesson, legacyCardSpan, lessonSpans, remainingCardSpans, blockSchool } from "../../solver/card_patterns.js";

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

function teacherConsecLimit(school, teacher) {
  const raw = teacher?.maxConsecutivePeriods ??
    teacher?.constraints?.teachers_maxconsecutiveperiods ??
    school?.settings?.teacherMaxConsecutive;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 4;
}

function teacherAvailableDays(school, teacher, days) {
  if (!teacher?.timeOff) return days;
  let avail = 0;
  for (let d = 0; d < days; d++) {
    const bell = school.bells?.find(b => b.id === school.weekdayBellIds?.[d]) || school.bell;
    const periods = (bell?.periods || []).filter(p => p.isTeaching !== false);
    if (!periods.length || periods.some(p => timeOffState(teacher.timeOff, d, p.index) !== UNAVAILABLE)) avail++;
  }
  return Math.max(1, avail);
}

// Unified break-aware, limit-aware teacher workload metrics shared across
// solver candidate ranking, multi-branch selection, and the result panel.
export function workloadMetrics(school, rows) {
  if (!school || !Array.isArray(rows)) return null;
  const lessons = new Map((school.lessons || []).map(l => [String(l.id), l]));
  const teachersById = new Map((school.teachers || []).map(t => [String(t.id), t]));
  const days = Number(school.daysPerWeek || 5);
  if (!Number.isInteger(days) || days < 1 || days > 32) return null;
  const loads = new Map();
  for (const card of rows) {
    const baseId = String(card?.lessonId || "").replace(/#\d+$/, "");
    const l = lessons.get(baseId);
    if (!l || !Number.isInteger(card.period) || card.period < 1 || card.period > 32 ||
        !Number.isInteger(card.day) || card.day < 0 || card.day >= days) return null;
    const span = card.span || legacyCardSpan(l);
    if (!Number.isInteger(span) || span < 1 || span > 32) return null;
    for (const id of l.teacherIds || []) {
      const tid = String(id);
      if (!loads.has(tid)) loads.set(tid, Array.from({ length: days }, () => new Set()));
      const periods = loads.get(tid)[card.day];
      if (!periods) return null;
      for (let k = 0; k < span; k++) periods.add(card.period + k);
    }
  }
  const dayBreaks = Array.from({ length: days }, (_, day) => {
    const bell = school.bells?.find(b => b.id === school.weekdayBellIds?.[day]) || school.bell;
    return new Set((bell?.periods || []).filter(p => p.isTeaching === false).map(p => p.index));
  });

  let teacherIdle = 0;
  let extraDailyGaps = 0;
  let maxConsecutive = 0;
  let overLimitDays = 0;
  let overLimitExcess = 0;
  let overLimitQuadratic = 0;
  let loadRangeSum = 0;
  let loadExcess = 0;
  const teachersWithMultiGaps = new Set();
  const teachersOverLimit = new Set();

  for (const [tid, week] of loads.entries()) {
    const teacher = teachersById.get(tid);
    const limit = teacherConsecLimit(school, teacher);
    const counts = week.map(d => d.size);
    const weeklyTotal = counts.reduce((a, b) => a + b, 0);
    const availDays = teacherAvailableDays(school, teacher, days);
    const idealMax = Math.ceil(weeklyTotal / availDays);
    const activeCounts = availDays < days ? counts.filter(c => c > 0) : counts;
    if (activeCounts.length) {
      loadRangeSum += Math.max(...activeCounts) - Math.min(...activeCounts);
    }
    for (const c of counts) {
      if (c > idealMax) loadExcess += (c - idealMax);
    }

    week.forEach((busy, day) => {
      if (!busy.size) return;
      const breaks = dayBreaks[day];
      let run = 0;
      let dayGaps = 0;
      let dayOverLimit = false;
      const start = Math.min(...busy);
      const end = Math.max(...busy);
      for (let i = start; i <= end; i++) {
        if (busy.has(i)) {
          run++;
          if (run > maxConsecutive) maxConsecutive = run;
        } else {
          if (run > limit) {
            const ex = run - limit;
            overLimitExcess += ex;
            overLimitQuadratic += ex * ex;
            dayOverLimit = true;
          }
          run = 0;
          if (!breaks.has(i)) dayGaps++;
        }
      }
      if (run > limit) {
        const ex = run - limit;
        overLimitExcess += ex;
        overLimitQuadratic += ex * ex;
        dayOverLimit = true;
      }
      teacherIdle += dayGaps;
      if (dayGaps >= 2) {
        extraDailyGaps += dayGaps - 1;
        teachersWithMultiGaps.add(tid);
      }
      if (dayOverLimit) {
        overLimitDays++;
        teachersOverLimit.add(tid);
      }
    });
  }

  return {
    teacherIdle,
    extraDailyGaps,
    teachersWithMultiGaps: teachersWithMultiGaps.size,
    maxConsecutive,
    overLimitDays,
    overLimitExcess,
    overLimitQuadratic,
    teachersOverLimit: teachersOverLimit.size,
    loadRangeSum,
    loadExcess,
  };
}

// Compare complete schedules in the same units across JS, WASM and CP-SAT.
// Escalating convex penalty for long consecutive runs (> limit, default 4),
// followed by multi-gap teacher days, total teacher idle periods, and
// daily load imbalance — excluding non-teaching break periods.
export function scheduleCost(school, rows) {
  const m = workloadMetrics(school, rows);
  if (!m) return Infinity;
  return (
    m.overLimitQuadratic * 400 +
    m.overLimitExcess * 200 +
    m.extraDailyGaps * 120 +
    m.teacherIdle * 40 +
    m.loadExcess * 25 +
    m.loadRangeSum * 15
  );
}

export function verifiedComplete(school, result, verifier) {
  if (!result?.stats || result.status === "ERROR" || result.stats.unplaced !== 0 ||
      result.stats.hardConflicts || result.stats.unenforcedRelations?.length ||
      result.stats.scrubbedConflicts || result.stats.placed !== result.assignment?.length ||
      !coversAllLessons(school, result.assignment) || !verifier?.collectViolations) return false;
  const locks = (blockSchool(school).cards || []).filter(c => c.locked && c.day != null && c.period != null);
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

/**
 * Where the second solver starts: the quick draft, or the timetable on screen
 * when that one places more. Either is only a hint; every rule is checked again.
 */
export function startingPoint(school, draft) {
  const drafted = draft?.assignment || [];
  const lessons = new Set((school.lessons || []).map(l => l.id));
  const current = (blockSchool(school).cards || []).filter(c => c?.day != null && c.period != null && lessons.has(c.lessonId));
  if (current.length <= drafted.length) return drafted;
  return current.map(({ lessonId, day, period, classroomId, span }) =>
    ({ lessonId, day, period, classroomId, ...(span ? { span } : {}) }));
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
