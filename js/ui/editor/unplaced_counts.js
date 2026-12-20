import { cardsByLesson, expectedCardCount, unplacedCardCount } from "../../solver/card_patterns.js";

/**
 * Canonical pure calculation of unplaced lessons per class.
 *
 * Rules:
 *  - Needed = Math.ceil(periodsPerWeek / lessonLength).
 *  - Placed = count of cards matching lessonId.
 *  - Missing = Math.max(0, needed - placed).
 *  - Joint lessons: each participating class receives the full missing count once
 *    (e.g., a missing joint lesson with classIds ['c1', 'c2'] counts once for c1 and once for c2).
 *  - Returns a plain dictionary mapping classId -> count (> 0). Classes with 0 unplaced are omitted.
 *
 * `options.lessonFilter` (optional) narrows the sweep to the lessons the editor
 * is currently showing — the week/term view filter (lane W3b-7) must be able to
 * answer "what is still unplaced in Week A?", so a lesson off the grid cannot
 * keep counting towards "unplaced". Callers pass a predicate; this module stays
 * free of view state.
 */

export function computeUnplacedCountsByClass(school, options) {
  if (!school || !Array.isArray(school.lessons)) return {};
  const lessonFilter = options && typeof options.lessonFilter === "function" ? options.lessonFilter : null;

  const placed = cardsByLesson(school.cards);

  const countsByClass = {};

  for (const lesson of school.lessons) {
    if (!lesson) continue;
    if (lessonFilter && !lessonFilter(lesson)) continue;
    const missing = unplacedCardCount(lesson, placed.get(lesson.id) || []);
    if (missing <= 0) continue;

    const classIds = Array.isArray(lesson.classIds) && lesson.classIds.length > 0
      ? lesson.classIds
      : (lesson.classId ? [lesson.classId] : []);

    for (const cid of classIds) {
      if (!cid) continue;
      countsByClass[cid] = (countsByClass[cid] || 0) + missing;
    }
  }

  return countsByClass;
}

export function getUnplacedCountForClass(schoolOrCounts, classId) {
  if (!schoolOrCounts || !classId) return 0;
  if (typeof schoolOrCounts === "object" && !Array.isArray(schoolOrCounts)) {
    // If it's already a counts map:
    if (!("lessons" in schoolOrCounts)) {
      return Number(schoolOrCounts[classId]) || 0;
    }
  }
  const counts = computeUnplacedCountsByClass(schoolOrCounts);
  return Number(counts[classId]) || 0;
}

export function formatClassUnplacedCount(count) {
  const n = Number(count) || 0;
  return n > 0 ? String(n) : "";
}

if (typeof window !== "undefined") {
  window.UnplacedCounts = {
    computeUnplacedCountsByClass,
    getUnplacedCountForClass,
    formatClassUnplacedCount,
  };
}

// Count joint cards once and never use extra placements to cover another lesson.
export function placementSummary(school) {
  const rows = (school.cards || []).filter(c => c.day != null && c.period != null);
  const byLesson = cardsByLesson(rows);
  let expected = 0, placed = 0;
  for (const lesson of school.lessons || []) {
    const cards = byLesson.get(lesson.id) || [];
    const missing = unplacedCardCount(lesson, cards);
    const required = expectedCardCount({lessons:[lesson], cards});
    expected += required;
    placed += Math.max(0, required - missing);
  }
  return {expected,placed};
}
