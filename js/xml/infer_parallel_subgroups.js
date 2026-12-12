import { occurrenceSpan, remainingCardSpans } from "../solver/card_patterns.js";
import { parallelLessonShape, parallelRelation, subgroupDivision } from "../solver/parallel_subgroups.js";

function groupBy(items, keyFor) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFor(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

function placedShape(lesson, cards) {
  if (!cards?.length) return null;
  const key = card => JSON.stringify([card.day, card.weeks || "", card.terms || ""]);
  const sorted = cards.slice().sort((a, b) => key(a).localeCompare(key(b)) || a.period - b.period);
  const starts = [];
  if (lesson.cardPatterns?.length) {
    if (!lesson.cardPatterns.some(pattern => remainingCardSpans(pattern, cards)?.length === 0)) return null;
    starts.push(...sorted);
  } else {
    const shape = parallelLessonShape(lesson);
    if (!shape) return null;
    for (let i = 0; i < sorted.length;) {
      const first = sorted[i++];
      if (!first.span) {
        for (let j = 1; j < shape.span; j++) {
          const next = sorted[i++];
          if (!next || next.span || key(first) !== key(next) || next.period !== first.period + j) return null;
        }
      }
      if (occurrenceSpan(lesson, first) !== shape.span) return null;
      starts.push(first);
    }
    if (starts.length !== shape.count) return null;
  }
  for (let i = 1; i < starts.length; i++) {
    const prior = starts[i - 1];
    const next = starts[i];
    if (key(prior) === key(next) && next.period < prior.period + occurrenceSpan(lesson, prior)) return null;
  }
  const spans = starts.map(card => occurrenceSpan(lesson, card));
  return {
    spans: spans.slice().sort((a, b) => a - b),
    signature: starts.map((card, i) => JSON.stringify([key(card), card.period, spans[i]])),
  };
}

function disjoint(entries) {
  const ids = entries.flatMap(entry => [...entry.groupIds]);
  return new Set(ids).size === ids.length;
}

export function inferParallelSubgroups(lessons, groups, cards, relations) {
  const byId = new Map(lessons.map(lesson => [lesson.id, lesson]));
  const groupsById = new Map(groups.map(group => [group.id, group]));
  const cardsByLesson = groupBy(cards, card => card.lessonId);
  const scopeKey = (classId, division) => JSON.stringify([classId, division]);
  const explicitScopes = new Set();
  for (const relation of relations) {
    if (relation.typ !== "n_18") continue;
    for (const classId of relation.classids || []) {
      for (const id of relation.lessonids || []) {
        const lesson = byId.get(id);
        const member = lesson && subgroupDivision(lesson, classId, groupsById);
        if (member) explicitScopes.add(scopeKey(classId, member.division));
      }
    }
  }

  const candidates = [];
  for (const lesson of lessons) {
    const shape = placedShape(lesson, cardsByLesson.get(lesson.id));
    if (!shape) continue;
    for (const classId of lesson.classIds) {
      const member = subgroupDivision(lesson, classId, groupsById);
      if (!member || explicitScopes.has(scopeKey(classId, member.division))) continue;
      candidates.push({ lesson, classId, ...member, ...shape });
    }
  }

  const sets = [];
  const nearMisses = [];
  for (const entries of groupBy(candidates, c => JSON.stringify([c.classId, c.division, c.spans])).values()) {
    const clusters = [...groupBy(entries, entry => JSON.stringify(entry.signature)).values()];
    const { classId, division } = entries[0];
    for (const cluster of clusters) {
      if (cluster.length >= 2 && disjoint(cluster)) {
        sets.push(parallelRelation(classId, cluster.map(entry => entry.lesson)));
      }
    }
    for (let i = 0; i < clusters.length; i++) {
      const a = clusters[i];
      const slots = new Set(a[0].signature);
      for (const b of clusters.slice(i + 1)) {
        if (b[0].signature.filter(slot => !slots.has(slot)).length !== 1) continue;
        const members = [...a, ...b];
        if (disjoint(members)) nearMisses.push({ classId, division, lessonIds: members.map(e => e.lesson.id) });
      }
    }
  }
  relations.push(...sets);
  return { created: sets.length, nearMisses };
}
