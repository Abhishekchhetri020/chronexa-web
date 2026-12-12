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

function slotSignature(cards, shape) {
  if (!shape || cards?.length !== shape.count * shape.span) return null;
  const starts = [];
  const key = card => JSON.stringify([card.day, card.weeks || "", card.terms || ""]);
  const sorted = cards.slice().sort((a, b) => key(a).localeCompare(key(b)) || a.period - b.period);
  for (let i = 0; i < sorted.length; i += shape.span) {
    const first = sorted[i];
    for (let j = 1; j < shape.span; j++) {
      const next = sorted[i + j];
      if (key(first) !== key(next) || next.period !== first.period + j) return null;
    }
    starts.push(JSON.stringify([first.day, first.period, first.weeks || "", first.terms || ""]));
  }
  return new Set(starts).size === shape.count ? starts : null;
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
    if (lesson.cardPatterns?.length) continue;
    const shape = parallelLessonShape(lesson);
    const signature = slotSignature(cardsByLesson.get(lesson.id), shape);
    if (!signature) continue;
    for (const classId of lesson.classIds) {
      const member = subgroupDivision(lesson, classId, groupsById);
      if (!member || explicitScopes.has(scopeKey(classId, member.division))) continue;
      candidates.push({ lesson, classId, ...member, ...shape, signature });
    }
  }

  const sets = [];
  const nearMisses = [];
  for (const entries of groupBy(candidates, c => JSON.stringify([c.classId, c.division, c.span, c.count])).values()) {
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
