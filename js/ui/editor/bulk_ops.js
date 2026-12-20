import { cardPeriodReader, occurrenceSpan } from "../../solver/card_patterns.js";
// Bulk grid operations (gaps #6/#7) — pure transforms over school.cards.
//
// A "block" is one occurrence of a lesson: a double stored as one card per
// period moves as a unit (start period + span). All transforms return a NEW
// cards array plus moved/skipped reports; the editor applies the result in
// a single APP.mutate so the whole bulk op is one undo step.
//
// Respected everywhere: locked cards/blocks are skipped, fixed lessons are
// skipped, doubles move as blocks, n_18 parallel sets expand to siblings,
// holiday-blocked (week,term,weekday) cells are never targeted, and targets
// occupied by non-moving cards (teacher/class/room, slice-aware) are
// reported as conflicts instead of applied.
import { holidayBlockedCells, lessonSliceIndexes, timeOffState, UNAVAILABLE } from "../../solver/time_off.js";

export function cardKey(card) {
  return `${card.lessonId}|${card.day}|${card.period}`;
}

export function lessonSpanOf(lesson) {
  if (!lesson) return 1;
  return Math.max(1, lesson.lessonLength || lesson.periodsPerCard || (lesson.isLabDouble ? 2 : 1));
}

export function groupBlocks(cards, lessonsById) {
  const byLessonDay = new Map();
  for (const c of cards || []) {
    const k = `${c.lessonId}|${c.day}`;
    if (!byLessonDay.has(k)) byLessonDay.set(k, []);
    byLessonDay.get(k).push(c);
  }
  const blocks = [];
  for (const [k, rows] of byLessonDay) {
    const [lessonId, day] = k.split("|");
    const lesson = lessonsById.get(lessonId);
    const span = lessonSpanOf(lesson);
    const sorted = [...rows].sort((a, b) => a.period - b.period);
    let i = 0;
    while (i < sorted.length) {
      const start = Number(sorted[i].period);
      const blockRows = [sorted[i]];
      let j = i + 1;
      while (!sorted[i].span && j < sorted.length && !sorted[j].span && Number(sorted[j].period) === start + blockRows.length && blockRows.length < span) {
        blockRows.push(sorted[j]);
        j++;
      }
      blocks.push({
        key: `${lessonId}|${day}|${start}`,
        lessonId, lesson,
        day: Number(day),
        start,
        // A lone row is a whole block placed by Generate, so it has its lesson's length.
        span: sorted[i].span || (blockRows.length > 1 ? blockRows.length : occurrenceSpan(lesson, sorted[i])),
        rows: blockRows,
        locked: blockRows.some((r) => r.locked),
      });
      i = j;
    }
  }
  return blocks;
}

export function expandParallelSets(school, cards, selectedKeys) {
  const wanted = new Set(selectedKeys || []);
  const lessonIds = new Set([...wanted].map((k) => String(k).split("|")[0]));
  const out = new Set(wanted);
  for (const rel of school.relations || []) {
    if (!rel || rel.disabled || rel.typ !== "n_18") continue;
    const members = rel.lessonids || [];
    if (!members.some((id) => lessonIds.has(id))) continue;
    for (const c of cards || []) {
      if (members.includes(c.lessonId)) out.add(cardKey(c));
    }
  }
  return out;
}

function inferTermCount(school) {
  // Mirror time_off._inferAxisCount: terms array length, defs bits lengths,
  // and vals joins all count (bulk's old defs-only version diverged when a
  // school carried terms without termsDefs).
  let n = Array.isArray(school.terms) ? school.terms.length : 0;
  for (const d of school.termsDefs || []) {
    const raw = String(d?.bits ?? d?.terms ?? (Array.isArray(d?.vals) ? d.vals.join(",") : ""));
    for (const g of raw.split(",")) n = Math.max(n, g.trim().length);
  }
  return Math.max(1, n);
}

function slicesOverlap(a, b) {
  if (!a || !b) return true;
  const setB = new Set(b);
  return a.some((s) => setB.has(s));
}

/**
 * Plan again without every block that has to stay, until none does: a selected
 * card that is locked or does not fit still holds its slot.
 */
function planMoves(school, cards, blocks, targetOf) {
  const skipped = [];
  let active = blocks;
  for (;;) {
    const plan = planOnce(school, cards, active, targetOf);
    skipped.push(...plan.skipped);
    if (!plan.skipped.length) return { ...plan, skipped };
    const stay = new Set(plan.skipped.map((x) => x.key));
    active = active.filter((b) => !stay.has(b.key));
  }
}

function planOnce(school, cards, blocks, targetOf) {
  const lessonsById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const days = Math.max(1, parseInt(school.daysPerWeek, 10)
    || (school.days || []).length || 6);
  const teachingPeriods = new Set((school.bell?.periods || [])
    .filter((p) => p && p.isTeaching !== false)
    .map((p) => Number(p.index)));
  const holidayCells = holidayBlockedCells(school);
  const termCount = inferTermCount(school);
  // Supervision duties (classroomsupervisions) occupy their teacher at
  // (day, period): bulk targets on a duty slot are conflicts, matching the
  // CKritSluzba verification rule the solver-generated duties must satisfy.
  const dutyKeys = new Set();
  for (const s of school.classroomsupervisions || []) {
    const tid = s.teacherId ?? s.teacherid;
    if (tid == null || s.day == null || s.period == null) continue;
    dutyKeys.add(`${tid}|${s.day}|${s.period}`);
  }
  const sliceCache = new Map();
  const slicesOf = (lesson) => {
    if (!lesson) return [0];
    if (!sliceCache.has(lesson.id)) sliceCache.set(lesson.id, lessonSliceIndexes(school, lesson));
    return sliceCache.get(lesson.id);
  };
  const moving = new Set(blocks.flatMap((b) => b.rows));
  // Occupancy of non-moving cards per (day, period).
  const occ = new Map();
  const periodsOf = cardPeriodReader(cards);
  for (const c of cards || []) {
    if (moving.has(c)) continue;
    const lesson = lessonsById.get(c.lessonId);
    for (const period of periodsOf(lesson, c)) {
      const k = `${c.day}|${period}`;
      if (!occ.has(k)) occ.set(k, []);
      occ.get(k).push({ card: c, lesson, slices: slicesOf(lesson) });
    }
  }
  const planned = [];
  const skipped = [];
  const claimed = new Map(); // `${day}|${period}` -> entries[] of planned blocks
  for (const block of blocks) {
    const lesson = block.lesson;
    if (block.locked) { skipped.push({ key: block.key, reason: "locked" }); continue; }
    if (lesson && (lesson.fixedDay != null || lesson.fixedPeriod != null)) {
      skipped.push({ key: block.key, reason: "fixed" });
      continue;
    }
    const target = targetOf(block);
    if (!target) { skipped.push({ key: block.key, reason: "outside-grid" }); continue; }
    if (target.day === block.day && target.start === block.start) {
      skipped.push({ key: block.key, reason: "unchanged" });
      continue;
    }
    const { day, start } = target;
    if (day < 0 || day >= days) { skipped.push({ key: block.key, reason: "outside-grid" }); continue; }
    const targetPeriods = Array.from({ length: block.span }, (_, i) => start + i);
    if (teachingPeriods.size && targetPeriods.some((p) => !teachingPeriods.has(p))) {
      skipped.push({ key: block.key, reason: "outside-grid" });
      continue;
    }
    if (holidayCells.size && lesson) {
      const blockedDay = slicesOf(lesson).some((sl) =>
        holidayCells.has(`${Math.floor(sl / termCount)}|${sl % termCount}|${day}`));
      if (blockedDay) { skipped.push({ key: block.key, reason: "holiday" }); continue; }
    }
    const off = [...(school.teachers || []).filter((t) => lesson?.teacherIds?.includes(t.id)),
      ...(school.classes || []).filter((c) => lesson?.classIds?.includes(c.id))];
    if (off.some((e) => e.timeOff && targetPeriods.some((p) => timeOffState(e.timeOff, day, p) === UNAVAILABLE))) {
      skipped.push({ key: block.key, reason: "unavailable" });
      continue;
    }
    const mySlices = slicesOf(lesson);
    let conflict = false;
    for (const p of targetPeriods) {
      if (dutyKeys.size && (lesson?.teacherIds || []).some((t) => dutyKeys.has(`${t}|${day}|${p}`))) {
        conflict = true; break;
      }
      const entries = [...(occ.get(`${day}|${p}`) || []), ...(claimed.get(`${day}|${p}`) || [])];
      for (const e of entries) {
        if (!slicesOverlap(mySlices, e.slices)) continue;
        const otherTeachers = e.lesson?.teacherIds || [];
        if ((lesson?.teacherIds || []).some((t) => otherTeachers.includes(t))) { conflict = true; break; }
        const otherClasses = e.lesson?.classIds || [];
        if ((lesson?.classIds || []).some((c) => otherClasses.includes(c))) { conflict = true; break; }
        const myRoom = block.rows[0].classroomId || lesson?.preferredRoomId;
        const otherRoom = e.card.classroomId || e.lesson?.preferredRoomId;
        if (myRoom && otherRoom && myRoom === otherRoom) { conflict = true; break; }
      }
      if (conflict) break;
    }
    if (conflict) { skipped.push({ key: block.key, reason: "conflict" }); continue; }
    for (const p of targetPeriods) {
      const k = `${day}|${p}`;
      if (!claimed.has(k)) claimed.set(k, []);
      claimed.get(k).push({ card: block.rows[0], lesson, slices: mySlices });
    }
    planned.push({ block, day, start });
  }
  const newCards = (cards || []).map((c) => {
    const move = planned.find((m) => m.block.rows.includes(c));
    if (!move) return c;
    const offset = Number(c.period) - move.block.start;
    return { ...c, day: move.day, period: move.start + offset };
  });
  return { cards: newCards, moved: planned.length, skipped, planned };
}

function selectedBlocks(school, cards, keys) {
  const lessonsById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const all = groupBlocks(cards, lessonsById);
  const wanted = new Set(keys || []);
  // A key may name any row of a block; expand to the whole block.
  const byRow = new Map();
  for (const b of all) for (const r of b.rows) byRow.set(cardKey(r), b);
  const chosen = new Map();
  for (const k of wanted) {
    const b = byRow.get(k);
    if (b) chosen.set(b.key, b);
  }
  return [...chosen.values()];
}

export function moveBlocksByOffset(school, cards, keys, { dDay = 0, dPeriod = 0 } = {}) {
  const expanded = expandParallelSets(school, cards, keys);
  const blocks = selectedBlocks(school, cards, expanded);
  return planMoves(school, cards, blocks, (b) => ({ day: b.day + dDay, start: b.start + dPeriod }));
}

export function swapDays(school, cards, keys, dayA, dayB) {
  const expanded = expandParallelSets(school, cards, keys);
  const blocks = selectedBlocks(school, cards, expanded)
    .filter((b) => b.day === dayA || b.day === dayB);
  return planMoves(school, cards, blocks, (b) => ({
    day: b.day === dayA ? dayB : dayA,
    start: b.start,
  }));
}

export function shiftDayPeriods(school, cards, keys, day, delta) {
  const expanded = expandParallelSets(school, cards, keys);
  const blocks = selectedBlocks(school, cards, expanded).filter((b) => b.day === day);
  return planMoves(school, cards, blocks, (b) => ({ day: b.day, start: b.start + delta }));
}

export function swapPeriods(school, cards, keys, periodA, periodB) {
  const expanded = expandParallelSets(school, cards, keys);
  const blocks = selectedBlocks(school, cards, expanded);
  return planMoves(school, cards, blocks, (b) => {
    const coversA = b.start <= periodA && periodA < b.start + b.span;
    const coversB = b.start <= periodB && periodB < b.start + b.span;
    if (coversA && coversB) return { day: b.day, start: b.start };
    if (coversA) return { day: b.day, start: b.start + (periodB - periodA) };
    if (coversB) return { day: b.day, start: b.start + (periodA - periodB) };
    return { day: b.day, start: b.start };
  });
}

export function allBlockKeys(school, cards) {
  const lessonsById = new Map((school.lessons || []).map((l) => [l.id, l]));
  return groupBlocks(cards, lessonsById).map((b) => b.key);
}
