import { searchRelationPlacements } from "./csp_solver.js";
import { lessonBells, orderedSubjects, relationKey, relationLessonMatcher, TYPS } from "./relation_enforcer.js";
import { validParallelShape } from "./parallel_subgroups.js";

function cardSpan(lesson) {
  return Number(lesson.periodsPerCard) || (lesson.isLabDouble ? 2 : 1);
}

function cardCount(lesson) {
  return Math.max(1, Math.round(lesson.periodsPerWeek / cardSpan(lesson)));
}

// Scope matches the CSP's subject union and class filter. Options that the
// CSP would silently ignore are rejected by isolationLimitation below.
function isolationLessons(school, relation) {
  const matches = relationLessonMatcher(relation,school);
  return (school.lessons || []).filter(lesson => Number(lesson.periodsPerWeek) > 0 && matches(lesson));
}

function isolationLimitation(school, relation, lessons) {
  if (relation.disabled) return "This relationship is disabled.";
  const meta = TYPS[relation.typ];
  if (!meta?.hard || relation.importance === "optimize") {
    return "This relationship type or importance is not supported by the isolation test.";
  }
  if (relation.filter || relation.filter2 || relation.param1 != null ||
      relation.param2 != null || (relation.positions &&
        (relation.typ !== "n_16" || !["first", "last"].includes(relation.positions)))) {
    return "This relationship uses scope or position settings the isolation test cannot check.";
  }
  // applyto / teacherids / classroomids / positions2 are now honored by
  // the CSP scope matching (relationSideMatchers) the isolation search
  // shares, so they no longer block the test.
  if (!lessons.length) return "No lessons match this relationship.";
  if (relation.typ === "n_18" && !validParallelShape(relation, lessons)) {
    return "Parallel subgroups need at least two lessons with equal occurrence counts and periods per card.";
  }
  if (meta.binary) {
    const [a, b] = orderedSubjects(relation);
    if (a.length !== 1 || b.length !== 1 || a[0] === b[0] ||
        lessons.filter(l => l.subjectId === a[0]).reduce((n, l) => n + cardCount(l), 0) !== 1 ||
        lessons.filter(l => l.subjectId === b[0]).reduce((n, l) => n + cardCount(l), 0) !== 1) {
      return "This relationship test needs one card on each side. Matching multiple cards is not supported yet.";
    }
  }
  if (["n_12", "n_13"].includes(relation.typ) && lessons.some(l => cardCount(l) > 1)) {
    return "Testing simultaneous relationships with repeated cards is not supported yet.";
  }
  if (["n_0", "n_5", "n_6"].includes(relation.typ) && lessons.some(l => cardSpan(l) > 1)) {
    return "Testing consecutive-period relationships with multi-period cards is not supported yet.";
  }
  if (relation.typ === "n_7") {
    const breaks = periods => periods.filter(p => p.isTeaching === false).map(p => p.index).sort().join(",");
    const schoolBreaks = breaks(school.bell?.periods || school.bells?.[0]?.periods || []);
    if (lessons.some(l => lessonBells(school, l).some(b => breaks(b.periods) !== schoolBreaks))) {
      return "Testing a break relationship across different class bells is not supported yet.";
    }
  }
  return null;
}

/**
 * Test the selected relationships with only their matching lessons.
 * ok is true for a complete placement, false for a proven conflict, and
 * null when the selected relationships could not be fully tested.
 */
export function testRelations(school, relationIds) {
  const relations = new Map((school.relations || []).map((relation, index) =>
    [relationKey(relation, index), relation]));
  const selected = [...new Set(relationIds)].map(id => {
    const relation = relations.get(id);
    const lessons = relation ? isolationLessons(school, relation) : [];
    return { id, relation, lessons };
  });
  if (!selected.length) return { ok: null, conflicts: [] };
  const issues = [];
  for (const { id, relation, lessons } of selected) {
    const reason = relation ? isolationLimitation(school, relation, lessons) : "This relationship could not be found.";
    if (reason) issues.push({ relationId: id, lessonIds: lessons.map(l => l.id), reason });
  }
  if (issues.length) return { ok: null, conflicts: issues };

  const ids = new Set(selected.flatMap(item => item.lessons.map(l => l.id)));
  const lessons = school.lessons.filter(l => ids.has(l.id));
  const lessonIds = lessons.map(l => l.id);
  const result = (ok, reason) => ({ ok, conflicts: [{ relationId: null, lessonIds, reason }] });
  if (lessons.reduce((n, l) => n + cardCount(l), 0) > 500) {
    return result(null, "This selection has too many cards for the isolation test. Try a smaller selection.");
  }
  const cards = (school.cards || []).filter(c => c.locked && ids.has(c.lessonId));
  const sub = { ...school, lessons, cards };
  const budget = { remaining: 1_000_000 };
  const run = items => searchRelationPlacements({ ...sub, relations: items.map(item => item.relation) }, budget);
  const inconclusive = "The search reached its limit before it could determine whether these lessons fit.";
  try {
    const together = run(selected);
    if (together.ok === true) return { ok: true, conflicts: [] };
    if (together.ok === null) return result(null, together.reason || inconclusive);

    const baseline = run([]);
    if (baseline.ok === null) return result(null, baseline.reason || inconclusive);
    if (baseline.ok === false) {
      return result(false, "The affected lessons cannot fit even without these relationships. Check time-off, fixed cards and room, class or teacher availability.");
    }

    // Drop a relationship only if a new proof shows the others still fail
    // with the same lessons. An unfinished search never removes a row.
    let conflicting = selected;
    for (const item of selected) {
      if (conflicting.length === 1 || budget.remaining <= 0) break;
      const without = conflicting.filter(other => other !== item);
      if (run(without).ok === false) conflicting = without;
    }
    return {
      ok: false,
      conflicts: conflicting.map(({ id, lessons: matched }) => ({
        relationId: id,
        lessonIds: matched.map(l => l.id),
        reason: conflicting.length === 1
          ? "The affected lessons can fit on their own, but cannot also meet this relationship."
          : "This relationship is part of a set that cannot be satisfied together for the affected lessons.",
      })),
    };
  } catch (error) {
    return result(null, `The school data could not be used to complete this test. ${error.message}`);
  }
}
