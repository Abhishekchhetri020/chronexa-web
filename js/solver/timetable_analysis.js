import { relationLessonMatcher } from "./relation_enforcer.js";
import { solve } from "./csp_solver.js";
import { occurrenceSpan } from "./card_patterns.js";

// Keep the original indices even for legacy relations without IDs.
function activeRows(school) {
  return (school.relations || []).flatMap((r, i) => r.disabled ? [] : [i]);
}

function trial(school, rows, seed, seconds) {
  const result = solve({ ...school, relations: rows.map(i => school.relations[i]) },
    { seed, timeLimitSec: seconds });
  const demand = new Map(school.lessons.map(l => [l.id, Number(l.periodsPerWeek)]));
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  for (const card of result.assignment || []) {
    demand.set(card.lessonId, demand.get(card.lessonId) - occurrenceSpan(lessons.get(card.lessonId), card));
  }
  const missing = [...demand].filter(([, periods]) => periods > 0).map(([id]) => id);
  const complete = !missing.length && !result.stats.hardConflicts && !result.stats.unplaced;
  return { missing, complete };
}

function count(map, ids) {
  for (const id of new Set(ids)) map.set(id, (map.get(id) || 0) + 1);
}

function rank(map) {
  return [...map].sort((a, b) => b[1] - a[1]);
}

export function analyzeGeneration(school, update, now = () => performance.now()) {
  const rows = activeRows(school);
  const byId = new Map(school.lessons.map(l => [l.id, l]));
  const lessons = new Map(), teachers = new Map(), classes = new Map();
  const blockers = new Map();
  const start = now();
  let runs = 0, probes = 0, complete = false;
  const report = () => ({
    runs, probes, complete, teachers: rank(teachers), classes: rank(classes),
    lessons: rank(lessons).map(([id, hits]) => ({ id, hits, blockers: blockers.get(id) || [] })),
  });

  // Reserve the final third of the 30 seconds for paired removal tests.
  // Keep seed and time limit identical on both sides of each pair.
  const seconds = rows.length ? 4 : 5;
  const samples = [];
  while (runs < (rows.length ? 5 : 6) && now() - start < 30000 - seconds * 1000) {
    const result = trial(school, rows, 101 + runs, seconds);
    samples.push({ seed: 101 + runs, missing: result.missing });
    runs++;
    complete = result.complete;
    count(lessons, result.missing);
    for (const [field, counts] of [["teacherIds", teachers], ["classIds", classes]]) {
      count(counts, result.missing.flatMap(id => byId.get(id)?.[field] || []));
    }
    update(report());
    if (complete) break;
  }
  // Prioritize rules touching the most frequently missing lessons. A rule
  // can also free space indirectly, so keep other rules in the queue.
  const ranked = rank(lessons);
  if (!ranked.length) return report();
  const queue = rows.map(row => {
    const matches = relationLessonMatcher(school.relations[row],school);
    const target = ranked.find(([id]) => matches(byId.get(id)));
    return { row, priority: target?.[1] || 0, sample: samples.find(s => s.missing.includes(target?.[0] ?? ranked[0][0])) };
  }).sort((a, b) => b.priority - a.priority);
  for (const { row, sample } of queue) {
    if (now() - start > 26000) break;
    const without = trial(school, rows.filter(i => i !== row), sample.seed, seconds);
    probes++;
    const stillMissing = new Set(without.missing);
    for (const id of sample.missing) {
      if (stillMissing.has(id)) continue;
      if (!blockers.has(id)) blockers.set(id, []);
      blockers.get(id).push(row);
    }
    update(report());
  }
  return report();
}

// Test both halves and their complements. If the conflict crosses a split,
// refine the partitions until every single deletion has been tested.
export function minimize(rows, fails) {
  let core = rows;
  let parts = 2;
  while (core.length > 1) {
    const halves = Array.from({ length: parts }, (_, i) =>
      core.slice(Math.floor(i * core.length / parts), Math.floor((i + 1) * core.length / parts)));
    const smaller = halves.find(fails) || (parts > 2 &&
      halves.map(group => core.filter(i => !group.includes(i))).find(fails));
    if (smaller) {
      core = smaller;
      parts = 2;
    } else if (parts === core.length) break;
    else parts = Math.min(core.length, parts * 2);
  }
  return core;
}

function* subsets(rows, size, from = 0) {
  if (!size) { yield []; return; }
  for (let i = from; i <= rows.length - size; i++) {
    for (const rest of subsets(rows, size - 1, i + 1)) yield [rows[i], ...rest];
  }
}

export function extendedTests(school, update) {
  const rows = activeRows(school);
  const cache = new Map();
  let best = null;
  const fails = group => {
    const key = group.join(",");
    if (!cache.has(key)) {
      const failed = !trial(school, group, 101, 2).complete;
      cache.set(key, failed);
      if (failed && (!best || group.length < best.length)) best = group;
      update({ checked: cache.size, size: group.length, best });
    }
    return cache.get(key);
  };
  if (!fails(rows)) return { complete: true };
  if (fails([])) return { baselineFailed: true };
  const core = minimize(rows, fails);
  // A deletion-minimal set can hide a smaller, independent conflict.
  // Search by cardinality while the worker's wall-clock budget allows.
  for (let n = 1; n < core.length; n++) {
    for (const group of subsets(rows, n)) if (fails(group)) return { best: group };
  }
  return { best: core };
}
