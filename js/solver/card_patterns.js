// A pattern is a multiset of occurrence lengths. Every alternative covers
// the same weekly period demand. The scalar fields remain the legacy format.
export function parseCardPatterns(text, periodsPerWeek, options = {}) {
  const choices = String(text).trim().split(/\s*(?:\||\bor\b|;)\s*/i);
  const patterns = [];
  const seen = new Set();
  for (const choice of choices) {
    if (!/^\d+(?:\s*\+\s*\d+)*$/.test(choice)) throw new Error("Enter card lengths like 1+2+2, with | between alternatives.");
    const spans = choice.split("+").map(Number);
    // The lesson form keeps the order that was typed; callers that only know
    // a pattern as a multiset still get the old sorted form.
    if (!options.keepOrder) spans.sort((a, b) => a - b);
    if (!spans.every(n => Number.isInteger(n) && n >= 1 && n <= 30)) {
      throw new Error("Each card length must be between 1 and 30 periods.");
    }
    if (spans.reduce((sum, n) => sum + n, 0) !== Number(periodsPerWeek)) {
      throw new Error("Each pattern must add up to the periods per week.");
    }
    const key = options.keepOrder ? spans.join("+") : spans.slice().sort((a, b) => a - b).join("+");
    if (!seen.has(key)) patterns.push(spans);
    seen.add(key);
  }
  return patterns;
}

export function formatCardPatterns(patterns) {
  return (patterns || []).map(spans => spans.join("+")).join(" | ");
}

export function legacyCardSpan(lesson) {
  return Number(lesson?.lessonLength) || Number(lesson?.periodsPerCard) || (lesson?.isLabDouble ? 2 : 1);
}

export function occurrenceSpan(lesson, card) {
  return Number(card?.span) || (lesson?.cardPatterns?.length ? 1 : legacyCardSpan(lesson));
}

/**
 * Returns (lesson, card) => the periods that card fills, for these cards.
 * Imported doubles have one row per period, so a row next to another row of
 * its lesson fills only its own. Generated doubles have one row for the block.
 */
export function cardPeriodReader(cards) {
  const key = (card, period) => `${card.lessonId}|${card.day}|${period}`;
  const rows = new Set((cards || []).map(card => key(card, card.period)));
  return (lesson, card) => {
    const span = occurrenceSpan(lesson, card);
    if (!card.span && (rows.has(key(card, card.period - 1)) || rows.has(key(card, card.period + 1)))) return [card.period];
    return Array.from({ length: span }, (_, offset) => card.period + offset);
  };
}

/**
 * The rooms a placed card is in. The imported list counts only while it still
 * starts with the card's own room: after a room change it names the old ones.
 */
export function cardRooms(card) {
  const rooms = card?._cardRoomIds;
  if (card?.classroomId && card.classroomId === rooms?.[0]) return [...new Set(rooms)];
  return card?.classroomId ? [card.classroomId] : [];
}

/** Does this card fill that period? The same answer as cardPeriodReader, for a single card. */
export function cardFills(cards, lessonById, card, day, period) {
  if (card.day !== day || card.period > period) return false;
  if (card.period === period) return true;
  if (period >= card.period + occurrenceSpan(lessonById[card.lessonId], card)) return false;
  return !!card.span || !cards.some((c) => c !== card && c.lessonId === card.lessonId && c.day === day
    && Math.abs(c.period - card.period) === 1);
}

/**
 * One entry for every period a card fills. An imported double already has a row
 * per period; a generated one is a single row with a span, and reading only its
 * first period left its teacher "free" in the second. Later periods get an id of
 * their own, so that each can be covered, moved or cancelled by itself.
 */
export function cardPeriods(cards, lessonOf) {
  const periodsOf = cardPeriodReader(cards);
  return (cards || []).flatMap((card) => {
    const lesson = lessonOf(card);
    if (!lesson) return [];
    if (card.day == null || card.period == null) return [{ card, lesson }];
    return periodsOf(lesson, card).map((period, i) => {
      if (!i) return { card, lesson };
      const id = card.cardId || card.id;
      return { card: { ...card, period, span: undefined, id: undefined, cardId: id ? `${id}@${period}` : undefined }, lesson };
    });
  });
}

/** The school's cards with one row for every period they fill, for lists, exports and prints. */
export function periodCards(school) {
  const byId = new Map((school?.lessons || []).map((l) => [l.id, l]));
  return cardPeriods(school?.cards, (c) => byId.get(c.lessonId) || byId.get(String(c.lessonId).replace(/#\d+$/, ""))).map((row) => ({ ...row.card, span: undefined }));
}

/** cardsByClass, cardsByTeacher and cardsByRoom, with names, one entry per period. */
export function indexCards(cards, { lessonById, subjectById, teacherById, classById, classroomById }) {
  const cardsByClass = Object.create(null), cardsByTeacher = Object.create(null), cardsByRoom = Object.create(null);
  const add = (map, id, entry) => { (map[id] = map[id] || []).push(entry); };
  const names = (ids, byId) => ids.map((id) => byId[id]?.name).filter(Boolean);
  for (const { card, lesson } of cardPeriods(cards, (c) => lessonById[c.lessonId])) {
    const subject = subjectById[lesson.subjectId], teacherIds = lesson.teacherIds || [], classIds = lesson.classIds || [];
    const entry = { ...card, span: undefined, subjectId: lesson.subjectId,
      subject: subject?.name || "", subjectAbbr: subject?.abbr || subject?.name || "",
      teacherIds: teacherIds.slice(), teachers: names(teacherIds, teacherById),
      classIds: classIds.slice(), classes: names(classIds, classById),
      classroomId: card.classroomId || null, classroom: classroomById[card.classroomId]?.name || "" };
    for (const id of classIds) add(cardsByClass, id, entry);
    for (const id of teacherIds) add(cardsByTeacher, id, entry);
    if (card.classroomId) add(cardsByRoom, card.classroomId, entry);
  }
  return { cardsByClass, cardsByTeacher, cardsByRoom };
}

/**
 * Rows that only continue an imported double. Such a block has one row per
 * period, so counting rows would count the card once per period.
 */
export function continuationRows(cards, lessonById) {
  const key = (card, period) => `${card.lessonId}|${card.day}|${period}`;
  const starts = new Set();
  const tail = new Set();
  const rows = (cards || []).filter(card => card && !card.span && card.period != null
    && legacyCardSpan(lessonById[card.lessonId]) > 1).sort((a, b) => a.period - b.period);
  for (const card of rows) {
    const span = legacyCardSpan(lessonById[card.lessonId]);
    const inside = Array.from({ length: span - 1 }, (_, i) => key(card, card.period - i - 1)).some(k => starts.has(k));
    if (inside) tail.add(card); else starts.add(key(card, card.period));
  }
  return tail;
}

/** The rows of each placed block, keyed by its first row. */
export function cardBlocks(cards, lessonById) {
  const tails = continuationRows(cards, lessonById);
  const key = (card, period) => `${card.lessonId}|${card.day}|${period}`;
  const blocks = new Map(), starts = new Map();
  for (const card of cards || []) if (card && !tails.has(card)) {
    blocks.set(card, [card]);
    starts.set(key(card, card.period), card);
  }
  for (const card of tails) {
    let period = card.period - 1;
    while (!starts.has(key(card, period))) period--;
    blocks.get(starts.get(key(card, period))).push(card);
  }
  return blocks;
}

/**
 * The timetable as the generators read it: one card per placed block, locked
 * when any of its rows is. They pair cards with a lesson's weekly blocks in
 * order, so the second row of an imported double took the next block's place.
 */
export function blockSchool(school) {
  if (!school?.cards?.length) return school;
  const blocks = cardBlocks(school.cards, Object.fromEntries((school.lessons || []).map((l) => [l.id, l])));
  if (blocks.size === school.cards.length) return school;
  return { ...school, cards: [...blocks].map(([card, rows]) =>
    (!card.locked && rows.some((row) => row.locked) ? { ...card, locked: true } : card)) };
}

export function generatorCardModes(options) {
  const modes = [options.mode, options.generatorMode];
  return {
    addUnplaced: options.addUnplacedOnly === true || modes.some(mode => mode === "add_unplaced" || mode === "add_unplaced_only"),
    improveOnly: options.improveOnly === true || modes.includes("improve_only"),
  };
}

export function lessonSpans(lesson, includeEmpty = false) {
  if (lesson.cardPatterns?.length) return lesson.cardPatterns[0];
  const span = legacyCardSpan(lesson);
  const periods = Number(lesson.periodsPerWeek) || 0;
  return Array(periods > 0 || includeEmpty ? Math.max(1, Math.round(periods / span)) : 0).fill(span);
}

export function remainingCardSpans(pattern, cards) {
  const remaining = pattern.slice();
  for (const card of cards) {
    const i = remaining.indexOf(occurrenceSpan(null, card));
    if (i < 0) return null;
    remaining.splice(i, 1);
  }
  return remaining;
}

// Match existing starts to occurrences by span. Priority cards (locks) are
// matched first when a warm start contains more occurrences than the pattern.
export function matchCardSpans(spans, cards) {
  const available = cards.slice().sort((a, b) => Number(!!b.locked) - Number(!!a.locked)
    || a.day - b.day || a.period - b.period);
  return spans.map(span => {
    const index = available.findIndex(card => occurrenceSpan(null, card) === span);
    return index < 0 ? null : available.splice(index, 1)[0];
  });
}

// Keep the largest compatible subset of placed periods, prioritising locks.
export function reconcileCardPatternEdit(before, after, placed) {
  const choices = after.cardPatterns || [lessonSpans(after)];
  const rows = placed.map(card => ({ ...card, span: occurrenceSpan(before, card), card }));
  const locks = rows.filter(row => row.locked);
  let best;
  for (const pattern of choices) {
    if (remainingCardSpans(pattern, locks) === null) continue;
    const kept = matchCardSpans(pattern, rows).filter(Boolean);
    const periods = kept.reduce((sum, row) => sum + row.span, 0);
    if (!best || periods > best.periods || (periods === best.periods && kept.length > best.kept.length)) {
      best = { kept, periods };
    }
  }
  if (!best) return null;
  const keep = new Map(best.kept.map(row => [row.card, row.span]));
  return { keep, removed: placed.length - keep.size };
}

/**
 * Which placed cards still fit when a lesson's weekly count or lengths change.
 * undefined: nothing to fit. null: a locked card does not fit. Otherwise `keep`
 * maps each card that stays to the span it needs written on it (or undefined),
 * and `removed` counts the lessons taken off. Imported doubles are one row per
 * period, so their later rows follow the first one.
 */
export function fitPlacedCards(before, changes, cards) {
  const after = { ...before, ...changes };
  const shape = l => JSON.stringify([l.cardPatterns || null, Number(l.periodsPerWeek), legacyCardSpan(l)]);
  if (shape(before) === shape(after)) return undefined;
  const placed = cards.filter(c => c.lessonId === before.id && c.day != null && c.period != null);
  const tails = continuationRows(placed, { [before.id]: before });
  const edit = reconcileCardPatternEdit(before, after, placed.filter(c => !tails.has(c)));
  if (!edit) return null;
  const uniform = legacyCardSpan(after), keep = new Map();
  for (const [card, span] of edit.keep) keep.set(card, after.cardPatterns || span !== uniform ? span : undefined);
  if (!after.cardPatterns) for (const tail of tails) {
    for (const [head, span] of edit.keep) {
      if (head.day === tail.day && tail.period > head.period && tail.period < head.period + span) keep.set(tail, undefined);
    }
  }
  return { keep, removed: edit.removed };
}

export function pendingCardSpans(lesson, cards) {
  if (!lesson.cardPatterns?.length) return null;
  return lesson.cardPatterns.map(pattern => remainingCardSpans(pattern, cards)).find(Boolean) || [];
}

export function expectedCardCount(school) {
  const placed = cardsByLesson(school?.cards);
  return (school?.lessons || []).reduce((total, lesson) => {
    const cards = placed.get(lesson.id) || [];
    const pattern = lesson.cardPatterns?.find(spans => remainingCardSpans(spans, cards) !== null);
    return total + (pattern || lessonSpans(lesson)).length;
  }, 0);
}

export function cardsByLesson(cards) {
  const byLesson = new Map();
  for (const card of cards || []) {
    if (!card?.lessonId) continue;
    if (!byLesson.has(card.lessonId)) byLesson.set(card.lessonId, []);
    byLesson.get(card.lessonId).push(card);
  }
  return byLesson;
}

export function unplacedCardCount(lesson, placed) {
  const explicit = pendingCardSpans(lesson, placed);
  if (explicit) return explicit.length;
  return Math.max(0, lessonSpans(lesson).length - placed.length);
}

// Solve the disjunction using the existing fixed-shape engines. Combinations
// are generated lazily and include only patterns compatible with existing
// locks. Existing placements are preferred in modes that retain them.
export function cardPatternSearch(school, preservePlaced = false) {
  const rows = [];
  const choices = school.lessons.slice();
  const placedByLesson = new Map();
  for (const card of school.cards || []) {
    if (card.day == null || card.period == null) continue;
    const id = String(card.lessonId).replace(/#\d+$/, "");
    if (!placedByLesson.has(id)) placedByLesson.set(id, []);
    placedByLesson.get(id).push(card);
  }
  for (const [index, lesson] of school.lessons.entries()) {
    if (!lesson.cardPatterns?.length) continue;
    const cards = placedByLesson.get(lesson.id) || [];
    const locks = preservePlaced ? cards : cards.filter(card => card.locked);
    const patterns = parseCardPatterns(formatCardPatterns(lesson.cardPatterns), lesson.periodsPerWeek, { keepOrder: true })
      .filter(pattern => remainingCardSpans(pattern, locks) !== null);
    if (preservePlaced) patterns.sort((a, b) => a.length - b.length);
    rows.push({ index, lesson, patterns });
  }
  const count = rows.reduce((product, row) => product * row.patterns.length, 1);
  function* combinations() {
    if (!count) return;
    const indexes = rows.map(() => 0);
    while (true) {
      rows.forEach(({ index, lesson, patterns }, i) => {
        choices[index] = { ...lesson, cardPatterns: [patterns[indexes[i]]] };
      });
      yield { ...school, lessons: choices.slice() };
      let i = indexes.length - 1;
      while (i >= 0 && ++indexes[i] === rows[i].patterns.length) indexes[i--] = 0;
      if (i < 0) return;
    }
  }
  return { count, combinations };
}

export function betterPatternResult(candidate, current, school) {
  if (!current) return true;
  const lessons = new Map(school.lessons.map(lesson => [lesson.id, lesson]));
  const covered = result => result.assignment.reduce((sum, card) =>
    sum + occurrenceSpan(lessons.get(card.lessonId), card), 0);
  const candidateFull = candidate.stats.unplaced === 0 && candidate.stats.hardConflicts === 0;
  const currentFull = current.stats.unplaced === 0 && current.stats.hardConflicts === 0;
  const lockDifference = countRetainedPatternLocks(school, candidate.assignment)
    - countRetainedPatternLocks(school, current.assignment);
  if (lockDifference) return lockDifference > 0;
  if (candidateFull !== currentFull) return candidateFull;
  return (covered(candidate) - covered(current)
    || current.stats.hardConflicts - candidate.stats.hardConflicts
    || candidate.stats.softScore - current.stats.softScore) > 0;
}

export function incompatiblePatternResult(school, message = "The solver could not keep the existing locked card lengths.") {
  const unplaced = school.lessons.reduce((sum, lesson) => sum + lessonSpans(lesson).length, 0);
  return {
    status: "ERROR", assignment: [],
    stats: { placed: 0, unplaced, hardConflicts: 1, softScore: 0, cpStatus: "INFEASIBLE" },
    violations: [{ message }],
  };
}

export function countRetainedPatternLocks(school, assignment) {
  const patternedIds = new Set(school.lessons.filter(lesson => lesson.cardPatterns?.length).map(lesson => lesson.id));
  const key = card => `${String(card.lessonId).replace(/#\d+$/, "")}|${card.day}|${card.period}|${card.span || 1}`;
  const placed = new Set(assignment.map(key));
  return (school.cards || []).filter(card => card?.locked && card.day != null && card.period != null &&
    patternedIds.has(String(card.lessonId).replace(/#\d+$/, "")) && placed.delete(key(card))).length;
}
