import {teacherLimits} from "./teacher_limits.js";
import { clockTable } from "./resource_clock.js";
import { weekdayBell, resolveSolverBells, parseClassTeacherGrid, classTeacherIdOf } from "./weekday_bells.js";
// SmartCspSolver — JS v1 port of the Kotlin solver.
//
// Algorithm (mirrors Kotlin):
//   1. Build a flat IntArray model from input SchoolData.
//   2. Precompute per-lesson candidate slot/room pairs (filtered by
//      required-room-type, fixed-day/period, teacher availability mask).
//   3. Root search: pick 4 deterministic seeds; for each, walk root-lesson
//      candidates in coprime-stride order; backtrack via MRV+degree.
//   4. Bitmask occupancy: one uint32 per (entity, day). Bit `p` set iff
//      that entity is busy at period p. Checks are `(mask >>> p) & 1`.
//   5. Incremental scoring: maintain per-teacher/per-day gap counts,
//      consecutive overload, subject distribution, last-period overflow,
//      and period load balance — refresh only touched cells on apply/undo.
//
// Differences from Kotlin (documented in docs/SOLVER.md):
//   - 4 branches run sequentially (no Web Worker fan-out yet).
//   - Sparse-slot conflict cache is dropped; the dense bitmask is enough.
//   - Cache-line padding (`alignedDayStride`) is omitted (irrelevant in JS).
//
// All hot loops use `(x | 0)` / typed arrays to stay in V8's fast path.

import {
  DEFAULT_SOFT_WEIGHTS, FAIL, FAIL_NAME, Weight,
  lessonStudentCount, roomMaxConcurrentLessons, roomMaxStudents as roomMaxStudentsCap, expandRoomTiers,
  buildingsAffectSolver, transferRequiredPeriods, transferBreakPrefixFor, classesNoGapsOn, roomFitsType,
  roomsPerCard,
} from "./constraints.js";

// aSc advanced conditions (a_*) that Chronexa now enforces, scored because they
// describe the SHAPE of a day/week rather than a single placement:
//   gaps      a_4 max gaps/day, a_5 max gaps/week, a_6 max consecutive,
//             a_26 minimum gap length, a_27 maximum gap length
//   ordering  a_1 cannot be on the same day (N exceptions/week),
//             a_22 cannot follow in the specified order (gap > N),
//             a_82 at least one A before B in a day,
//             a_83 at least one B after A in a day
// Scope comes from the relation row: subjectids = A set, subject2ids = B set,
// classids = classes to watch (empty = every class the lessons touch),
// param1 = the limit. A row without a usable param1 is inert, as in aSc.
// Types that carry no numeric limit — they are positional, not counted.
export const ADV_NO_PARAM = new Set(["a_11", "a_30", "a_34", "a_49", "a_55", "a_60", "a_76", "a_63", "a_64"]);

export const ADV_REL_TYPS = new Set([
  "a_1", "a_4", "a_5", "a_6", "a_22", "a_26", "a_27", "a_82", "a_83",
  // frequency caps — how often the watched lessons may (or must) appear
  "a_0", "a_3", "a_9", "a_10", "a_12", "a_13", "a_54", "a_74",
  // span / position counting
  "a_17", "a_18", "a_19", "a_21", "a_67", "a_68", "a_69", "a_70",
  // day sequencing: A/B across days, streaks and week order
  "a_11", "a_20", "a_23", "a_37", "a_40", "a_41", "a_42", "a_48", "a_57", "a_73",
  // position family: same-slot counting, A-only-where-B, allowed windows
  "a_7", "a_8", "a_30", "a_34", "a_60", "a_32", "a_33",
  // room / building family
  "a_24", "a_25", "a_39", "a_43", "a_58",
  // periods spent in the selected classrooms
  "a_50", "a_51",
  // remaining counted families: day/week minimum variants, batch minimums,
  // gap filling, distinct-subject runs, unordered adjacency, building changes
  "a_29", "a_31", "a_38", "a_36", "a_49", "a_56", "a_76", "a_85", "a_15", "a_16",
  // last buildable group: symmetry, block shapes, simultaneity, distances
  "a_14", "a_55", "a_59", "a_75", "a_77", "a_78", "a_79", "a_80", "a_81", "a_84", "a_71", "a_72",
  // Tier-2/3 additions: pacing locks (a_63/a_64), Israel gaps (a_28),
  // max sections (a_61), multi-week min-free-days (a_86, twin of a_77)
  "a_63", "a_64", "a_28", "a_61", "a_86",
]);
import { popcount32 } from "./bitmask.js";
import { conditionalPeriods, timeOffMasks, unavailableInBlock, holidayBlockedCells } from "./time_off.js";
import { studentIndexesForLesson } from "./student_blocks.js";
import { createLearningForSchool, SolverLearning } from "./solver_learning.js";
import {
  followSideMatchers, orderedSubjects, positionStartMask, relationLessonMatcher,
  normalizeApplyTo, compileTimeMap, relationSideMatchers,
} from "./relation_enforcer.js";
import { classTeacherLoad } from "./class_teacher_rule.js";
import { assignSupervisions } from "./supervision_assign.js";
import { crossesParallelBreak, mixedParallelMismatch, parallelBreakBoundaries, parallelMembers, validParallelShape } from "./parallel_subgroups.js";


import { betterPatternResult, cardPatternSearch, incompatiblePatternResult, generatorCardModes, lessonSpans, matchCardSpans, blockSchool } from "./card_patterns.js";

export const VERSION = "js-csp-1.0.0";

// ---------------------------------------------------------------------------
// Deterministic hashing for tie-breaks and candidate strides.
// ---------------------------------------------------------------------------

// 32-bit deterministic mix of three ints (murmur-style finalizer). Replaces
// the BigInt mix64 path: this runs once per unassigned lesson per search node,
// and BigInt allocation there dominated selectByMrvDegree's cost.
function mix32tie(a, b, c) {
  let h = (a ^ Math.imul(b | 0, 0x85ebca6b) ^ Math.imul(c | 0, 0xc2b2ae35)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 13), 0x45d9f3b);
  return ((h ^ (h >>> 16)) & 0x7fffffff);
}

function gcd(a, b) {
  a = a | 0; b = b | 0;
  while (b !== 0) { const t = a % b; a = b; b = t; }
  return a >= 0 ? a : -a;
}

function deterministicStep(hash, size) {
  if (size <= 1) return 1;
  let step = (hash | 0) % size;
  if (step === 0) step = 1;
  while (gcd(step, size) !== 1) {
    step += 1;
    if (step >= size) step = 1;
  }
  return step;
}

// ---------------------------------------------------------------------------
// SchoolData (DATA_SHAPES.md) → internal flat model.
// ---------------------------------------------------------------------------

/**
 * Build a flat solver model from the canonical SchoolData input.
 * Inputs:
 *   school (SchoolData) — see docs/DATA_SHAPES.md
 * Returns:
 *   { model, lessonInputs } — `model` is the flat IntArray-style record
 *   used by the search; `lessonInputs` keeps the originals so we can
 *   round-trip ids in the response.
 */
function buildModel(school, { relationTest = false } = {}) {
  const days = inferDays(school);
  const periodsPerDay = inferPeriodsPerDay(school, relationTest);
  if (periodsPerDay > 30) {
    // We store occupancy in a uint32; bit 31 is signed-trap. Cap at 30.
    throw new Error(`periodsPerDay must be <= 30 for uint32 occupancy (got ${periodsPerDay})`);
  }
  const totalSlots = days * periodsPerDay;

  const teacherIds = school.teachers.map(t => t.id);
  const classIds = school.classes.map(c => c.id);
  const roomIds = school.classrooms.map(r => r.id);
  const subjectIds = school.subjects.map(s => s.id);

  // Per-class bell schedule mask (Top-30 #3). Bit p set iff period index
  // p is a teaching period in the class's bell. Default = school.bell.
  // Classes with bellId pointing at school.bells[] get their bell's
  // period set; classes without a bellId inherit the school default.
  // canPlace() reads classValidPeriodMask[c] and rejects placements
  // outside it (e.g. primary class can't be placed in period 8 if its
  // bell only has 6 periods).
  const _bellsList = Array.isArray(school.bells) ? school.bells : [];
  const _defaultBellPeriods = (school.bell && Array.isArray(school.bell.periods))
    ? school.bell.periods
    : (_bellsList[0] && _bellsList[0].periods) || [];
  function _maskFromPeriods(periods) {
    let m = 0;
    if (!Array.isArray(periods)) return m;
    for (const p of periods) {
      // Phase 2.1 (audit #5): isTeaching:false periods must NOT be
      // placeable, including when they appear in the school default bell.
      // Strict check keeps legacy data (no isTeaching field → undefined)
      // working while explicitly barring anything marked non-teaching.
      if (p.isTeaching === false) continue;
      // Period.index is 1-based in the data model; canPlace uses 0-based p.
      const pi = ((p.index | 0) - 1);
      if (pi >= 0 && pi < periodsPerDay) m = (m | (1 << pi)) >>> 0;
    }
    return m;
  }
  const weekdayMasks = Array.from({ length: days }, (_, day) => {
    const profile = weekdayBell(school, day);
    return profile ? _maskFromPeriods(profile.periods) : 0xffffffff;
  });
  const _defaultMask = _maskFromPeriods(_defaultBellPeriods);
  const classValidPeriodMask = new Uint32Array(classIds.length);
  const emptyBellWarnings = new Map();
  const _emptyBellSeen = new Map();
  function recordEmptyBellWarning(bellId, cls) {
    const key = bellId || "__default__";
    let warning = emptyBellWarnings.get(key);
    if (!warning) {
      warning = {
        ruleId: "EMPTY_BELL_MASK",
        bellId: bellId ?? null,
        message: bellId
          ? `Class bell "${bellId}" produced empty mask; using ${_defaultMask ? "school default bell" : "ALL periods"}. Check bell definition.`
          : "School default bell produced empty mask; using ALL periods. Check school.bell.",
        affectedClassIds: [],
      };
      emptyBellWarnings.set(key, warning);
      _emptyBellSeen.set(key, new Set());
    }
    if (cls && cls.id) {
      const seen = _emptyBellSeen.get(key);
      if (!seen.has(cls.id)) {
        seen.add(cls.id);
        warning.affectedClassIds.push(cls.id);
      }
    }
  }
  for (let i = 0; i < classIds.length; i++) {
    const cls = school.classes[i];
    let mask = _defaultMask;
    if (cls && cls.bellId) {
      const bell = _bellsList.find(b => b.id === cls.bellId);
      if (bell) mask = _maskFromPeriods(bell.periods);
    }
    // Audit #5: distinguish "bell was empty in source data" (misconfig —
    // fall back to default) from "bell is non-empty but all periods are
    // non-teaching" (no valid placement exists — the mask must be 0).
    // The fallback was previously `mask || _defaultMask || allPeriods —`
    // which collapsed an all-break bell to the all-periods mask and made
    // break slots bookable. That was a live bug: any card in a school
    // whose bell only has breaks landed there.
    const effectivePeriods = (cls && cls.bellId)
      ? (_bellsList.find(b => b.id === cls.bellId)?.periods)
      : _defaultBellPeriods;
    const hasDefinedPeriods = Array.isArray(effectivePeriods) && effectivePeriods.length > 0;
    const isAllNonTeaching = hasDefinedPeriods && !effectivePeriods.some(p => p.isTeaching !== false);
    if (isAllNonTeaching) {
      classValidPeriodMask[i] = 0;
    } else {
      classValidPeriodMask[i] = mask || _defaultMask || ((1 << periodsPerDay) - 1) >>> 0;
    }
    // Phase 5: warn once per school when a bell resolves to an empty mask.
    if (!mask && cls && cls.bellId) {
      recordEmptyBellWarning(cls.bellId, cls);
    } else if (!mask && cls && !cls.bellId && !_defaultMask) {
      recordEmptyBellWarning(null, cls);
    }
  }
  const schoolPeriodMask = _defaultBellPeriods.length ? _defaultMask : (1 << periodsPerDay) - 1;
  const modelWarnings = Array.from(emptyBellWarnings.values());

  const teacherIdx = new Map(teacherIds.map((id, i) => [id, i]));
  const classIdx = new Map(classIds.map((id, i) => [id, i]));
  const roomIdx = new Map(roomIds.map((id, i) => [id, i]));
  const subjectIdx = new Map(subjectIds.map((id, i) => [id, i]));

  // Lessons are expanded by periodsPerWeek / periodsPerCard — one solver-
  // lesson per SESSION. A lab-double (isLabDouble = true) consumes 2
  // consecutive periods per session, so a lesson with periodsperweek=2 +
  // periodspercard=2 expands to 1 session (not 2). Without this divide,
  // warm-start places the first session, applySingle marks BOTH periods
  // teacher-busy via the lab-double extension, and the second pseudo-
  // session can't place at the same teacher slot.
  // Per-session locks from cards[].locked (MC13). The UI's "Lock" action
  // (inspector, AI → Lock all placed cells) sets card.locked = true with the
  // stated intent that the solver respects them — but the solver never read
  // the flag, so locks silently did nothing. Locked cards are collected per
  // source lesson, sorted (day, period), and pin the lesson's sessions in
  // order: the i-th locked card fixes the i-th expanded session. Locked
  // cards take precedence over the lesson-level fixedDay/fixedPeriod anchor
  // (they are the more specific, more recent user action). Slot-only pin —
  // the room may still be reassigned by the solver.
  const lockedCardsByLesson = Object.create(null);
  if (Array.isArray(school.cards)) {
    for (const c of school.cards) {
      if (!c || !c.locked || !c.lessonId) continue;
      const baseId = String(c.lessonId).replace(/#\d+$/, "");
      (lockedCardsByLesson[baseId] = lockedCardsByLesson[baseId] || []).push(c);
      if (baseId !== c.lessonId) {
        (lockedCardsByLesson[c.lessonId] = lockedCardsByLesson[c.lessonId] || []).push(c);
      }
    }
    for (const k in lockedCardsByLesson) {
      lockedCardsByLesson[k].sort((a, b) => (a.day - b.day) || (a.period - b.period));
    }
  }

  // aSc daysdefid — a lesson may be restricted to a SET of weekdays (its day
  // pattern). "Monday" (days="100000") means the lesson may only sit on Monday;
  // "Every day" / absent means no restriction. The pattern was editable, saved,
  // exported to XML and shown in the Lessons table, but neither solver read it,
  // so a "Monday only" lesson was happily timetabled on Friday (B2).
  const daysDefById = Object.create(null);
  for (const dd of (school.daysDefs || school.days || [])) {
    if (dd && dd.id) daysDefById[dd.id] = dd;
  }
  // aSc packs a pattern as one bit per weekday, comma-separated for combined
  // day groups ("100000,010000" = Any day = Mon or Tue). The union is the
  // allowed set. Returns 0 for "no restriction" so the hot path stays cheap.
  const allowedDayMaskFor = (l) => {
    const def = l && l.daysDefId ? daysDefById[l.daysDefId] : null;
    if (!def) return 0;
    const bits = String(def.bits != null ? def.bits : (def.days != null ? def.days : "")).trim();
    if (!bits) return 0;
    let mask = 0;
    for (const group of bits.split(",")) {
      const g = group.trim();
      for (let i = 0; i < g.length; i++) if (g[i] === "1") mask |= (1 << i);
    }
    return mask >>> 0;
  };

  // Multi-week & multi-term pattern resolution (aSc weeksdefs / termsdefs).
  // A school with W weeks and T terms spans S = W * T calendar slices (s = w * T + t).
  // Disjoint week/term patterns (e.g. Week A "10" vs Week B "01", or Term 1 vs Term 2)
  // can co-occupy the exact same (day, period) for a teacher, class, or classroom.
  const weeksDefById = Object.create(null);
  for (const wd of (school.weeksDefs || [])) { if (wd && wd.id) weeksDefById[wd.id] = wd; }
  const termsDefById = Object.create(null);
  for (const td of (school.termsDefs || [])) { if (td && td.id) termsDefById[td.id] = td; }
  const inferCount = (arr, defs) => {
    let n = Array.isArray(arr) ? arr.length : 0;
    for (const d of (defs || [])) {
      const raw = String(d && (d.bits != null ? d.bits : (d.weeks != null ? d.weeks : (d.terms != null ? d.terms : (Array.isArray(d.vals) ? d.vals.join(",") : "")))) || "");
      for (const g of raw.split(",")) {
        const len = g.trim().length;
        if (len > n) n = len;
      }
    }
    return Math.max(1, n);
  };
  const weekCount = inferCount(school.weeks, school.weeksDefs);
  const termCount = inferCount(school.terms, school.termsDefs);
  const sliceCount = weekCount * termCount;
  const multiSlice = sliceCount > 1 && sliceCount <= 31;

  const parseCalendarMask = (def, count, fallbackBits) => {
    const full = count >= 31 ? 0x7FFFFFFF : (((1 << count) - 1) >>> 0);
    const raw = def
      ? String(def.bits != null ? def.bits : (def.weeks != null ? def.weeks : (def.terms != null ? def.terms : (Array.isArray(def.vals) ? def.vals.join(",") : "")))).trim()
      : String(fallbackBits || "").trim();
    if (!raw) return full;
    let mask = 0;
    for (const group of raw.split(",")) {
      const g = group.trim();
      for (let i = 0; i < g.length && i < count; i++) {
        if (g[i] === "1") mask |= (1 << i);
      }
    }
    return (mask >>> 0) || full;
  };
  const buildSliceMask = (wMask, tMask) => {
    let sm = 0;
    for (let w = 0; w < weekCount; w++) {
      if (((wMask >>> w) & 1) === 0) continue;
      for (let t = 0; t < termCount; t++) {
        if (((tMask >>> t) & 1) === 0) continue;
        sm |= (1 << (w * termCount + t));
      }
    }
    return (sm >>> 0) || 1;
  };
  const maskToBits = (mask, count) => {
    let out = "";
    for (let i = 0; i < count; i++) out += ((mask >>> i) & 1) ? "1" : "0";
    return out;
  };

  const _srcLessonById = new Map((school.lessons || []).map(x => [x.id, x]));
  const expanded = [];
  for (const l of school.lessons) {
    const spans = lessonSpans(l, true);
    const reps = spans.length;
    const locks = lockedCardsByLesson[l.id] || [];
    const lockedCards = l.cardPatterns?.length ? matchCardSpans(spans, locks) : locks;
    const ownRooms = roomsPerCard(l, reps, lockedCards);
    for (let i = 0; i < reps; i++) {
      const periodsPerCard = spans[i];
      // Allowed-room set, in priority order:
      //   0. requiredRoomIds — hard restriction carried by an aSc import's
      //      pinned classroomids. Wins over every UI derivation below so a
      //      dialog edit can never widen an imported pin into a choice.
      //   1. classroomIdsExpanded — user-curated via the Home/Shared/Teacher's/
      //      Subject's checkbox expansion (Top 30 #7). When set, this wins
      //      because it's the explicit user choice.
      //   2. _lessonRoomIds — XML's lesson-level classroomids list (Top 30 #6).
      //   3. preferredRoomId — single-room fallback.
      //   4. empty → no-room (homeroom) sentinel.
      // "Per-card classrooms" names the rooms of this very card, so it goes first.
      let allowedRoomIds = [];
      if (ownRooms) {
        allowedRoomIds = ownRooms[i].slice();
      } else if (Array.isArray(l.requiredRoomIds) && l.requiredRoomIds.length) {
        allowedRoomIds = l.requiredRoomIds.slice();
      } else if (Array.isArray(l.classroomIdsExpanded) && l.classroomIdsExpanded.length) {
        allowedRoomIds = l.classroomIdsExpanded.slice();
      } else if (Array.isArray(l._lessonRoomIds) && l._lessonRoomIds.length) {
        allowedRoomIds = l._lessonRoomIds.slice();
      } else if (l.preferredRoomId) {
        allowedRoomIds = [l.preferredRoomId];
      }
      // Lesson-level lock (l.fixedDay/fixedPeriod) addresses ONE slot. For a
      // multi-session lesson (reps > 1) we cannot pin every session to that
      // same slot — only one would place; the other reps would be hard-
      // unplaceable. Pin session #0 to honor the anchor; leave the rest
      // free. Per-session locks come from cards[].locked (see
      // lockedCardsByLesson above) and override the lesson-level anchor.
      let fixedDay    = (i === 0 && l.fixedDay    != null) ? (l.fixedDay    | 0) : null;
      let fixedPeriod = (i === 0 && l.fixedPeriod != null) ? (l.fixedPeriod | 0) : null;
      let fixedRoomId;
      let hardLocked = false;
      if (lockedCards[i]) {
        const lockedCard = lockedCards[i];
        fixedDay    = lockedCard.day | 0;
        fixedPeriod = lockedCard.period | 0; // 1-based, same as fixedPeriod
        if (lockedCard._mppLockRoom || ((relationTest || l.cardPatterns?.length) && placementRoomId(lockedCard))) {
          fixedRoomId = placementRoomId(lockedCard) || null;
        }
        hardLocked = !!lockedCard._mppHardLock || !!l.cardPatterns?.length;
      }
      expanded.push({
        id: reps === 1 ? l.id : `${l.id}#${i + 1}`,
        srcId: l.id,
        classIds: l.classIds || [],
        teacherIds: l.teacherIds || [],
        groupIds: l.groupIds || [],
        subjectId: l.subjectId,
        requiredRoomType: l.requiredRoomType || null,
        preferredRoomId: ownRooms ? ownRooms[i][0] || null : l.preferredRoomId || null,
        requiredRoomIds: !ownRooms && (Array.isArray(l.requiredRoomIds) && l.requiredRoomIds.length) ? l.requiredRoomIds.slice() : undefined,
        roomTiers: (() => {
          // Tier-sorted candidates: merge tier-named rooms into the
          // allowed set so a room named only in roomTiers is eligible —
          // unless a hard requiredRoomIds pin already fixed the set.
          const tm = expandRoomTiers(school, _srcLessonById.get(l.srcId) || l);
          if (!ownRooms && !(Array.isArray(l.requiredRoomIds) && l.requiredRoomIds.length)) {
            for (const rid of tm.keys()) if (!allowedRoomIds.includes(rid)) allowedRoomIds.push(rid);
          }
          return Object.fromEntries(tm);
        })(),
        allowedRoomIds,
        fixedRoomId,
        fixedDay,
        fixedPeriod,
        hardLocked,
        conditional: !!l.conditional,
        // 0 = every day; otherwise a weekday bitmask from the lesson's day pattern.
        allowedDays: allowedDayMaskFor(l),
        weekMask: parseCalendarMask(l.weeksDefId ? weeksDefById[l.weeksDefId] : null, weekCount, l.weeks),
        termMask: parseCalendarMask(l.termsDefId ? termsDefById[l.termsDefId] : null, termCount, l.terms),
        isLabDouble: periodsPerCard > 1,
        explicitSpan: !!l.cardPatterns?.length,
        occurrenceIndex: i,
        periodsPerCard,
        lessonLength: periodsPerCard,
        tags: Array.isArray(l.tags) ? l.tags.slice() : [],
      });
    }
  }
  const lessonCount = expanded.length;

  // Groups (per-class subdivisions). A real class is partitioned by zero or
  // more DIVISIONS (e.g. gender → Boys/Girls; activity → GroupA/GroupB).
  // Each student belongs to exactly one group per division, so two lessons
  // are compatible at the same slot ONLY if they share a division AND
  // their group bitmasks within that division are disjoint. Cross-division
  // lessons (Boys vs GroupA) share students and MUST conflict.
  //
  // Encoding for lessonClassGroupMask and state.classGroupOcc — packed
  // into one uint32 per (class, slot):
  //   bits  0..15  → divisionTag (0 = default/unspecified division;
  //                  0xFFFF = whole-class sentinel)
  //   bits 16..31  → bit-set of groups WITHIN that division (≤16 bits)
  //
  // canPlace flags a conflict when:
  //   either side is whole-class (divIdx === 0xFFFF), OR
  //   divisions differ (cross-division share students), OR
  //   masks intersect within the same division.
  //
  // 0xFFFF is reserved; real schools use small divisionTag integers.
  const WHOLE_CLASS_DIV = 0xFFFF;
  // For each class, build a per-division ordered list of groups so each
  // group gets a bit index local to its division (not flat across the
  // class). Cap at 16 groups per division (mask fits in 16 bits).
  const classDivisions = []; // classDivisions[c] = Map<divIdx, [{id, isEntire}]>
  for (let c = 0; c < classIds.length; c++) classDivisions.push(new Map());
  const groupBitByGroupId = Object.create(null); // groupId → { classIdx, divIdx, bit, isEntire }
  if (Array.isArray(school.groups)) {
    for (const g of school.groups) {
      const c = classIdx.get(g.classId);
      if (c == null) continue;
      const divIdx = (g.divisionTag | 0); // parser defaults to 0 when missing
      const divs = classDivisions[c];
      let bucket = divs.get(divIdx);
      if (!bucket) { bucket = []; divs.set(divIdx, bucket); }
      if (bucket.length >= 16) continue; // mask uses 16 bits per division
      const bit = bucket.length;
      bucket.push({ id: g.id, isEntire: !!g.entireClass });
      groupBitByGroupId[g.id] = {
        classIdx: c, divIdx, bit, isEntire: !!g.entireClass,
      };
    }
  }
  // Per-division "full mask" — used when a lesson references "entire class"
  // within that division. classDivisionFullMask[c].get(divIdx) → mask.
  const classDivisionFullMask = [];
  const classGroupCount = new Int32Array(classIds.length);
  for (let c = 0; c < classIds.length; c++) {
    const m = new Map();
    let total = 0;
    for (const [divIdx, bucket] of classDivisions[c].entries()) {
      const n = bucket.length;
      total += n;
      m.set(divIdx, n >= 16 ? 0xffff : ((1 << n) - 1) >>> 0);
    }
    classDivisionFullMask.push(m);
    classGroupCount[c] = total;
  }
  // Back-compat sentinel for code outside buildModel that reads
  // classFullGroupMask — keep the array but it's no longer used by the
  // packed pipeline. classGroupCount above still serves the old purpose.
  const classFullGroupMask = new Uint32Array(classIds.length); // unused, kept for export shape

  // Build flat layouts.
  const lessonClassStart = new Int32Array(lessonCount);
  const lessonClassCount = new Int32Array(lessonCount);
  const lessonTeacherStart = new Int32Array(lessonCount);
  const lessonTeacherCount = new Int32Array(lessonCount);
  const lessonSubject = new Int32Array(lessonCount);
  const lessonLabDouble = new Int32Array(lessonCount);
  const lessonSpan = new Int32Array(lessonCount);
  const lessonFixedSlot = new Int32Array(lessonCount).fill(-1);
  const lessonAllowedDays = new Uint32Array(lessonCount);   // weekday bitmask, 0 = any
  const lessonWeekMask = new Uint32Array(lessonCount);
  const lessonTermMask = new Uint32Array(lessonCount);
  const lessonSliceMask = new Uint32Array(lessonCount);
  const lessonHardLock = new Uint8Array(lessonCount);

  const lessonClassFlat = [];
  const lessonClassGroupMask = []; // parallel to lessonClassFlat
  const lessonTeacherFlat = [];
  const lessonStudents = new Int32Array(lessonCount);

  for (let i = 0; i < lessonCount; i++) {
    const l = expanded[i];
    lessonStudents[i] = lessonStudentCount(school, _srcLessonById.get(l.srcId) || l);
    lessonAllowedDays[i] = l.allowedDays || 0;
    lessonWeekMask[i] = l.weekMask || 1;
    lessonTermMask[i] = l.termMask || 1;
    lessonSliceMask[i] = buildSliceMask(lessonWeekMask[i], lessonTermMask[i]);
    if (weekCount > 1) l.weeksBits = maskToBits(lessonWeekMask[i], weekCount);
    if (termCount > 1) l.termsBits = maskToBits(lessonTermMask[i], termCount);
    lessonClassStart[i] = lessonClassFlat.length;
    for (const cid of l.classIds) {
      const ix = classIdx.get(cid);
      if (ix == null) throw new Error(`Unknown classId in lesson ${l.id}: ${cid}`);
      lessonClassFlat.push(ix);
      // Build a packed (divIdx << 16 | mask) value per (lesson, class) entry.
      // Disjointness can only be guaranteed within one division. A lesson
      // spanning several divisions, the entire class or no known groups
      // uses the whole-class sentinel and conflicts with any other group.
      let chosenDiv = -1;
      let mask = 0;
      let sawEntire = false;
      const lgIds = l.groupIds || [];
      for (const gid of lgIds) {
        const bb = groupBitByGroupId[gid];
        if (!bb || bb.classIdx !== ix) continue;
        if (bb.isEntire) { sawEntire = true; break; }
        if (chosenDiv === -1) chosenDiv = bb.divIdx;
        else if (bb.divIdx !== chosenDiv) { sawEntire = true; break; }
        mask = (mask | (1 << bb.bit)) >>> 0;
      }
      let packed;
      if (sawEntire || chosenDiv === -1 || mask === 0) {
        // Whole-class — use sentinel divIdx + bit 0 so the packed value is
        // non-zero (state.classGroupOcc tests "occ !== 0" to detect a hit).
        packed = (WHOLE_CLASS_DIV | (1 << 16)) >>> 0;
      } else {
        packed = ((chosenDiv & 0xFFFF) | ((mask & 0xFFFF) << 16)) >>> 0;
      }
      lessonClassGroupMask.push(packed);
    }
    lessonClassCount[i] = l.classIds.length;

    lessonTeacherStart[i] = lessonTeacherFlat.length;
    for (const tid of l.teacherIds) {
      const ix = teacherIdx.get(tid);
      if (ix == null) throw new Error(`Unknown teacherId in lesson ${l.id}: ${tid}`);
      lessonTeacherFlat.push(ix);
    }
    lessonTeacherCount[i] = l.teacherIds.length;

    const sIdx = subjectIdx.get(l.subjectId);
    if (sIdx == null) throw new Error(`Unknown subjectId in lesson ${l.id}: ${l.subjectId}`);
    lessonSubject[i] = sIdx;
    const span = (l.lessonLength || l.periodsPerCard || (l.isLabDouble ? 2 : 1) || 1) | 0;
    lessonSpan[i] = span;
    lessonLabDouble[i] = span > 1 ? 1 : 0;
    lessonHardLock[i] = l.hardLocked ? 1 : 0;

    if (l.fixedDay != null && l.fixedPeriod != null) {
      const d = (l.fixedDay | 0);
      const p = (l.fixedPeriod | 0) - 1; // CLASSIC fixedPeriod is 1-based
      if (d >= 0 && d < days && p >= 0 && p < periodsPerDay) {
        lessonFixedSlot[i] = d * periodsPerDay + p;
      }
    }
  }

  const lessonTeachingMask = new Uint32Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) {
    const start = lessonClassStart[i];
    let mask = lessonClassCount[i] ? classValidPeriodMask[lessonClassFlat[start]] : schoolPeriodMask;
    for (let ci = 1; ci < lessonClassCount[i]; ci++) mask &= classValidPeriodMask[lessonClassFlat[start + ci]];
    lessonTeachingMask[i] = mask;
  }

  // Room preference tiers per expanded lesson (default normal=1).
  const lessonRoomTierMap = new Uint8Array(lessonCount * Math.max(1, roomIds.length)).fill(1);
  const lessonHasOptimalRoom = new Uint8Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) {
    const tiers = expanded[i].roomTiers || {};
    let hasOpt = false;
    for (const [rid, tv] of Object.entries(tiers)) {
      const rx = roomIdx.get(rid);
      if (rx != null) {
        lessonRoomTierMap[i * roomIds.length + rx] = tv;
        if (tv === 0) hasOpt = true;
      }
    }
    if (!Object.keys(tiers).length) {
      const src = _srcLessonById.get(expanded[i].srcId);
      if (src && src.preferredRoomId
          && (((src._lessonRoomIds || []).length > 1) || ((expanded[i].allowedRoomIds || []).length > 1))) {
        const rx = roomIdx.get(src.preferredRoomId);
        if (rx != null) { lessonRoomTierMap[i * roomIds.length + rx] = 0; hasOpt = true; }
      }
    }
    lessonHasOptimalRoom[i] = hasOpt ? 1 : 0;
  }

  const { available: teacherAvailabilityMask, conditional: teacherConditionalMask } =
    timeOffMasks(school.teachers, days, periodsPerDay);
  const classTimeOff = timeOffMasks(school.classes, days, periodsPerDay);
  const subjectTimeOff = timeOffMasks(school.subjects, days, periodsPerDay);
  const roomTimeOff = timeOffMasks(school.classrooms, days, periodsPerDay);
  const hasNonTeacherTimeOff = classTimeOff.hasUnavailable || subjectTimeOff.hasUnavailable || roomTimeOff.hasUnavailable;

  // Top 30 #17 — globals.constraints Tier-1. School-wide defaults that
  // per-entity sentinels inherit when their own field is null/undefined/"*".
  // 8 supported keys: teacherMaxPerDay, teacherMaxConsecutive,
  // teacherMaxLastPeriod, teacherMaxGapsPerDay, classMaxPerDay,
  // classMaxConsecutive, classMaxGapsPerDay, subjectDailyLimit.
  // Per-entity fields still WIN when set; globals only act as fallback.
  const g = (school.globals && school.globals.constraints) || {};
  function gFallback(perEntity, key) {
    if (perEntity != null && perEntity !== "*" && perEntity !== "i") return perEntity | 0;
    if (g[key] != null && g[key] !== "*" && g[key] !== "i") return g[key] | 0;
    return -1;
  }

  // aSc question-marked cards: optional lessons plus a per-teacher cap on how
  // many of them may actually be placed (teacher.constraints.maxOnConditional).
  const lessonConditional      = new Uint8Array(lessonCount);
  const teacherConditionalDaily = new Uint8Array(teacherIds.length);
  const teacherMaxOnConditional = new Int32Array(teacherIds.length).fill(-1);

  // Teacher misc caps
  const teacherMaxPerDay      = new Int32Array(teacherIds.length).fill(-1);
  const teacherMinPerDay      = new Int32Array(teacherIds.length).fill(-1);
  const teacherMaxConsec      = new Int32Array(teacherIds.length).fill(-1);
  const teacherMaxLastPeriod  = new Int32Array(teacherIds.length).fill(-1);
  const teacherMaxGapsPerDay  = new Int32Array(teacherIds.length).fill(-1);
  const teacherMaxGapsPerWeek = new Int32Array(teacherIds.length).fill(-1);
  // The teacher Constraints dialog stores its limits under
  // `teacher.constraints.*` (aSc key names); the edit sheet uses top-level
  // fields. Top-level wins, the dialog key is the fallback.
  const tcons = (tt, key) => {
    const v = tt.constraints && tt.constraints[key];
    return v === "" || v === undefined ? null : v;
  };
  for (let t = 0; t < school.teachers.length; t++) {
    const tt = school.teachers[t];
    teacherMaxPerDay[t]     = gFallback(tt.maxPerDay ?? tcons(tt, "lessonsPerDayMax"), "teacherMaxPerDay");
    const tMin = tt.minPerDay ?? tcons(tt, "lessonsPerDayMin");
    teacherMinPerDay[t] = (tMin != null && tMin !== "" && tMin !== "*" && tMin !== "i")
      ? (parseInt(tMin, 10) | 0) : -1;
    const limits=teacherLimits(tt,school);
    teacherMaxConsec[t] = limits.consecutive;
    teacherMaxLastPeriod[t] = gFallback(tt.maxLastPeriodOverflow, "teacherMaxLastPeriod");
    teacherMaxGapsPerDay[t] = limits.daily;
    teacherMaxGapsPerWeek[t] = limits.weekly;
    teacherConditionalDaily[t] = tcons(tt,"conditionalScope")==="day" ? 1 : 0;
    const moc = tcons(tt, "maxOnConditional") ?? tcons(tt, "maxquestionmarked") ?? tcons(tt, "maxQuestionMarked");
    // "*" and "i" mean "no cap" — parseInt("*") is NaN and NaN|0 is 0, which
    // would have meant "this teacher may place no question-marked cards".
    const mocN = (moc != null && moc !== "i" && moc !== "*") ? parseInt(moc, 10) : NaN;
    teacherMaxOnConditional[t] = (Number.isFinite(mocN) && mocN >= 0) ? mocN : -1;
  }

  for (let i = 0; i < lessonCount; i++) {
    if (expanded[i] && expanded[i].conditional) lessonConditional[i] = 1;
  }

  // Class day caps default to periodsPerDay (effectively unlimited).
  const classMaxPerDay     = new Int32Array(classIds.length).fill(-1);
  const classMaxConsec     = new Int32Array(classIds.length).fill(-1);
  const classMaxGapsPerDay = new Int32Array(classIds.length).fill(-1);
  // Class daily minimum (aSc `minperiodsday`). Soft: an under-loaded day is
  // penalised, because a hard minimum makes a partially-built timetable
  // infeasible for every move while the search is still filling days.
  const classMinPerDay     = new Int32Array(classIds.length).fill(-1);
  // Class daily cap on lessons whose subject requires homework preparation
  // (aSc `maxneedspreparation` paired with `subject.constraints.homeworkPrepRequired`).
  const classMaxNeedsPrep  = new Int32Array(classIds.length).fill(-1);
  // Lunch-window bitmask per class — audit §3.8. Bit p set iff period p
  // (0-based) is INSIDE the configured [lunch_periodfrom, lunch_periodto]
  // range. The soft scorer below penalises class teaching during this
  // window so the schedule naturally leaves the lunch break free. "d"
  // (the dialog's default token) → no lunch window enforced.
  const classLunchMask = new Uint32Array(classIds.length);
  // Teaching-window mask per class — audit §3.5 (m_nMaxVyucOd/m_nMaxVyucDo).
  // Bit p set iff period p is INSIDE the allowed teaching window. The
  // soft scorer below penalises class teaching OUTSIDE this window.
  // "*" / null = no window restriction.
  const classTeachingMask = new Uint32Array(classIds.length);
  // Block-window mask per class — audit §3.7 (m_nMinBlokOd/m_nMinBlokDo).
  // Bit p set iff p is INSIDE the configured "must-have-a-block" window.
  // Soft scorer rewards classes that have at least one teaching period
  // INSIDE this window (i.e. the class has a continuous block somewhere
  // in the required range). Empty/* = no constraint.
  const classBlockMask = new Uint32Array(classIds.length);
  // Per-class behavioural toggles — audit §3.6.
  const classDruheHodiny  = new Uint8Array(classIds.length); // m_bDruheHodiny
  const classKoncitNaraz  = new Uint8Array(classIds.length); // m_bKoncitNaraz
  const classManualnyBlok = new Int8Array(classIds.length);  // m_nManualnyBlok 0/1/2
  function parseWindow(lo, hi) {
    if (lo == null || hi == null || lo === "*" || hi === "*") return 0;
    // NaN check must run BEFORE the |0 coercion — NaN|0 is 0, which silently
    // turned non-numeric input into "window starts at period 1".
    const loN = parseInt(lo, 10);
    const hiN = parseInt(hi, 10);
    if (Number.isNaN(loN) || Number.isNaN(hiN)) return 0;
    const from = (loN | 0) - 1;
    const to   = (hiN | 0) - 1;
    let m = 0;
    const a = Math.max(0, Math.min(from, to));
    const b = Math.min(periodsPerDay - 1, Math.max(from, to));
    for (let p = a; p <= b; p++) m = (m | (1 << p)) >>> 0;
    return m;
  }
  for (let c = 0; c < (school.classes || []).length; c++) {
    const cc = school.classes[c];
    const cons = (school.classes[c] && school.classes[c].constraints) || {};
    // The Class Constraints dialog keeps aSc's names (`maxperiodsday`,
    // `minperiodsday`); the edit sheet uses top-level fields. Top-level wins.
    classMaxPerDay[c]     = gFallback(cc.maxPerDay ?? cons.maxperiodsday, "classMaxPerDay");
    classMaxConsec[c]     = gFallback(cc.maxConsecutivePeriods ?? cons.maxconsecutiveperiods, "classMaxConsecutive");
    classMaxGapsPerDay[c] = gFallback(cc.maxGapsPerDay ?? cons.maxgapsday, "classMaxGapsPerDay");
    const cMin = cc.minPerDay ?? cons.minperiodsday;
    classMinPerDay[c] = (cMin != null && cMin !== "" && cMin !== "*" && cMin !== "i")
      ? (parseInt(cMin, 10) | 0) : -1;
    const cPrep = cc.maxNeedsPreparation ?? cons.maxneedspreparation;
    const cPrepN = (cPrep != null && cPrep !== "" && cPrep !== "*" && cPrep !== "i")
      ? parseInt(cPrep, 10) : NaN;
    classMaxNeedsPrep[c] = (Number.isFinite(cPrepN) && cPrepN >= 0) ? (cPrepN | 0) : -1;
    classLunchMask[c]    = parseWindow(cons.lunch_periodfrom, cons.lunch_periodto);
    classTeachingMask[c] = parseWindow(cons.m_nMaxVyucOd,     cons.m_nMaxVyucDo);
    classBlockMask[c]    = parseWindow(cons.m_nMinBlokOd,     cons.m_nMinBlokDo);
    classDruheHodiny[c]  = cons.m_bDruheHodiny ? 1 : 0;
    classKoncitNaraz[c]  = cons.m_bKoncitNaraz ? 1 : 0;
    // Gapless class days are the school-wide default for imported and
    // new schools (classesNoGapsOn: explicit setting wins; unset defaults
    // on for asc-xml imports / wizard-stamped schools). An explicit
    // per-class m_nManualnyBlok (present and non-empty, including "0")
    // always wins. Default mode 2 = gapless scorer at escalation 4.
    const _manualRaw = cons.m_nManualnyBlok;
    classManualnyBlok[c] = (_manualRaw != null && _manualRaw !== "")
      ? (parseInt(_manualRaw, 10) || 0)
      : (classesNoGapsOn(school) ? 2 : 0);
  }


  // FET-port — classroom → building index map for the teacherBuilding-
  // ChangesPenalty soft scorer. school.buildings[] is a list of named
  // buildings; classrooms reference one via classroom.buildingId.
  // Rooms without a building map to -1 (treated as same-as-previous,
  // never a "change").
  const buildings = Array.isArray(school.buildings) ? school.buildings : [];
  const buildingIdxById = Object.create(null);
  for (let b = 0; b < buildings.length; b++) buildingIdxById[buildings[b].id] = b;
  const classroomBuilding = new Int8Array(roomIds.length).fill(-1);
  let buildingCount = buildings.length;
  for (let r = 0; r < roomIds.length; r++) {
    const rm = school.classrooms[r];
    const bid = rm && (rm.buildingId || rm.buildingid);
    if (!bid) continue;
    // Synthesize an index for buildingIds with no buildings[] row (e.g.
    // incomplete XML) so building rules still see distinct buildings.
    if (buildingIdxById[bid] == null) buildingIdxById[bid] = buildingCount++;
    if (buildingIdxById[bid] < 127) classroomBuilding[r] = buildingIdxById[bid];
  }
  const _bldgSettings = school.settings || {};
  const classOneBuildingPerDay = buildingsAffectSolver(school)
    && buildingCount >= 2 && buildingCount <= 30
    && _bldgSettings.classInOneBuildingPerDay === true;
  const sset = (school.settings && typeof school.settings.maxBuildingChangesPerDay === "number")
    ? school.settings.maxBuildingChangesPerDay : -1;
  const maxBuildingChangesPerDay = sset | 0;
  // FET-port — "Min gaps between building changes": when a teacher
  // changes buildings mid-day, require at least N free periods between
  // them to walk over. Soft scorer below penalises adjacent changes.
  // transferTimePeriods (School Hub "Building transfer periods") is the
  // same requirement under its aSc name; both settings feed one gate.
  const minGapsBetweenBuildingChanges = transferRequiredPeriods(school);
  const transferBreakPrefix = transferBreakPrefixFor(school, periodsPerDay);
  const _bellByIndex = new Map(((school.bell && school.bell.periods) || []).map(p => [p.index, p]));
  const teachingPrefix = new Uint8Array(periodsPerDay + 1);
  for (let p = 0; p < periodsPerDay; p++) {
    const bp = _bellByIndex.get(p + 1);
    teachingPrefix[p + 1] = teachingPrefix[p] + (bp && bp.isTeaching === false ? 0 : 1);
  }
  // FET-port — "Min resting hours for a teacher" (measured in periods).
  const minRestingPeriods =
    ((school.settings && school.settings.minRestingPeriods) | 0) || 0;
  // Tier-B FET — per-classroom allowedTags list. Lessons whose tags
  // don't overlap with the assigned room's allowedTags get a soft penalty.
  const classroomAllowedTags = new Array(roomIds.length);
  for (let r = 0; r < roomIds.length; r++) {
    const rm = school.classrooms[r];
    classroomAllowedTags[r] = Array.isArray(rm && rm.allowedTags) ? rm.allowedTags.slice() : [];
  }
  // Tier-B FET — school mode ("morning-afternoon" or "block-planning")
  // and the afternoon cutoff period.
  const schoolMode = (school.settings && school.settings.mode) || "";
  const afternoonStartsAt = (school.settings && school.settings.afternoonStartsAt != null)
    ? (school.settings.afternoonStartsAt | 0)
    : Math.ceil(periodsPerDay / 2);
  // Tier-B FET — per-teacher "working in hourly interval max days per
  // week". Each entry: { fromPeriod, toPeriod, maxDays }.
  // aSc "Max cards on one period" per subject (subject.maxParallel); -1 = none.
  const subjectMaxParallel = new Int32Array(subjectIds.length).fill(-1);
  // aSc "Min cards on one period" (condition a_16): at least N cards of the
  // subject must share one period somewhere in the week — how a combined
  // Games/Swimming/Lab batch is kept together. Soft: it is a shape preference
  // and a hard form would block ordinary moves early in the search.
  const subjectMinParallel = new Int32Array(subjectIds.length).fill(-1);
  // aSc conditions a_32 / a_33 at subject level — "this subject may not START on
  // these periods" and "…may not END on these periods". Bit p (0-based) set =
  // banned. Stored per subject as 1-based period numbers, which is what the
  // Subject dialog shows.
  const subjectStartBan = new Int32Array(subjectIds.length).fill(0);
  const subjectEndBan   = new Int32Array(subjectIds.length).fill(0);
  const subjectHomeworkPrep = new Uint8Array(subjectIds.length);
  const subjectCanBeOverLunch = new Uint8Array(subjectIds.length);
  const subjectDoubleLessonsSpanBreaks = new Uint8Array(subjectIds.length);
  const periodsToMask = (list) => {
    if (!list) return 0;
    const arr = Array.isArray(list) ? list : String(list).split(/[,\s]+/);
    let mask = 0;
    for (const raw of arr) {
      const n = parseInt(raw, 10);
      if (Number.isFinite(n) && n >= 1 && n <= periodsPerDay) mask |= 1 << (n - 1);
    }
    return mask >>> 0;
  };
  school.subjects.forEach((sj, i) => {
    if (sj.homeworkPrepRequired || (sj.constraints && sj.constraints.homeworkPrepRequired)) {
      subjectHomeworkPrep[i] = 1;
    }
    if (sj.canBeOverLunch || (sj.constraints && sj.constraints.canBeOverLunch)) {
      subjectCanBeOverLunch[i] = 1;
    }
    const dsb = sj.doubleLessonsSpanBreaks !== undefined
      ? sj.doubleLessonsSpanBreaks
      : (sj.constraints ? sj.constraints.doubleLessonsSpanBreaks : undefined);
    if (dsb === true) subjectDoubleLessonsSpanBreaks[i] = 1;
    else if (dsb === false) subjectDoubleLessonsSpanBreaks[i] = 2;
    const v = sj.maxParallel ?? (sj.constraints && sj.constraints.maxParallel);
    if ((v | 0) > 0) subjectMaxParallel[i] = v | 0;
    const m = sj.minParallel ?? (sj.constraints && sj.constraints.minParallel);
    if ((m | 0) > 0) subjectMinParallel[i] = m | 0;
    subjectStartBan[i] = periodsToMask(sj.noStartPeriods ?? sj.constraints?.noStartPeriods);
    subjectEndBan[i]   = periodsToMask(sj.noEndPeriods ?? sj.constraints?.noEndPeriods);
  });
  // Multi-lesson classroom capacity (aSc): per-room concurrent-lesson cap
  // and summed-students cap. Defaults preserve the historical 1-per-slot
  // lock (maxConcurrentLessons 1, students unlimited).
  const roomMaxLessons = new Int16Array(roomIds.length);
  const roomMaxStudents = new Int32Array(roomIds.length);
  let hasSharedCapacityRooms = false;
  for (let r = 0; r < roomIds.length; r++) {
    const rm = school.classrooms && school.classrooms[r];
    roomMaxLessons[r] = roomMaxConcurrentLessons(rm);
    roomMaxStudents[r] = roomMaxStudentsCap(rm);
    if (roomMaxLessons[r] > 1 || roomMaxStudents[r] > 0) hasSharedCapacityRooms = true;
  }
  const classMaxDaysWeek = new Int32Array(classIds.length);
  const classMaxQuestionMarked = new Int32Array(classIds.length).fill(-1);
  for (let c = 0; c < classIds.length; c++) {
    const cls = school.classes[c];
    const cons = (cls && cls.constraints) || {};
    const raw = cons.maxdaysweek ?? cons.maxDaysPerWeek;
    const v = parseInt(raw, 10);
    classMaxDaysWeek[c] = (Number.isFinite(v) && v > 0 && raw !== "*") ? v : 0;
    const qRaw = cons.maxquestionmarked ?? cons.maxQuestionMarked;
    const qv = (qRaw != null && qRaw !== "" && qRaw !== "*" && qRaw !== "i") ? parseInt(qRaw, 10) : NaN;
    classMaxQuestionMarked[c] = (Number.isFinite(qv) && qv >= 0) ? qv : -1;
  }
  const subjectCardDistMode = new Uint8Array(subjectIds.length).fill(3); // 0=none,1=low,2=medium,3=ideal,4=ideal+
  const subjectCardDistWeight = new Float32Array(subjectIds.length).fill(1.0);
  const _DIST_MAP = { none: [0, 0.0], low: [1, 0.35], medium: [2, 0.7], ideal: [3, 1.0], "ideal+": [4, 2.0] };
  for (let s = 0; s < subjectIds.length; s++) {
    const subj = school.subjects[s];
    const raw = subj && subj.constraints && subj.constraints.cardDistribution;
    const key = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    const entry = _DIST_MAP[key];
    if (entry) {
      subjectCardDistMode[s] = entry[0];
      subjectCardDistWeight[s] = entry[1];
    }
  }
  const teacherIntervalMaxDays = new Array(teacherIds.length);
  for (let t = 0; t < teacherIds.length; t++) {
    const tch = school.teachers[t];
    const dlgMaxDays = tch && tch.constraints && tch.constraints.maxDaysPerWeek;
    teacherIntervalMaxDays[t] = (tch && tch.intervalMaxDays
      && tch.intervalMaxDays.fromPeriod != null
      && tch.intervalMaxDays.toPeriod != null
      && tch.intervalMaxDays.maxDays != null)
      ? { fromPeriod: tch.intervalMaxDays.fromPeriod | 0,
          toPeriod: tch.intervalMaxDays.toPeriod | 0,
          maxDays: tch.intervalMaxDays.maxDays | 0 }
      // Dialog "Max days per week" = the whole day as the interval.
      : (Number.isFinite(parseInt(dlgMaxDays, 10)) && dlgMaxDays !== "*")
        ? { fromPeriod: 0, toPeriod: periodsPerDay - 1, maxDays: parseInt(dlgMaxDays, 10) }
        : null;
  }
  // Item 7 — supervision criteria (read once for the soft scorer).
  const supervisionCriteria = (school.settings && school.settings.supervisionCriteria) || null;
  // Item 8 — student-elective lesson grouping for solver-side scoring.
  // For each elective subject, build the set of students enrolled in it
  // via school.studentSubjects[], then tag every lesson with that subject
  // as belonging to those students. The softscorer detects per-student
  // double-bookings using these tags.
  const studentList = Array.isArray(school.students) ? school.students : [];
  const studentIdx = Object.create(null);
  for (let si = 0; si < studentList.length; si++) studentIdx[studentList[si].id] = si;
  const studentElectiveSets = studentList.map(() => true); // length only
  const enrollBySubject = Object.create(null);
  for (const e of (school.studentSubjects || [])) {
    if (!e.subjectId || !e.studentId) continue;
    const sidx = studentIdx[e.studentId];
    if (sidx == null) continue;
    (enrollBySubject[e.subjectId] = enrollBySubject[e.subjectId] || []).push(sidx);
  }
  const lessonStudentSets = new Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) {
    const subjId = expanded[i].subjectId;
    const source = _srcLessonById.get(expanded[i].srcId);
    const enrolled = source?.seminarGroup ? studentIndexesForLesson(school, source) : enrollBySubject[subjId];
    lessonStudentSets[i] = enrolled && enrolled.length ? enrolled.slice() : null;
  }
  // Option-block hard student clashes (gap #16): when school.optionBlocks is
  // configured, a student may not be double-booked — proper tagging requires
  // the student's class to match the lesson's classes. Partner lists keep
  // the canPlace scan proportional to shared-student lessons only.
  const studentHardEnabled = Array.isArray(school.optionBlocks) && school.optionBlocks.length > 0;
  const lessonStudentHard = studentHardEnabled
    ? expanded.map(l => {
      const source = _srcLessonById.get(l.srcId);
      const idxs = studentIndexesForLesson(school, source?.seminarGroup ? source : l);
      return idxs.length ? new Set(idxs) : null;
    })
    : new Array(lessonCount).fill(null);
  const studentHardPartners = studentHardEnabled
    ? lessonStudentHard.map(() => [])
    : null;
  if (studentHardEnabled) {
    const byStudent = new Map();
    lessonStudentHard.forEach((set, li) => {
      if (!set) return;
      for (const si of set) {
        if (!byStudent.has(si)) byStudent.set(si, []);
        byStudent.get(si).push(li);
      }
    });
    lessonStudentHard.forEach((set, li) => {
      if (!set) return;
      const partners = new Set();
      for (const si of set) for (const other of byStudent.get(si) || []) if (other !== li) partners.add(other);
      studentHardPartners[li] = [...partners];
    });
  }

  // FET-port — lesson activity tags + per-tag daily caps. Each lesson
  // can carry lesson.tags = ["PE", "LAB", ...]; the school carries
  // school.settings.tagDailyCaps = [{ tag, scope, max }]. Soft penalty
  // when a teacher or class exceeds the cap on any given day.
  const lessonTags = new Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) lessonTags[i] = expanded[i].tags || [];
  const tagDailyCaps = Array.isArray(school.settings && school.settings.tagDailyCaps)
    ? school.settings.tagDailyCaps.slice() : [];

  // Per-class room type → list of candidate room indices.
  const roomTypeBuckets = new Map();
  for (let r = 0; r < school.classrooms.length; r++) {
    const rt = school.classrooms[r].roomType || "__any__";
    if (!roomTypeBuckets.has(rt)) roomTypeBuckets.set(rt, []);
    roomTypeBuckets.get(rt).push(r);
  }
  const anyRoom = Array.from({ length: school.classrooms.length }, (_, i) => i);

  // Phase 2b: Room equivalence classes — rooms of the same type that have no
  // distinguishing capacity constraints are interchangeable. For value ordering,
  // prefer the canonical (lowest-indexed) room in each equivalence class.
  // This breaks symmetry when multiple equivalent rooms are available.
  const roomEquivalenceClass = new Int32Array(school.classrooms.length);
  for (let r = 0; r < school.classrooms.length; r++) {
    roomEquivalenceClass[r] = r;
    const rt = school.classrooms[r].roomType || "__any__";
    const cap = school.classrooms[r].capacity || 0;
    // Find lowest-indexed room with same type and capacity
    for (let other = 0; other < r; other++) {
      if ((school.classrooms[other].roomType || "__any__") === rt &&
          (school.classrooms[other].capacity || 0) === cap) {
        roomEquivalenceClass[r] = other;
        break;
      }
    }
  }

  // Per-lesson candidate (slot, room) list. Filtered by:
  //   - room type (if requiredRoomType / preferredRoomId)
  //   - fixed slot (if present)
  //   - teacher availability AND class availability (bitmask AND across all
  //     teachers and classes of the lesson)
  //   - lab-double: the lesson's first slot must have a same-room next slot
  //     available too. We allow the candidate; canPlace double-checks.
  // A lesson can cover at most one first period, even if it is a double.
  // If every eligible occurrence is needed for mandatory mornings, reserve
  // them in the initial domain. Otherwise canPlace only excludes the wrong
  // teacher and a complete draft can still have an empty first period.
  // Top 30 #5 — classTeacherPos enforcement. Each class can specify a 6×9
  // mark grid for "the homeroom teacher should be here" slots. If the cell
  // is marked AND the lesson placed at (class, day, period) doesn't include
  // the class's homeroom teacher, soft-penalise.
  // Shape coming from the dialog: class.constraints.classTeacherPos =
  // [[["001000000", ...×6]]]  (1 term × 1 week × 6 days × 9 periods).
  const classTeacherPosMask = new Uint8Array(classIds.length * days * periodsPerDay);
  const classHomeroomTeacher = new Int32Array(classIds.length).fill(-1);
  for (const c of (school.classes || [])) {
    const cIdx = classIdx.get(c.id);
    if (cIdx == null) continue;
    const hrTid = classTeacherIdOf(c);
    if (hrTid) {
      const ti = teacherIdx.get(hrTid);
      if (ti != null) classHomeroomTeacher[cIdx] = ti;
    }
    if (c.constraints?.teacherPositionMode === "disabled") continue;
    const grid = parseClassTeacherGrid(c.constraints && c.constraints.classTeacherPos);
    if (!Array.isArray(grid)) continue; // [day][period-char]
    for (let d = 0; d < grid.length && d < days; d++) {
      const row = grid[d];
      if (typeof row !== "string") continue;
      for (let p = 0; p < row.length && p < periodsPerDay; p++) {
        if (row[p] === "1") classTeacherPosMask[(cIdx * days + d) * periodsPerDay + p] =
          c.constraints.teacherPositionMode === "mandatory" ? 2 : 1;
      }
    }
  }

  // p405: Track parallel-subgroup (n_18) partners of homeroom-teacher lessons.
  // When a class's homeroom teacher teaches one subgroup (e.g. IX A HINDI) in a
  // mandatory classTeacherPos slot, the paired parallel subgroup (e.g. IX A URDU)
  // MUST be allowed to co-place in that same slot rather than being banned.
  const parallelHomeroomExempt = new Set(); // "${srcLessonId}|${cIdx}"
  {
    const _srcById = new Map((school.lessons || []).map(l => [l.id, l]));
    for (const rel of (Array.isArray(school.relations) ? school.relations : [])) {
      if (!rel || rel.disabled || rel.typ !== "n_18") continue;
      const members = parallelMembers(rel, _srcById);
      if (members.length < 2) continue;
      const relClassIds = new Set(rel.classids || []);
      for (const mLesson of members) for (const cid of (mLesson.classIds || [])) relClassIds.add(cid);
      for (const cid of relClassIds) {
        const cIdx = classIdx.get(cid);
        if (cIdx == null) continue;
        const hr = classHomeroomTeacher[cIdx];
        if (hr < 0) continue;
        const hrId = teacherIds[hr];
        const hasHrMember = members.some(mLesson =>
          (mLesson.classIds || []).includes(cid) && (mLesson.teacherIds || []).includes(hrId)
        );
        if (!hasHrMember) continue;
        for (const mLesson of members) {
          if ((mLesson.classIds || []).includes(cid) && !(mLesson.teacherIds || []).includes(hrId)) {
            parallelHomeroomExempt.add(`${mLesson.id}|${cIdx}`);
          }
        }
      }
    }
  }
  const lessonParallelHrExempt = new Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) {
    const l = expanded[i];
    let ex = null;
    for (const cid of (l.classIds || [])) {
      const cIdx = classIdx.get(cid);
      if (cIdx != null && parallelHomeroomExempt.has(`${l.srcId}|${cIdx}`)) {
        (ex = ex || new Set()).add(cIdx);
      }
    }
    lessonParallelHrExempt[i] = ex;
  }

  const requiredStarts = new Map();
  for (const cls of school.classes || []) {
    const teacher = classTeacherIdOf(cls);
    const grid = parseClassTeacherGrid(cls.constraints?.classTeacherPos);
    if (!teacher || cls.constraints?.teacherPositionMode !== "mandatory" || !Array.isArray(grid)) continue;
    const cIdx = classIdx.get(cls.id);
    const mornings = new Set();
    let markedCount = 0;
    for (let d = 0; d < days; d++) {
      const row = grid[d];
      if (typeof row !== "string") continue;
      if (row[0] === "1") mornings.add(d);
      for (let p = 0; p < row.length && p < periodsPerDay; p++) if (row[p] === "1") markedCount++;
    }
    const eligible = [];
    expanded.forEach((lesson, i) => {
      if (lesson.classIds?.includes(cls.id) && lesson.teacherIds.includes(teacher)) eligible.push(i);
    });
    // Only lessons that may use a marked period count: Sports Meet with period 1
    // off cannot fill a morning, and counting it left the morning banned AND empty.
    const load = classTeacherLoad(school, cls);
    const able = eligible.filter(i => load.able.has(expanded[i].srcId));
    if (cIdx != null && eligible.length) for (const { day, period } of load.dead) {
      const idx = (cIdx * days + day) * periodsPerDay + period - 1;
      if (classTeacherPosMask[idx] === 2) classTeacherPosMask[idx] = 1;
    }
    // p405: If the class teacher has fewer eligible cards than mandatory marked slots
    // (e.g. 5 lessons for 6 mornings), hard-banning non-homeroom teachers on all 6 days
    // leaves an unfillable empty hole. Keep requiredStarts so ALL eligible homeroom cards
    // land in Period 1, and downgrade mask 2->1 so the remaining day(s) can be filled.
    if (cIdx != null && eligible.length > 0 && load.fillable < markedCount - load.dead.length) {
      for (let d = 0; d < days; d++) {
        for (let p = 0; p < periodsPerDay; p++) {
          const idx = (cIdx * days + d) * periodsPerDay + p;
          if (classTeacherPosMask[idx] === 2) classTeacherPosMask[idx] = 1;
        }
      }
    }
    if (multiSlice || !mornings.size) continue;
    if (!able.length || able.length > mornings.size || load.fillable < able.length) continue;
    for (const i of able) {
      const prior = requiredStarts.get(i);
      requiredStarts.set(i, prior ? new Set([...prior].filter(d => mornings.has(d))) : mornings);
    }
  }
  const lessonCandidateStart = new Int32Array(lessonCount);
  const lessonCandidateCount = new Int32Array(lessonCount);
  const candidateSlot = [];
  const candidateRoom = [];
  // Per-lesson candidate room list (room indices; -1 = no-room sentinel).
  // Kept for the room→lessons competitor index used by domain-cache
  // invalidation: placing a room blocks every lesson that wants that room.
  const lessonRoomCands = new Array(lessonCount);

  for (let i = 0; i < lessonCount; i++) {
    const l = expanded[i];
    lessonCandidateStart[i] = candidateSlot.length;

    // Resolve room candidates. Per Swift port semantics (ASCSolver.swift:740),
    // lessons without an explicit room (`preferredRoomId` empty AND no
    // `requiredRoomType`) do NOT consume a room — they implicitly use the
    // class's homeroom. Modelled here with the sentinel roomIdx = -1, which
    // `canPlace` / `applySingle` / `removeSingle` treat as "no room
    // collision check". Without this, 851/951 GD Goenka lessons all fight
    // for the same 9-room pool (378 room-slots ≪ 851 lessons), capping the
    // solver at ~40% placement. With it, the solver matches the Swift
    // baseline of 944+/951.
    // Per Swift port semantics: no preferredRoomId AND no requiredRoomType
    // → implicit no-room (homeroom). With an explicit allowed-room list we
    // can pick any room from it (lets the per-card variation flow through
    // to cold-path search, not just warm-start replay).
    let roomCands;
    const allowed = Array.isArray(l.allowedRoomIds) ? l.allowedRoomIds : null;
    if (Array.isArray(l.requiredRoomIds) && l.requiredRoomIds.length) {
      // Hard pin from import: exactly these rooms, never the -1 homeroom
      // sentinel. An unresolvable pin yields no candidates (surfaces as
      // infeasible) rather than silently placing roomless — same stance
      // as requiredRoomType below.
      const ids = [];
      for (const rid of l.requiredRoomIds) {
        const rx = roomIdx.get(rid);
        if (rx != null && !ids.includes(rx)) ids.push(rx);
      }
      roomCands = ids;
    } else if (allowed && allowed.length) {
      const ids = [];
      for (const rid of allowed) {
        const rx = roomIdx.get(rid);
        if (rx != null && !ids.includes(rx)) ids.push(rx);
      }
      roomCands = ids.length ? ids : [-1];
    } else if (l.preferredRoomId) {
      const rx = roomIdx.get(l.preferredRoomId);
      roomCands = rx == null ? [-1] : [rx];
    } else if (l.requiredRoomType) {
      const bucket = roomTypeBuckets.get(l.requiredRoomType) || [];
      // If the school has NO rooms of the required type, the lesson is
      // hard-infeasible — do NOT fall back to [-1] (no-room), which
      // silently bypasses the room-type constraint and lets e.g. a lab
      // lesson place anywhere. Empty roomCands → no feasible candidates
      // → surfaces as HARD_required_room_type via initiallyInfeasible.
      roomCands = bucket;
    } else {
      roomCands = [-1];
    }
    // A required type also narrows an explicit room list (same test as
    // checkPlacement: a room with no type is not refused).
    if (l.requiredRoomType) {
      roomCands = roomCands.filter(rx => rx >= 0 && roomFitsType(school.classrooms[rx], l.requiredRoomType));
    }
    if (l.fixedRoomId !== undefined) {
      if (l.fixedRoomId == null || l.fixedRoomId === "") {
        roomCands = [-1];
      } else {
        const rx = roomIdx.get(l.fixedRoomId);
        roomCands = rx == null ? [] : [rx];
      }
    }
    // Tier-sorted candidates: Optimal rooms are tried before Normal/Bad/
    // Emergency so the search prefers them under contention (stable sort).
    if (roomCands.length > 1) {
      roomCands.sort((a, b) =>
        ((a >= 0 ? lessonRoomTierMap[i * roomIds.length + a] : 1) - (b >= 0 ? lessonRoomTierMap[i * roomIds.length + b] : 1)));
    }
    lessonRoomCands[i] = roomCands;

    // Resolve slot candidates as a per-day available mask.
    // mask[d] is the AND of all teachers' availability for that day.
    const teacherCount = l.teacherIds.length;
    for (let d = 0; d < days; d++) {
      let mask = periodsPerDay === 32 ? 0xffffffff : ((1 << periodsPerDay) - 1) >>> 0;
      const required = requiredStarts.get(i);
      if (required) mask = required.has(d) ? 1 : 0;
      for (const tid of l.teacherIds) {
        const t = teacherIdx.get(tid);
        mask = (mask & teacherAvailabilityMask[t * days + d]) >>> 0;
      }
      if (lessonHardLock[i] && lessonFixedSlot[i] < 0) continue;
      if (lessonFixedSlot[i] >= 0) {
        const fd = (lessonFixedSlot[i] / periodsPerDay) | 0;
        const fp = lessonFixedSlot[i] % periodsPerDay;
        if (d !== fd) continue;
        mask = (mask & (1 << fp)) >>> 0;
      }
      if (mask === 0) continue;
      // Iterate set bits of `mask`.
      let m = mask;
      while (m !== 0) {
        // ctz
        let p = 0, w = m;
        if ((w & 0xffff) === 0) { p += 16; w >>>= 16; }
        if ((w & 0xff) === 0) { p += 8; w >>>= 8; }
        if ((w & 0xf) === 0) { p += 4; w >>>= 4; }
        if ((w & 0x3) === 0) { p += 2; w >>>= 2; }
        if ((w & 0x1) === 0) { p += 1; }
        // multi-period: need all consecutive periods on the same day.
        const span = lessonSpan[i];
        if (!fitsTeachingPeriods(lessonTeachingMask[i] & weekdayMasks[d], p, span, periodsPerDay)) {
          m = (m & ~(1 << p)) >>> 0;
          continue;
        }
        // Prune mandatory class-teacher slots for non-homeroom lessons upfront so
        // MRV ordering and search never waste budget on impossible slots.
        let blockedByMandatoryCt = false;
        for (let ci = 0; ci < l.classIds.length && !blockedByMandatoryCt; ci++) {
          const cIdx = classIdx.get(l.classIds[ci]);
          if (cIdx == null) continue;
          const hr = classHomeroomTeacher[cIdx];
          if (hr < 0) continue;
          const base = (cIdx * days + d) * periodsPerDay + p;
          for (let off = 0; off < span; off++) {
            if (classTeacherPosMask[base + off] === 2) {
              const hrId = teacherIds[hr];
              if (!l.teacherIds.includes(hrId) && !parallelHomeroomExempt.has(`${l.srcId}|${cIdx}`)) {
                blockedByMandatoryCt = true; break;
              }
            }
          }
        }
        if (blockedByMandatoryCt) {
          m = (m & ~(1 << p)) >>> 0;
          continue;
        }
        for (const r of roomCands) {
          candidateSlot.push(d * periodsPerDay + p);
          candidateRoom.push(r);
        }
        m = (m & ~(1 << p)) >>> 0;
      }
    }

    lessonCandidateCount[i] = candidateSlot.length - lessonCandidateStart[i];
  }

  const candidateSlotArr = Int32Array.from(candidateSlot);
  const candidateRoomArr = Int32Array.from(candidateRoom);

  // Lesson adjacency (neighbor lists) is built AFTER the relation partner
  // sets below, via per-entity buckets instead of the previous O(L²) pair
  // scan — see "Lesson adjacency" near the end of buildModel.

  // slotDay / slotPeriod lookup
  const slotDay = new Int32Array(totalSlots);
  const slotPeriod = new Int32Array(totalSlots);
  for (let d = 0; d < days; d++) {
    for (let p = 0; p < periodsPerDay; p++) {
      slotDay[d * periodsPerDay + p] = d;
      slotPeriod[d * periodsPerDay + p] = p;
    }
  }

  // Period preference scores — copy the Kotlin table; pad / truncate to periodsPerDay.
  const PERIOD_PREFERENCE_SCORES = [10, 15, 20, 25, 15, 49, 47, 7, 25, 5, 15, 38, 2, 9, 13, 10, 8, 11, 12, 59];
  const periodPref = new Int32Array(periodsPerDay);
  for (let p = 0; p < periodsPerDay; p++) {
    periodPref[p] = PERIOD_PREFERENCE_SCORES[p % PERIOD_PREFERENCE_SCORES.length];
  }

  // Subject daily limit — flat (class, subject, day) → cap. -1 = no cap.
  // Default to 2 so the generator cannot stack a whole week's subject load
  // into one day — but only as a genesis default for schools created
  // inside Chronexa. An aSc import (importProvenance "asc-xml") with no
  // stated limit gets NO invented cap: its file stated none, and a
  // school setting (settings.autoSubjectSpread === false/true) can force
  // the choice either way. Imported schools can still override this
  // globally, and "*" / "i" preserve the legacy unlimited behaviour.
  // Audit finding #7: the auto-tighten step below previously overwrote
  // explicit user values, INCLUDING the "i" (unlimited) sentinel.
  // We track provenance: -1 truly unset → auto-tighten; anything else →
  // preserve that user's choice exactly.
  const subjectDailyLimit = new Int32Array(classIds.length * subjectIds.length * days).fill(-1);
  // Soft even-spread target for imports with no stated caps (M4-safe): the
  // hard genesis cap stays OFF for asc-xml imports, but the soft scorer
  // penalises per-day counts over ceil(ppw/usableDays) instead of placing
  // subjects in bunches. Only the scorer (refreshSubjectCell) reads this;
  // canPlace never rejects on it. -1 = no soft target (explicit caps,
  // stated globals, and users who set autoSubjectSpread === false).
  const subjectSpreadTarget = new Int32Array(subjectDailyLimit.length).fill(-1);
  const _softSpreadForImports = !!(
    school && school.importProvenance === "asc-xml" &&
    !(school.settings && school.settings.autoSubjectSpread === false) &&
    !(school.settings && school.settings.autoSubjectSpread === true));
  // Build a mask of "auto-tighten-eligible" (i.e. TRULY unset) entries.
  const sdlIsAutoGenesis = new Uint8Array(subjectDailyLimit.length).fill(1); // 1 = still unset
  // globals.constraints.subjectDailyLimit acts as the school-wide default
  // for any (class, subject, day) not overridden by a per-class-subject value.
  const _sdlGenesisEnabled = !(
    (school && school.importProvenance === "asc-xml" && !(school.settings && school.settings.autoSubjectSpread === true)) ||
    (school.settings && school.settings.autoSubjectSpread === false));
  const globalSDL = g.subjectDailyLimit == null ? (_sdlGenesisEnabled ? 2 : -1) : gFallback(undefined, "subjectDailyLimit");
  if (globalSDL > 0) {
    for (let i = 0; i < subjectDailyLimit.length; i++) {
      if (subjectDailyLimit[i] < 0) subjectDailyLimit[i] = globalSDL;
      // Global default is still "not explicit", so auto-tighten MAY apply.
    }
  }
  // Where did per-(class,subject) explicit values come from? Re-read them
  // here so auto-tighten knows which keys are user-pin'd (never overwrite).
  // Sources, in increasing precedence order:
  //   school.constraints.subjectDailyLimit       (school-wide default — already handled)
  //   school.subjectDailyLimit[classId][subjectId]  per-pair override (number, "i", "*")
  // Each can be absent, a numeric cap, or an unlimited sentinel. Explicit
  // unlimited is stored as a large sentinel (365) so canPlace skips the cap.
  const SDL_UNLIMITED = 365;
  // Per-subject daily cap (`subject.constraints.maxPerDay` / `subject.maxPerDay`)
  // overrides school default and auto-tighten, while per-(class, subject) overrides below take precedence.
  for (let sIdx = 0; sIdx < subjectIds.length; sIdx++) {
    const sj = school.subjects && school.subjects[sIdx];
    const raw = sj?.constraints?.maxPerDay ?? sj?.maxPerDay;
    if (raw === undefined || raw === null || raw === "" || raw === "*" || raw === "i") continue;
    const cap = Number(raw);
    if (!Number.isFinite(cap) || cap <= 0) continue;
    const intCap = Math.max(1, cap | 0);
    for (let cIdx = 0; cIdx < classIds.length; cIdx++) {
      const base = (cIdx * subjectIds.length + sIdx) * days;
      for (let d = 0; d < days; d++) {
        subjectDailyLimit[base + d] = intCap;
        sdlIsAutoGenesis[base + d] = 0;
      }
    }
  }
  // A cap below the block length would make a double or triple impossible to
  // place. statedSubjectDailyCap, used by the checks and CP-SAT, does the same.
  for (const l of school.lessons || []) {
    const span = Math.max(l.lessonLength || 1, l.periodsPerCard || 1, l.isLabDouble ? 2 : 1);
    const sIdx = span > 1 ? subjectIds.indexOf(l.subjectId) : -1;
    if (sIdx < 0) continue;
    for (const cid of l.classIds || []) {
      const cIdx = classIds.indexOf(cid);
      if (cIdx < 0) continue;
      const base = (cIdx * subjectIds.length + sIdx) * days;
      for (let d = 0; d < days; d++) {
        if (subjectDailyLimit[base + d] >= 0 && subjectDailyLimit[base + d] < span) subjectDailyLimit[base + d] = span;
      }
    }
  }
  const _explicitSDL = (school && school.subjectDailyLimit) || null;
  if (_explicitSDL && typeof _explicitSDL === "object") {
    for (const cId of Object.keys(_explicitSDL)) {
      const cIdx = classIdx.get(cId);
      if (cIdx == null) continue;
      const perSubject = _explicitSDL[cId];
      if (!perSubject || typeof perSubject !== "object") continue;
      for (const sId of Object.keys(perSubject)) {
        const sIdx = subjectIdx.get(sId);
        if (sIdx == null) continue;
        const v = perSubject[sId];
        const base = (cIdx * subjectIds.length + sIdx) * days;
        if (v === "i" || v === "*" || v === -1) {
          for (let d = 0; d < days; d++) {
            subjectDailyLimit[base + d] = SDL_UNLIMITED;
            sdlIsAutoGenesis[base + d] = 0;
          }
        } else if (typeof v === "number" && Number.isFinite(v)) {
          const cap = Math.max(0, v | 0);
          for (let d = 0; d < days; d++) {
            subjectDailyLimit[base + d] = cap;
            sdlIsAutoGenesis[base + d] = 0;
          }
        }
        // other shapes (undefined/null/string) = no override, stays auto-eligible
      }
    }
  }
  // Auto-tighten: for each (class, subject) compute the total number of
  // PERIOD-LEVEL increments per week and set the daily limit to
  // ceil(totalPeriods / days) — BUT only for slots still marked auto-genesis.
  // Explicit values (numeric caps, "i"/"*" unlimited) survive unchanged.
  // classSubjectDayCount is incremented once per applySingle call — for
  // lab-doubles that's 2 per session (one per slot).
  // So we must count in period units, not session units.
  const _sessionsByClassSubject = new Int32Array(classIds.length * subjectIds.length);
  // Days this (class, subject) pair may actually use. A day pattern can shrink
  // the usable week to one day, and spreading 6 periods over ceil(6/5)=2 would
  // then leave four cards unplaced for a cap the user never asked for. Widest
  // pattern among the lessons contributing to the pair (B2).
  const _usableDaysByClassSubject = new Int32Array(classIds.length * subjectIds.length);
  // Max periods-per-card for each (class, subject). Lab-doubles have ppc=2;
  // idealMax must be at least ppc, otherwise even a single placement overflows.
  const _maxPpcByClassSubject = new Int32Array(classIds.length * subjectIds.length);
  for (const l of school.lessons) {
    const sIdx = subjectIdx.get(l.subjectId);
    if (sIdx == null) continue;
    const ppw = l.periodsPerWeek | 0;
    if (ppw <= 0) continue;
    const ppc = Math.max(...lessonSpans(l, true));
    // Count in PERIOD units (matching classSubjectDayCount increments).
    // For a regular lesson with ppw=7: total=7. For lab-double ppw=2: total=2.
    // Days the lesson may use, from its day pattern (0 mask = every day).
    let usableDays = days;
    const dayMask = allowedDayMaskFor(l);
    if (dayMask) {
      let n = 0;
      for (let d = 0; d < days; d++) if ((dayMask >>> d) & 1) n++;
      if (n > 0) usableDays = n;
    }
    for (const cid of (l.classIds || [])) {
      const cIdx = classIdx.get(cid);
      if (cIdx == null) continue;
      const pair = cIdx * subjectIds.length + sIdx;
      _sessionsByClassSubject[pair] += ppw;
      if (ppc > _maxPpcByClassSubject[pair]) _maxPpcByClassSubject[pair] = ppc;
      if (usableDays > _usableDaysByClassSubject[pair]) {
        _usableDaysByClassSubject[pair] = usableDays;
      }
    }
  }
  for (let c = 0; c < classIds.length; c++) {
    for (let s = 0; s < subjectIds.length; s++) {
      const pair = c * subjectIds.length + s;
      const totalPeriods = _sessionsByClassSubject[pair];
      if (totalPeriods <= 0) continue;
      const maxPPC = _maxPpcByClassSubject[pair] || 1;
      // Spread over the days the pair may use, not the calendar week.
      const usableDays = _usableDaysByClassSubject[pair] || days;
      // idealMax must be at least maxPPC so a single lab-double can fit.
      const idealMax = Math.max(maxPPC, Math.ceil(totalPeriods / usableDays));
      // A day pattern can leave fewer days than the calendar week. In that case
      // the cap must be able to rise as well as fall, or the school-wide
      // default of 2 silently caps a Monday-only subject at 2 periods a week
      // and leaves the rest unplaced (B2). Schools without patterns keep the
      // old "lower only" behaviour exactly.
      const narrowedWeek = usableDays < days;
      for (let d = 0; d < days; d++) {
        const key = ((c * subjectIds.length) + s) * days + d;
        // Never tighten over an explicit user choice, or when subject cardDistribution is "none".
        if (!sdlIsAutoGenesis[key] || subjectCardDistMode[s] === 0) continue;
        // Genesis tightening is opt-out for imported schools: an aSc
        // import that stated no limit gets no invented cap (see above).
        // It DOES get the soft spread target (scorer-only, never a cap).
        if (!_sdlGenesisEnabled) {
          if (_softSpreadForImports && subjectDailyLimit[key] < 0) {
            subjectSpreadTarget[key] = idealMax;
          }
          continue;
        }
        const current = subjectDailyLimit[key];
        // The default of 2 must also let one whole block of 3 or more fit.
        if (current < 0 || idealMax < current || maxPPC > current || (narrowedWeek && idealMax > current)) {
          subjectDailyLimit[key] = idealMax;
        }
      }
    }
  }

  // Subject daily MINIMUM — floor(sessions / days). Enforces even spread:
  // e.g. ENGLISH ppw=7 in 6-day week → idealMin=1, so every day gets at
  // least 1 session. Combined with idealMax=2 this guarantees the 5×1+1×2
  // distribution. Without this, the solver might bunch 2+2+1+1+1+0.
  // Only set when sessions >= days (otherwise some days must be empty).
  // Genesis floor, gated with the cap above: an imported school that
  // stated no spread rule gets no invented daily minimum either.
  const subjectDailyMin = new Int32Array(classIds.length * subjectIds.length);
  for (let c = 0; c < classIds.length; c++) {
    for (let s = 0; s < subjectIds.length; s++) {
      const pair = c * subjectIds.length + s;
      const sessions = _sessionsByClassSubject[pair];
      const usableDays = _usableDaysByClassSubject[pair] || days;
      if (_sdlGenesisEnabled && sessions >= usableDays) {
        subjectDailyMin[pair] = Math.floor(sessions / usableDays);
      }
      // else: sessions < days → some days will be empty, min stays 0.
    }
  }

  // ── Day skeleton (construction-order lever, soft-spread imports) ──
  // Before any period placement, deal each (classes, subject) group's
  // occurrences round-robin across its usable days: the day with the
  // lowest (subject count, class load, teacher load) wins. The skeleton
  // only steers candidate order (gaplessCandidatePref penalises off-
  // skeleton days) — backtracking remains free to spill when a day cannot
  // pack, so placed counts are never sacrificed for the skeleton.
  const lessonTargetDay = new Int32Array(lessonCount).fill(-1);
  if (_softSpreadForImports) {
    const subjDayCount = new Int32Array(classIds.length * subjectIds.length * days);
    const classDayLoad = new Int32Array(classIds.length * days);
    const teacherDayLoad = new Int32Array(teacherIds.length * days);
    const groups = new Map();
    for (let i = 0; i < lessonCount; i++) {
      const cs = lessonClassStart[i], cn = lessonClassCount[i];
      let key = lessonSubject[i] + "|";
      for (let k = 0; k < cn; k++) key += lessonClassFlat[cs + k] + ",";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    for (const occs of groups.values()) {
      for (const i of occs) {
        const span = lessonSpan[i] || 1;
        const subj = lessonSubject[i];
        const cs = lessonClassStart[i], cn = lessonClassCount[i];
        const ts = lessonTeacherStart[i], tn = lessonTeacherCount[i];
        const allowedMask = lessonAllowedDays[i];
        let bestDay = -1, bestScore = null;
        // Capacity-filtered pass first (teacher available-periods that day,
        // class periods that day), then the unfiltered scoring as fallback
        // so a skeleton day always exists when the lesson has any usable day.
        for (let pass = 0; pass < 2 && bestDay < 0; pass++) {
        for (let d = 0; d < days; d++) {
          if (allowedMask && !((allowedMask >>> d) & 1)) continue;
          let teacherOk = true;
          for (let k = 0; k < tn; k++) {
            const tIdx = lessonTeacherFlat[ts + k];
            const tMask = teacherAvailabilityMask[tIdx * days + d] | 0;
            if (tMask === 0) { teacherOk = false; break; }
            if (pass === 0 && teacherDayLoad[tIdx * days + d] + span > popcount32(tMask)) { teacherOk = false; break; }
          }
          if (!teacherOk) continue;
          if (pass === 0) {
            let classFull = false;
            for (let k = 0; k < cn; k++) {
              if (classDayLoad[lessonClassFlat[cs + k] * days + d] + span > periodsPerDay) { classFull = true; break; }
            }
            if (classFull) continue;
          }
          let subjSum = 0, classSum = 0;
          for (let k = 0; k < cn; k++) {
            const c = lessonClassFlat[cs + k];
            subjSum += subjDayCount[((c * subjectIds.length) + subj) * days + d];
            classSum += classDayLoad[c * days + d];
          }
          let teacherSum = 0;
          for (let k = 0; k < tn; k++) teacherSum += teacherDayLoad[lessonTeacherFlat[ts + k] * days + d];
          const score = [subjSum, classSum, teacherSum, d];
          if (bestScore === null
            || score[0] < bestScore[0]
            || (score[0] === bestScore[0] && (score[1] < bestScore[1]
              || (score[1] === bestScore[1] && (score[2] < bestScore[2]
                || (score[2] === bestScore[2] && score[3] < bestScore[3])))))) {
            bestScore = score; bestDay = d;
          }
        }
        } // end capacity passes
        if (bestDay < 0) continue; // no usable day: leave unrestricted
        lessonTargetDay[i] = bestDay;
        for (let k = 0; k < cn; k++) {
          const c = lessonClassFlat[cs + k];
          subjDayCount[((c * subjectIds.length) + subj) * days + bestDay] += span;
          classDayLoad[c * days + bestDay] += span;
        }
        for (let k = 0; k < tn; k++) teacherDayLoad[lessonTeacherFlat[ts + k] * days + bestDay] += span;
      }
    }
  }

  // Soft weights — start from defaults, then apply per-school overrides
  // from school.settings.solverParams (Tier-A port: the Parameters
  // dialog's sliders now actually reaches the solver). Sliders are 0..100;
  // 50 = baseline (no change), 0 = effectively off, 100 = double weight.
  const w = Object.assign({}, DEFAULT_SOFT_WEIGHTS);
  const sp = (school.settings && school.settings.solverParams) || {};
  function scale(slider) { return slider == null ? 1 : (slider / 50); }
  w.teacher_gaps = Math.round((w.teacher_gaps || 1) * scale(sp.teacherGapWeight));
  w.class_gaps   = Math.round((w.class_gaps   || 1) * scale(sp.classGapWeight));
  w.subject_distribution      = Math.round((w.subject_distribution      || 1) * scale(sp.distributionWeight));
  // Imports get only the SOFT spread target (no hard genesis cap), so the
  // distribution term carries the whole spread steering — weight it up
  // when soft targets are active. Explicit solverParams still scale it.
  if (_softSpreadForImports) w.subject_distribution *= 4;
  // Gapless-by-default schools: class gaps carry the same weight as teacher
  // gaps (aSc packs class days gapless; LOW_SOFT alone was not enough to
  // steer either the candidate order or LNS acceptance).
  if (classesNoGapsOn(school)) w.class_gaps = Math.round((w.class_gaps || 1) * 5);
  w.teacher_room_stability    = Math.round((w.teacher_room_stability    || 1) * scale(sp.roomStabilityWeight));
  w.teacher_consecutive_overload = Math.round((w.teacher_consecutive_overload || 1) * scale(sp.consecutiveOverloadWeight));
  w.teacher_last_period_overflow = Math.round((w.teacher_last_period_overflow || 1) * scale(sp.lastPeriodOverflowWeight));
  const weights = new Int32Array([
    w.teacher_gaps, w.class_gaps, w.subject_distribution, w.teacher_room_stability,
    w.teacher_consecutive_overload, w.class_consecutive_overload, w.teacher_last_period_overflow,
    w.period_load_balance,
    w.soft_relation_violation ?? 10,
    w.teacher_consec_heavy_days ?? 10,
    w.sibling_subject_deficit ?? 25,
    w.teacher_conditional_placement ?? 20,
    w.class_teacher_pos_violation ?? 20,
  ]);

  // Sibling-subject deficit target — for each (class, subject), sum of
  // PERIOD-LEVEL counts across all lessons that include this class with
  // that subject. classSubjectDayCount increments by 1 per applySingle
  // call — lab-doubles get 2 calls per session. So the target must count
  // in period units (= ppw) to stay consistent.
  const classSubjectTarget = new Int32Array(classIds.length * subjectIds.length);
  for (const l of school.lessons) {
    const sIdx = subjectIdx.get(l.subjectId);
    if (sIdx == null) continue;
    const ppw = l.periodsPerWeek | 0;
    if (ppw <= 0) continue;
    for (const cid of (l.classIds || [])) {
      const cIdx = classIdx.get(cid);
      if (cIdx == null) continue;
      classSubjectTarget[cIdx * subjectIds.length + sIdx] += ppw;
    }
  }
  // Deficit baseline (all-unplaced): the incremental totalSiblingDeficit
  // counter in state starts here and is updated by applySingle/removeSingle.
  let siblingTargetSum = 0;
  for (let i = 0; i < classSubjectTarget.length; i++) siblingTargetSum += classSubjectTarget[i];

  // (classTeacherPosMask & classHomeroomTeacher built before candidate generation)

  // ─── Card relationships (a.k.a. "constraints") ─────────────────────────
  // Pre-compute relation constraints into per-lesson partner sets that
  // canPlace can check in O(partners) per placement. Each typ has its own
  // semantics (cannot-same-day, cannot-follow, must-same-day, must-be-
  // first-or-last, …) but all of them share the same partner-set scaffold.
  //
  // typ groups handled here (all hard):
  //   n_1  — cannot-same-day        : ≥2 different subjects must NOT share a day
  //   n_0  — cannot-follow          : ≥2 different subjects must NOT be in
  //                                   consecutive periods on the same day
  //   n_8  — must-same-day          : different-subject partners must share day
  //   n_10 — must-same-day (multi)  : same as n_8 but across listed classes
  //   n_16 — must-be-first-or-last  : every matched lesson must occupy P1 or
  //                                   the last period of the day
  //
  // Soft typs (n_4 distribution, n_11 divided-same-day, n_14 same-period,
  // n_17 afternoon, plus the "optimise" weights) hook the soft scorer
  // and are not yet wired here.
  const lessonN1Partners  = new Array(lessonCount);
  const lessonN0Partners  = new Array(lessonCount);
  const lessonSamedayPart = new Array(lessonCount); // n_8 / n_10
  const lessonOrderedBefore = new Array(lessonCount); // n_9: leader -> followers
  const lessonOrderedAfter = new Array(lessonCount); // n_9: follower -> leaders
  const lessonMustFollowAny = new Array(lessonCount); // n_5: arbitrary order
  const lessonMustFollowBefore = new Array(lessonCount); // n_6: must be at p AND a partner at p+1
  const lessonMustFollowAfter  = new Array(lessonCount); // n_6: must be at p AND a partner at p-1
  const lessonSimultaneous = new Array(lessonCount); // n_12 / n_13
  const lessonParallel = new Array(lessonCount); // n_18, paired by occurrence
  const parallelBreaks = parallelBreakBoundaries(school);
  const parallelMember = new Uint8Array(lessonCount);
  const lessonN7Partners = new Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) lessonN7Partners[i] = null;
  const lessonN2Partners = new Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) lessonN2Partners[i] = null;
  const lessonMustFirstLast = new Uint8Array(lessonCount);
  const lessonPositionMask = new Uint32Array(lessonCount).fill(((1 << periodsPerDay) - 1) >>> 0);
  // Pre-compute break period indices — for n_7 check. Audit #12: store
  // the 1-based period.index - 1 (0-based grid coordinate), NOT the array
  // position. Legacy fixtures where bell.periods is dense (index = position
  // +1) see no change; sparse bells now resolve breaks at the right period.
  const breakPeriods = [];
  const bellPeriods = relationTest ? _defaultBellPeriods : (school.bell && school.bell.periods) || [];
  for (let pi = 0; pi < bellPeriods.length; pi++) {
    if (bellPeriods[pi] && bellPeriods[pi].isTeaching === false) {
      const gridPos = (bellPeriods[pi].index | 0) - 1;
      if (gridPos >= 0) breakPeriods.push(gridPos);
    }
  }
  for (let i = 0; i < lessonCount; i++) {
    lessonN1Partners[i]  = null;
    lessonN0Partners[i]  = null;
    lessonSamedayPart[i] = null;
    lessonMustFollowAny[i] = null;
    lessonMustFollowBefore[i] = null;
    lessonMustFollowAfter[i] = null;
    lessonSimultaneous[i] = null;
    lessonN2Partners[i]  = null;
  }
  function gatherMatched(rel) {
    const matches = relationLessonMatcher(rel,school);
    const out = [];
    for (let i = 0; i < lessonCount; i++) {
      if (matches(expanded[i])) out.push(i);
    }
    return out;
  }
  function pairMatched(matched, sinkArr, crossSubject = false) {
    for (let a = 0; a < matched.length; a++) {
      for (let b = a + 1; b < matched.length; b++) {
        const la = expanded[matched[a]];
        const lb = expanded[matched[b]];
        if (crossSubject && la.subjectId === lb.subjectId) continue;
        (sinkArr[matched[a]] = sinkArr[matched[a]] || new Set()).add(matched[b]);
        (sinkArr[matched[b]] = sinkArr[matched[b]] || new Set()).add(matched[a]);
      }
    }
  }
  const rels = Array.isArray(school.relations) ? school.relations : [];
  const sourceLessons = new Map(school.lessons.map(lesson => [lesson.id, lesson]));
  const occurrenceIndices = new Map();
  for (let i = 0; i < lessonCount; i++) {
    const id = expanded[i].srcId;
    if (!occurrenceIndices.has(id)) occurrenceIndices.set(id, []);
    occurrenceIndices.get(id).push(i);
  }
  for (const rel of rels) {
    if (!rel || rel.disabled) continue;
    if (rel.typ === "n_18") {
      const members = parallelMembers(rel, sourceLessons);
      const shape = validParallelShape(rel, members);
      const occurrences = members.map(lesson => occurrenceIndices.get(lesson.id));
      if (shape && occurrences.every(indices => indices.length === shape.count)) {
        for (const indices of occurrences) for (const i of indices) parallelMember[i] = 1;
        for (let k = 0; k < shape.count; k++) {
          const partners = occurrences.map(indices => indices[k]);
          for (const a of partners) for (const b of partners) {
            if (a !== b && (lessonSliceMask[a] & lessonSliceMask[b])) (lessonParallel[a] ||= new Set()).add(b);
          }
        }
      } else {
        if (relationTest === false) console.warn("Parallel subgroups require equal occurrence counts and spans:", rel.lessonids);
        for (let a = 0; a < occurrences.length; a++) for (let b = a + 1; b < occurrences.length; b++) {
          for (const i of occurrences[a]) for (const j of occurrences[b]) {
            if (!(lessonSliceMask[i] & lessonSliceMask[j])) continue;
            (lessonSimultaneous[i] ||= new Set()).add(j);
            (lessonSimultaneous[j] ||= new Set()).add(i);
          }
        }
      }
      continue;
    }
    const matched = gatherMatched(rel);
    if (matched.length < (rel.typ === "n_16" ? 1 : 2)) continue;
    switch (rel.typ) {
      case "n_1":
        pairMatched(matched, lessonN1Partners, true);
        break;
      case "n_0":
        pairMatched(matched, lessonN0Partners, true);
        break;
      case "n_2":
        pairMatched(matched, lessonN2Partners);
        break;
      case "n_8": {
        // p394: pair occurrences 1-to-1 per class instead of Cartesian product
        // so multi-occurrence subjects (e.g., 3/wk + 3/wk) pair across 3 days
        // instead of forcing all 6 cards onto 1 impossible day.
        const pairOneToOne = (listA, listB) => {
          const n = Math.min(listA.length, listB.length);
          for (let k = 0; k < n; k++) {
            const i = listA[k], j = listB[k];
            if (i === j) continue;
            (lessonSamedayPart[i] = lessonSamedayPart[i] || new Set()).add(j);
            (lessonSamedayPart[j] = lessonSamedayPart[j] || new Set()).add(i);
          }
        };
        const byClass = new Map();
        for (const idx of matched) {
          const ck = (expanded[idx].classIds || []).slice().sort().join(",");
          if (!byClass.has(ck)) byClass.set(ck, []);
          byClass.get(ck).push(idx);
        }
        let pairedAny = false;
        const hasSubj2 = (rel.subject2ids || []).length > 0;
        const subjA = new Set(rel.subjectids || []);
        const subjB = new Set(rel.subject2ids || []);
        for (const bucket of byClass.values()) {
          if (hasSubj2) {
            const aList = bucket.filter(i => subjA.has(expanded[i].subjectId));
            const bList = bucket.filter(i => subjB.has(expanded[i].subjectId));
            if (aList.length && bList.length) { pairOneToOne(aList, bList); pairedAny = true; }
          } else {
            const bySubj = new Map();
            for (const i of bucket) {
              const sid = expanded[i].subjectId;
              if (!bySubj.has(sid)) bySubj.set(sid, []);
              bySubj.get(sid).push(i);
            }
            const groups = Array.from(bySubj.values());
            for (let g1 = 0; g1 < groups.length; g1++) {
              for (let g2 = g1 + 1; g2 < groups.length; g2++) {
                pairOneToOne(groups[g1], groups[g2]);
                pairedAny = true;
              }
            }
          }
        }
        if (!pairedAny) pairMatched(matched, lessonSamedayPart, true);
        break;
      }
      case "n_10": {
        // p396: pair distinct source-lesson streams 1-to-1 by occurrence (including same-subject
        // across different classes) instead of crossSubject Cartesian product which skipped
        // same-subject multi-class n_10 rules and over-constrained multi-occurrence lessons.
        const bySrc = new Map();
        for (const idx of matched) {
          const sid = expanded[idx].srcId;
          if (!bySrc.has(sid)) bySrc.set(sid, []);
          bySrc.get(sid).push(idx);
        }
        const streams = Array.from(bySrc.values());
        if (streams.length >= 2) {
          for (let a = 0; a < streams.length; a++) {
            for (let b = a + 1; b < streams.length; b++) {
              const n = Math.min(streams[a].length, streams[b].length);
              for (let k = 0; k < n; k++) {
                const i = streams[a][k], j = streams[b][k];
                if (i === j) continue;
                (lessonSamedayPart[i] = lessonSamedayPart[i] || new Set()).add(j);
                (lessonSamedayPart[j] = lessonSamedayPart[j] || new Set()).add(i);
              }
            }
          }
        } else {
          pairMatched(matched, lessonSamedayPart, false);
        }
        break;
      }
      case "n_11": {
        // p396: divided cards from one subject (e.g. Group 1 & Group 2 of the same subject in a
        // class) must land on the same day, paired 1-to-1 by occurrence.
        const byClassSubj = new Map();
        for (const idx of matched) {
          const ck = (expanded[idx].classIds || []).slice().sort().join(",");
          const key = `${ck}|${expanded[idx].subjectId}`;
          if (!byClassSubj.has(key)) byClassSubj.set(key, new Map());
          const bySrc = byClassSubj.get(key);
          const sid = expanded[idx].srcId;
          if (!bySrc.has(sid)) bySrc.set(sid, []);
          bySrc.get(sid).push(idx);
        }
        for (const bySrc of byClassSubj.values()) {
          const streams = Array.from(bySrc.values());
          if (streams.length >= 2) {
            // Multiple divided streams of the same (class, subject) must share a day,
            // so auto-genesis subjectDailyLimit (which sums period counts across groups)
            // must allow at least the sum of their per-occurrence spans on that day.
            const needed = streams.reduce((acc, st) => acc + Math.max(...st.map(idx => expanded[idx].span || 1)), 0);
            const sample = expanded[streams[0][0]];
            const sIdx = subjectIdx.get(sample.subjectId);
            if (sIdx != null && needed > 1) {
              for (const cid of (sample.classIds || [])) {
                const cIdx = classIdx.get(cid);
                if (cIdx == null) continue;
                const csKey = cIdx * subjectIds.length + sIdx;
                const base = csKey * days;
                let anyAuto = false;
                for (let d = 0; d < days; d++) {
                  const key = base + d;
                  if (sdlIsAutoGenesis[key]) {
                    anyAuto = true;
                    if (subjectDailyLimit[key] >= 0 && subjectDailyLimit[key] < needed) {
                      subjectDailyLimit[key] = needed;
                    }
                  }
                }
                if (anyAuto) subjectDailyMin[csKey] = 0;
              }
            }
          }
          for (let a = 0; a < streams.length; a++) {
            for (let b = a + 1; b < streams.length; b++) {
              const n = Math.min(streams[a].length, streams[b].length);
              for (let k = 0; k < n; k++) {
                const i = streams[a][k], j = streams[b][k];
                if (i === j) continue;
                (lessonSamedayPart[i] = lessonSamedayPart[i] || new Set()).add(j);
                (lessonSamedayPart[j] = lessonSamedayPart[j] || new Set()).add(i);
              }
            }
          }
        }
        break;
      }
      case "n_5": {
        // p394: group by class and pair occurrences 1-to-1 (fallback to global if cross-class).
        const { isA, isB, hasBFilters } = followSideMatchers(rel, school);
        const addFollow = (i, j) => {
          if (i === j) return;
          (lessonMustFollowAny[i] = lessonMustFollowAny[i] || new Set()).add(j);
          (lessonMustFollowAny[j] = lessonMustFollowAny[j] || new Set()).add(i);
        };
        const byClass = new Map();
        for (const idx of matched) {
          const ck = (expanded[idx].classIds || []).slice().sort().join(",");
          if (!byClass.has(ck)) byClass.set(ck, []);
          byClass.get(ck).push(idx);
        }
        if (hasBFilters || (rel.subject2ids || []).length) {
          let pairedAny = false;
          for (const bucket of byClass.values()) {
            const aList = bucket.filter(i => isA(expanded[i]));
            const bList = bucket.filter(i => isB(expanded[i]));
            if (aList.length && bList.length) {
              const n = Math.min(aList.length, bList.length);
              for (let k = 0; k < n; k++) addFollow(aList[k], bList[k]);
              pairedAny = true;
            }
          }
          if (!pairedAny) {
            const allA = matched.filter(i => isA(expanded[i]));
            const allB = matched.filter(i => isB(expanded[i]));
            const n = Math.min(allA.length, allB.length);
            for (let k = 0; k < n; k++) addFollow(allA[k], allB[k]);
          }
        } else {
          let pairedAny = false;
          for (const bucket of byClass.values()) {
            const bySubj = new Map();
            for (const i of bucket) {
              const sid = expanded[i].subjectId;
              if (!bySubj.has(sid)) bySubj.set(sid, []);
              bySubj.get(sid).push(i);
            }
            const groups = Array.from(bySubj.values());
            for (let g1 = 0; g1 < groups.length; g1++) {
              for (let g2 = g1 + 1; g2 < groups.length; g2++) {
                const n = Math.min(groups[g1].length, groups[g2].length);
                for (let k = 0; k < n; k++) addFollow(groups[g1][k], groups[g2][k]);
                pairedAny = true;
              }
            }
          }
          if (!pairedAny) pairMatched(matched, lessonMustFollowAny, true);
        }
        break;
      }
      case "n_6": {
        // Without both subjects the rule is unfinished. A blank side would mean
        // "every lesson", and then nothing could be placed on that day.
        if (!(rel.subjectids || []).length || !((rel.subject2ids || []).length || (rel.subjectids || []).length > 1)) break;
        const { isA, isB } = followSideMatchers(rel, school);
        const addOrdFollow = (i, j) => {
          if (i === j) return;
          (lessonMustFollowBefore[i] = lessonMustFollowBefore[i] || new Set()).add(j);
          (lessonMustFollowAfter[j]  = lessonMustFollowAfter[j]  || new Set()).add(i);
        };
        const byClass = new Map();
        for (const idx of matched) {
          const ck = (expanded[idx].classIds || []).slice().sort().join(",");
          if (!byClass.has(ck)) byClass.set(ck, []);
          byClass.get(ck).push(idx);
        }
        let pairedAny = false;
        for (const bucket of byClass.values()) {
          const aList = bucket.filter(i => isA(expanded[i]));
          const bList = bucket.filter(i => isB(expanded[i]));
          if (aList.length && bList.length) {
            const n = Math.min(aList.length, bList.length);
            for (let k = 0; k < n; k++) addOrdFollow(aList[k], bList[k]);
            pairedAny = true;
          }
        }
        if (!pairedAny) {
          const allA = matched.filter(i => isA(expanded[i]));
          const allB = matched.filter(i => isB(expanded[i]));
          const n = Math.min(allA.length, allB.length);
          for (let k = 0; k < n; k++) addOrdFollow(allA[k], allB[k]);
        }
        break;
      }
      case "n_9": {
        const [leaders, followers] = orderedSubjects(rel);
        const addOrdSameDay = (i, j) => {
          if (i === j) return;
          (lessonOrderedBefore[i] ||= new Set()).add(j);
          (lessonOrderedAfter[j] ||= new Set()).add(i);
        };
        const byClass = new Map();
        for (const idx of matched) {
          const ck = (expanded[idx].classIds || []).slice().sort().join(",");
          if (!byClass.has(ck)) byClass.set(ck, []);
          byClass.get(ck).push(idx);
        }
        let pairedAny = false;
        for (const bucket of byClass.values()) {
          const aList = bucket.filter(i => leaders.includes(expanded[i].subjectId));
          const bList = bucket.filter(i => followers.includes(expanded[i].subjectId));
          if (aList.length && bList.length) {
            const n = Math.min(aList.length, bList.length);
            for (let k = 0; k < n; k++) addOrdSameDay(aList[k], bList[k]);
            pairedAny = true;
          }
        }
        if (!pairedAny) {
          const allA = matched.filter(i => leaders.includes(expanded[i].subjectId));
          const allB = matched.filter(i => followers.includes(expanded[i].subjectId));
          const n = Math.min(allA.length, allB.length);
          for (let k = 0; k < n; k++) addOrdSameDay(allA[k], allB[k]);
        }
        break;
      }
      case "n_12":
      case "n_13": {
        // p396: pair distinct source-lesson streams 1-to-1 by occurrence on BOTH day and period
        // so "same time" truly synchronizes day + period across classes/groups without Cartesian
        // product over-constraining multi-occurrence lessons.
        const bySrc = new Map();
        for (const idx of matched) {
          const sid = expanded[idx].srcId;
          if (!bySrc.has(sid)) bySrc.set(sid, []);
          bySrc.get(sid).push(idx);
        }
        const streams = Array.from(bySrc.values());
        if (streams.length >= 2) {
          for (let a = 0; a < streams.length; a++) {
            for (let b = a + 1; b < streams.length; b++) {
              const n = Math.min(streams[a].length, streams[b].length);
              for (let k = 0; k < n; k++) {
                const i = streams[a][k], j = streams[b][k];
                if (i === j) continue;
                (lessonSimultaneous[i] = lessonSimultaneous[i] || new Set()).add(j);
                (lessonSimultaneous[j] = lessonSimultaneous[j] || new Set()).add(i);
                (lessonSamedayPart[i] = lessonSamedayPart[i] || new Set()).add(j);
                (lessonSamedayPart[j] = lessonSamedayPart[j] || new Set()).add(i);
              }
            }
          }
        } else {
          pairMatched(matched, lessonSimultaneous);
          if (relationTest) pairMatched(matched, lessonSamedayPart);
        }
        break;
      }
      case "n_16":
        for (const i of matched) {
          lessonMustFirstLast[i] = 1;
          const span = lessonSpan[i];
          const start = lessonClassStart[i], count = lessonClassCount[i];
          if (!count) {
            const teaching = _defaultBellPeriods.length ? _defaultMask : ((1 << periodsPerDay) - 1) >>> 0;
            lessonPositionMask[i] &= positionStartMask(teaching, span, rel.positions);
          }
          for (let k = 0; k < count; k++) {
            lessonPositionMask[i] &= positionStartMask(classValidPeriodMask[lessonClassFlat[start + k]], span, rel.positions);
          }
        }
        break;
      case "n_7":
        // Break-cannot-be-between: matched lessons cannot have a break period
        // strictly between two of them on the same day.
        pairMatched(matched, lessonN7Partners, !relationTest);
        break;
      // n_6 (ordered must-follow) and soft typs n_4/n_11/n_14/n_17
      // queued for a follow-up.
    }
  }

  // Soft relations — n_4/n_11/n_14/n_17 add a small per-violation penalty
  // to softScore() so the search prefers configurations that satisfy them.
  // Hard rels reject placements in canPlace; soft rels only bias scoring,
  // so an otherwise-equivalent placement that lights one of these up costs
  // a little more. Indexed by source lesson because the legacy semantics
  // (cards-per-source-lesson distribution / divided-same-day / same-period)
  // operate on the un-expanded view of a lesson.
  const softRels = [];
  for (const rel of rels) {
    if (!rel || rel.disabled) continue;
    const typ = rel.typ;
    if (typ !== "n_3" && typ !== "n_4" && typ !== "n_11" && typ !== "n_14" && typ !== "n_15" && typ !== "n_17") continue;
    const matched = gatherMatched(rel);
    if (!matched.length) continue;
    // Group expanded-lesson indices by source lesson id so the per-source
    // semantics (n_4/n_11/n_14) can compute days/periods over each source's
    // cards. n_17 ignores the grouping and treats each placement individually.
    const bySrc = new Map();
    for (const i of matched) {
      const sid = expanded[i].srcId;
      let g = bySrc.get(sid);
      if (!g) { g = []; bySrc.set(sid, g); }
      g.push(i);
    }
    const groups = [];
    for (const [, indices] of bySrc) groups.push(Int32Array.from(indices));
    softRels.push({ typ, groups, flatIndices: Int32Array.from(matched) });

  }
  // ─── Advanced (a_*) relations — precompute the lesson sets they watch ───
  // One pass over the lessons per relation, so the scorer never re-resolves
  // subject/class membership while the search is running.
  const advRels = [];
  for (const rel of rels) {
    if (!rel || rel.disabled) continue;
    const typ = rel.typ;
    if (!ADV_REL_TYPS.has(typ)) continue;
    const rawP = rel.param1;
    let p1 = rawP == null || rawP === "" ? null : parseInt(rawP, 10);
    if (Number.isNaN(p1) || p1 < 0) p1 = null;
    if (p1 == null) {
      // Positional types need no limit; a counted type without one is inert,
      // exactly as in aSc.
      if (!ADV_NO_PARAM.has(typ)) continue;
      p1 = 0;
    }
    // Meta controls: empty filter axes mean ALL (aSc wildcard rule);
    // side B is independent when any B axis is specified. Legacy pair
    // rows (both subjects in subjectids, no B axes) keep the historical
    // second-subject-is-B fallback.
    const ADV_PAIR_TYPS = new Set([
      "a_1", "a_11", "a_14", "a_21", "a_22", "a_30", "a_34",
      "a_40", "a_41", "a_42", "a_49", "a_76", "a_82", "a_83",
    ]);
    const { isA: matchA, isB: matchB } = relationSideMatchers(school, rel);
    const hasBSpec = (rel.subject2ids || []).filter(Boolean).length
      || (rel.class2ids || []).length || (rel.teacher2ids || []).length
      || (rel.classroom2ids || []).length
      || (rel.optionsB && Object.keys(rel.optionsB).length);
    const legacyB = (!hasBSpec && (rel.subjectids || []).filter(Boolean).length > 1)
      ? new Set([rel.subjectids.filter(Boolean)[1]]) : null;
    const lessonIdxs = [];
    const flags = [];
    for (let i = 0; i < lessonCount; i++) {
      const L = expanded[i];
      const sideA = matchA(L);
      let sideB = false;
      if (hasBSpec) sideB = matchB(L);
      else if (legacyB) sideB = legacyB.has(L.subjectId);
      else if (ADV_PAIR_TYPS.has(typ)) sideB = sideA; // B mirrors A; time maps distinguish sides
      if (!sideA && !sideB) continue;
      lessonIdxs.push(i);
      flags.push((sideA ? 1 : 0) | (sideB ? 2 : 0));
    }
    if (!lessonIdxs.length) continue;
    const rawP2 = rel.param2;
    const p2 = rawP2 == null || rawP2 === "" ? null : parseInt(rawP2, 10);
    const ADV_GLOBAL_DEFAULT_TYPS = new Set([
      "a_15", "a_16", "a_36", "a_39", "a_43", "a_50", "a_51", "a_24", "a_25", "a_58", "a_79",
    ]);
    const applyto = normalizeApplyTo(rel.applyto)
      || (typ === "a_61" ? "subjects"
        : ADV_GLOBAL_DEFAULT_TYPS.has(typ) ? "global" : typ === "a_84" ? "teachers" : "classes");
    const impWeight = ({ strict: 400, high: 4, normal: 1, low: 0.25, optimize: 0.05 })[rel.importance] ?? 1;
    advRels.push({
      typ, p1, p2: Number.isNaN(p2) ? null : p2,
      importance: rel.importance || "normal",
      applyto, impWeight,
      timeMapA: compileTimeMap(rel.positions, days, periodsPerDay),
      timeMapB: compileTimeMap(rel.positions2, days, periodsPerDay),
      lessonIdxs: Int32Array.from(lessonIdxs),
      flags: Uint8Array.from(flags),
      positions: rel.positions,
      classrooms: rel.classroomids || [],
    });
  }

  // ─── Apply-to bucket keys per (relation, expanded lesson) ──────────────
  // Precomputed for every scope except "classrooms" (which depends on the
  // assigned room and is resolved at score time in bucketsFor).
  for (const rel of advRels) {
    if (rel.applyto === "classrooms") continue;
    const scope = rel.applyto;
    const gradeOfIdx = (cIdx) => {
      const cls = school.classes && school.classes[cIdx];
      return String((cls && (cls.grade ?? cls._grade)) ?? "");
    };
    const map = new Map();
    for (const i of rel.lessonIdxs) {
      const L = expanded[i];
      const cs = lessonClassStart[i], cc = lessonClassCount[i];
      const classIdxs = [];
      for (let j = 0; j < cc; j++) classIdxs.push(lessonClassFlat[cs + j]);
      const classIdsOf = classIdxs.map(c => classIds[c]);
      const teachersOf = (L.teacherIds || []).filter(t => !(rel.teacherids || []).length || rel.teacherids.includes(t));
      const subj = L.subjectId;
      let keys = [];
      switch (scope) {
        case "global": keys = [{ key: "G", label: "All" }]; break;
        case "teachers": keys = teachersOf.map(t => ({ key: `t:${t}`, label: t })); break;
        case "subjects": keys = [{ key: `s:${subj}`, label: subj }]; break;
        case "subjects_classes": keys = classIdsOf.map(cid => ({ key: `${cid}:${subj}`, label: `${cid} ${subj}` })); break;
        case "teachers_classes":
          keys = teachersOf.flatMap(t => classIdsOf.map(cid => ({ key: `${t}:${cid}`, label: `${t} ${cid}` }))); break;
        case "teachers_grades": {
          const seen = new Set();
          for (const t of teachersOf) for (const cIdx of classIdxs) {
            const g = gradeOfIdx(cIdx), k = `${t}:${g}`;
            if (!seen.has(k)) { seen.add(k); keys.push({ key: k, label: `${t} ${g}` }); }
          }
          break;
        }
        case "grades": {
          const seen = new Set();
          for (const cIdx of classIdxs) {
            const g = gradeOfIdx(cIdx);
            if (!seen.has(g)) { seen.add(g); keys.push({ key: `g:${g}`, label: g }); }
          }
          break;
        }
        case "groups": {
          for (let j = 0; j < classIdxs.length; j++) {
            const cid = classIdsOf[j];
            const gids = (L.groupIds || []).filter(gid => groupById[gid] && groupById[gid].classId === cid);
            if (gids.length) for (const gid of gids) keys.push({ key: `${cid}:${gid}`, label: `${cid} ${gid}` });
            else keys.push({ key: `${cid}:__entire__`, label: `${cid} entire class` });
          }
          break;
        }
        case "students": {
          const set = lessonStudentSets ? lessonStudentSets[i] : null;
          keys = set ? [...set].map(si => ({ key: `st:${studentList[si].id}`, label: studentList[si].id })) : [];
          break;
        }
        case "section_numbers": {
          const sec = (_srcLessonById.get(L.srcId) || {}).sectionNumber ?? 0;
          keys = [{ key: `sec:${sec}`, label: `Section ${sec}` }];
          break;
        }
        case "subjects_section_numbers": {
          const sec = (_srcLessonById.get(L.srcId) || {}).sectionNumber ?? 0;
          keys = [{ key: `${subj}:${sec}`, label: `${subj} Section ${sec}` }];
          break;
        }
        case "lessons": keys = [{ key: L.srcId, label: L.srcId }]; break;
        default: keys = classIdsOf.map(cid => ({ key: `c:${cid}`, label: cid })); break;
      }
      map.set(i, keys);
    }
    rel.bucketKeysByLesson = map;
  }

  // Strict a_22 / a_24 hard promotions for canPlace (parity with CP-SAT:
  // strict caps are hard there; the JS scorer alone traded them off).
  const strictA22ByLesson = new Map(); // idx -> [{rel, side}]
  const strictA24ByLesson = new Map(); // idx -> [rel]
  for (const rel of advRels) {
    if (rel.importance !== "strict" || rel.applyto === "classrooms") continue;
    if (rel.typ === "a_22") {
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!strictA22ByLesson.has(i)) strictA22ByLesson.set(i, []);
        strictA22ByLesson.get(i).push({ rel, side: rel.flags[k] });
      }
    } else if (rel.typ === "a_24") {
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!strictA24ByLesson.has(i)) strictA24ByLesson.set(i, []);
        strictA24ByLesson.get(i).push(rel);
      }
    }
  }

  // ─── Reserve space (n_19) + emergency-room ban (a_71 strict) ───────────
  // n_19: non-reserved lessons may not consume the last free slots a
  // class needs for its reserved subjects (see canPlace + softScore).
  const reserveRules = [];
  for (const rel of (school.relations || [])) {
    if (!rel || rel.disabled || rel.typ !== "n_19") continue;
    if (rel.importance === "optimize") continue;
    const subjSet = new Set((rel.subjectids || []).filter(Boolean));
    if (!subjSet.size) continue;
    const classSet = (rel.classids && rel.classids.length) ? new Set(rel.classids) : null;
    const classIdxs = [];
    for (let c = 0; c < classIds.length; c++) if (!classSet || classSet.has(classIds[c])) classIdxs.push(c);
    const reservedLessonIdx = new Set();
    const demandByClass = new Int32Array(classIds.length);
    for (let i = 0; i < lessonCount; i++) {
      if (!subjSet.has(expanded[i].subjectId)) continue;
      const cs = lessonClassStart[i], cc = lessonClassCount[i];
      let scoped = false;
      for (let j = 0; j < cc; j++) {
        const c = lessonClassFlat[cs + j];
        if (classIdxs.includes(c)) { scoped = true; demandByClass[c] += lessonSpan[i]; }
      }
      if (scoped) reservedLessonIdx.add(i);
    }
    const numericTotal = parseInt(rel.totalPeriods, 10);
    if (Number.isFinite(numericTotal) && numericTotal > 0) {
      for (const c of classIdxs) demandByClass[c] = numericTotal;
    }
    const usableByClass = new Int32Array(classIds.length);
    for (const c of classIdxs) {
      usableByClass[c] = popcount32(classValidPeriodMask[c] >>> 0) * days;
    }
    reserveRules.push({
      subjSet, classIdxs, reservedLessonIdx, demandByClass, usableByClass,
      importance: rel.importance || "normal",
    });
  }
  const emergencyBannedLessons = new Set();
  for (const r of advRels) {
    if (r.typ === "a_71" && r.p1 === 0 && r.importance === "strict") {
      for (const i of r.lessonIdxs) emergencyBannedLessons.add(i);
    }
  }

  // ─── a_60 "cards must only be placed on selected positions" ─────────────
  // 2D time map: every occupied slot must lie inside the compiled map for
  // its day. Legacy uniform windows keep the fast single-mask path too.
  const lessonAllowedStart = new Uint32Array(lessonCount);
  const lessonAllowedDayMasks = new Array(lessonCount).fill(null);
  for (const rel of advRels) {
    if (rel.typ !== "a_60") continue;
    let uniform = rel.timeMapA[0];
    for (let d = 1; d < days; d++) if (rel.timeMapA[d] !== uniform) { uniform = -1; break; }
    for (const i of rel.lessonIdxs) {
      if (!lessonAllowedDayMasks[i]) lessonAllowedDayMasks[i] = Uint32Array.from(rel.timeMapA);
      else for (let d = 0; d < days; d++) lessonAllowedDayMasks[i][d] &= rel.timeMapA[d];
      if (uniform > 0 && rel.positions != null) lessonAllowedStart[i] |= uniform >>> 0;
    }
  }

  // Strict a_32/a_33 (param1 = 0 exceptions) promote to hard canPlace bans.
  // Banned cells: bitstring positions are the checked (banned) cells;
  // list/range positions name banned 1-based periods on every day.
  const _bannedDayMasks = (pos) => {
    if (typeof pos === "string" && /^[01]+$/.test(pos.trim()) && pos.trim().length >= periodsPerDay) {
      return compileTimeMap(pos, days, periodsPerDay);
    }
    const out = new Uint32Array(Math.max(1, days));
    const addPeriod = (n) => { if (Number.isFinite(n) && n >= 1 && n <= periodsPerDay) { const b = (1 << (n - 1)) >>> 0; for (let d = 0; d < days; d++) out[d] |= b; } };
    if (Array.isArray(pos)) pos.forEach(v => addPeriod(parseInt(v, 10)));
    else if (typeof pos === "string") {
      for (const tokRaw of pos.split(",")) {
        const tok = tokRaw.trim();
        if (!tok) continue;
        const range = tok.match(/^(\d+)\s*-\s*(\d+)$/);
        if (range) { for (let p = parseInt(range[1], 10); p <= parseInt(range[2], 10); p++) addPeriod(p); }
        else addPeriod(parseInt(tok, 10));
      }
    } else if (pos && typeof pos === "object") {
      const from = parseInt(pos.from, 10), to = parseInt(pos.to, 10);
      if (Number.isFinite(from) && Number.isFinite(to)) for (let p = from; p <= to; p++) addPeriod(p);
    }
    return out;
  };
  const lessonStrictStartBanDays = new Array(lessonCount).fill(null);
  const lessonStrictEndBanDays = new Array(lessonCount).fill(null);
  for (const rel of advRels) {
    if (rel.typ !== "a_32" && rel.typ !== "a_33") continue;
    const banned = _bannedDayMasks(rel.positions);
    rel.bannedDayMasks = banned;
    if (rel.p1 !== 0 || rel.importance !== "strict") continue;
    const target = rel.typ === "a_32" ? lessonStrictStartBanDays : lessonStrictEndBanDays;
    for (const i of rel.lessonIdxs) {
      if (!target[i]) target[i] = Uint32Array.from(banned);
      else for (let d = 0; d < days; d++) target[i][d] |= banned[d];
    }
  }

  // ─── Lesson adjacency (neighbor lists) ──────────────────────────────────
  // Built via per-entity buckets: total cost is the number of actual
  // (lesson, lesson, shared-entity) adjacencies, not L². degree counts
  // teacher/class-shared lessons only (the MRV tie-break heuristic, matching
  // the original semantics); the neighbor FLAT LIST additionally includes
  // hard-relation partners so domain-cache invalidation stays exact — a
  // partner's feasible-candidate count changes when this lesson moves even
  // when they share no teacher or class (e.g. n_12 across classes).
  const lessonAdjacencyDegree = new Int32Array(lessonCount);
  const _neighborList = [];
  const _lessonNeighborStart = new Int32Array(lessonCount);
  const _lessonNeighborCount = new Int32Array(lessonCount);
  const teacherBuckets = Array.from({ length: teacherIds.length }, () => []);
  {
    const classBuckets = Array.from({ length: classIds.length }, () => []);
    for (let i = 0; i < lessonCount; i++) {
      const ts = lessonTeacherStart[i], tc = lessonTeacherCount[i];
      for (let k = 0; k < tc; k++) teacherBuckets[lessonTeacherFlat[ts + k]].push(i);
      const cs = lessonClassStart[i], cc = lessonClassCount[i];
      for (let k = 0; k < cc; k++) classBuckets[lessonClassFlat[cs + k]].push(i);
    }
    const stamp = new Int32Array(lessonCount).fill(-1);
    const partnerArrays = [
      lessonN1Partners, lessonN0Partners, lessonSamedayPart,
      lessonMustFollowAny, lessonMustFollowBefore, lessonMustFollowAfter,
      lessonSimultaneous, lessonParallel, lessonN7Partners, lessonN2Partners,
      lessonOrderedBefore, lessonOrderedAfter,
    ];
    for (let i = 0; i < lessonCount; i++) {
      _lessonNeighborStart[i] = _neighborList.length;
      let degree = 0;
      const ts = lessonTeacherStart[i], tc = lessonTeacherCount[i];
      for (let k = 0; k < tc; k++) {
        const bucket = teacherBuckets[lessonTeacherFlat[ts + k]];
        for (let b = 0; b < bucket.length; b++) {
          const j = bucket[b];
          if (j !== i && stamp[j] !== i) { stamp[j] = i; _neighborList.push(j); degree++; }
        }
      }
      const cs = lessonClassStart[i], cc = lessonClassCount[i];
      for (let k = 0; k < cc; k++) {
        const bucket = classBuckets[lessonClassFlat[cs + k]];
        for (let b = 0; b < bucket.length; b++) {
          const j = bucket[b];
          if (j !== i && stamp[j] !== i) { stamp[j] = i; _neighborList.push(j); degree++; }
        }
      }
      lessonAdjacencyDegree[i] = degree;
      for (const arr of partnerArrays) {
        const partners = arr[i];
        if (!partners) continue;
        for (const j of partners) {
          if (j !== i && stamp[j] !== i) { stamp[j] = i; _neighborList.push(j); }
        }
      }
      _lessonNeighborCount[i] = _neighborList.length - _lessonNeighborStart[i];
    }
  }
  const lessonNeighborStart = _lessonNeighborStart;
  const lessonNeighborCount = _lessonNeighborCount;
  const lessonNeighborFlat = Int32Array.from(_neighborList);

  // room → lessons competing for it (for domain-cache invalidation).
  const roomToLessons = Array.from({ length: roomIds.length }, () => []);
  for (let i = 0; i < lessonCount; i++) {
    const cands = lessonRoomCands[i];
    if (!cands) continue;
    for (const r of cands) if (r >= 0) roomToLessons[r].push(i);
  }
  for (let r = 0; r < roomToLessons.length; r++) {
    roomToLessons[r] = Int32Array.from(roomToLessons[r]);
  }

  // ─── Scorer activity flags ──────────────────────────────────────────────
  // Most schools configure only a few of the optional soft criteria, yet
  // every softScore() call paid an O(lessonCount) scan per scorer to find
  // out nothing is configured (profiling: ~35% of a large solve). Detect
  // "feature entirely unused" once here; each scorer early-returns on it.
  const anyNonZero = (arr) => { for (let i = 0; i < arr.length; i++) if (arr[i]) return true; return false; };
  const anySpreadTarget = (() => { for (let i = 0; i < subjectSpreadTarget.length; i++) if (subjectSpreadTarget[i] >= 0) return true; return false; })();
  const scorerFlags = {
    // Candidate-ordering preference (fillFeasibleCandidates): steer placing
    // lessons into slots that keep class days gapless / subjects spread.
    // The full-scan scorers only judge finished solutions; without this the
    // greedy order ignores day shape entirely.
    gaplessPref: anyNonZero(classManualnyBlok) || anySpreadTarget || subjectCardDistMode.some(x => x !== 3),
    spreadPref: anySpreadTarget,
    lunch: anyNonZero(classLunchMask),
    teachingWindow: anyNonZero(classTeachingMask),
    blockPref: anyNonZero(classBlockMask) || anyNonZero(classLunchMask) || anyNonZero(classDruheHodiny) ||
               anyNonZero(classKoncitNaraz) || anyNonZero(classManualnyBlok),
    teacherPos: anyNonZero(classTeacherPosMask),
    conditional: anyNonZero(teacherConditionalMask) || anyNonZero(classTimeOff.conditional) ||
      anyNonZero(subjectTimeOff.conditional) || anyNonZero(roomTimeOff.conditional),
    intervalMaxDays: teacherIntervalMaxDays.some(x => x != null),
    classMaxDaysWeek: classMaxDaysWeek.some(x => x > 0),
    tentativeCap: teacherMaxOnConditional.some(x => x >= 0) || classMaxQuestionMarked.some(x => x >= 0),
    subjectCardDist: subjectCardDistMode.some(x => x !== 3),
    roomTags: classroomAllowedTags.some(a => a && a.length) && lessonTags.some(t => t && t.length),
    studentSets: lessonStudentSets.some(x => x != null),
    buildings: buildingCount > 0,
  };

  // Per-lesson index into softRels for fast candidate preference scoring.
  // lessonSoftRelIdx[l] = [{ ri: relIdx, gi: groupIdx }, ...] or null.
  const lessonSoftRelIdx = new Array(lessonCount);
  for (let i = 0; i < lessonCount; i++) lessonSoftRelIdx[i] = null;
  for (let ri = 0; ri < softRels.length; ri++) {
    const sr = softRels[ri];
    if (sr.typ === "n_17") {
      // n_17 uses flatIndices — no per-source grouping
      const idx = sr.flatIndices;
      for (let k = 0; k < idx.length; k++) {
        const li = idx[k];
        (lessonSoftRelIdx[li] = lessonSoftRelIdx[li] || []).push({ ri, gi: -1 });
      }
    } else {
      // n_3/n_4/n_11/n_14/n_15 use groups (per source lesson)
      for (let gi = 0; gi < sr.groups.length; gi++) {
        const grp = sr.groups[gi];
        for (let k = 0; k < grp.length; k++) {
          const li = grp[k];
          (lessonSoftRelIdx[li] = lessonSoftRelIdx[li] || []).push({ ri, gi });
        }
      }
    }
  }

  const lockedDays = new Set(school.lockedDays || school.blockedDays || []);

  // Holidays: per-lesson blocked days from school.holidays[] cells
  // (week|term|day) intersected with the lesson's slice mask.
  const holidayCells = holidayBlockedCells(school);
  const lessonHolidayBlocked = new Uint8Array(lessonCount * days);
  if (holidayCells.size) {
    const slicesByDay = new Map();
    for (const cell of holidayCells) {
      const [w, t, dd] = cell.split("|").map(Number);
      const sl = w * termCount + t;
      if (!slicesByDay.has(dd)) slicesByDay.set(dd, []);
      slicesByDay.get(dd).push(sl);
    }
    for (let i = 0; i < lessonCount; i++) {
      const sm = lessonSliceMask[i];
      for (const [dd, slices] of slicesByDay) {
        if (dd < 0 || dd >= days) continue;
        if (slices.some((sl) => (sm >>> sl) & 1)) lessonHolidayBlocked[i * days + dd] = 1;
      }
    }
  }

  return {
    days, periodsPerDay, totalSlots,
    lockedDays, lessonHolidayBlocked,
    lessonCount, teacherCount: teacherIds.length, classCount: classIds.length,
    roomCount: roomIds.length, subjectCount: subjectIds.length,
    teacherIds, classIds, roomIds, subjectIds,
    warnings: modelWarnings,
    lessons: expanded,
    clockSlots: clockTable(school,expanded,days,periodsPerDay), teacherBuckets,
    lessonClassStart, lessonClassCount, lessonClassFlat: Int32Array.from(lessonClassFlat),
    lessonClassGroupMask: Uint32Array.from(lessonClassGroupMask),
    classGroupCount, classFullGroupMask,
    lessonTeacherStart, lessonTeacherCount, lessonTeacherFlat: Int32Array.from(lessonTeacherFlat),
    lessonSubject, lessonLabDouble, lessonSpan, lessonFixedSlot, lessonAllowedDays, lessonHardLock, lessonTargetDay,
    weekCount, termCount, sliceCount, multiSlice, lessonWeekMask, lessonTermMask, lessonSliceMask,
    lessonCandidateStart, lessonCandidateCount,
    candidateSlot: candidateSlotArr, candidateRoom: candidateRoomArr,
    teacherAvailabilityMask, teacherConditionalMask, teacherMaxPerDay, teacherMinPerDay, teacherMaxConsec,
    classTimeOff, subjectTimeOff, roomTimeOff, hasNonTeacherTimeOff,
    classMaxPerDay, classMaxConsec, classMinPerDay, classMaxNeedsPrep, subjectHomeworkPrep, subjectCanBeOverLunch, subjectDoubleLessonsSpanBreaks, subjectMinParallel,
    classValidPeriodMask,
    lessonTeachingMask, weekdayMasks,
    classLunchMask,
    classTeachingMask,
    classBlockMask,
    classDruheHodiny,
    classKoncitNaraz,
    classManualnyBlok,
    classroomBuilding, buildingCount,
    classOneBuildingPerDay, transferBreakPrefix, teachingPrefix,
    lessonRoomTierMap, lessonHasOptimalRoom, reserveRules, emergencyBannedLessons,
    roomMaxLessons, roomMaxStudents, lessonStudents, hasSharedCapacityRooms,
    maxBuildingChangesPerDay,
    minGapsBetweenBuildingChanges,
    minRestingPeriods,
    lessonTags, tagDailyCaps,
    classroomAllowedTags,
    schoolMode, afternoonStartsAt,
    teacherIntervalMaxDays,
    classMaxDaysWeek,
    classMaxQuestionMarked,
    subjectCardDistMode,
    subjectCardDistWeight,
    supervisionCriteria,
    studentElectiveSets, lessonStudentSets, lessonStudentHard, studentHardPartners, studentHardEnabled,
    subjectDailyLimit,
    subjectDailyMin,
    subjectSpreadTarget,
    _sessionsByClassSubject,
    classSubjectTarget,
    siblingTargetSum,
    classTeacherPosMask,
    classHomeroomTeacher,
    lessonParallelHrExempt,
    lessonAdjacencyDegree,
    lessonNeighborStart, lessonNeighborCount, lessonNeighborFlat,
    roomToLessons,
    scorerFlags,
    roomEquivalenceClass,  // Phase 2b: symmetry breaking
    slotDay, slotPeriod, periodPref,
    weights,
    teacherLastPeriodCap: teacherMaxLastPeriod,
    teacherMaxGapsPerDay,
    teacherMaxGapsPerWeek,
    lessonConditional,
    teacherMaxOnConditional, teacherConditionalDaily,
    subjectMaxParallel,
    subjectMinParallel,
    subjectStartBan,
    subjectEndBan,
    classMaxGapsPerDay,
    lessonN1Partners,
    lessonN0Partners,
    lessonSamedayPart,
    lessonMustFollowAny,
    lessonMustFollowBefore,
    lessonMustFollowAfter,
    lessonOrderedBefore,
    lessonOrderedAfter,
    lessonSimultaneous,
    lessonParallel,
    parallelBreaks, parallelMember,
    lessonN7Partners,
    lessonN2Partners,
    breakPeriods,
    lessonMustFirstLast,
    lessonPositionMask,
    lessonSoftRelIdx,
    softRels,
    advRels, strictA22ByLesson, strictA24ByLesson,
    lessonAllowedStart, lessonAllowedDayMasks, lessonStrictStartBanDays, lessonStrictEndBanDays,
  };
}

function inferDays(school) {
  // Caller can explicitly set school.daysPerWeek or school.settings.daysPerWeek;
  // otherwise infer from the largest dayIdx referenced in cards / timeOff / fixedDay, defaulting to 5.
  const explicit = (typeof school.daysPerWeek === "number" ? school.daysPerWeek : null)
    ?? (typeof school.settings?.daysPerWeek === "number" ? school.settings.daysPerWeek : null);
  if (explicit != null) return Math.max(1, explicit | 0);
  let maxDay = 0;
  if (school.cards && school.cards.length) {
    for (const c of school.cards) if (c.day > maxDay) maxDay = c.day | 0;
  }
  for (const t of school.teachers) {
    const off = t.timeOff || {};
    for (const k of Object.keys(off)) {
      const [d] = k.split("_");
      const dn = (d | 0) + 1;
      if (dn > maxDay) maxDay = dn;
    }
  }
  for (const l of school.lessons) {
    if (l.fixedDay != null) {
      const dn = (l.fixedDay | 0) + 1;
      if (dn > maxDay) maxDay = dn;
    }
  }
  return Math.max(maxDay, 5);
}

function inferPeriodsPerDay(school, includeClassBells = false) {
  // Return the largest 1-based bell index (capped at 32 for the bitmask),
  // not the count of teaching periods. Counting compresses the grid: a
  // school with periods [1, 2, BREAK(3), 4, 5] (4 teaching periods) used
  // to return 4, but card.period for the last slot is 5 — `card.period -
  // 1 = 4` would fall outside the compressed 0..3 grid and get silently
  // dropped (or land on a break slot). Returning maxIndex (5) keeps the
  // grid aligned with bell.period.index; break periods are still gated
  // out via classValidPeriodMask, so the solver won't place lessons in
  // them.
  const periods = school.bell?.periods || (includeClassBells && school.bells?.[0]?.periods) || [];
  const classBellIds = new Set(includeClassBells ? school.classes.map(c => c.bellId).filter(Boolean) : []);
  const classPeriods = classBellIds.size
    ? (school.bells || []).filter(b => classBellIds.has(b.id)).flatMap(b => b.periods || [])
    : [];
  let max = 0;
  for (const p of [...periods, ...classPeriods]) {
    const i = (p && p.index | 0) || 0;
    if (i > max) max = i;
  }
  if (max <= 0) return 8;
  return Math.min(32, max);
}

// ---------------------------------------------------------------------------
// Solver state
// ---------------------------------------------------------------------------

function makeState(model) {
  const { days, totalSlots, teacherCount, classCount, roomCount, lessonCount, subjectCount, periodsPerDay } = model;
  return {
    // Incremental scorer totals maintained by applySingle/removeSingle
    // (previously recomputed in full on every softScore call).
    totalSiblingDeficit: model.siblingTargetSum | 0,
    totalTeacherConsecHeavy: 0,
    teacherHeavyPenalty: new Int32Array(teacherCount),
    // Bitmask occupancy: one uint32 per (entity, day). Bit p set iff busy.
    teacherOcc: new Uint32Array(teacherCount * days),
    classOcc: new Uint32Array(classCount * days),
    // Per (class, day, period): bitmask of group bits occupied at that slot.
    // Two lessons may co-occupy the same (class, period) iff their group masks
    // don't intersect (e.g. Boys-PE + Girls-Music). Without this every shared
    // class is a conflict, which makes most real-world XML unsolvable.
    classGroupOcc: new Uint32Array(classCount * days * periodsPerDay),
    roomOcc: new Uint32Array(roomCount * days),
    // Tier-1 buildings/rooms: per (class, day) building mask + refcounts
    // (classInOneBuildingPerDay), and per (room, slot) concurrent-lesson
    // counts + student sums (shared/capacity rooms).
    classDayBldgMask: model.classOneBuildingPerDay ? new Uint32Array(classCount * days) : null,
    classDayBldgCount: model.classOneBuildingPerDay ? new Int16Array(classCount * days * Math.max(1, model.buildingCount)) : null,
    roomSlotCount: model.hasSharedCapacityRooms ? new Uint8Array(roomCount * totalSlots) : null,
    roomSlotStudents: model.hasSharedCapacityRooms ? new Int32Array(roomCount * totalSlots) : null,
    // Reserve-space (n_19) counters, only when rules exist.
    classReservedPlaced: (model.reserveRules && model.reserveRules.length) ? new Int32Array(model.reserveRules.length * classCount) : null,
    classSlotPlaced: (model.reserveRules && model.reserveRules.length) ? new Int32Array(classCount) : null,
    teacherSliceOcc: model.multiSlice ? new Uint32Array(teacherCount * totalSlots) : null,
    roomSliceOcc: model.multiSlice ? new Uint32Array(roomCount * totalSlots) : null,
    classSliceGroupOcc: model.multiSlice ? new Uint32Array(model.sliceCount * classCount * totalSlots) : null,
    // Day-load counters
    teacherDayLoad: new Int32Array(teacherCount * days),
    // Cards per (subject, slot) — only maintained for subjects with maxParallel.
    subjectSlotCount: new Int16Array(subjectCount * totalSlots),
    classDayLoad: new Int32Array(classCount * days),
    classSubjectDayCount: new Int32Array(classCount * subjectCount * days),
    classSubjectTotalPlaced: new Int32Array(classCount * subjectCount),
    teacherLastPeriodCount: new Int32Array(teacherCount),
    teacherDistinctRooms: new Int32Array(teacherCount),
    teacherRoomUsage: new Int32Array(teacherCount * roomCount),
    slotLoad: new Int32Array(totalSlots),
    // Per-lesson assignment
    lessonAssigned: new Uint8Array(lessonCount),
    lessonAssignedSlot: new Int32Array(lessonCount).fill(-1),
    lessonAssignedRoom: new Int32Array(lessonCount).fill(-1),
    assignedLessonCount: 0,
    // Inverse occupancy for iterative-repair displacement: which lesson sits
    // at (entity, slot)? -1 = empty. Built lazily by `materializeBestIntoState`
    // and maintained by `applySingle` / `removeSingle` ONLY when present
    // (the backtracking search ignores these to stay on the fast path).
    teacherSlotOccupant: null,
    classSlotOccupant: null,
    roomSlotOccupant: null,
    // Best snapshot
    bestLessonAssigned: new Uint8Array(lessonCount),
    bestLessonAssignedSlot: new Int32Array(lessonCount).fill(-1),
    bestLessonAssignedRoom: new Int32Array(lessonCount).fill(-1),
    bestAssignedEntries: 0,
    bestSoftScore: -Number.MAX_SAFE_INTEGER,
    bestHardCount: Number.MAX_SAFE_INTEGER,
    // Scorer totals
    totalTeacherGap: 0,
    totalClassGap: 0,
    totalSubjectDistribution: 0,
    totalTeacherRoomStability: 0,
    totalTeacherConsecutiveOverload: 0,
    totalClassConsecutiveOverload: 0,
    totalTeacherLastPeriodOverflow: 0,
    totalPeriodLoadBalance: 0,
    // Per-entity day metrics (so we can subtract on undo)
    teacherDayGap: new Int32Array(teacherCount * days),
    classDayGap: new Int32Array(classCount * days),
    teacherDayOverload: new Int32Array(teacherCount * days),
    classDayOverload: new Int32Array(classCount * days),
    subjectDayOverflow: new Int32Array(classCount * subjectCount * days),
    teacherRoomPenalty: new Int32Array(teacherCount),
    teacherLastOverflow: new Int32Array(teacherCount),
    // Soft score cache: invalidated on applySingle/removeSingle.
    _scoreDirty: true,
    _cachedSoftScore: 0,
    // WASM sync versioning (Phase 3): bumped on every applySingle/removeSingle
    // so wasmSyncState can skip redundant copies when state is stable between
    // consecutive canPlace calls.
    _wasmVersion: 0,
    _lastWasmSyncVersion: -1,
    _wasmSkipCount: 0,
    _wasmSyncCount: 0,
  };
}

// ---------------------------------------------------------------------------
// canPlace — checks hard constraints; returns null if OK, else a failure code.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// WASM (Phase 3 cutover): CSR-flatten relation partner sets + bind arrays.
//
// The assembly canPlace (js/solver/wasm/assembly/canplace.ts) needs the
// relation partner Sets flattened into (Start/Count/Flat) CSR arrays so it
// can iterate them without object-graph traversal. Called once per solve
// after buildModel; the resulting arrays live on the model object.
// ---------------------------------------------------------------------------
function flattenRelationSets(lessonCount, partnersMap) {
  // partnersMap: Map<lessonIdx, Set<partnerIdx>>
  // Returns { start: Int32Array, count: Int32Array, flat: Int32Array }
  // All three arrays are pre-padded with 0 for lessonIdx with no partners.
  const start = new Int32Array(lessonCount);
  const count = new Int32Array(lessonCount);
  let total = 0;
  if (partnersMap) {
    for (const [lid, pSet] of partnersMap) {
      if (lid >= lessonCount) continue;
      count[lid] = pSet.size;
      total += pSet.size;
    }
  }
  const flat = new Int32Array(total);
  let cursor = 0;
  for (let i = 0; i < lessonCount; i++) {
    start[i] = cursor;
    const n = count[i];
    if (n > 0) {
      for (const pIdx of partnersMap.get(i)) flat[cursor++] = pIdx;
    }
  }
  return { start, count, flat };
}

function flattenAllRelations(model) {
  const LC = model.lessonCount;
  // JS Set partner relations — each is a sparse array: model.lessonN1Partners[i] = Set<pIdx> or undefined
  const toMap = (arr) => {
    if (!arr) return null;
    const m = new Map();
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].size) m.set(i, arr[i]);
    }
    return m;
  };
  model._relCSR = {
    n1:      flattenRelationSets(LC, toMap(model.lessonN1Partners)),
    n0:      flattenRelationSets(LC, toMap(model.lessonN0Partners)),
    sd:      flattenRelationSets(LC, toMap(model.lessonSamedayPart)),
    fAny:    flattenRelationSets(LC, toMap(model.lessonMustFollowAny)),
    fBefore: flattenRelationSets(LC, toMap(model.lessonMustFollowBefore)),
    fAfter:  flattenRelationSets(LC, toMap(model.lessonMustFollowAfter)),
    sim:     flattenRelationSets(LC, toMap(model.lessonSimultaneous)),
    n7:      flattenRelationSets(LC, toMap(model.lessonN7Partners)),
    n2:      flattenRelationSets(LC, toMap(model.lessonN2Partners)),
  };
  // lessonMustFirstLast as Uint8Array
  if (!model.lessonMustFirstLastArr) {
    const arr = model.lessonMustFirstLast;
    const out = new Uint8Array(LC);
    if (arr) for (let i = 0; i < LC; i++) if (arr[i]) out[i] = 1;
    model.lessonMustFirstLastArr = out;
  }
  // breakPeriods as Int32Array
  if (!model.breakPeriodsArr) {
    const bp = model.breakPeriods;
    model.breakPeriodsArr = bp ? Int32Array.from(bp) : new Int32Array(0);
  }
}

// Bind model + state into WASM after buildModel. Returns true if successful.
// Safe to call multiple times; last bind wins. The wasm module is loaded
// asynchronously by csp_wasm.js; if not ready this returns false and the
// JS canPlace fallback runs.
// Bind model + state into WASM after buildModel. Returns true if successful.
// Safe to call multiple times; last bind wins. The wasm module is loaded
// asynchronously by csp_wasm.js; if not ready this returns false and the
// JS canPlace fallback runs.
function wasmBind(model, state) {
  const w = globalThis.__chronexaWasmExports;
  if (!w || !w.setShape || !w.bindArrays || !w.canPlace) return false;
  try {
    // Ensure relation + static arrays exist
    if (!model._relCSR) flattenAllRelations(model);
    // setShape(days, periodsPerDay, subjectCount, totalSlots)
    w.setShape(model.days, model.periodsPerDay, model.subjectCount, model.totalSlots);
    // Grab Uint32Array/Int32Array byteOffsets into the shared memory.
    // AssemblyScript's load<i32/i64> reads from its own memory; we must
    // copy our typed arrays into the wasm memory and pass pointers.
    // For now we use raw pointer passing assuming memory layout matches —
    // this requires our arrays to BE the wasm memory. Instead we copy.
    const mem = new Uint8Array(w.memory.buffer);
    const views = new DataView(w.memory.buffer);

    // Helper: copy a TypedArray into wasm memory, return offset.
    // Use a simple arena allocator — just bump a pointer.
    if (!wasmBind._arenaOffset) wasmBind._arenaOffset = mem.length - 0x10000;  // near end
    const arena = { offset: 0 };
    // Reset arena for this bind
    if (!wasmBind._nextOffset) wasmBind._nextOffset = 16;  // start after rtti
    arena.offset = wasmBind._nextOffset;

    function copyU32(arr) {
      const byteLen = arr.byteLength;
      const off = arena.offset;
      // Align to 4
      const aligned = (off + 3) & ~3;
      new Uint32Array(w.memory.buffer, aligned, arr.length).set(arr);
      arena.offset = aligned + byteLen;
      return aligned;
    }
    function copyI32(arr) {
      const byteLen = arr.byteLength;
      const off = arena.offset;
      const aligned = (off + 3) & ~3;
      new Int32Array(w.memory.buffer, aligned, arr.length).set(arr);
      arena.offset = aligned + byteLen;
      return aligned;
    }
    function copyU8(arr) {
      const off = arena.offset;
      const aligned = (off + 3) & ~3;
      new Uint8Array(w.memory.buffer, aligned, arr.length).set(arr);
      arena.offset = aligned + ((arr.length + 3) & ~3);
      return aligned;
    }
    // Grow memory if needed
    const pagesNeeded = Math.ceil(arena.offset / (64 * 1024)) + 8;
    const currentPages = w.memory.buffer.byteLength / (64 * 1024);
    if (pagesNeeded > currentPages) w.memory.grow(pagesNeeded - currentPages);

    const rel = model._relCSR;

    // Copy every host array into wasm memory. The wasm module's memory
    // grows automatically.
    const P = {
      teacherOcc:           copyU32(state.teacherOcc),
      teacherAvail:         copyU32(model.teacherAvailabilityMask),
      classGroupOcc:        copyU32(state.classGroupOcc),
      roomOcc:              copyU32(roomOccArr(model, state)),
      teacherDayLoad:       copyI32(state.teacherDayLoad),
      classDayLoad:         copyI32(state.classDayLoad),
      classSubjectDayCt:    copyI32(state.classSubjectDayCount),
      classSubjTotalPlaced: copyI32(state.classSubjectTotalPlaced),
      slotDay:              copyI32(model.slotDay),
      slotPeriod:           copyI32(model.slotPeriod),
      lTeacherStart:        copyI32(model.lessonTeacherStart),
      lTeacherCount:        copyI32(model.lessonTeacherCount),
      lTeacherFlat:         copyI32(model.lessonTeacherFlat),
      lClassStart:          copyI32(model.lessonClassStart),
      lClassCount:          copyI32(model.lessonClassCount),
      lClassFlat:           copyI32(model.lessonClassFlat),
      lClassPacked:         copyU32(model.lessonClassGroupMask),
      lSubject:             copyI32(model.lessonSubject),
      lFixedSlot:           copyI32(model.lessonFixedSlot),
      lMustFirstLast:       copyU8 (model.lessonMustFirstLastArr),
      lAssigned:            copyU8 (state.lessonAssigned),
      lAssignedSlot:        copyI32(state.lessonAssignedSlot),
      teacherMaxPerDay:     copyI32(model.teacherMaxPerDay),
      classMaxPerDay:       copyI32(model.classMaxPerDay),
      classMinPerDay:       copyI32(model.classMinPerDay),
      classValidPeriodMask: copyU32(model.classValidPeriodMask || new Uint32Array(model.classCount).map((_, c) => ~0)),
      subjectDailyLimit:    copyI32(model.subjectDailyLimit),
      subjectSpreadTarget:  copyI32(model.subjectSpreadTarget || new Int32Array(model.subjectDailyLimit.length).fill(-1)),
      subjectDailyMin:      copyI32(model.subjectDailyMin || new Int32Array(model.classCount * model.subjectCount)),
      sessionsByCS:         copyI32(model._sessionsByClassSubject),
    };

    // --- Path A (Shared Memory Zero-Copy) ---
    // Point state's mutable TypedArrays directly inside WASM memory heap views.
    // Any future mutations inside the backtrack loop will modify WASM memory directly and instantly.
    state.teacherOcc = new Uint32Array(w.memory.buffer, P.teacherOcc, state.teacherOcc.length);
    state.classGroupOcc = new Uint32Array(w.memory.buffer, P.classGroupOcc, state.classGroupOcc.length);
    state.roomOcc = new Uint32Array(w.memory.buffer, P.roomOcc, state.roomOcc.length);
    state.teacherDayLoad = new Int32Array(w.memory.buffer, P.teacherDayLoad, state.teacherDayLoad.length);
    state.classDayLoad = new Int32Array(w.memory.buffer, P.classDayLoad, state.classDayLoad.length);
    state.classSubjectDayCount = new Int32Array(w.memory.buffer, P.classSubjectDayCt, state.classSubjectDayCount.length);
    state.classSubjectTotalPlaced = new Int32Array(w.memory.buffer, P.classSubjTotalPlaced, state.classSubjectTotalPlaced.length);
    state.lessonAssigned = new Uint8Array(w.memory.buffer, P.lAssigned, state.lessonAssigned.length);
    state.lessonAssignedSlot = new Int32Array(w.memory.buffer, P.lAssignedSlot, state.lessonAssignedSlot.length);

    w.bindArrays(
      P.teacherOcc, P.teacherAvail,
      P.classGroupOcc, P.roomOcc,
      P.teacherDayLoad, P.classDayLoad,
      P.classSubjectDayCt, P.classSubjTotalPlaced,
      P.slotDay, P.slotPeriod,
      P.lTeacherStart, P.lTeacherCount, P.lTeacherFlat,
      P.lClassStart, P.lClassCount, P.lClassFlat, P.lClassPacked,
      P.lSubject, P.lFixedSlot, P.lMustFirstLast,
      P.lAssigned, P.lAssignedSlot,
      P.teacherMaxPerDay, P.classMaxPerDay, P.classValidPeriodMask,
      P.subjectDailyLimit, P.subjectDailyMin, P.sessionsByCS,
    );

    // Relation CSR
    const RP = {
      n1Start: copyI32(rel.n1.start),      n1Count: copyI32(rel.n1.count),      n1Flat: copyI32(rel.n1.flat),
      n0Start: copyI32(rel.n0.start),      n0Count: copyI32(rel.n0.count),      n0Flat: copyI32(rel.n0.flat),
      sdStart: copyI32(rel.sd.start),      sdCount: copyI32(rel.sd.count),      sdFlat: copyI32(rel.sd.flat),
      fAnyStart: copyI32(rel.fAny.start),  fAnyCount: copyI32(rel.fAny.count),  fAnyFlat: copyI32(rel.fAny.flat),
      fBeforeStart: copyI32(rel.fBefore.start), fBeforeCount: copyI32(rel.fBefore.count), fBeforeFlat: copyI32(rel.fBefore.flat),
      fAfterStart: copyI32(rel.fAfter.start), fAfterCount: copyI32(rel.fAfter.count), fAfterFlat: copyI32(rel.fAfter.flat),
      simStart: copyI32(rel.sim.start),    simCount: copyI32(rel.sim.count),    simFlat: copyI32(rel.sim.flat),
      n7Start: copyI32(rel.n7.start),      n7Count: copyI32(rel.n7.count),      n7Flat: copyI32(rel.n7.flat),
      breakPeriods: copyI32(model.breakPeriodsArr),
    };

    w.bindRelations(
      RP.n1Start, RP.n1Count, RP.n1Flat,
      RP.n0Start, RP.n0Count, RP.n0Flat,
      RP.sdStart, RP.sdCount, RP.sdFlat,
      RP.fAnyStart, RP.fAnyCount, RP.fAnyFlat,
      RP.fBeforeStart, RP.fBeforeCount, RP.fBeforeFlat,
      RP.fAfterStart, RP.fAfterCount, RP.fAfterFlat,
      RP.simStart, RP.simCount, RP.simFlat,
      RP.n7Start, RP.n7Count, RP.n7Flat,
      RP.breakPeriods, model.breakPeriodsArr.length,
    );

    // Remember the offsets so we can update state arrays later.
    wasmBind._P = P;
    wasmBind._arenaEnd = arena.offset;
    wasmBind._mem = w.memory;
    return true;
  } catch (e) {
    console.warn("[wasmBind] failed:", e.message);
    return false;
  }
}

// Re-serialize mutable state arrays back into the wasm memory after a
// placement/undo so the next wasmCanPlace sees fresh values. Called from
// applyPlacement / undoPlacement. Cheap because it copies exact typed arrays.
// Optimization (Phase 3): early-return when state._wasmVersion hasn't changed
// since the last sync — avoids copying ~15KB on every consecutive canPlace
// call during candidate iteration when state is stable.
function wasmSyncState(model, state) {
  // Path A Zero-Copy: state is now shared directly inside w.memory.buffer,
  // so no sync copies are needed.
  if (state._wasmSyncCount !== undefined) state._wasmSyncCount++;
}

// Small helper: state doesn't keep roomOcc as Uint32Array-of-days; it's already Uint32Array
// but shaped (roomCount * days), which matches what wasm expects.
function roomOccArr(model, state) { return state.roomOcc; }

export function nonTeacherTimeOffFailure(model, lessonIdx, roomIdx, day, period, span) {
  const days = model.days;
  const subject = model.lessonSubject[lessonIdx];
  if (unavailableInBlock(model.subjectTimeOff.available[subject * days + day], period, span)) {
    return FAIL.SUBJECT_UNAVAILABLE;
  }
  const start = model.lessonClassStart[lessonIdx];
  const end = start + model.lessonClassCount[lessonIdx];
  for (let k = start; k < end; k++) {
    const cls = model.lessonClassFlat[k];
    const available = model.classTimeOff.available[cls * days + day];
    if (unavailableInBlock(available, period, span)) {
      return available & (1 << period) ? FAIL.LAB_DOUBLE_CLASS_UNAVAILABLE : FAIL.CLASS_UNAVAILABLE;
    }
  }
  if (roomIdx >= 0) {
    const available = model.roomTimeOff.available[roomIdx * days + day];
    if (unavailableInBlock(available, period, span)) {
      return available & (1 << period) ? FAIL.LAB_DOUBLE_ROOM_UNAVAILABLE : FAIL.ROOM_UNAVAILABLE;
    }
  }
  return null;
}

export function fitsTeachingPeriods(mask, period, span, periodsPerDay) {
  if (period + span > periodsPerDay) return false;
  const occupied = ((1 << span) - 1) << period;
  return (mask & occupied) === occupied;
}

/** True when the two blocks sit on consecutive periods, in either order. */
function blocksTouch(periodA, spanA, periodB, spanB) {
  return periodA + spanA === periodB || periodB + spanB === periodA;
}

// The ordinary bitsets are indexed by period, so staggered bells require
// checking actual occupied intervals. Read assignment state directly so
// undo, repair and the final conflict pass use the same resource checks.
function clockConflict(m, state, i, slot, room, before = m.lessonCount) {
  const day = m.slotDay[slot];
  const mask = m.multiSlice ? m.lessonSliceMask[i] : 1;
  function occupies(j, tick, slice) {
    if (j >= before || j === i || !state.lessonAssigned[j]) return false;
    const start = state.lessonAssignedSlot[j];
    if (m.slotDay[start] !== day || (m.multiSlice && !(m.lessonSliceMask[j] & slice))) return false;
    for (let off=0;off<m.lessonSpan[j];off++) if (m.clockSlots[j][start+off].includes(tick)) return true;
    return false;
  }
  for (const tick of m.clockSlots[i][slot]) {
    for (let k=0;k<m.lessonTeacherCount[i];k++) {
      const teacher=m.lessonTeacherFlat[m.lessonTeacherStart[i]+k];
      for (const j of m.teacherBuckets[teacher]) if (occupies(j,tick,mask)) return FAIL.TEACHER_CONFLICT;
    }
    if (room<0) continue;
    for (let bits=mask;bits;bits &= bits-1) {
      let count=1, students=m.lessonStudents[i];
      for (const j of m.roomToLessons[room]) {
        if (state.lessonAssignedRoom[j]!==room || !occupies(j,tick,bits & -bits)) continue;
        if (++count>m.roomMaxLessons[room]) return FAIL.ROOM_CONFLICT;
        students+=m.lessonStudents[j];
        if (m.roomMaxStudents[room]>0 && students>m.roomMaxStudents[room]) return FAIL.ROOM_CAPACITY_EXCEEDED;
      }
    }
  }
  return null;
}

function canPlace(model, state, lessonIdx, slot, roomIdx) {
  if (model.lessonHardLock[lessonIdx] && model.lessonFixedSlot[lessonIdx] < 0) return FAIL.FIXED_SLOT_MISMATCH;
  const period = model.slotPeriod[slot];
  const span = model.lessonSpan[lessonIdx];
  if (period + span > model.periodsPerDay) return FAIL.LAB_DOUBLE_OOB;
  if (!fitsTeachingPeriods(model.lessonTeachingMask[lessonIdx] & model.weekdayMasks[model.slotDay[slot]], period, span, model.periodsPerDay)) {
    return FAIL.CLASS_BELL_PERIOD_INVALID;
  }
  if (model.scorerFlags?.teacherPos) {
    for (let k = 0; k < model.lessonClassCount[lessonIdx]; k++) {
      const c = model.lessonClassFlat[model.lessonClassStart[lessonIdx] + k];
      const base = (c * model.days + model.slotDay[slot]) * model.periodsPerDay + period;
      for (let off = 0; off < span; off++) {
        if (model.classTeacherPosMask[base + off] !== 2) continue;
        if (model.lessonParallelHrExempt?.[lessonIdx]?.has(c)) continue;
        const start = model.lessonTeacherStart[lessonIdx];
        if (!model.lessonTeacherFlat.subarray(start, start + model.lessonTeacherCount[lessonIdx])
            .includes(model.classHomeroomTeacher[c])) return FAIL.FIXED_SLOT_MISMATCH;
      }
    }
  }
  if (span > 1 && model.parallelBreaks.length) {
    const sj = model.lessonSubject[lessonIdx];
    const spanBreakMode = (sj >= 0 && model.subjectDoubleLessonsSpanBreaks) ? model.subjectDoubleLessonsSpanBreaks[sj] : 0;
    const forbidBreak = spanBreakMode === 2 || (spanBreakMode === 0 && model.parallelMember[lessonIdx]);
    if (forbidBreak && crossesParallelBreak(model.parallelBreaks, period + 1, span)) return FAIL.LAB_DOUBLE_OOB;
  }
  const parallel = model.lessonParallel[lessonIdx];
  if (parallel) {
    for (const partner of parallel) {
      if (state.lessonAssigned[partner] && state.lessonAssignedSlot[partner] !== slot) return FAIL.RELATION_SIMULTANEOUS;
    }
  }
  if (model.hasNonTeacherTimeOff) {
    const reason = nonTeacherTimeOffFailure(model, lessonIdx, roomIdx, model.slotDay[slot], period, span);
    if (reason !== null) return reason;
  }
  // WASM (Phase 3) dispatch: if wasm is bound, sync mutable state + call
  // wasm canPlace. wasm returns 0 = placeable, or integer FAIL code matching
  // FAIL enum. Falls through to JS canPlace body on wasm failure/load-miss.
  // Disabled by default — opt in via `options.useWasm = true` on solve().
  // Validation mode (`options.validateWasm`): calls BOTH wasm + JS and
  // logs divergences. Off by default (slow).
  if (model._wasmEnabled) {
    // The optional AssemblyScript accelerator predates n_9 and class-specific
    // edge masks, and its adjacency rules only know each block's first period.
    // Keep these lessons on the complete JS constraint path.
    if (model.clockSlots || model.multiSlice || span > 2 || model.lessonMustFirstLast[lessonIdx]
        || model.lessonN0Partners[lessonIdx] || model.lessonMustFollowAny[lessonIdx]
        || model.lessonMustFollowBefore[lessonIdx] || model.lessonMustFollowAfter[lessonIdx] || model.lessonOrderedBefore[lessonIdx] || model.lessonOrderedAfter[lessonIdx]
        || model.classOneBuildingPerDay || model.hasSharedCapacityRooms
        || (model.subjectMaxParallel && model.subjectMaxParallel[model.lessonSubject[lessonIdx]] > 0)
        || (model.lessonAllowedDayMasks && model.lessonAllowedDayMasks[lessonIdx])
        || (model.lessonStrictStartBanDays && model.lessonStrictStartBanDays[lessonIdx])
        || (model.subjectStartBan && (model.subjectStartBan[model.lessonSubject[lessonIdx]] || model.subjectEndBan[model.lessonSubject[lessonIdx]]))) {
      return _canPlaceJS(model, state, lessonIdx, slot, roomIdx);
    }
    try {
      wasmSyncState(model, state);
      const w = globalThis.__chronexaWasmExports;
      const ret = w.canPlace(lessonIdx, slot, roomIdx);
      if (model._wasmValidate) {
        const jsResult = _canPlaceJS(model, state, lessonIdx, slot, roomIdx);
        const wasmFail = ret === 0 ? null : ret;
        if (jsResult !== wasmFail) {
          console.warn("[wasm] divergence: lesson=" + lessonIdx + " slot=" + slot + " room=" + roomIdx +
                       " wasm=" + wasmFail + " js=" + jsResult);
        }
        return jsResult;  // JS is source of truth in validate mode
      }
      return ret === 0 ? null : ret;
    } catch (e) {
      // Disable wasm on any failure and fall through to JS.
      model._wasmEnabled = false;
      console.warn("[wasm] disabled:", e.message);
    }
  }
  return _canPlaceJS(model, state, lessonIdx, slot, roomIdx);
}

// Strict a_22 (B may not start within param1+1 after A, same bucket-day) and
// strict a_24 (distinct rooms per bucket-day <= param1) as hard canPlace bans,
// mirroring the CP-SAT solvers' strict-hard encodings. Scorer semantics:
// time-map-gated slots only; classrooms-scope relations are not promoted.
function strictRelViolation(model, state, lessonIdx, slot, roomIdx) {
  const d = model.slotDay[slot], p = model.slotPeriod[slot];
  const spanOf = (i) => (model.lessonSpan ? (model.lessonSpan[i] | 0) || 1 : 1);
  const entries22 = model.strictA22ByLesson ? model.strictA22ByLesson.get(lessonIdx) : null;
  if (entries22) {
    for (const { rel, side } of entries22) {
      const mine = rel.bucketKeysByLesson && rel.bucketKeysByLesson.get(lessonIdx);
      if (!mine || !mine.length) continue;
      const myKeys = new Set(mine.map((b) => b.key));
      const candA = (side & 1) !== 0, candB = (side & 2) !== 0;
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const j = rel.lessonIdxs[k];
        if (j === lessonIdx || !state.lessonAssigned[j]) continue;
        const fj = rel.flags[k];
        const otherAsA = (fj & 1) !== 0, otherAsB = (fj & 2) !== 0;
        if (!(candB && otherAsA) && !(candA && otherAsB)) continue;
        const sj = state.lessonAssignedSlot[j];
        if (sj == null || sj < 0 || model.slotDay[sj] !== d) continue;
        const theirs = rel.bucketKeysByLesson && rel.bucketKeysByLesson.get(j);
        if (!theirs || !theirs.some((b) => myKeys.has(b.key))) continue;
        const pj = model.slotPeriod[sj];
        for (let pa = p; pa < p + spanOf(lessonIdx); pa++) {
          for (let pb = pj; pb < pj + spanOf(j); pb++) {
            if (candB && otherAsA) {
              const diff = pa - pb;
              if (diff >= 1 && diff <= rel.p1 + 1
                && (rel.timeMapA[d] & (1 << pb)) && (rel.timeMapB[d] & (1 << pa))) return true;
            }
            if (candA && otherAsB) {
              const diff = pb - pa;
              if (diff >= 1 && diff <= rel.p1 + 1
                && (rel.timeMapA[d] & (1 << pa)) && (rel.timeMapB[d] & (1 << pb))) return true;
            }
          }
        }
      }
    }
  }
  const rels24 = model.strictA24ByLesson ? model.strictA24ByLesson.get(lessonIdx) : null;
  if (rels24 && roomIdx != null && roomIdx >= 0) {
    for (const rel of rels24) {
      if (!(rel.timeMapA[d] & (1 << p))) continue; // candidate room uncounted by scorer
      const mine = rel.bucketKeysByLesson && rel.bucketKeysByLesson.get(lessonIdx);
      if (!mine || !mine.length) continue;
      const myKeys = new Set(mine.map((b) => b.key));
      const usedRooms = new Set();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const j = rel.lessonIdxs[k];
        if (j === lessonIdx || !state.lessonAssigned[j]) continue;
        const sj = state.lessonAssignedSlot[j];
        if (sj == null || sj < 0 || model.slotDay[sj] !== d) continue;
        const rj = state.lessonAssignedRoom ? state.lessonAssignedRoom[j] : -1;
        if (rj == null || rj < 0) continue;
        const theirs = rel.bucketKeysByLesson && rel.bucketKeysByLesson.get(j);
        if (!theirs || !theirs.some((b) => myKeys.has(b.key))) continue;
        if (rel.timeMapA[d] & (1 << model.slotPeriod[sj])) usedRooms.add(rj);
      }
      if (!usedRooms.has(roomIdx) && usedRooms.size >= rel.p1) return true;
    }
  }
  return false;
}

function _canPlaceJS(model, state, lessonIdx, slot, roomIdx) {
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  const bit = (1 << p) >>> 0;
  // aSc a_60 — every occupied slot must lie inside the 2D time map.
  if (model.lessonAllowedDayMasks) {
    const adm = model.lessonAllowedDayMasks[lessonIdx];
    if (adm && !(adm[d] & bit)) return FAIL.POSITION_BANNED;
  } else if (model.lessonAllowedStart) {
    const allowed = model.lessonAllowedStart[lessonIdx];
    if (allowed && !(allowed & bit)) return FAIL.POSITION_BANNED;
  }
  // Strict a_32 (param1=0): start on a banned cell is hard-rejected.
  if (model.lessonStrictStartBanDays) {
    const sb = model.lessonStrictStartBanDays[lessonIdx];
    if (sb && (sb[d] & bit)) return FAIL.POSITION_BANNED;
  }
  // Strict a_22 / a_24 hard promotions (parity with CP-SAT strict handling).
  if ((model.strictA22ByLesson && model.strictA22ByLesson.has(lessonIdx))
      || (model.strictA24ByLesson && model.strictA24ByLesson.has(lessonIdx))) {
    if (strictRelViolation(model, state, lessonIdx, slot, roomIdx)) return FAIL.POSITION_BANNED;
  }
  // aSc a_32 / a_33 — subject may not start (or end) on a banned period.
  if (model.subjectStartBan) {
    const sj = model.lessonSubject[lessonIdx];
    if (sj >= 0) {
      if (model.subjectStartBan[sj] & bit) return FAIL.POSITION_BANNED;
      const banEnd = model.subjectEndBan[sj];
      if (banEnd) {
        const span = model.lessonSpan ? model.lessonSpan[lessonIdx]
                                      : (model.lessonLabDouble[lessonIdx] ? 2 : 1);
        if (banEnd & ((1 << (p + span - 1)) >>> 0)) return FAIL.POSITION_BANNED;
      }
    }
  }
  const teacherStart = model.lessonTeacherStart[lessonIdx];
  const teacherCount = model.lessonTeacherCount[lessonIdx];

  // Fixed-slot check
  const fixed = model.lessonFixedSlot[lessonIdx];
  if (fixed >= 0 && fixed !== slot) return FAIL.FIXED_SLOT_MISMATCH;

  // aSc daysdefid — the lesson's day pattern restricts which weekdays it may
  // use at all. Hard: a Monday-only lesson cannot be nudged to Tuesday.
  if (model.lessonAllowedDays) {
    const dayMask = model.lessonAllowedDays[lessonIdx];
    if (dayMask && !((dayMask >>> d) & 1)) return FAIL.DAY_PATTERN_BANNED;
  }

  // Blocked / locked day check: if the school has lockedDays and this lesson is NOT fixed to this slot
  if (model.lockedDays && model.lockedDays.has(d)) {
    if (fixed !== slot) return FAIL.DAY_LOCKED;
  }

  // Holidays: a lesson whose week/term slices intersect a holiday cell on
  // this weekday may not be placed that day.
  if (model.lessonHolidayBlocked && model.lessonHolidayBlocked[lessonIdx * model.days + d]) {
    return FAIL.HOLIDAY_BLOCKED;
  }

  // Option-block student hard ban (gap #16): no student double-booked.
  if (model.studentHardEnabled && model.studentHardPartners) {
    const partners = model.studentHardPartners[lessonIdx];
    if (partners && partners.length) {
      const spanI = model.lessonSpan ? (model.lessonSpan[lessonIdx] | 0) || 1 : 1;
      const mySlices = model.multiSlice ? model.lessonSliceMask[lessonIdx] : -1;
      for (const j of partners) {
        if (!state.lessonAssigned[j]) continue;
        if (model.multiSlice && !(mySlices & model.lessonSliceMask[j])) continue;
        const sj = state.lessonAssignedSlot[j];
        if (sj == null || sj < 0 || model.slotDay[sj] !== d) continue;
        const pj = model.slotPeriod[sj];
        const spanJ = model.lessonSpan ? (model.lessonSpan[j] | 0) || 1 : 1;
        if (p < pj + spanJ && pj < p + spanI) return FAIL.STUDENT_CONFLICT;
      }
    }
  }

  if (model.clockSlots) {
    const issue = clockConflict(model,state,lessonIdx,slot,roomIdx);
    if (issue !== null) return issue;
  }
  const sliceMask = model.multiSlice ? model.lessonSliceMask[lessonIdx] : 1;
  for (let k = 0; k < teacherCount; k++) {
    const t = model.lessonTeacherFlat[teacherStart + k];
    const td = t * model.days + d;
    if (model.clockSlots) { /* checked above */ }
    else if (model.multiSlice) {
      if ((state.teacherSliceOcc[t * model.totalSlots + slot] & sliceMask) !== 0) return FAIL.TEACHER_CONFLICT;
    } else if ((state.teacherOcc[td] & bit) !== 0) return FAIL.TEACHER_CONFLICT;
    if ((model.teacherAvailabilityMask[td] & bit) === 0) return FAIL.TEACHER_UNAVAILABLE;
    const maxDay = model.teacherMaxPerDay[t];
    if (maxDay >= 0 && state.teacherDayLoad[td] >= maxDay) return FAIL.TEACHER_MAX_PER_DAY;
  }

  const classStart = model.lessonClassStart[lessonIdx];
  const classCount = model.lessonClassCount[lessonIdx];
  const subject = model.lessonSubject[lessonIdx];

  // aSc "Max cards on one period" (subject.maxParallel).
  if (model.subjectMaxParallel && model.subjectMaxParallel[subject] > 0 && state.subjectSlotCount &&
      state.subjectSlotCount[subject * model.totalSlots + slot] >= model.subjectMaxParallel[subject]) {
    return FAIL.SUBJECT_PARALLEL_CAP;
  }

  for (let k = 0; k < classCount; k++) {
    const c = model.lessonClassFlat[classStart + k];
    const cd = c * model.days + d;
    if (model.classOneBuildingPerDay && roomIdx >= 0) {
      const b = model.classroomBuilding[roomIdx];
      if (b >= 0) {
        const curMask = state.classDayBldgMask[cd];
        if (curMask !== 0 && !(curMask & (1 << b))) return FAIL.CLASS_BUILDING_CHANGE;
      }
    }
    if (model.reserveRules && state.classSlotPlaced) {
      const spanR = model.lessonSpan ? model.lessonSpan[lessonIdx] : 1;
      for (let r = 0; r < model.reserveRules.length; r++) {
        const rule = model.reserveRules[r];
        if (!rule.classIdxs.includes(c)) continue;
        if (rule.reservedLessonIdx.has(lessonIdx)) continue;
        const rem = Math.max(0, rule.demandByClass[c] - state.classReservedPlaced[r * model.classCount + c]);
        if (rem <= 0) continue;
        const freeAfter = rule.usableByClass[c] - (state.classSlotPlaced[c] + spanR);
        if (freeAfter < rem && rule.importance === "strict") return FAIL.RELATION_RESERVE_SPACE;
      }
    }
    // Per-class bell schedule (Top-30 #3). Reject placements at periods
    // outside this class's bell — e.g. a primary class whose bell only
    // defines 6 periods can't take a card at period 8. Mask is built in
    // buildModel; classes without a per-class bellId inherit the school
    // default so legacy data keeps working.
    if (model.classValidPeriodMask &&
        (model.classValidPeriodMask[c] & bit) === 0) {
      return FAIL.CLASS_BELL_PERIOD_INVALID;
    }
    // Group-aware conflict using packed (divIdx | mask<<16). Two lessons
    // sharing a class+slot conflict when either is whole-class, divisions
    // differ (cross-division share students), or masks intersect within
    // the same division.
    const lessonPacked = model.lessonClassGroupMask[classStart + k];
    if (model.multiSlice) {
      const classStride = model.classCount * model.totalSlots;
      const cSlot = c * model.totalSlots + slot;
      const lessonDiv = lessonPacked & 0xFFFF;
      for (let sl = 0; sl < model.sliceCount; sl++) {
        if (((sliceMask >>> sl) & 1) === 0) continue;
        const occPacked = state.classSliceGroupOcc[sl * classStride + cSlot];
        if (occPacked !== 0) {
          const occDiv = occPacked & 0xFFFF;
          if (lessonDiv === 0xFFFF || occDiv === 0xFFFF || lessonDiv !== occDiv) return FAIL.CLASS_CONFLICT;
          if (((lessonPacked >>> 16) & (occPacked >>> 16)) !== 0) return FAIL.CLASS_CONFLICT;
        }
      }
    } else {
      const occPacked = state.classGroupOcc[(cd) * model.periodsPerDay + p];
      if (occPacked !== 0) {
        const lessonDiv = lessonPacked & 0xFFFF;
        const occDiv = occPacked & 0xFFFF;
        if (lessonDiv === 0xFFFF || occDiv === 0xFFFF || lessonDiv !== occDiv) {
          return FAIL.CLASS_CONFLICT;
        }
        if (((lessonPacked >>> 16) & (occPacked >>> 16)) !== 0) return FAIL.CLASS_CONFLICT;
      }
    }
    const maxDay = model.classMaxPerDay[c];
    if (maxDay >= 0 && state.classDayLoad[cd] >= maxDay) return FAIL.CLASS_MAX_PER_DAY;
    const subjectKey = ((c * model.subjectCount) + subject) * model.days + d;
    const subjectLimit = model.subjectDailyLimit[subjectKey];
    if (subjectLimit >= 0 && state.classSubjectDayCount[subjectKey] >= subjectLimit) {
      return FAIL.SUBJECT_DAILY_LIMIT;
    }
    // Forward-checking for minimum daily distribution: if this (class,subject)
    // has idealMin >= 1, block placements on already-satisfied days when the
    // remaining unplaced sessions are just enough to fill the unsatisfied days.
    // This prevents the solver from bunching sessions and leaving days empty.
    const csKey = c * model.subjectCount + subject;
    const idealMin = model.subjectDailyMin[csKey];
    if (idealMin > 0) {
      const countOnDay = state.classSubjectDayCount[subjectKey];
      if (countOnDay >= idealMin) {
        // Day D already satisfied. Check if remaining can fill all other hungry days.
        const totalSessions = model._sessionsByClassSubject[csKey];
        const placedTotal = state.classSubjectTotalPlaced[csKey];
        const remaining = totalSessions - placedTotal - 1; // -1 because this placement hasn't happened yet
        let hungryDays = 0;
        const base = csKey * model.days;
        for (let dd = 0; dd < model.days; dd++) {
          if (dd !== d && state.classSubjectDayCount[base + dd] < idealMin) {
            hungryDays++;
          }
        }
        if (remaining < hungryDays) {
          return FAIL.SUBJECT_DAILY_MIN_VIOLATION;
        }
      }
    }
  }

  if (roomIdx >= 0) {
    if (model.emergencyBannedLessons && model.emergencyBannedLessons.has(lessonIdx)
        && model.lessonRoomTierMap && model.lessonRoomTierMap[lessonIdx * model.roomCount + roomIdx] === 3) {
      return FAIL.RELATION_EMERGENCY_ROOM_BANNED;
    }
    const maxConc = model.roomMaxLessons ? model.roomMaxLessons[roomIdx] : 1;
    const capStudents = model.roomMaxStudents ? model.roomMaxStudents[roomIdx] : 0;
    if (capStudents > 0 && model.lessonStudents && model.lessonStudents[lessonIdx] > capStudents) {
      return FAIL.ROOM_CAPACITY_EXCEEDED;
    }
    if (model.clockSlots) { /* checked above */ }
    else if (maxConc > 1 && state.roomSlotCount) {
      const rIdx = roomIdx * model.totalSlots + slot;
      if (state.roomSlotCount[rIdx] >= maxConc) return FAIL.ROOM_CONFLICT;
      if (capStudents > 0 && state.roomSlotStudents[rIdx] + model.lessonStudents[lessonIdx] > capStudents) {
        return FAIL.ROOM_CAPACITY_EXCEEDED;
      }
    } else if (model.multiSlice) {
      if ((state.roomSliceOcc[roomIdx * model.totalSlots + slot] & sliceMask) !== 0) return FAIL.ROOM_CONFLICT;
    } else {
      const rd = roomIdx * model.days + d;
      if ((state.roomOcc[rd] & bit) !== 0) return FAIL.ROOM_CONFLICT;
    }
  }

  // Card relations — partner-set checks (n_1 cannot-same-day, n_0
  // cannot-follow, n_8/n_10 must-same-day, n_16 must-be-first-or-last).
  const partnersN1 = model.lessonN1Partners && model.lessonN1Partners[lessonIdx];
  if (partnersN1) {
    for (const pIdx of partnersN1) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps >= 0 && model.slotDay[ps] === d) return FAIL.RELATION_SAME_DAY_FORBIDDEN;
      }
    }
  }
  // n_2: no two matched lessons at same (day, period). Sibling of the n_1 block
  // above — must NOT be nested inside it, or it is skipped for lessons that have
  // n_2: no two matched lessons at same (day, period). Span-aware for lab
  // doubles (audit finding #6): a partner's SECOND slot also counts as
  // occupied for the relation check.
  const partnersN2 = model.lessonN2Partners && model.lessonN2Partners[lessonIdx];
  if (partnersN2) {
    const thisSpan = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] === 1 ? 2 : 1);
    for (const pIdx of partnersN2) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps < 0) continue;
        const partnerSpan = model.lessonSpan ? model.lessonSpan[pIdx] : (model.lessonLabDouble[pIdx] === 1 ? 2 : 1);
        // (slot..slot+thisSpan-1) vs (ps..ps+partnerSpan-1) must not overlap.
        for (let s1 = 0; s1 < thisSpan; s1++) {
          for (let s2 = 0; s2 < partnerSpan; s2++) {
            if (slot + s1 === ps + s2) return FAIL.RELATION_SAME_PERIOD_FORBIDDEN;
          }
        }
      }
    }
  }
  const partnersN0 = model.lessonN0Partners && model.lessonN0Partners[lessonIdx];
  if (partnersN0) {
    // n_0: compare whole blocks, so a partner right after a double counts too.
    for (const pIdx of partnersN0) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps >= 0 && model.slotDay[ps] === d &&
            blocksTouch(p, model.lessonSpan[lessonIdx], model.slotPeriod[ps], model.lessonSpan[pIdx])) {
          return FAIL.RELATION_CANNOT_FOLLOW;
        }
      }
    }
  }
  const partnersSD = model.lessonSamedayPart && model.lessonSamedayPart[lessonIdx];
  if (partnersSD) {
    // Must-same-day: if any partner is already placed on a DIFFERENT day,
    // this placement violates the relation.
    for (const pIdx of partnersSD) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps >= 0 && model.slotDay[ps] !== d) return FAIL.RELATION_MUST_SAME_DAY;
      }
    }
  }
  if (model.lessonMustFirstLast && model.lessonMustFirstLast[lessonIdx]) {
    if (!(model.lessonPositionMask[lessonIdx] & bit)) {
      return FAIL.RELATION_FIRST_OR_LAST;
    }
  }
  const orderedBefore = model.lessonOrderedBefore[lessonIdx];
  if (orderedBefore) for (const partner of orderedBefore) {
    if (!state.lessonAssigned[partner]) continue;
    const ps = state.lessonAssignedSlot[partner];
    if (model.slotDay[ps] !== d) return FAIL.RELATION_MUST_SAME_DAY;
    const thisSpan = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] ? 2 : 1);
    if (p + thisSpan > model.slotPeriod[ps]) return FAIL.RELATION_ORDER;
  }
  const orderedAfter = model.lessonOrderedAfter[lessonIdx];
  if (orderedAfter) for (const partner of orderedAfter) {
    if (!state.lessonAssigned[partner]) continue;
    const ps = state.lessonAssignedSlot[partner];
    if (model.slotDay[ps] !== d) return FAIL.RELATION_MUST_SAME_DAY;
    const partnerSpan = model.lessonSpan ? model.lessonSpan[partner] : (model.lessonLabDouble[partner] ? 2 : 1);
    if (model.slotPeriod[ps] + partnerSpan > p) return FAIL.RELATION_ORDER;
  }
  const partnersFollow = model.lessonMustFollowAny && model.lessonMustFollowAny[lessonIdx];
  if (partnersFollow) {
    // n_5: any placed partner must touch this block on the same day.
    for (const pIdx of partnersFollow) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps < 0) continue;
        if (model.slotDay[ps] !== d ||
            !blocksTouch(p, model.lessonSpan[lessonIdx], model.slotPeriod[ps], model.lessonSpan[pIdx])) {
          return FAIL.RELATION_MUST_FOLLOW;
        }
      }
    }
  }
  const partnersSim = model.lessonSimultaneous && model.lessonSimultaneous[lessonIdx];
  if (partnersSim) {
    // n_12 / n_13: if a partner is already placed on the same day, periods must match.
    for (const pIdx of partnersSim) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps < 0) continue;
        if (model.slotDay[ps] === d && model.slotPeriod[ps] !== p) {
          return FAIL.RELATION_SIMULTANEOUS;
        }
      }
    }
  }
  // n_7: a break period must not sit strictly between this lesson and any
  // already-placed partner on the same day.
  const partnersN7 = model.lessonN7Partners && model.lessonN7Partners[lessonIdx];
  if (partnersN7 && model.breakPeriods && model.breakPeriods.length) {
    for (const pIdx of partnersN7) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps < 0) continue;
        if (model.slotDay[ps] !== d) continue;
        const pp = model.slotPeriod[ps];
        const lo = Math.min(p, pp), hi = Math.max(p, pp);
        for (const bp of model.breakPeriods) {
          if (bp > lo && bp < hi) return FAIL.RELATION_BREAK_BETWEEN;
        }
      }
    }
  }
  // n_6 ordered must-follow — a "before" partner starts right after this block ends;
  // an "after" partner ends right before this block starts.
  const fBefore = model.lessonMustFollowBefore && model.lessonMustFollowBefore[lessonIdx];
  if (fBefore) {
    for (const pIdx of fBefore) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps < 0) continue;
        if (!(model.slotDay[ps] === d && model.slotPeriod[ps] === p + model.lessonSpan[lessonIdx])) {
          return FAIL.RELATION_MUST_FOLLOW;
        }
      }
    }
  }
  const fAfter = model.lessonMustFollowAfter && model.lessonMustFollowAfter[lessonIdx];
  if (fAfter) {
    for (const pIdx of fAfter) {
      if (state.lessonAssigned && state.lessonAssigned[pIdx]) {
        const ps = state.lessonAssignedSlot[pIdx];
        if (ps < 0) continue;
        if (!(model.slotDay[ps] === d && model.slotPeriod[ps] + model.lessonSpan[pIdx] === p)) {
          return FAIL.RELATION_MUST_FOLLOW;
        }
      }
    }
  }

  const span = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] === 1 ? 2 : 1);
  if (span > 1) {
    if (p + span > model.periodsPerDay) return FAIL.LAB_DOUBLE_OOB;
    for (let off = 1; off < span; off++) {
      const secondReason = canPlaceSecond(model, state, lessonIdx, slot + off, roomIdx, off);
      if (secondReason !== null) {
        // Translate to lab-double-prefixed reason
        switch (secondReason) {
          case FAIL.TEACHER_CONFLICT: return FAIL.LAB_DOUBLE_TEACHER_CONFLICT;
          case FAIL.TEACHER_UNAVAILABLE: return FAIL.LAB_DOUBLE_TEACHER_UNAVAILABLE;
          case FAIL.TEACHER_MAX_PER_DAY: return FAIL.LAB_DOUBLE_TEACHER_MAX_PER_DAY;
          case FAIL.CLASS_CONFLICT: return FAIL.LAB_DOUBLE_CLASS_CONFLICT;
          case FAIL.CLASS_UNAVAILABLE: return FAIL.LAB_DOUBLE_CLASS_UNAVAILABLE;
          case FAIL.CLASS_MAX_PER_DAY: return FAIL.LAB_DOUBLE_CLASS_MAX_PER_DAY;
          case FAIL.SUBJECT_DAILY_LIMIT: return FAIL.LAB_DOUBLE_SUBJECT_DAILY_LIMIT;
          case FAIL.ROOM_CONFLICT: return FAIL.LAB_DOUBLE_ROOM_CONFLICT;
          case FAIL.ROOM_UNAVAILABLE: return FAIL.LAB_DOUBLE_ROOM_UNAVAILABLE;
          // Reasons with no lab-double-specific code (relations, bell-invalid,
          // required-room-type, fixed-slot): surface the REAL reason rather than
          // mislabeling every one of them as a teacher conflict.
          default: return secondReason;
        }
      }
    }
  }

  return null;
}

// `off` = periods of this block already counted before this one (1 for a double).
function canPlaceSecond(model, state, lessonIdx, slot, roomIdx, off) {
  // aSc daysdefid — same rule as canPlace: a day the pattern excludes is
  // excluded for the whole block, not just its first period.
  if (model.lessonAllowedDays && model.lessonAllowedDays[lessonIdx] &&
      !((model.lessonAllowedDays[lessonIdx] >>> model.slotDay[slot]) & 1)) {
    return FAIL.DAY_PATTERN_BANNED;
  }
  const sjCap = model.subjectMaxParallel ? model.subjectMaxParallel[model.lessonSubject[lessonIdx]] : -1;
  if (sjCap > 0 && state.subjectSlotCount &&
      state.subjectSlotCount[model.lessonSubject[lessonIdx] * model.totalSlots + slot] >= sjCap) {
    return FAIL.SUBJECT_PARALLEL_CAP;
  }
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  const bit = (1 << p) >>> 0;
  // aSc a_32 / a_33 — subject may not start (or end) on a banned period.
  // aSc a_33 — this call validates the SECOND period of a double, which IS the
  // end period, so the end ban is checked against `bit` directly. The start ban
  // (a_32) belongs to canPlace, which is the only caller that knows the start;
  // re-checking it here would wrongly ban a double whose second period happens
  // to sit on a banned START period.
  if (model.subjectEndBan) {
    const sj = model.lessonSubject[lessonIdx];
    if (sj >= 0 && (model.subjectEndBan[sj] & bit)) return FAIL.POSITION_BANNED;
  }
  // a_60 2D time map + strict a_33 end ban apply to this (second) slot too.
  if (model.lessonAllowedDayMasks) {
    const adm = model.lessonAllowedDayMasks[lessonIdx];
    if (adm && !(adm[d] & bit)) return FAIL.POSITION_BANNED;
  }
  if (model.lessonStrictEndBanDays) {
    const eb = model.lessonStrictEndBanDays[lessonIdx];
    if (eb && (eb[d] & bit)) return FAIL.POSITION_BANNED;
  }
  const teacherStart = model.lessonTeacherStart[lessonIdx];
  const teacherCount = model.lessonTeacherCount[lessonIdx];

  if (model.clockSlots) {
    const issue = clockConflict(model,state,lessonIdx,slot,roomIdx);
    if (issue !== null) return issue;
  }
  const sliceMask = model.multiSlice ? model.lessonSliceMask[lessonIdx] : 1;
  for (let k = 0; k < teacherCount; k++) {
    const t = model.lessonTeacherFlat[teacherStart + k];
    const td = t * model.days + d;
    if (model.clockSlots) { /* checked above */ }
    else if (model.multiSlice) {
      if ((state.teacherSliceOcc[t * model.totalSlots + slot] & sliceMask) !== 0) return FAIL.TEACHER_CONFLICT;
    } else if ((state.teacherOcc[td] & bit) !== 0) return FAIL.TEACHER_CONFLICT;
    if ((model.teacherAvailabilityMask[td] & bit) === 0) return FAIL.TEACHER_UNAVAILABLE;
    const maxDay = model.teacherMaxPerDay[t];
    if (maxDay >= 0 && state.teacherDayLoad[td] + off >= maxDay) return FAIL.TEACHER_MAX_PER_DAY;
  }
  const classStart = model.lessonClassStart[lessonIdx];
  const classCount = model.lessonClassCount[lessonIdx];
  const subject = model.lessonSubject[lessonIdx];
  for (let k = 0; k < classCount; k++) {
    const c = model.lessonClassFlat[classStart + k];
    const cd = c * model.days + d;
    if (model.classOneBuildingPerDay && roomIdx >= 0) {
      const b = model.classroomBuilding[roomIdx];
      if (b >= 0) {
        const curMask = state.classDayBldgMask[cd];
        if (curMask !== 0 && !(curMask & (1 << b))) return FAIL.CLASS_BUILDING_CHANGE;
      }
    }
    if (model.classValidPeriodMask &&
        (model.classValidPeriodMask[c] & bit) === 0) {
      return FAIL.CLASS_BELL_PERIOD_INVALID;
    }
    const lessonPacked = model.lessonClassGroupMask[classStart + k];
    if (model.multiSlice) {
      const classStride = model.classCount * model.totalSlots;
      const cSlot = c * model.totalSlots + slot;
      const lessonDiv = lessonPacked & 0xFFFF;
      for (let sl = 0; sl < model.sliceCount; sl++) {
        if (((sliceMask >>> sl) & 1) === 0) continue;
        const occPacked = state.classSliceGroupOcc[sl * classStride + cSlot];
        if (occPacked !== 0) {
          const occDiv = occPacked & 0xFFFF;
          if (lessonDiv === 0xFFFF || occDiv === 0xFFFF || lessonDiv !== occDiv) return FAIL.CLASS_CONFLICT;
          if (((lessonPacked >>> 16) & (occPacked >>> 16)) !== 0) return FAIL.CLASS_CONFLICT;
        }
      }
    } else {
      const occPacked = state.classGroupOcc[(cd) * model.periodsPerDay + p];
      if (occPacked !== 0) {
        const lessonDiv = lessonPacked & 0xFFFF;
        const occDiv = occPacked & 0xFFFF;
        if (lessonDiv === 0xFFFF || occDiv === 0xFFFF || lessonDiv !== occDiv) return FAIL.CLASS_CONFLICT;
        if (((lessonPacked >>> 16) & (occPacked >>> 16)) !== 0) return FAIL.CLASS_CONFLICT;
      }
    }
    const maxDay = model.classMaxPerDay[c];
    if (maxDay >= 0 && state.classDayLoad[cd] + off >= maxDay) return FAIL.CLASS_MAX_PER_DAY;
    const subjectKey = ((c * model.subjectCount) + subject) * model.days + d;
    const subjectLimit = model.subjectDailyLimit[subjectKey];
    if (subjectLimit >= 0 && state.classSubjectDayCount[subjectKey] + off >= subjectLimit) {
      return FAIL.SUBJECT_DAILY_LIMIT;
    }
  }
  if (roomIdx >= 0) {
    if (model.emergencyBannedLessons && model.emergencyBannedLessons.has(lessonIdx)
        && model.lessonRoomTierMap && model.lessonRoomTierMap[lessonIdx * model.roomCount + roomIdx] === 3) {
      return FAIL.RELATION_EMERGENCY_ROOM_BANNED;
    }
    const maxConc = model.roomMaxLessons ? model.roomMaxLessons[roomIdx] : 1;
    const capStudents = model.roomMaxStudents ? model.roomMaxStudents[roomIdx] : 0;
    if (capStudents > 0 && model.lessonStudents && model.lessonStudents[lessonIdx] > capStudents) {
      return FAIL.ROOM_CAPACITY_EXCEEDED;
    }
    if (model.clockSlots) { /* checked above */ }
    else if (maxConc > 1 && state.roomSlotCount) {
      const rIdx = roomIdx * model.totalSlots + slot;
      if (state.roomSlotCount[rIdx] >= maxConc) return FAIL.ROOM_CONFLICT;
      if (capStudents > 0 && state.roomSlotStudents[rIdx] + model.lessonStudents[lessonIdx] > capStudents) {
        return FAIL.ROOM_CAPACITY_EXCEEDED;
      }
    } else if (model.multiSlice) {
      if ((state.roomSliceOcc[roomIdx * model.totalSlots + slot] & sliceMask) !== 0) return FAIL.ROOM_CONFLICT;
    } else {
      const rd = roomIdx * model.days + d;
      if ((state.roomOcc[rd] & bit) !== 0) return FAIL.ROOM_CONFLICT;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Apply / remove placement (with incremental scoring deltas)
// ---------------------------------------------------------------------------

function gapPenalty32(mask) {
  if (mask === 0) return 0;
  // width = (highest set bit) - (lowest set bit) + 1, via clz32 (single op
  // each) instead of the previous per-bit scan loops — this runs on every
  // applySingle/removeSingle for each touched (entity, day).
  const tz = 31 - Math.clz32(mask & -mask);
  const width = (31 - Math.clz32(mask)) - tz + 1;
  const gap = width - popcount32(mask);
  return gap > 0 ? gap : 0;
}

function overloadPenalty32(mask, limit, periodsPerDay) {
  if (limit <= 0 || mask === 0) return 0;
  const dayMask = periodsPerDay === 32 ? 0xffffffff : ((1 << periodsPerDay) - 1) >>> 0;
  let m = (mask & dayMask) >>> 0;
  let penalty = 0;
  while (m !== 0) {
    // skip zeros at the bottom
    let tz = 0, w = m;
    while ((w & 1) === 0) { tz++; w >>>= 1; }
    m = w;
    // measure run of ones at the bottom
    let runLength = 0;
    while ((m & 1) === 1) { runLength++; m >>>= 1; }
    const overflow = runLength - limit;
    if (overflow > 0) penalty += overflow;
  }
  return penalty;
}

function refreshTeacherDay(model, state, teacher, day) {
  const key = teacher * model.days + day;
  state.totalTeacherGap -= state.teacherDayGap[key];
  state.totalTeacherConsecutiveOverload -= state.teacherDayOverload[key];
  const mask = state.teacherOcc[key];
  state.teacherDayGap[key] = gapPenalty32(mask);
  state.teacherDayOverload[key] = overloadPenalty32(mask, model.teacherMaxConsec[teacher], model.periodsPerDay);
  state.totalTeacherGap += state.teacherDayGap[key];
  state.totalTeacherConsecutiveOverload += state.teacherDayOverload[key];
}

function refreshClassDay(model, state, classId, day) {
  const key = classId * model.days + day;
  state.totalClassGap -= state.classDayGap[key];
  state.totalClassConsecutiveOverload -= state.classDayOverload[key];
  const mask = state.classOcc[key];
  state.classDayGap[key] = gapPenalty32(mask);
  state.classDayOverload[key] = overloadPenalty32(mask, model.classMaxConsec[classId], model.periodsPerDay);
  state.totalClassGap += state.classDayGap[key];
  state.totalClassConsecutiveOverload += state.classDayOverload[key];
}

function refreshSubjectCell(model, state, classId, subjectId, day) {
  const key = ((classId * model.subjectCount) + subjectId) * model.days + day;
  state.totalSubjectDistribution -= state.subjectDayOverflow[key];
  const c = state.classSubjectDayCount[key];
  const limit = model.subjectDailyLimit[key];
  // Soft spread target (imports): penalise over the ideal per-day count
  // when no hard cap applies. Uncapped pairs score 0 (previously c+1).
  const distMode = model.subjectCardDistMode ? model.subjectCardDistMode[subjectId] : 3;
  const effLimit = limit >= 0 ? limit
    : (distMode === 0 ? -1 : (model.subjectSpreadTarget ? model.subjectSpreadTarget[key] : -1));
  const v = (distMode === 0 && limit < 0) ? 0 : (effLimit >= 0 && c > effLimit ? c - effLimit : 0);
  state.subjectDayOverflow[key] = v;
  state.totalSubjectDistribution += v;
}

function refreshTeacherRoom(model, state, teacher) {
  state.totalTeacherRoomStability -= state.teacherRoomPenalty[teacher];
  const v = state.teacherDistinctRooms[teacher] - 1;
  state.teacherRoomPenalty[teacher] = v > 0 ? v : 0;
  state.totalTeacherRoomStability += state.teacherRoomPenalty[teacher];
}

function refreshTeacherLast(model, state, teacher) {
  state.totalTeacherLastPeriodOverflow -= state.teacherLastOverflow[teacher];
  const cap = model.teacherLastPeriodCap[teacher];
  const v = cap >= 0 ? Math.max(0, state.teacherLastPeriodCount[teacher] - cap) : 0;
  state.teacherLastOverflow[teacher] = v;
  state.totalTeacherLastPeriodOverflow += v;
}

// Incremental version of the CKritResty-style consecutive-heavy-days scorer:
// recompute only teacher `t`'s contribution (O(days)) when their day load
// changes, maintaining state.totalTeacherConsecHeavy. Mirrors the semantics
// documented on the old full-scan teacherConsecHeavyDaysPenalty: for every
// pair of consecutive days where BOTH loads exceed the threshold (half the
// per-day cap, default 5), add both days' excess.
function refreshTeacherHeavy(model, state, t) {
  const D = model.days;
  let penalty = 0;
  if (D >= 2) {
    const cap = model.teacherMaxPerDay ? (model.teacherMaxPerDay[t] | 0) : 0;
    const threshold = cap > 0 ? Math.max(2, Math.floor(cap / 2)) : 5;
    let prevLoad = state.teacherDayLoad[t * D] | 0;
    for (let d = 1; d < D; d++) {
      const curLoad = state.teacherDayLoad[t * D + d] | 0;
      if (prevLoad > threshold && curLoad > threshold) {
        penalty += (prevLoad - threshold) + (curLoad - threshold);
      }
      prevLoad = curLoad;
    }
  }
  state.totalTeacherConsecHeavy += penalty - state.teacherHeavyPenalty[t];
  state.teacherHeavyPenalty[t] = penalty;
}

function refreshPeriodLoad(model, state) {
  let total = 0;
  for (let s = 0; s < state.slotLoad.length; s++) {
    total += state.slotLoad[s] * model.periodPref[s % model.periodsPerDay];
  }
  state.totalPeriodLoadBalance = total;
}

function bumpSubjectSlot(model, state, lessonIdx, slot, by) {
  const cap = model.subjectMaxParallel;
  if (!cap || !state.subjectSlotCount) return;
  const sj = model.lessonSubject[lessonIdx];
  if (sj >= 0 && cap[sj] > 0) state.subjectSlotCount[sj * model.totalSlots + slot] += by;
}

function applySingle(model, state, lessonIdx, slot, roomIdx) {
  state._scoreDirty = true;
  // Bump wasm sync version so wasmSyncState knows state is dirty.
  state._wasmVersion++;
  bumpSubjectSlot(model, state, lessonIdx, slot, 1);
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  const bit = (1 << p) >>> 0;
  const sliceMask = model.multiSlice ? model.lessonSliceMask[lessonIdx] : 1;
  const teacherStart = model.lessonTeacherStart[lessonIdx];
  const teacherCount = model.lessonTeacherCount[lessonIdx];
  for (let k = 0; k < teacherCount; k++) {
    const t = model.lessonTeacherFlat[teacherStart + k];
    const td = t * model.days + d;
    if (model.multiSlice) {
      state.teacherSliceOcc[t * model.totalSlots + slot] = (state.teacherSliceOcc[t * model.totalSlots + slot] | sliceMask) >>> 0;
    }
    state.teacherOcc[td] = (state.teacherOcc[td] | bit) >>> 0;
    state.teacherDayLoad[td] += 1;
    if (p === model.periodsPerDay - 1) {
      state.teacherLastPeriodCount[t] += 1;
      refreshTeacherLast(model, state, t);
    }
    // teacher-room stability — only when a real room is assigned.
    if (roomIdx >= 0) {
      const tr = t * model.roomCount + roomIdx;
      if (state.teacherRoomUsage[tr] === 0) {
        state.teacherDistinctRooms[t] += 1;
      }
      state.teacherRoomUsage[tr] += 1;
      refreshTeacherRoom(model, state, t);
    }
    refreshTeacherDay(model, state, t, d);
    refreshTeacherHeavy(model, state, t);
    if (state.teacherSlotOccupant) {
      state.teacherSlotOccupant[t * model.totalSlots + slot] = lessonIdx;
    }
  }
  const classStart = model.lessonClassStart[lessonIdx];
  const classCount = model.lessonClassCount[lessonIdx];
  const subject = model.lessonSubject[lessonIdx];
  for (let k = 0; k < classCount; k++) {
    const c = model.lessonClassFlat[classStart + k];
    const cd = c * model.days + d;
    state.classOcc[cd] = (state.classOcc[cd] | bit) >>> 0;
    // Merge into packed (divIdx | mask<<16). canPlace guarantees same
    // division (or empty); we OR the mask bits in the high half. Any
    // other case (whole-class sentinel already in slot, or divisions
    // disagree) should be unreachable in canPlace-gated flows; we
    // defensively keep classGroupOcc unchanged rather than corrupt the
    // encoding by merging across divisions.
    const lessonPacked = model.lessonClassGroupMask[classStart + k];
    if (model.multiSlice) {
      const classStride = model.classCount * model.totalSlots;
      const cSlot = c * model.totalSlots + slot;
      const lessonDiv = lessonPacked & 0xFFFF;
      for (let sl = 0; sl < model.sliceCount; sl++) {
        if (((sliceMask >>> sl) & 1) === 0) continue;
        const sKey = sl * classStride + cSlot;
        const occPacked = state.classSliceGroupOcc[sKey];
        if (occPacked === 0) {
          state.classSliceGroupOcc[sKey] = lessonPacked;
        } else {
          const occDiv = occPacked & 0xFFFF;
          if (lessonDiv === occDiv && occDiv !== 0xFFFF && lessonDiv !== 0xFFFF) {
            state.classSliceGroupOcc[sKey] = (occPacked | (lessonPacked & 0xFFFF0000)) >>> 0;
          }
        }
      }
    } else {
      const slotKey = (cd) * model.periodsPerDay + p;
      const occPacked = state.classGroupOcc[slotKey];
      if (occPacked === 0) {
        state.classGroupOcc[slotKey] = lessonPacked;
      } else {
        const occDiv = occPacked & 0xFFFF;
        const lessonDiv = lessonPacked & 0xFFFF;
        if (lessonDiv === occDiv && occDiv !== 0xFFFF && lessonDiv !== 0xFFFF) {
          state.classGroupOcc[slotKey] = (occPacked | (lessonPacked & 0xFFFF0000)) >>> 0;
        }
        // else: division mismatch or whole-class — leave occupancy as-is.
      }
    }
    state.classDayLoad[cd] += 1;
    if (state.classSlotPlaced) {
      state.classSlotPlaced[c] += 1;
      for (let r = 0; r < model.reserveRules.length; r++) {
        const rule = model.reserveRules[r];
        if (rule.reservedLessonIdx.has(lessonIdx) && rule.classIdxs.includes(c)) {
          state.classReservedPlaced[r * model.classCount + c] += 1;
        }
      }
    }
    if (model.classOneBuildingPerDay && roomIdx >= 0) {
      const b = model.classroomBuilding[roomIdx];
      if (b >= 0) {
        const bIdx = cd * model.buildingCount + b;
        state.classDayBldgCount[bIdx]++;
        state.classDayBldgMask[cd] = (state.classDayBldgMask[cd] | (1 << b)) >>> 0;
      }
    }
    const subjectKey = ((c * model.subjectCount) + subject) * model.days + d;
    const csKey = c * model.subjectCount + subject;
    state.classSubjectDayCount[subjectKey] += 1;
    state.classSubjectTotalPlaced[csKey] += 1;
    // Incremental sibling-subject deficit: a placement reduces the deficit
    // only while the (class, subject) pair is still under its weekly target.
    if (state.classSubjectTotalPlaced[csKey] <= model.classSubjectTarget[csKey]) {
      state.totalSiblingDeficit -= 1;
    }
    refreshSubjectCell(model, state, c, subject, d);
    refreshClassDay(model, state, c, d);
    if (state.classSlotOccupant) {
      state.classSlotOccupant[c * model.totalSlots + slot] = lessonIdx;
    }
  }
  if (roomIdx >= 0) {
    const rd = roomIdx * model.days + d;
    const maxConc = model.roomMaxLessons ? model.roomMaxLessons[roomIdx] : 1;
    if (maxConc > 1 && state.roomSlotCount) {
      const rIdx = roomIdx * model.totalSlots + slot;
      state.roomSlotCount[rIdx]++;
      state.roomSlotStudents[rIdx] += model.lessonStudents ? model.lessonStudents[lessonIdx] : 0;
      if (state.roomSlotCount[rIdx] >= maxConc) state.roomOcc[rd] = (state.roomOcc[rd] | bit) >>> 0;
    } else {
      if (model.multiSlice) {
        state.roomSliceOcc[roomIdx * model.totalSlots + slot] = (state.roomSliceOcc[roomIdx * model.totalSlots + slot] | sliceMask) >>> 0;
      }
      state.roomOcc[rd] = (state.roomOcc[rd] | bit) >>> 0;
    }
    if (state.roomSlotOccupant) {
      state.roomSlotOccupant[roomIdx * model.totalSlots + slot] = lessonIdx;
    }
  }
  state.slotLoad[slot] += 1;
  // TEMP-REVERT: incremental totalPeriodLoadBalance update suspended to
  // isolate whether claim-#1 fix is responsible for cold-mode placement
  // regression. Add back once perf-baseline confirmed.
  // state.totalPeriodLoadBalance += model.periodPref[p];
}

function removeSingle(model, state, lessonIdx, slot, roomIdx) {
  state._scoreDirty = true;
  // Bump wasm sync version so wasmSyncState knows state is dirty.
  state._wasmVersion++;
  bumpSubjectSlot(model, state, lessonIdx, slot, -1);
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  const bit = (1 << p) >>> 0;
  const sliceMask = model.multiSlice ? model.lessonSliceMask[lessonIdx] : 1;
  const teacherStart = model.lessonTeacherStart[lessonIdx];
  const teacherCount = model.lessonTeacherCount[lessonIdx];
  for (let k = 0; k < teacherCount; k++) {
    const t = model.lessonTeacherFlat[teacherStart + k];
    const td = t * model.days + d;
    if (model.multiSlice) {
      const rem = (state.teacherSliceOcc[t * model.totalSlots + slot] & ~sliceMask) >>> 0;
      state.teacherSliceOcc[t * model.totalSlots + slot] = rem;
      if (rem === 0) state.teacherOcc[td] = (state.teacherOcc[td] & ~bit) >>> 0;
    } else {
      state.teacherOcc[td] = (state.teacherOcc[td] & ~bit) >>> 0;
    }
    state.teacherDayLoad[td] -= 1;
    if (p === model.periodsPerDay - 1) {
      state.teacherLastPeriodCount[t] -= 1;
      refreshTeacherLast(model, state, t);
    }
    if (roomIdx >= 0) {
      const tr = t * model.roomCount + roomIdx;
      state.teacherRoomUsage[tr] -= 1;
      if (state.teacherRoomUsage[tr] === 0) {
        state.teacherDistinctRooms[t] -= 1;
      }
      refreshTeacherRoom(model, state, t);
    }
    refreshTeacherDay(model, state, t, d);
    refreshTeacherHeavy(model, state, t);
    if (state.teacherSlotOccupant) {
      state.teacherSlotOccupant[t * model.totalSlots + slot] = -1;
    }
  }
  const classStart = model.lessonClassStart[lessonIdx];
  const classCount = model.lessonClassCount[lessonIdx];
  const subject = model.lessonSubject[lessonIdx];
  for (let k = 0; k < classCount; k++) {
    const c = model.lessonClassFlat[classStart + k];
    const cd = c * model.days + d;
    // Clear this lesson's group bits within the packed value. The
    // earlier permissive condition (`|| occDiv === 0xFFFF || lessonDiv
    // === 0xFFFF`) let removeSingle enter the mask-clear branch when
    // divisions DIDN'T match — clearing unrelated bits and sometimes
    // wiping the entire slot, which let the solver re-place lessons on
    // top of existing ones (Gemini analysis_results.md, 2026-05-23).
    // Strict match: only mutate when occupancy and lesson are on the
    // same division. Bug-path callers (rollback / materialize that
    // bypass canPlace) silently no-op rather than corrupt state.
    const lessonPacked = model.lessonClassGroupMask[classStart + k];
    if (model.multiSlice) {
      const classStride = model.classCount * model.totalSlots;
      const cSlot = c * model.totalSlots + slot;
      const lessonDiv = lessonPacked & 0xFFFF;
      const lessonMask = lessonPacked >>> 16;
      for (let sl = 0; sl < model.sliceCount; sl++) {
        if (((sliceMask >>> sl) & 1) === 0) continue;
        const sKey = sl * classStride + cSlot;
        const occPacked = state.classSliceGroupOcc[sKey];
        const occDiv = occPacked & 0xFFFF;
        if (occPacked !== 0 && occDiv === lessonDiv) {
          const newMask = (occPacked >>> 16) & ~lessonMask;
          state.classSliceGroupOcc[sKey] = newMask === 0 ? 0 : (((occPacked & 0xFFFF) | (newMask << 16)) >>> 0);
        }
      }
      let anySlice = false;
      for (let sl = 0; sl < model.sliceCount; sl++) {
        if (state.classSliceGroupOcc[sl * classStride + cSlot] !== 0) { anySlice = true; break; }
      }
      if (!anySlice) state.classOcc[cd] = (state.classOcc[cd] & ~bit) >>> 0;
    } else {
      const slotKey = (cd) * model.periodsPerDay + p;
      const occPacked = state.classGroupOcc[slotKey];
      const lessonDiv = lessonPacked & 0xFFFF;
      const occDiv = occPacked & 0xFFFF;
      if (occPacked !== 0 && occDiv === lessonDiv) {
        const lessonMask = lessonPacked >>> 16;
        const occMask = occPacked >>> 16;
        const newMask = occMask & ~lessonMask;
        if (newMask === 0) {
          state.classGroupOcc[slotKey] = 0;
          state.classOcc[cd] = (state.classOcc[cd] & ~bit) >>> 0;
        } else {
          state.classGroupOcc[slotKey] = ((occPacked & 0xFFFF) | (newMask << 16)) >>> 0;
        }
      }
    }
    state.classDayLoad[cd] -= 1;
    if (state.classSlotPlaced) {
      state.classSlotPlaced[c] = Math.max(0, state.classSlotPlaced[c] - 1);
      for (let r = 0; r < model.reserveRules.length; r++) {
        const rule = model.reserveRules[r];
        if (rule.reservedLessonIdx.has(lessonIdx) && rule.classIdxs.includes(c)) {
          const rIdx = r * model.classCount + c;
          state.classReservedPlaced[rIdx] = Math.max(0, state.classReservedPlaced[rIdx] - 1);
        }
      }
    }
    if (model.classOneBuildingPerDay && roomIdx >= 0) {
      const b = model.classroomBuilding[roomIdx];
      if (b >= 0) {
        const bIdx = cd * model.buildingCount + b;
        state.classDayBldgCount[bIdx] = Math.max(0, state.classDayBldgCount[bIdx] - 1);
        if (state.classDayBldgCount[bIdx] === 0) {
          state.classDayBldgMask[cd] = (state.classDayBldgMask[cd] & ~(1 << b)) >>> 0;
        }
      }
    }
    const subjectKey = ((c * model.subjectCount) + subject) * model.days + d;
    const csKey = c * model.subjectCount + subject;
    state.classSubjectDayCount[subjectKey] -= 1;
    state.classSubjectTotalPlaced[csKey] -= 1;
    // Incremental sibling-subject deficit (inverse of applySingle).
    if (state.classSubjectTotalPlaced[csKey] < model.classSubjectTarget[csKey]) {
      state.totalSiblingDeficit += 1;
    }
    refreshSubjectCell(model, state, c, subject, d);
    refreshClassDay(model, state, c, d);
    if (state.classSlotOccupant) {
      state.classSlotOccupant[c * model.totalSlots + slot] = -1;
    }
  }
  if (roomIdx >= 0) {
    const rd = roomIdx * model.days + d;
    const maxConc = model.roomMaxLessons ? model.roomMaxLessons[roomIdx] : 1;
    if (maxConc > 1 && state.roomSlotCount) {
      const rIdx = roomIdx * model.totalSlots + slot;
      state.roomSlotCount[rIdx] = Math.max(0, state.roomSlotCount[rIdx] - 1);
      state.roomSlotStudents[rIdx] -= model.lessonStudents ? model.lessonStudents[lessonIdx] : 0;
      if (state.roomSlotCount[rIdx] < maxConc) state.roomOcc[rd] = (state.roomOcc[rd] & ~bit) >>> 0;
    } else if (model.multiSlice) {
      const rem = (state.roomSliceOcc[roomIdx * model.totalSlots + slot] & ~sliceMask) >>> 0;
      state.roomSliceOcc[roomIdx * model.totalSlots + slot] = rem;
      if (rem === 0) state.roomOcc[rd] = (state.roomOcc[rd] & ~bit) >>> 0;
    } else {
      state.roomOcc[rd] = (state.roomOcc[rd] & ~bit) >>> 0;
    }
    if (state.roomSlotOccupant) {
      state.roomSlotOccupant[roomIdx * model.totalSlots + slot] = -1;
    }
  }
  state.slotLoad[slot] -= 1;
  // TEMP-REVERT: see applySingle comment.
  // state.totalPeriodLoadBalance -= model.periodPref[p];
}

function applyPlacement(model, state, lessonIdx, slot, roomIdx, undoStack) {
  applySingle(model, state, lessonIdx, slot, roomIdx);
  const span = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] === 1 ? 2 : 1);
  for (let off = 1; off < span; off++) {
    applySingle(model, state, lessonIdx, slot + off, roomIdx);
  }
  state.lessonAssignedSlot[lessonIdx] = slot;
  state.lessonAssignedRoom[lessonIdx] = roomIdx;
  state.lessonAssigned[lessonIdx] = 1;
  state.assignedLessonCount += 1;
  if (undoStack) undoStack.push({ lessonIdx, slot, roomIdx });
  // Phase 3: invalidate domain cache for this lesson, neighbors, room rivals
  if (state._domCache) invalidateNeighbors(state._domCache, model, lessonIdx, roomIdx);
}

function undoPlacement(model, state, record) {
  removeSingle(model, state, record.lessonIdx, record.slot, record.roomIdx);
  const span = model.lessonSpan ? model.lessonSpan[record.lessonIdx] : (model.lessonLabDouble[record.lessonIdx] === 1 ? 2 : 1);
  for (let off = 1; off < span; off++) {
    removeSingle(model, state, record.lessonIdx, record.slot + off, record.roomIdx);
  }
  state.lessonAssignedSlot[record.lessonIdx] = -1;
  state.lessonAssignedRoom[record.lessonIdx] = -1;
  state.lessonAssigned[record.lessonIdx] = 0;
  state.assignedLessonCount -= 1;
  // Phase 3: invalidate domain cache
  if (state._domCache) invalidateNeighbors(state._domCache, model, record.lessonIdx, record.roomIdx);
}

function undoToMark(model, state, undoStack, mark) {
  while (undoStack.length > mark) undoPlacement(model, state, undoStack.pop());
}

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------

// Audit #13 — per-placement slot iterator that's span-aware. Lab doubles
// occupy both (slot) and (slot+1); hard/soft scorers that previously read
// only the start slot were blind to the tail. Yields every occupied slot.
function* _slotsOfLesson(model, state, lessonIdx) {
  const s = state.lessonAssignedSlot[lessonIdx];
  if (s < 0) return;
  const span = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] === 1 ? 2 : 1);
  for (let off = 0; off < span; off++) yield s + off;
}

function softScore(model, state) {
  if (!state._scoreDirty) return state._cachedSoftScore;
  const w = model.weights;
  let s = 0;
  s += state.totalTeacherGap * w[0];
  s += state.totalClassGap * w[1];
  s += state.totalSubjectDistribution * w[2];
  s += state.totalTeacherRoomStability * w[3];
  s += state.totalTeacherConsecutiveOverload * w[4];
  s += state.totalClassConsecutiveOverload * w[5];
  s += state.totalTeacherLastPeriodOverflow * w[6];
  s += state.totalPeriodLoadBalance * w[7];
  s += softRelationPenalty(model, state) * w[8];
  s += advancedRelationPenalty(model, state) * w[8];
  s += state.totalTeacherConsecHeavy * w[9];
  s += state.totalSiblingDeficit * w[10];
  s += conditionalPlacementPenalty(model, state) * w[11];
  s += classTeacherPosPenalty(model, state) * w[12];
  s += classLunchWindowPenalty(model, state) * (w[1] || 1);
  s += classTeachingWindowPenalty(model, state) * (w[1] || 1);
  s += classBlockPreferencePenalty(model, state) * (w[1] || 1);
  s += teacherBuildingChangesPenalty(model, state) * (w[3] || 1);
  s += roomTierPenalty(model, state) * (w[4] || 1);
  s += reserveSpacePenalty(model, state) * (w[8] || 1);
  s += classBuildingPenalty(model, state) * (w[3] || 1) * Weight.NEAR_HARD;
  s += lessonTagDailyCapPenalty(model, state) * (w[2] || 1);
  s += teacherMinRestingHoursPenalty(model, state) * (w[0] || 1);
  s += subjectTagRoomMismatchPenalty(model, state) * (w[3] || 1);
  s += modeAfternoonHeavyPenalty(model, state) * (w[1] || 1);
  s += modeBlockPairingPenalty(model, state) * (w[1] || 1);
  s += teacherIntervalMaxDaysPenalty(model, state) * (w[0] || 1);
  s += classMaxDaysWeekPenalty(model, state) * (w[0] || 1);
  s += subjectCardDistPenalty(model, state) * (w[2] || 1);
  s += teacherGapCapPenalty(model, state) * (w[0] || 1) * 10;
  s += subjectParallelPenalty(model, state) * (w[0] || 1) * 20;
  s += classMinPerDayPenalty(model, state) * (w[0] || 1);
  s += teacherMinPerDayPenalty(model, state) * (w[0] || 1);
  s += classNeedsPrepPenalty(model, state) * (w[0] || 1) * 10;
  s += conditionalCapPenalty(model, state) * (w[0] || 1) * 50;
  s += supervisionCriteriaSoftPenalty(model, state) * (w[0] || 1);
  s += studentSubjectsConflictPenalty(model, state) * (w[1] || 1);
  state._cachedSoftScore = s;
  state._scoreDirty = false;
  return s;
}

// Item 7 — supervision criteria solver preference scoring. Reads
// model.supervisionCriteria.{avoidLastPeriod, avoidFirstPeriod} and
// soft-penalises ANY assigned teacher placement at those periods (proxy
// for the supervision-slot scheduling cost: the more teaching at avoided
// periods, the worse the supervision-fit). Lightweight — operates on
// existing teacher placements rather than touching the supervision
// scheduling pipeline, but biases the timetable toward leaving the
// teacher's avoided periods free.
function supervisionCriteriaSoftPenalty(model, state) {
  const crit = model.supervisionCriteria;
  if (!crit) return 0;
  const ppd = model.periodsPerDay;
  const last = ppd - 1, first = 0;
  let penalty = 0;
  if (!crit.avoidLastPeriod && !crit.avoidFirstPeriod) return 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    // Audit #13: include lab-tail in first/last-period detection.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const p = model.slotPeriod[slot];
      if (crit.avoidLastPeriod && p === last) penalty += 1;
      if (crit.avoidFirstPeriod && p === first) penalty += 1;
    }
  }
  return penalty;
}

// Item 8 — studentsubjects solver awareness. Walks each enrolled
// student's class lessons + elective subject lessons, counts per-slot
// double-bookings, +1 penalty per conflicting (student, day, period).
// Equivalent to the post-placement studentScheduleConflicts() check but
// embedded in softScore so the solver actively prefers conflict-free
// elective placements during search.
function studentSubjectsConflictPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.studentSets) return 0;
  const ses = model.studentElectiveSets;
  if (!ses || !ses.length) return 0;
  let penalty = 0;
  // Build occupancy per (studentIdx, day, period) bitmask
  const days = model.days, ppd = model.periodsPerDay;
  const occ = new Uint8Array(ses.length * days * ppd);
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const tags = model.lessonStudentSets ? model.lessonStudentSets[i] : null;
    if (!tags || !tags.length) continue;
    // Audit #13: include lab-tail slots for per-student overlap.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const d = model.slotDay[slot], p = model.slotPeriod[slot];
      for (const sidx of tags) {
        const k = (sidx * days + d) * ppd + p;
        if (occ[k]) penalty += 1;
        else occ[k] = 1;
      }
    }
  }
  return penalty;
}

// Tier-B FET port — Subject + tag → preferred room. When a lesson has
// tags and the assigned classroom's allowedTags don't overlap, soft
// penalty. Lets a school say "LAB-tagged lessons should be in Lab Rooms".
function subjectTagRoomMismatchPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.roomTags) return 0;
  const allowed = model.classroomAllowedTags;
  const tags = model.lessonTags;
  if (!allowed || !tags) return 0;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const t = tags[i];
    if (!t || !t.length) continue;
    const r = state.lessonAssignedRoom[i];
    if (r < 0) continue;
    const ra = allowed[r];
    if (!ra || !ra.length) continue;
    const hit = t.some(tag => ra.includes(tag));
    if (!hit) penalty += 1;
  }
  return penalty;
}

// Tier-B FET "Mornings-Afternoons" mode — soft-penalty for heavy
// subjects (tagged HEAVY) placed in the afternoon block. Afternoon =
// period index >= model.afternoonStartsAt (configurable; default
// periodsPerDay/2 round up). Only active when school.settings.mode ===
// "morning-afternoon".
function modeAfternoonHeavyPenalty(model, state) {
  if (model.schoolMode !== "morning-afternoon") return 0;
  const tags = model.lessonTags;
  if (!tags) return 0;
  const cutoff = model.afternoonStartsAt | 0;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const t = tags[i];
    if (!t || !t.includes("HEAVY")) continue;
    // Audit #13: heavy-afternoon penalty counts lab-tail too.
    for (const slot of _slotsOfLesson(model, state, i)) {
      if (model.slotPeriod[slot] >= cutoff) penalty += 2;
    }
  }
  return penalty;
}

// Tier-B FET "Block planning" mode — soft penalty when a lesson's
// period is odd (mid-block) for classes whose periods should come in
// pairs (periods 1+2, 3+4, …). Only active when school.settings.mode
// === "block-planning". Lab-double lessons already span 2 periods so
// they get rewarded by being aligned to even-odd starts.
function modeBlockPairingPenalty(model, state) {
  if (model.schoolMode !== "block-planning") return 0;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const slot = state.lessonAssignedSlot[i];
    const p = model.slotPeriod[slot];
    // Reward even-period starts (p % 2 === 0); penalty otherwise.
    if (model.lessonLabDouble[i] === 1) {
      if (p % 2 !== 0) penalty += 2;
    } else {
      if (p % 2 !== 0) penalty += 1;
    }
  }
  return penalty;
}

// Tier-B FET — Working in hourly interval max days per week. Each
// teacher carries teacher.intervalMaxDays = { fromPeriod, toPeriod,
// maxDays }. Soft penalty per day the teacher has any teaching slot
// inside [fromPeriod, toPeriod] beyond maxDays.
// Per-teacher "Max gaps per day / per week" (gap = free period between a
// teacher's first and last lesson of the day). Counts only the excess over
// each cap; weighted well above the generic gap term so caps win.
// Cards of one subject sharing a slot — aSc conditions a_15 (max) and a_16
// (min). Counts are per (subject, slot):
//   max  — every card past `subjectMaxParallel` in a slot is a violation;
//   min  — the subject's best slot must reach `subjectMinParallel`, otherwise
//          the shortfall is penalised (a combined batch that never lines up).
// A subject with neither limit is skipped entirely, so the two passes stay as
// cheap as the old max-only version.
function subjectParallelPenalty(model, state) {
  const cap = model.subjectMaxParallel;
  const min = model.subjectMinParallel;
  const anyMax = cap && cap.some((c) => c > 0);
  const anyMin = min && min.some((m) => m > 0);
  if (!anyMax && !anyMin) return 0;
  const count = new Map();
  const best = new Map(); // subject -> largest per-slot count seen
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const sj = model.lessonSubject[i];
    if (sj < 0) continue;
    const c = cap ? cap[sj] : -1;
    const m = min ? min[sj] : -1;
    if (c <= 0 && m <= 0) continue;
    for (const slot of _slotsOfLesson(model, state, i)) {
      const k = sj * 4096 + slot;
      const n = (count.get(k) || 0) + 1;
      count.set(k, n);
      if (c > 0 && n > c) penalty++;
      if (m > 0 && n > (best.get(sj) || 0)) best.set(sj, n);
    }
  }
  if (anyMin) {
    for (let sj = 0; sj < min.length; sj++) {
      const m = min[sj];
      if (m <= 0) continue;
      const got = best.get(sj) || 0;
      if (got < m) penalty += (m - got) * 3;
    }
  }
  return penalty;
}

// aSc question-marked cards — the per-teacher cap on how many OPTIONAL lessons
// may actually be placed. A conditional lesson that cannot fit is not a
// failure; placing more of them than the teacher allows is.
function conditionalCapPenalty(model, state) {
  const tCap = model.teacherMaxOnConditional;
  const cCap = model.classMaxQuestionMarked;
  const hasT = !!(tCap && tCap.some((c) => c >= 0));
  const hasC = !!(cCap && cCap.some((c) => c >= 0));
  if (!hasT && !hasC) return 0;
  const days = model.days;
  const tCondMask = model.teacherConditionalMask;
  const cCondMask = model.classTimeOff && model.classTimeOff.conditional;
  const perTeacher = hasT ? new Map() : null;
  const perClass = hasC ? new Map() : null;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const slot = state.lessonAssignedSlot[i];
    const day = model.slotDay[slot];
    const period = model.slotPeriod[slot];
    const span = model.lessonSpan[i];
    const isCondLesson = !!(model.lessonConditional && model.lessonConditional[i]);
    if (hasT) {
      const ts = model.lessonTeacherStart[i], tc = model.lessonTeacherCount[i];
      for (let k = 0; k < tc; k++) {
        const t = model.lessonTeacherFlat[ts + k];
        if (tCap[t] < 0) continue;
        const inTentative = tCondMask && conditionalPeriods(tCondMask[t * days + day], period, span) > 0;
        if (!isCondLesson && !inTentative) continue;
        const key = t * days + (model.teacherConditionalDaily[t] ? day : 0);
        perTeacher.set(key, (perTeacher.get(key) || 0) + 1);
      }
    }
    if (hasC && cCondMask) {
      const cs = model.lessonClassStart[i], cc = model.lessonClassCount[i];
      for (let k = 0; k < cc; k++) {
        const c = model.lessonClassFlat[cs + k];
        if (c < 0 || cCap[c] < 0) continue;
        if (conditionalPeriods(cCondMask[c * days + day], period, span) > 0) {
          perClass.set(c, (perClass.get(c) || 0) + 1);
        }
      }
    }
  }
  let penalty = 0;
  if (perTeacher) {
    for (const [key, n] of perTeacher) penalty += Math.max(0, n - tCap[Math.floor(key / days)]);
  }
  if (perClass) {
    for (const [c, n] of perClass) penalty += Math.max(0, n - cCap[c]);
  }
  return penalty;
}

// Class daily minimum (aSc `minperiodsday`): penalise each day a class has
// fewer lessons than the configured floor, ignoring empty days (a class with no
// lessons that day is out of scope — that is what maxDaysPerWeek is for).
function teacherMinPerDayPenalty(model, state) {
  const floor = model.teacherMinPerDay;
  if (!floor || !floor.some((f) => f > 0)) return 0;
  const days = model.days;
  let penalty = 0;
  for (let t = 0; t < model.teacherCount; t++) {
    const f = floor[t];
    if (f <= 0) continue;
    const base = t * days;
    for (let d = 0; d < days; d++) {
      const n = state.teacherDayLoad[base + d];
      if (n > 0 && n < f) penalty += (f - n);
    }
  }
  return penalty;
}

function classMinPerDayPenalty(model, state) {
  const floor = model.classMinPerDay;
  if (!floor || !floor.some((f) => f > 0)) return 0;
  const days = model.days, ppd = model.periodsPerDay;
  const taught = new Uint16Array(model.classCount * days);
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const cStart = model.lessonClassStart ? model.lessonClassStart[i] : -1;
    const cCount = model.lessonClassCount ? model.lessonClassCount[i] : 0;
    if (cStart < 0) continue;
    for (const slot of _slotsOfLesson(model, state, i)) {
      const d = model.slotDay[slot];
      for (let k = 0; k < cCount; k++) {
        const c = model.lessonClassFlat[cStart + k];
        if (c >= 0) taught[c * days + d] += 1;
      }
    }
  }
  let penalty = 0;
  for (let c = 0; c < model.classCount; c++) {
    const f = floor[c];
    if (f <= 0) continue;
    for (let d = 0; d < days; d++) {
      const n = taught[c * days + d];
      if (n > 0 && n < f) penalty += f - n;
    }
  }
  return penalty;
}

function classNeedsPrepPenalty(model, state) {
  const cap = model.classMaxNeedsPrep;
  const prep = model.subjectHomeworkPrep;
  if (!cap || !prep || !cap.some((v) => v >= 0) || !prep.some((v) => v > 0)) return 0;
  const days = model.days;
  const counts = new Uint16Array(model.classCount * days);
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const subj = model.lessonSubject[i];
    if (subj < 0 || !prep[subj]) continue;
    const sl = state.lessonAssignedSlot[i];
    if (sl < 0) continue;
    const d = model.slotDay[sl];
    const cStart = model.lessonClassStart[i];
    const cCount = model.lessonClassCount[i];
    for (let k = 0; k < cCount; k++) {
      const c = model.lessonClassFlat[cStart + k];
      if (c >= 0) counts[c * days + d] += 1;
    }
  }
  let penalty = 0;
  for (let c = 0; c < model.classCount; c++) {
    const limit = cap[c];
    if (limit < 0) continue;
    for (let d = 0; d < days; d++) {
      const n = counts[c * days + d];
      if (n > limit) penalty += n - limit;
    }
  }
  return penalty;
}

function teacherGapCapPenalty(model, state) {
  const perDay = model.teacherMaxGapsPerDay, perWeek = model.teacherMaxGapsPerWeek;
  if (!perDay || !state.teacherDayGap) return 0;
  const days = model.days;
  let penalty = 0;
  for (let t = 0; t < perDay.length; t++) {
    const dayCap = perDay[t], weekCap = perWeek ? perWeek[t] : -1;
    if (dayCap < 0 && weekCap < 0) continue;
    let week = 0;
    for (let d = 0; d < days; d++) {
      const g = state.teacherDayGap[t * days + d];
      week += g;
      if (dayCap >= 0 && g > dayCap) penalty += g - dayCap;
    }
    if (weekCap >= 0 && week > weekCap) penalty += week - weekCap;
  }
  return penalty;
}

function teacherIntervalMaxDaysPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.intervalMaxDays) return 0;
  const intervals = model.teacherIntervalMaxDays;
  if (!intervals) return 0;
  const tc = model.teacherCount, days = model.days, ppd = model.periodsPerDay;
  // Track per-teacher-per-day: did this teacher work inside the interval?
  const worked = new Uint8Array(tc * days);
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    // Audit #13: include lab-tail so a double landing on the edge period counts.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const d = model.slotDay[slot], p = model.slotPeriod[slot];
      const tStart = model.lessonTeacherStart[i];
      const tCount = model.lessonTeacherCount[i];
      for (let k = 0; k < tCount; k++) {
        const t = model.lessonTeacherFlat[tStart + k];
        const iv = intervals[t];
        if (!iv) continue;
        if (p >= iv.fromPeriod && p <= iv.toPeriod) worked[t * days + d] = 1;
      }
    }
  }
  let penalty = 0;
  for (let t = 0; t < tc; t++) {
    const iv = intervals[t];
    if (!iv) continue;
    let count = 0;
    for (let d = 0; d < days; d++) {
      if (worked[t * days + d]) count++;
    }
    if (count > iv.maxDays) penalty += (count - iv.maxDays) * 3;
  }
  return penalty;
}

function classMaxDaysWeekPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.classMaxDaysWeek) return 0;
  const caps = model.classMaxDaysWeek;
  if (!caps) return 0;
  const cc = model.classCount, days = model.days;
  let penalty = 0;
  for (let c = 0; c < cc; c++) {
    const cap = caps[c];
    if (cap <= 0 || cap >= days) continue;
    let active = 0;
    const base = c * days;
    for (let d = 0; d < days; d++) {
      if (state.classDayLoad[base + d] > 0) active++;
    }
    if (active > cap) penalty += (active - cap) * 10;
  }
  return penalty;
}

function subjectCardDistPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.subjectCardDist) return 0;
  const modes = model.subjectCardDistMode;
  const weights = model.subjectCardDistWeight;
  if (!modes || !weights) return 0;
  const cc = model.classCount, sc = model.subjectCount, days = model.days;
  const halfDays = Math.floor(days / 2);
  let delta = 0;
  for (let s = 0; s < sc; s++) {
    const mode = modes[s];
    if (mode === 3) continue; // ideal: already 1.0x via totalSubjectDistribution
    const mult = weights[s];
    for (let c = 0; c < cc; c++) {
      const base = ((c * sc) + s) * days;
      let weekCards = 0;
      for (let d = 0; d < days; d++) {
        const ov = state.subjectDayOverflow[base + d];
        if (ov > 0 && mult !== 1.0) delta += ov * (mult - 1.0);
        if (mode === 4) weekCards += state.classSubjectDayCount[base + d];
      }
      // ideal+: penalize consecutive-day placement when subject can fit with gaps
      if (mode === 4 && weekCards >= 2 && weekCards <= halfDays) {
        for (let d = 0; d < days - 1; d++) {
          if (state.classSubjectDayCount[base + d] > 0 && state.classSubjectDayCount[base + d + 1] > 0) {
            delta += 1.5;
          }
        }
      }
    }
  }
  return delta;
}

// FET port — "Min resting hours for a teacher". Penalises teachers
// whose gap between last-period today and first-period tomorrow falls
// below model.minRestingPeriods (configured via
// school.settings.minRestingPeriods, default 0 = off). Uses period
// indices as a proxy when bell-clock times aren't set:
//   rest_gap = (periodsPerDay - lastPeriodToday) + firstPeriodTomorrow
// Reuses the teacher-gap soft weight (w[0]).
function teacherMinRestingHoursPenalty(model, state) {
  const minRest = model.minRestingPeriods | 0;
  if (minRest <= 0) return 0;
  const tc = model.teacherCount, days = model.days, ppd = model.periodsPerDay;
  let penalty = 0;
  // Track per-teacher-per-day occupancy bitmask
  const occ = new Uint32Array(tc * days);
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    // Audit #13: include lab-tail in the rest-gap occupancy.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const d = model.slotDay[slot], p = model.slotPeriod[slot];
      const tStart = model.lessonTeacherStart[i];
      const tCount = model.lessonTeacherCount[i];
      for (let k = 0; k < tCount; k++) {
        const t = model.lessonTeacherFlat[tStart + k];
        occ[t * days + d] |= (1 << p) >>> 0;
      }
    }
  }
  for (let t = 0; t < tc; t++) {
    for (let d = 0; d < days - 1; d++) {
      const today = occ[t * days + d];
      const next  = occ[t * days + d + 1];
      if (!today || !next) continue;
      // Find last bit of today, first bit of next.
      let last = -1;
      for (let p = ppd - 1; p >= 0; p--) {
        if ((today & ((1 << p) >>> 0)) !== 0) { last = p; break; }
      }
      let first = -1;
      for (let p = 0; p < ppd; p++) {
        if ((next & ((1 << p) >>> 0)) !== 0) { first = p; break; }
      }
      if (last < 0 || first < 0) continue;
      const gap = (ppd - 1 - last) + first;
      if (gap < minRest) penalty += (minRest - gap);
    }
  }
  return penalty;
}

// FET port — "Max building changes per day for a teacher" + "Min gaps
// between building changes for a teacher". Penalty grows linearly with
// the number of building transitions a teacher makes per day. A teacher
// with 5 lessons in building A and 1 in building B has 1 change (still
// painful if A and B are far). school.settings.maxBuildingChangesPerDay
// caps the soft tolerance — changes beyond the cap are penalised heavier.
// Reuses the teacher-room-stability soft weight (w[3]).
/** Excess distinct buildings per (class, day) under the one-building rule.
 *  canPlace rejects new violations outright; this scores states that
 *  arrive via relaxation/manual drops so the search still steers away. */
function classBuildingPenalty(model, state) {
  if (!model.classOneBuildingPerDay || !state.classDayBldgMask) return 0;
  let excess = 0;
  const masks = state.classDayBldgMask;
  for (let cd = 0; cd < masks.length; cd++) {
    if (!masks[cd]) continue;
    const n = popcount32(masks[cd] >>> 0);
    if (n > 1) excess += n - 1;
  }
  return excess;
}

/** Room-tier preference cost: Optimal 0, Normal +2 (only when the lesson
 *  has an Optimal candidate), Bad +25, Emergency +400 per placed card. */
function roomTierPenalty(model, state) {
  if (!model.lessonRoomTierMap) return 0;
  const rc = model.roomCount;
  let p = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const r = state.lessonAssignedRoom[i];
    if (r < 0) continue;
    const t = model.lessonRoomTierMap[i * rc + r];
    if (t === 3) p += 400;
    else if (t === 2) p += 25;
    else if (t === 1 && model.lessonHasOptimalRoom && model.lessonHasOptimalRoom[i]) p += 2;
  }
  return p;
}

/** Reserve-space (n_19) soft deficit: reserved demand left unplaceable
 *  because non-reserved lessons consumed the class's free slots. */
function reserveSpacePenalty(model, state) {
  if (!model.reserveRules || !model.reserveRules.length || !state.classSlotPlaced) return 0;
  let p = 0;
  for (let r = 0; r < model.reserveRules.length; r++) {
    const rule = model.reserveRules[r];
    const impW = rule.importance === "strict" ? Weight.NEAR_HARD
      : rule.importance === "high" ? Weight.HIGH_SOFT : 1;
    for (const c of rule.classIdxs) {
      const rem = Math.max(0, rule.demandByClass[c] - state.classReservedPlaced[r * model.classCount + c]);
      if (rem <= 0) continue;
      const freeNow = rule.usableByClass[c] - state.classSlotPlaced[c];
      if (freeNow < rem) p += (rem - freeNow) * impW;
    }
  }
  return p;
}

function teacherBuildingChangesPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.buildings) return 0;
  const roomBuilding = model.classroomBuilding;
  if (!roomBuilding) return 0;
  const cap = model.maxBuildingChangesPerDay; // -1 = unlimited
  let penalty = 0;
  const tc = model.teacherCount, days = model.days, ppd = model.periodsPerDay;
  // Single-pass bucketing — O(L·avgTeachersPerLesson) total to build the
  // teacher × day × period → building table, then O(T·D·P) to count
  // transitions. Previously this function was O(T·D·P·L) (a nested scan
  // over all lessons per cell), which dominated softScore() on the hot
  // backtrack loop for real-sized schools.
  const tdp = tc * days * ppd;
  const grid = new Int8Array(tdp); // 0 = unset, store (bld + 2) so 0 stays sentinel
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const roomIdx = state.lessonAssignedRoom[i];
    if (roomIdx < 0) continue;
    const bld = roomBuilding[roomIdx];
    if (bld < 0 || bld > 124) continue; // Int8 stores (bld+2); cap to keep within range
    const slot = state.lessonAssignedSlot[i];
    const d = model.slotDay[slot];
    const p = model.slotPeriod[slot];
    const tStart = model.lessonTeacherStart[i];
    const tCount = model.lessonTeacherCount[i];
    const enc = bld + 2;
    for (let k = 0; k < tCount; k++) {
      const t = model.lessonTeacherFlat[tStart + k];
      const idx = (t * days + d) * ppd + p;
      // First-write wins — matches the prior `break` after finding any
      // assigned lesson at this teacher/slot.
      if (grid[idx] === 0) grid[idx] = enc;
    }
  }
  const minGaps = model.minGapsBetweenBuildingChanges | 0;
  for (let t = 0; t < tc; t++) {
    for (let d = 0; d < days; d++) {
      let changes = 0, prev = -1, prevP = -1;
      const base = (t * days + d) * ppd;
      for (let p = 0; p < ppd; p++) {
        const enc = grid[base + p];
        if (enc === 0) continue;
        const b = enc - 2;
        if (prev >= 0 && b !== prev) {
          changes++;
          if (minGaps > 0) {
            // Effective transfer gap: free TEACHING periods between the
            // two lessons PLUS any intervening break flagged sufficient
            // for building transfer (aSc t231/u8762).
            const free = model.teachingPrefix
              ? model.teachingPrefix[p] - model.teachingPrefix[prevP + 1]
              : p - prevP - 1;
            const breaks = model.transferBreakPrefix
              ? model.transferBreakPrefix[p + 1] - model.transferBreakPrefix[prevP + 1]
              : 0;
            const effective = free + breaks;
            if (effective < minGaps) penalty += (minGaps - effective) * 2;
          }
        }
        prev = b;
        prevP = p;
      }
      if (changes > 0) {
        penalty += changes;
        if (cap >= 0 && changes > cap) penalty += (changes - cap) * 3;
      }
    }
  }
  return penalty;
}

// FET port — "An activity tag has max periods per day". Adds support for
// lesson.tags[] (string list) + school.settings.tagDailyCaps[{tag,
// scope: "teacher"|"class", max: N}]. Soft-penalises any teacher (or
// class) that has more than max lessons with that tag in a single day.
// Lets schools express "max 2 PE lessons per class per day" or "max 1
// LAB session per teacher per day" without enumerating every lesson.
function lessonTagDailyCapPenalty(model, state) {
  const caps = model.tagDailyCaps;
  if (!caps || !caps.length) return 0;
  const tags = model.lessonTags;
  if (!tags) return 0;
  let penalty = 0;
  const days = model.days;
  for (const cap of caps) {
    const counts = {}; // "scope_entityIdx_day" → count
    for (let i = 0; i < model.lessonCount; i++) {
      if (!state.lessonAssigned[i]) continue;
      const lt = tags[i];
      if (!lt || !lt.includes(cap.tag)) continue;
      // Audit #13: count against BOTH occupied days of a lab double.
      for (const slot of _slotsOfLesson(model, state, i)) {
        const d = model.slotDay[slot];
        if (cap.scope === "teacher") {
          const tStart = model.lessonTeacherStart[i];
          const tCount = model.lessonTeacherCount[i];
          for (let k = 0; k < tCount; k++) {
            const t = model.lessonTeacherFlat[tStart + k];
            const key = "t_" + t + "_" + d;
            counts[key] = (counts[key] || 0) + 1;
          }
        } else {
          const cStart = model.lessonClassStart[i];
          const cCount = model.lessonClassCount[i];
          for (let k = 0; k < cCount; k++) {
            const c = model.lessonClassFlat[cStart + k];
            const key = "c_" + c + "_" + d;
            counts[key] = (counts[key] || 0) + 1;
          }
        }
      }
    }
    for (const k of Object.keys(counts)) {
      const over = counts[k] - cap.max;
      if (over > 0) penalty += over * (cap.scope === "teacher" ? 2 : 1);
    }
  }
  return penalty;
}

// Audit §3.6 + §3.7 — combined class-block preferences scorer covering
// m_nMinBlokOd/Do (block window), m_bDruheHodiny (prefer second hours),
// m_bKoncitNaraz (end together), m_nManualnyBlok (manual block mode).
// Interpretations:
//   block window (§3.7): if mask !== 0, require the class to have at
//     least one teaching slot inside the window per day — small penalty
//     per day without a block in window.
//   second hours (§3.6): when true, penalise class periods at p===0
//     (period 1) — prefer starting at period 2+.
//   end together (§3.6): when true, count distinct last-period values
//     per day across classes — penalty grows with variance.
//   manual block (§3.4): mode 2 = strict — escalate block-window penalty;
//     mode 1 = preferred; mode 0 = off.
function classBlockPreferencePenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.blockPref) return 0;
  const block  = model.classBlockMask;
  const druhe  = model.classDruheHodiny;
  const koncit = model.classKoncitNaraz;
  const manual = model.classManualnyBlok;
  const lunchM = model.classLunchMask;
  if (!block && !druhe && !koncit && !manual && !lunchM) return 0;
  let penalty = 0;
  const days = model.days;
  const ppd  = model.periodsPerDay;

  // Track per-class-per-day occupancy bitmask
  const lessons = model.lessonCount;
  const occByCD = new Uint32Array((model.classCount || 0) * days);
  for (let i = 0; i < lessons; i++) {
    if (!state.lessonAssigned[i]) continue;
    const slot = state.lessonAssignedSlot[i];
    const d = model.slotDay[slot];
    const p = model.slotPeriod[slot];
    const cStart = model.lessonClassStart[i];
    const cCount = model.lessonClassCount[i];
    for (let k = 0; k < cCount; k++) {
      const c = model.lessonClassFlat[cStart + k];
      occByCD[c * days + d] |= (1 << p) >>> 0;
      if (druhe && druhe[c] && p === 0) penalty += 1;
    }
  }

  if (block || manual) {
    for (let c = 0; c < model.classCount; c++) {
      const w = block ? block[c] : 0;
      if (!w) continue;
      const escalate = manual && manual[c] === 2 ? 4 : (manual && manual[c] === 1 ? 2 : 1);
      for (let d = 0; d < days; d++) {
        if ((occByCD[c * days + d] & w) === 0) penalty += escalate;
      }
    }
  }
  // Education block (manual mode >= 1): the class day must be a gapless
  // block — internal empty periods are penalised at the mode escalation.
  // Manual mode 0 = discontinuous allowed (generic class-gap scoring only).
  if (manual) {
    for (let c = 0; c < model.classCount; c++) {
      if (!manual[c]) continue;
      const esc = manual[c] === 2 ? 4 : 2;
      for (let d = 0; d < days; d++) {
        const m = occByCD[c * days + d];
        if (!m) continue;
        let first = -1, last = -1, n = 0;
        for (let p = 0; p < ppd; p++) {
          if (m & ((1 << p) >>> 0)) { if (first < 0) first = p; last = p; n++; }
        }
        if (first < 0) continue;
        const gaps = (last - first + 1) - n;
        if (gaps > 0) penalty += gaps * esc;
      }
    }
  }
  // Stranded lesson after lunch: exactly one occupied period after the
  // lunch window, separated from it by at least one empty period.
  if (lunchM) {
    for (let c = 0; c < model.classCount; c++) {
      const lm = lunchM[c];
      if (!lm) continue;
      let lunchEnd = -1;
      for (let p = ppd - 1; p >= 0; p--) if (lm & ((1 << p) >>> 0)) { lunchEnd = p; break; }
      if (lunchEnd < 0) continue;
      for (let d = 0; d < days; d++) {
        const m = occByCD[c * days + d];
        if (!m) continue;
        const post = [];
        for (let p = lunchEnd + 1; p < ppd; p++) if (m & ((1 << p) >>> 0)) post.push(p);
        if (post.length === 1 && post[0] - lunchEnd > 1) penalty += 2;
      }
    }
  }
  if (koncit) {
    for (let c = 0; c < model.classCount; c++) {
      if (!koncit[c]) continue;
      const lasts = new Set();
      for (let d = 0; d < days; d++) {
        const m = occByCD[c * days + d];
        if (!m) continue;
        let last = -1;
        for (let p = ppd - 1; p >= 0; p--) {
          if ((m & ((1 << p) >>> 0)) !== 0) { last = p; break; }
        }
        if (last >= 0) lasts.add(last);
      }
      if (lasts.size > 1) penalty += (lasts.size - 1) * 2;
    }
  }
  return penalty;
}

// Audit §3.8 — lunch_periodfrom/to. Soft-penalise placements that fall
// inside the class's lunch window so the schedule prefers leaving those
// periods free for lunch. Reuses the class-gap soft weight (w[1]).
function classLunchWindowPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.lunch) return 0;
  const lunch = model.classLunchMask;
  if (!lunch) return 0;
  const canOverLunch = model.subjectCanBeOverLunch;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    if (canOverLunch && canOverLunch[model.lessonSubject[i]]) continue;
    // Audit #13 span-aware: lab-tail can sit in the lunch window even when
    // the head is outside.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const p = model.slotPeriod[slot];
      const bit = (1 << p) >>> 0;
      const cStart = model.lessonClassStart[i];
      const cCount = model.lessonClassCount[i];
      for (let k = 0; k < cCount; k++) {
        const c = model.lessonClassFlat[cStart + k];
        if ((lunch[c] & bit) !== 0) penalty += 1;
      }
    }
  }
  return penalty;
}

// Audit §3.5 — m_nMaxVyucOd / m_nMaxVyucDo (max teaching window). Soft-
// penalise placements OUTSIDE the configured window so the schedule
// concentrates teaching in the allowed range. Classes without a window
// set (mask === 0) are skipped — no restriction.
function classTeachingWindowPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.teachingWindow) return 0;
  const teach = model.classTeachingMask;
  if (!teach) return 0;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    // Audit #13 span-aware: lab-tail can fall outside the teaching window even
    // when the head is inside.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const p = model.slotPeriod[slot];
      const bit = (1 << p) >>> 0;
      const cStart = model.lessonClassStart[i];
      const cCount = model.lessonClassCount[i];
      for (let k = 0; k < cCount; k++) {
        const c = model.lessonClassFlat[cStart + k];
        const mask = teach[c];
        if (mask !== 0 && (mask & bit) === 0) penalty += 1;
      }
    }
  }
  return penalty;
}

// Top 30 #5 — classTeacherPos. For each (class, slot) where the mask is
// set, the class's homeroom teacher should be the one teaching. Anyone
// else gets a soft penalty.
function classTeacherPosPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.teacherPos) return 0;
  const mask = model.classTeacherPosMask;
  const hr   = model.classHomeroomTeacher;
  if (!mask || !hr) return 0;
  const days = model.days;
  const ppd  = model.periodsPerDay;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    // Audit #13 span-aware: include tail — homeroom-presence mask should apply
    // to the span, not just the period the card was started on.
    for (const slot of _slotsOfLesson(model, state, i)) {
      const d = model.slotDay[slot];
      const p = model.slotPeriod[slot];
      const cStart = model.lessonClassStart[i];
      const cCount = model.lessonClassCount[i];
      for (let k = 0; k < cCount; k++) {
        const c = model.lessonClassFlat[cStart + k];
        if (mask[(c * days + d) * ppd + p] !== 1) continue;
        if (model.lessonParallelHrExempt?.[i]?.has(c)) continue;
        const homeroom = hr[c];
        if (homeroom < 0) continue;
        // Does the placement include the homeroom teacher?
        let hasHomeroom = false;
        const tStart = model.lessonTeacherStart[i];
        const tCount = model.lessonTeacherCount[i];
        for (let j = 0; j < tCount; j++) {
          if (model.lessonTeacherFlat[tStart + j] === homeroom) { hasHomeroom = true; break; }
        }
        if (!hasHomeroom) penalty++;
      }
    }
  }
  return penalty;
}

// Conditional slots remain valid. Count each affected entity for every period
// of the card, including the room actually chosen and all joined classes.
export function lessonConditionalPeriods(model, lessonIdx, roomIdx, day, period, span) {
  const days = model.days;
  const subject = model.lessonSubject[lessonIdx];
  let penalty = conditionalPeriods(model.subjectTimeOff.conditional[subject * days + day], period, span);
  const tStart = model.lessonTeacherStart[lessonIdx];
  const tEnd = tStart + model.lessonTeacherCount[lessonIdx];
  for (let k = tStart; k < tEnd; k++) {
    const teacher = model.lessonTeacherFlat[k];
    penalty += conditionalPeriods(model.teacherConditionalMask[teacher * days + day], period, span);
  }
  const cStart = model.lessonClassStart[lessonIdx];
  const cEnd = cStart + model.lessonClassCount[lessonIdx];
  for (let k = cStart; k < cEnd; k++) {
    const cls = model.lessonClassFlat[k];
    penalty += conditionalPeriods(model.classTimeOff.conditional[cls * days + day], period, span);
  }
  if (roomIdx >= 0) {
    penalty += conditionalPeriods(model.roomTimeOff.conditional[roomIdx * days + day], period, span);
  }
  return penalty;
}

function conditionalPlacementPenalty(model, state) {
  if (model.scorerFlags && !model.scorerFlags.conditional) return 0;
  let penalty = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const slot = state.lessonAssignedSlot[i];
    penalty += lessonConditionalPeriods(model, i, state.lessonAssignedRoom[i],
      model.slotDay[slot], model.slotPeriod[slot], model.lessonSpan[i]);
  }
  return penalty;
}

// The sibling-subject deficit (CSIntegerCDNeededCards-style) and the
// consecutive-heavy-days (CKritResty-style) scorers are maintained
// incrementally — see totalSiblingDeficit updates in applySingle/
// removeSingle and refreshTeacherHeavy(). softScore reads the totals.

function softRelationPenalty(model, state) {
  const rels = model.softRels;
  if (!rels || !rels.length) return 0;
  const slotDay = model.slotDay;
  const slotPeriod = model.slotPeriod;
  const halfPoint = Math.floor(model.periodsPerDay / 2);
  const assigned = state.lessonAssigned;
  const slot = state.lessonAssignedSlot;
  let penalty = 0;
  for (let r = 0; r < rels.length; r++) {
    const rel = rels[r];
    if (rel.typ === "n_17") {
      const idx = rel.flatIndices;
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        if (!assigned[i]) continue;
        if (slotPeriod[slot[i]] < halfPoint) penalty += 1;
      }
      continue;
    }
    // n_4 / n_11 / n_14 operate per source lesson (one group per source).
    // Days and periods are tracked as bitmasks (days <= 7, periods <= 30
    // always fit a uint32) — Set allocation here was hot in softScore.
    const groups = rel.groups;
    for (let g = 0; g < groups.length; g++) {
      const indices = groups[g];
      let cardsPlaced = 0;
      let dayMask = 0;
      let periodMask = 0;
      for (let k = 0; k < indices.length; k++) {
        const i = indices[k];
        if (!assigned[i]) continue;
        const sl = slot[i];
        dayMask |= (1 << slotDay[sl]);
        periodMask |= (1 << slotPeriod[sl]);
        cardsPlaced++;
      }
      if (cardsPlaced === 0) continue;
      const daysUsed = popcount32(dayMask >>> 0);
      if (rel.typ === "n_4") {
        const target = Math.max(1, Math.ceil(cardsPlaced / 2));
        if (daysUsed < target) penalty += (target - daysUsed);
      } else if (rel.typ === "n_11") {
        if (cardsPlaced > 1 && daysUsed > 1) penalty += (daysUsed - 1);
      } else if (rel.typ === "n_14") {
        const periodsUsed = popcount32(periodMask >>> 0);
        if (periodsUsed > 1) penalty += (periodsUsed - 1);
      } else if (rel.typ === "n_3") {
        // Alternate days: penalize same-day placements within a source lesson
        if (cardsPlaced > 1 && daysUsed < cardsPlaced) {
          penalty += (cardsPlaced - daysUsed);
        }
      } else if (rel.typ === "n_15") {
        // Even spacing: penalize adjacent-day placements (two set bits one
        // apart in the day mask).
        const adj = dayMask & (dayMask >> 1);
        penalty += popcount32(adj >>> 0);
      }
    }
  }
  return penalty;
}


// ─── Advanced (a_*) relation scoring ──────────────────────────────────────
// Everything here works on the shape of a (class, day): which periods the
// watched lessons occupy, where the holes are, and how A/B cards sit relative
// to each other. All penalties are per unit of excess, so the search can rank
// two imperfect timetables against each other.

/** Internal gap runs of a period bitmask (zeros between the first and last set bit). */
function internalGapRuns(mask, ppd) {
  if (!mask) return [];
  const first = 31 - Math.clz32(mask & -mask);
  const last = 31 - Math.clz32(mask);
  const runs = [];
  let run = 0;
  for (let p = first; p <= last; p++) {
    if (mask & (1 << p)) {
      if (run) { runs.push(run); run = 0; }
    } else run++;
  }
  return runs;
}

/** Internal gaps plus the empty periods before the first and after the last card. */
function gapLengths(mask, ppd, countStart, countEnd) {
  if (!mask) return { internal: [], lead: 0, trail: 0 };
  const first = 31 - Math.clz32(mask & -mask);
  const last = 31 - Math.clz32(mask);
  return {
    internal: internalGapRuns(mask, ppd),
    lead: countStart ? first : 0,
    trail: countEnd ? Math.max(0, ppd - 1 - last) : 0,
  };
}

/** Longest consecutive run of set bits. */
function longestRun(mask, ppd) {
  let best = 0, run = 0;
  for (let p = 0; p < ppd; p++) {
    if (mask & (1 << p)) { run++; if (run > best) best = run; } else run = 0;
  }
  return best;
}

function advancedRelationPenalty(model, state) {
  const rels = model.advRels;
  if (!rels || !rels.length) return 0;
  let total = 0;
  for (let r = 0; r < rels.length; r++) {
    total += advancedRelationPenaltyForRel(model, state, r) * (rels[r].impWeight ?? 1);
  }
  return total;
}

function advancedRelationPenaltyForRel(model, state, onlyIdx) {
  const rels = model.advRels;
  if (!rels || !rels.length) return 0;
  const ppd = model.periodsPerDay, days = model.days;
  let penalty = 0;
  for (let r = 0; r < rels.length; r++) {
    if (r !== onlyIdx) continue;
    const rel = rels[r];
    const typ = rel.typ, p1 = rel.p1;
    // bucket|day -> { all, A, B } period masks for the watched lessons,
    // gated per side by the relation's 2D time maps (aSc meta controls).
    // Default applyto ("classes") reproduces the historical c*days+d keys.
    const masks = new Map();
    const week = new Map();
    const weekOf = (bk) => {
      let w = week.get(bk);
      if (!w) week.set(bk, w = { dayMask: 0, dayMaskA: 0, dayMaskB: 0,
        minA: Infinity, maxA: -Infinity, minB: Infinity, maxB: -Infinity });
      return w;
    };
    const bucketCache = new Map();
    const bucketsFor = (i) => {
      if (bucketCache.has(i)) return bucketCache.get(i);
      let out;
      if (rel.applyto === "classrooms") {
        const r = state.lessonAssignedRoom ? state.lessonAssignedRoom[i] : -1;
        out = r >= 0 ? [{ key: `r:${model.roomIds[r]}`, label: model.roomIds[r] }] : [];
      } else {
        out = (rel.bucketKeysByLesson && rel.bucketKeysByLesson.get(i)) || [];
      }
      bucketCache.set(i, out);
      return out;
    };
    const wantSubjects = typ === "a_54";
    const subjAt = (typ === "a_56") ? new Map() : null;
    const spanAt = (typ === "a_55") ? new Map() : null;
    const touch = (key, bucket, day, label) => {
      let e = masks.get(key);
      if (!e) masks.set(key, e = { bucket, day, label, all: 0, A: 0, B: 0, subj: wantSubjects ? new Set() : null, lessons: new Set() });
      return e;
    };
    for (let k = 0; k < rel.lessonIdxs.length; k++) {
      const i = rel.lessonIdxs[k];
      if (!state.lessonAssigned[i]) continue;
      const flag = rel.flags[k];
      const buckets = bucketsFor(i);
      if (!buckets.length) continue;
      for (const slot of _slotsOfLesson(model, state, i)) {
        const d = model.slotDay[slot];
        const bit = (1 << model.slotPeriod[slot]) >>> 0;
        const hitA = flag & 1 && (rel.timeMapA ? (rel.timeMapA[d] & bit) !== 0 : true);
        const hitB = flag & 2 && (rel.timeMapB ? (rel.timeMapB[d] & bit) !== 0 : true);
        if (!hitA && !hitB) continue;
        for (const bkt of buckets) {
          const key = `${bkt.key}|${d}`;
          const e = touch(key, bkt.key, d, bkt.label);
          e.all |= bit;
          e.lessons.add(i);
          if (hitA) e.A |= bit;
          if (hitB) e.B |= bit;
          if (e.subj) e.subj.add(model.lessonSubject[i]);
          if (spanAt) {
            let row = spanAt.get(key);
            if (!row) spanAt.set(key, row = new Map());
            row.set(model.slotPeriod[slot],
              model.lessonSpan ? (model.lessonSpan[i] | 0) || 1 : 1);
          }
          if (subjAt) {
            let row = subjAt.get(key);
            if (!row) subjAt.set(key, row = new Map());
            row.set(model.slotPeriod[slot], model.lessonSubject[i]);
          }
          if (typ === "a_11" || typ === "a_20" || typ === "a_23" ||
              typ === "a_40" || typ === "a_41" || typ === "a_42" || typ === "a_77") {
            const w = weekOf(bkt.key);
            const slotIdx = d * ppd + model.slotPeriod[slot];
            w.dayMask |= (1 << d);
            if (hitA) {
              w.dayMaskA |= (1 << d);
              if (slotIdx < w.minA) w.minA = slotIdx;
              if (slotIdx > w.maxA) w.maxA = slotIdx;
            }
            if (hitB) {
              w.dayMaskB |= (1 << d);
              if (slotIdx < w.minB) w.minB = slotIdx;
              if (slotIdx > w.maxB) w.maxB = slotIdx;
            }
          }
        }
      }
    }
    const maskList = [...masks.values()];
    if (!masks.size && typ !== "a_72") continue;

    if (typ === "a_69" || typ === "a_70" || typ === "a_67" || typ === "a_68") {
      // aSc gap variants that also count the empty periods at the START (resp.
      // END) of a day as gaps — "he comes late / leaves early" counting.
      const byDay = typ === "a_69" || typ === "a_70";
      const countStart = typ === "a_69" || typ === "a_67";
      const countEnd = typ === "a_70" || typ === "a_68";
      const weekGaps = new Map();
      for (const [key, e] of masks) {
        if (!e.all) continue;
        const g = gapLengths(e.all, ppd, countStart, countEnd);
        const total = g.internal.reduce((a, b) => a + b, 0) + g.lead + g.trail;
        if (byDay) {
          if (total > p1) penalty += total - p1;
        } else {
          const c = e.bucket;
          weekGaps.set(c, (weekGaps.get(c) || 0) + total);
        }
      }
      if (!byDay) for (const [, total] of weekGaps) if (total > p1) penalty += total - p1;
      continue;
    }

    if (typ === "a_18" || typ === "a_19") {
      // aSc "periods+gaps in a day" = the SPAN from the first to the last card.
      // a_18 exempts empty days; a_19 has nothing to judge on them either.
      for (const [, e] of masks) {
        if (!e.all) continue;
        const first = 31 - Math.clz32(e.all & -e.all);
        const last = 31 - Math.clz32(e.all);
        const span = last - first + 1;
        if (typ === "a_18" && span < p1) penalty += p1 - span;
        if (typ === "a_19" && span > p1) penalty += span - p1;
      }
      continue;
    }

    if (typ === "a_17") {
      // Distinct period numbers the watched lessons use across the week.
      const perClass = new Map();
      for (const [key, e] of masks) {
        if (!e.all) continue;
        const c = e.bucket;
        perClass.set(c, (perClass.get(c) || 0) | e.all);
      }
      for (const [, periodMask] of perClass) {
        const used = popcount32(periodMask >>> 0);
        if (used > p1) penalty += used - p1;
      }
      continue;
    }

    if (typ === "a_21") {
      // "Can not be on the same period": A and B may not share a period index
      // on the same day.
      for (const [, e] of masks) {
        if (e.A && e.B && (e.A & e.B)) penalty += 1;
      }
      continue;
    }

    if (typ === "a_4" || typ === "a_5" || typ === "a_6" || typ === "a_26" || typ === "a_27" || typ === "a_28") {
      // Week totals are per class, so each class gets its own a_5 budget.
      const weekGaps = new Map();
      for (const [key, e] of masks) {
        if (!e.all) continue;
        const runs = internalGapRuns(e.all, ppd);
        const total = runs.reduce((a, b) => a + b, 0);
        if (typ === "a_4") {
          if (total > p1) penalty += total - p1;
        } else if (typ === "a_5" || typ === "a_28") {
          // a_28 (Israel variant) counts the same internal gaps; its weekly
          // budget is applied per bucket below, like a_5.
          const c = e.bucket;
          weekGaps.set(c, (weekGaps.get(c) || 0) + total);
        } else if (typ === "a_6") {
          const run = longestRun(e.all, ppd);
          if (run > p1) penalty += run - p1;
        } else if (typ === "a_26") {
          // "If a gap exists it has to be at least N long."
          for (const len of runs) if (len < p1) penalty += p1 - len;
        } else if (typ === "a_27") {
          for (const len of runs) if (len > p1) penalty += len - p1;
        }
      }
      if (typ === "a_5" || typ === "a_28") for (const [, total] of weekGaps) if (total > p1) penalty += total - p1;
      continue;
    }

    if (typ === "a_50" || typ === "a_51") {
      // Periods the watched lessons spend in the SELECTED classrooms.
      // aSc pairs this with an emergency/optimal room classification, which
      // Chronexa does not model yet — here the relation's classroomids are the
      // room set, so the same rule reads "these lessons must spend between N
      // and M periods a week in these rooms".
      const roomSet = new Set((rel.classrooms || []).filter(Boolean));
      if (!roomSet.size) continue;
      const roomIdxSet = new Set();
      for (const rid of roomSet) {
        const i = (model.roomIds || []).indexOf(rid);
        if (i >= 0) roomIdxSet.add(i);
      }
      if (!roomIdxSet.size) continue;
      const perBucket = new Map();
      const expected50 = new Set();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        for (const bkt of bucketsFor(i)) expected50.add(bkt.key);
        if (!state.lessonAssigned[i]) continue;
        const room = state.lessonAssignedRoom ? state.lessonAssignedRoom[i] : -1;
        if (!roomIdxSet.has(room)) continue;
        // _slotsOfLesson is a generator: count, never read .length.
        let periods = 0;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot], bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          periods++;
        }
        if (!periods) continue;
        for (const bkt of bucketsFor(i)) perBucket.set(bkt.key, (perBucket.get(bkt.key) || 0) + periods);
      }
      if (typ === "a_50") {
        for (const [, periods] of perBucket) if (periods > p1) penalty += periods - p1;
      } else {
        const buckets51 = expected50.size ? expected50 : new Set(perBucket.keys());
        for (const bk of buckets51) {
          const periods = perBucket.get(bk) || 0;
          if (periods < p1) penalty += p1 - periods;
        }
      }
      continue;
    }

    if (typ === "a_24" || typ === "a_25" || typ === "a_58" || typ === "a_79" ||
        typ === "a_39" || typ === "a_43") {
      // Room / building shape. a_24/a_58 count per DAY, a_25 per WEEK, and
      // a_39/a_43 count simultaneous users of one period.
      const dayRooms = new Map();   // bucket|day -> Set(roomIdx)
      const dayBuildings = new Map();
      const weekRooms = new Map();  // bucket -> Set(roomIdx)
      const weekBuildings = new Map();
      const slotCount = new Map();  // bucket|slot -> count/Set
      const hitSlot = (slot) => {
        if (!rel.timeMapA) return true;
        const d = model.slotDay[slot], bit = (1 << model.slotPeriod[slot]) >>> 0;
        return (rel.timeMapA[d] & bit) !== 0;
      };
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const room = state.lessonAssignedRoom ? state.lessonAssignedRoom[i] : -1;
        const slotsOf = [..._slotsOfLesson(model, state, i)].filter(hitSlot);
        if (typ === "a_39" || typ === "a_43") {
          if (typ === "a_39" && room < 0) continue;
          for (const slot of slotsOf) {
            for (const bkt of bucketsFor(i)) {
              const key = `${bkt.key}|${slot}`;
              if (typ === "a_39") {
                let set = slotCount.get(key);
                if (!set || typeof set === "number") slotCount.set(key, set = new Set());
                set.add(room);
              } else {
                const c = model.lessonTeacherCount[i];
                const prev = typeof slotCount.get(key) === "number" ? slotCount.get(key) : 0;
                slotCount.set(key, prev + c);
              }
            }
          }
          continue;
        }
        if (room < 0) continue;
        for (const slot of slotsOf) {
          const d = model.slotDay[slot];
          for (const bkt of bucketsFor(i)) {
            if (typ === "a_24" || typ === "a_25") {
              const dk = `${bkt.key}|${d}`;
              let set = dayRooms.get(dk);
              if (!set) dayRooms.set(dk, set = new Set());
              set.add(room);
              let wset = weekRooms.get(bkt.key);
              if (!wset) weekRooms.set(bkt.key, wset = new Set());
              wset.add(room);
            } else {
              const b = model.classroomBuilding ? model.classroomBuilding[room] : -1;
              if (b < 0) continue;
              const dk = `${bkt.key}|${d}`;
              let set = dayBuildings.get(dk);
              if (!set) dayBuildings.set(dk, set = new Set());
              set.add(b);
              let wset = weekBuildings.get(bkt.key);
              if (!wset) weekBuildings.set(bkt.key, wset = new Set());
              wset.add(b);
            }
          }
        }
      }
      if (typ === "a_24") {
        for (const [, set] of dayRooms) if (set.size > p1) penalty += set.size - p1;
      } else if (typ === "a_25") {
        for (const [, set] of weekRooms) if (set.size > p1) penalty += set.size - p1;
      } else if (typ === "a_58") {
        for (const [, set] of dayBuildings) if (set.size > p1) penalty += set.size - p1;
      } else if (typ === "a_79") {
        for (const [, set] of weekBuildings) if (set.size > p1) penalty += set.size - p1;
      } else {
        for (const [, v] of slotCount) {
          const n = typeof v === "number" ? v : v.size;
          if (n > p1) penalty += n - p1;
        }
      }
      continue;
    }

    if (typ === "a_80") {
      // "Max different rooms per all weeks/terms": distinct classrooms
      // used per bucket across ALL weeks/terms combined (the multi-week
      // analogue of a_25, which counts one week).
      const roomsByBucket = new Map();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const room = state.lessonAssignedRoom ? state.lessonAssignedRoom[i] : -1;
        if (room < 0) continue;
        for (const bkt of bucketsFor(i)) {
          let set = roomsByBucket.get(bkt.key);
          if (!set) roomsByBucket.set(bkt.key, set = new Set());
          set.add(room);
        }
      }
      for (const [, set] of roomsByBucket) if (set.size > p1) penalty += set.size - p1;
      continue;
    }

    if (typ === "a_7") {
      // "Max days with lesson on the same period": the same period may be
      // used on at most `param1` days of the (single) week.
      const perClass = new Map(); // class -> Map(period -> dayMask)
      for (const [key, e] of masks) {
        if (!e.all) continue;
        const c = e.bucket;
        const d = e.day;
        let slots = perClass.get(c);
        if (!slots) perClass.set(c, slots = new Map());
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          slots.set(p, (slots.get(p) || 0) | (1 << d));
        }
      }
      for (const [, slots] of perClass) {
        for (const [, dayMask] of slots) {
          const used = popcount32(dayMask >>> 0);
          if (used > p1) penalty += used - p1;
        }
      }
      continue;
    }

    if (typ === "a_8") {
      // "Max days with lesson on the same period (per all weeks)": per
      // (bucket, period), count distinct (week, day) pairs across ALL
      // weeks the lesson runs in — the multi-week extension of a_7.
      const byBucketPeriod = new Map();   // bucket|period -> Set(week*days+day)
      const wkCount8 = model.weekCount || 1;
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const wm = model.lessonWeekMask ? model.lessonWeekMask[i] : 1;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot], p = model.slotPeriod[slot];
          const bit = (1 << p) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            const key = `${bkt.key}|${p}`;
            let set = byBucketPeriod.get(key);
            if (!set) byBucketPeriod.set(key, set = new Set());
            for (let w = 0; w < wkCount8; w++) if ((wm >>> w) & 1) set.add(w * days + d);
          }
        }
      }
      for (const [, set] of byBucketPeriod) if (set.size > p1) penalty += set.size - p1;
      continue;
    }

    if (typ === "a_30") {
      // "A lessons can be only on positions of B lessons (A<B)": an A card must
      // sit in a period B also uses that day, and before that B.
      for (const [, e] of masks) {
        if (!e.A) continue;
        // A may only run on a day B also runs...
        if (!e.B) { penalty += popcount32(e.A >>> 0); continue; }
        // ...and each A card needs a B card after it that day.
        for (let p = 0; p < ppd; p++) {
          if (!(e.A & (1 << p))) continue;
          const laterB = e.B & ~((1 << (p + 1)) - 1);
          if (!laterB) penalty += 1;
        }
      }
      continue;
    }

    if (typ === "a_34") {
      // "A must be before or after B in a day": no interleaving. Either every A
      // period is before every B period, or every B before every A.
      for (const [, e] of masks) {
        if (!e.A || !e.B) continue;
        const firstA = 31 - Math.clz32(e.A & -e.A);
        const lastA = 31 - Math.clz32(e.A);
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastB = 31 - Math.clz32(e.B);
        const aFullyBefore = lastA < firstB;
        const bFullyBefore = lastB < firstA;
        if (!aFullyBefore && !bFullyBefore) penalty += 1;
      }
      continue;
    }

    // Frequency family — counting only, on the same per (class, day) masks.
    if (typ === "a_0" || typ === "a_9" || typ === "a_3" ||
        typ === "a_10" || typ === "a_12" || typ === "a_13") {
      const perClass = new Map(); // c -> { dayMask, periods }
      for (const [key, e] of masks) {
        if (!e.all) continue;
        const c = e.bucket;
        let acc = perClass.get(c);
        if (!acc) perClass.set(c, acc = { dayMask: 0, periods: 0 });
        acc.dayMask |= (1 << e.day);
        acc.periods += popcount32(e.all >>> 0);
        if (typ === "a_3" || typ === "a_10") {
          const n = popcount32(e.all >>> 0);
          if (typ === "a_3" && n < p1) penalty += p1 - n;      // empty days exempt
          if (typ === "a_10" && n > p1) penalty += n - p1;
        }
      }
      if (typ === "a_0" || typ === "a_9" || typ === "a_12" || typ === "a_13") {
        for (const [, acc] of perClass) {
          const usedDays = popcount32(acc.dayMask >>> 0);
          if (typ === "a_0" && usedDays > p1) penalty += usedDays - p1;
          if (typ === "a_9" && usedDays < p1) penalty += p1 - usedDays;
          if (typ === "a_12" && acc.periods < p1) penalty += p1 - acc.periods;
          if (typ === "a_13" && acc.periods > p1) penalty += acc.periods - p1;
        }
      }
      continue;
    }

    if (typ === "a_74" || typ === "a_78") {
      // Multi-week day counts. a_74 caps total distinct (week, day) pairs
      // across ALL weeks; a_78 caps distinct weekday names (Mon..Fri = 5
      // max) used across all weeks, so part-time staff keep consistent
      // weekdays even in a 2-week cycle. Both walk placements with each
      // lesson's week mask (a_73 pattern), per class.
      const distinctByBucket = new Map();
      const wkCount74 = model.weekCount || 1;
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const wm = model.lessonWeekMask ? model.lessonWeekMask[i] : 1;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot];
          const bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            let set = distinctByBucket.get(bkt.key);
            if (!set) distinctByBucket.set(bkt.key, set = new Set());
            for (let w = 0; w < wkCount74; w++) {
              if (!((wm >>> w) & 1)) continue;
              set.add(typ === "a_74" ? w * days + d : d);
            }
          }
        }
      }
      for (const [, set] of distinctByBucket) if (set.size > p1) penalty += set.size - p1;
      continue;
    }

    if (typ === "a_14") {
      // A and B must sit on the same positions; `param1` days a week may differ.
      let bad = 0;
      for (const [, e] of masks) {
        if (!e.A && !e.B) continue;
        if (e.A !== e.B) bad += 1;
      }
      if (bad > p1) penalty += bad - p1;
      continue;
    }

    if (typ === "a_55") {
      // Max 3 consecutive periods — or 4 when the run is two doubles.
      if (!spanAt) continue;
      for (const [key, row] of spanAt) {
        const mask = 0;
        void mask;
        const ps = [...row.keys()].sort((a, b) => a - b);
        let run = 0, start = 0;
        const flush = (endIdx) => {
          if (run > 3) {
            const fourAsTwoDoubles = run === 4
              && row.get(start) === 2 && row.get(start + 2) === 2
              && row.get(start) !== undefined;
            if (!fourAsTwoDoubles) penalty += run - 3;
          }
          void endIdx;
        };
        for (let i = 0; i < ps.length; i++) {
          if (i === 0 || ps[i] !== ps[i - 1] + 1) {
            flush(i);
            run = 1;
            start = ps[i];
          } else {
            run += 1;
          }
        }
        flush(ps.length);
        void key;
      }
      continue;
    }

    if (typ === "a_59") {
      // Periods where EVERY scoped class has a watched lesson.
      const perSlot = new Map();     // day*ppd+period -> Set(class)
      for (const [key, e] of masks) {
        if (!e.all) continue;
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          const c = e.bucket, d = e.day;
          const slotKey = d * ppd + p;
          let set = perSlot.get(slotKey);
          if (!set) perSlot.set(slotKey, set = new Set());
          set.add(c);
        }
      }
      const scoped = new Set();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        for (const bkt of bucketsFor(rel.lessonIdxs[k])) scoped.add(bkt.key);
      }
      let together = 0;
      for (const [, set] of perSlot) if (set.size >= scoped.size) together += 1;
      if (scoped.size && together < p1) penalty += (p1 - together) * 3;
      continue;
    }

    if (typ === "a_75") {
      // Minimum distance between two lessons of the set in one day.
      for (const [, e] of masks) {
        if (!e.all) continue;
        let prev = -1;
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          if (prev >= 0 && p - prev < p1) penalty += 1;
          prev = p;
        }
      }
      continue;
    }

    if (typ === "a_77") {
      // Minimum FREE days between two used days (the weekend is not a gap).
      for (const [, w] of week) {
        const used = [];
        for (let d = 0; d < days; d++) if ((w.dayMask >> d) & 1) used.push(d);
        for (let i = 1; i < used.length; i++) {
          const free = used[i] - used[i - 1] - 1;
          if (free < p1) penalty += p1 - free;
        }
      }
      continue;
    }

    if (typ === "a_84") {
      // Max consecutive periods (extended): on days carrying at least
      // `param2` periods the longest consecutive run per bucket may not
      // exceed `param1`; lighter days are exempt. Default bucket is the
      // teacher (fatigue rule); masks already carry teacher buckets.
      for (const e of maskList) {
        if (!e.all) continue;
        const n = popcount32(e.all >>> 0);
        if (rel.p2 != null && n < rel.p2) continue;
        const run = longestRun(e.all, ppd);
        if (run > p1) penalty += run - p1;
      }
      continue;
    }

    if (typ === "a_29" || typ === "a_31" || typ === "a_38") {
      // Counted twins of conditions we already have, with the exemption removed
      // (a_29) or the scope widened to every week/term (a_31, a_38).
      const perClass = new Map();   // class -> { periods, days:Set }
      for (const [key, e] of masks) {
        if (!e.all) continue;
        const c = e.bucket;
        let acc = perClass.get(c);
        if (!acc) perClass.set(c, acc = { periods: 0, dayMask: 0 });
        acc.periods += popcount32(e.all >>> 0);
        acc.dayMask |= 1 << e.day;
      }
      if (typ === "a_29") {
        // Every day counts, including the empty ones — the unexempted twin of
        // a_3: each day is charged whatever it is short of `param1`.
        const perDayCount = new Map();      // class*days+day -> periods
        for (const [key, e] of masks) {
          if (!e.all) continue;
          perDayCount.set(key, (perDayCount.get(key) || 0) + popcount32(e.all >>> 0));
        }
        for (const c of perClass.keys()) {
          for (let d = 0; d < days; d++) {
            const n = perDayCount.get(`${c}|${d}`) || 0;
            if (n < p1) penalty += p1 - n;
          }
        }
      } else {
        for (const [, acc] of perClass) {
          if (typ === "a_31" && acc.periods > p1) penalty += acc.periods - p1;
          if (typ === "a_38" && acc.periods < p1) penalty += p1 - acc.periods;
        }
      }
      continue;
    }

    if (typ === "a_15" || typ === "a_16") {
      // a_15 "Max cards on one period": no (bucket, day, period) slot may
      // carry more than param1 watched cards. a_16 "Min cards on one
      // period": per bucket, at least param1 watched cards must share
      // some one period (relation-wide twin of a_36, kept per aSc numbering).
      const perSlot = new Map();    // bucket|slot -> cards
      const topByBucket = new Map();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot], bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            const key = `${bkt.key}|${slot}`;
            const n = (perSlot.get(key) || 0) + 1;
            perSlot.set(key, n);
            if (n > (topByBucket.get(bkt.key) || 0)) topByBucket.set(bkt.key, n);
          }
        }
      }
      if (typ === "a_15") {
        for (const [, n] of perSlot) if (n > p1) penalty += n - p1;
      } else if (perSlot.size) {
        const expected16 = new Set();
        for (let k = 0; k < rel.lessonIdxs.length; k++) {
          for (const bkt of bucketsFor(rel.lessonIdxs[k])) expected16.add(bkt.key);
        }
        for (const bk of expected16) {
          const top = topByBucket.get(bk) || 0;
          if (top < p1) penalty += (p1 - top) * 3;
        }
      }
      continue;
    }

    if (typ === "a_32" || typ === "a_33") {
      // a_32 "Card can not start on selected positions" / a_33 "...can not
      // end on selected positions": checked time-map cells (or listed
      // periods) are banned; param1 counts exceptions before penalty.
      const bannedMasks = rel.bannedDayMasks;
      if (bannedMasks) {
        let violations = 0;
        for (let k = 0; k < rel.lessonIdxs.length; k++) {
          const i = rel.lessonIdxs[k];
          if (!state.lessonAssigned[i]) continue;
          const span = model.lessonSpan ? (model.lessonSpan[i] | 0) || 1 : 1;
          let startP = Infinity, endP = -Infinity, day0 = 0;
          for (const slot of _slotsOfLesson(model, state, i)) {
            const p = model.slotPeriod[slot];
            if (p < startP) { startP = p; day0 = model.slotDay[slot]; }
            if (p > endP) endP = p;
          }
          if (!Number.isFinite(startP)) continue;
          const probePos = typ === "a_32" ? startP : endP;
          if (bannedMasks[day0] & (1 << probePos)) violations++;
        }
        if (violations > p1) penalty += violations - p1;
      }
      continue;
    }

    if (typ === "a_36") {
      // At least N CARDS of the watched set must share one period per
      // bucket — the relation-wide twin of the subject minimum. Counting
      // distinct periods per (class, day) would cap at one card per class, so
      // this walks the placements instead of the masks.
      const perSlot = new Map();    // bucket|slot -> cards
      const topByBucket = new Map();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot], bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            const key = `${bkt.key}|${slot}`;
            const n = (perSlot.get(key) || 0) + 1;
            perSlot.set(key, n);
            if (n > (topByBucket.get(bkt.key) || 0)) topByBucket.set(bkt.key, n);
          }
        }
      }
      if (perSlot.size) {
        const expected36 = new Set();
        for (let k = 0; k < rel.lessonIdxs.length; k++) {
          for (const bkt of bucketsFor(rel.lessonIdxs[k])) expected36.add(bkt.key);
        }
        for (const bk of expected36) {
          const top = topByBucket.get(bk) || 0;
          if (top < p1) penalty += (p1 - top) * 3;
        }
      }
      continue;
    }

    if (typ === "a_49") {
      // Every internal gap in A's day must be filled by B.
      for (const [, e] of masks) {
        if (!e.A) continue;
        const first = 31 - Math.clz32(e.A & -e.A);
        const last = 31 - Math.clz32(e.A);
        for (let p = first + 1; p < last; p++) {
          if (e.A & (1 << p)) continue;
          if (!(e.B & (1 << p))) penalty += 1;
        }
      }
      continue;
    }

    if (typ === "a_56") {
      // Longest run of back-to-back periods carrying DIFFERENT subjects.
      if (!subjAt) continue;
      for (const [key, row] of subjAt) {
        if (!row.size) continue;
        const ps = [...row.keys()].sort((a, b) => a - b);
        let run = 1, best = 1, prevP = ps[0], prevS = row.get(ps[0]);
        for (let i = 1; i < ps.length; i++) {
          const p = ps[i], subj = row.get(p);
          if (p === prevP + 1 && subj !== prevS) run += 1;
          else run = 1;
          if (run > best) best = run;
          prevP = p; prevS = subj;
        }
        void key;
        if (best > p1) penalty += best - p1;
      }
      continue;
    }

    if (typ === "a_76") {
      // A and B may not be adjacent in a day, in either order.
      for (const [, e] of masks) {
        if (!e.A || !e.B) continue;
        const adjacent = (e.A << 1) & e.B | (e.B << 1) & e.A;
        penalty += popcount32(adjacent >>> 0);
      }
      continue;
    }

    if (typ === "a_85" || typ === "a_81") {
      // a_85 = building transitions between consecutive periods;
      // a_81 = classroom transitions (a room swap inside one building counts).
      // Changes are counted per bucket per day (default scope: per class).
      const perDay = new Map();     // bucket|day -> Map(period -> room/building)
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const room = state.lessonAssignedRoom ? state.lessonAssignedRoom[i] : -1;
        if (room < 0) continue;
        const b = model.classroomBuilding ? model.classroomBuilding[room] : -1;
        const value = typ === "a_81" ? room : b;
        if (value < 0) continue;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot];
          const bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            const key = `${bkt.key}|${d}`;
            let row = perDay.get(key);
            if (!row) perDay.set(key, row = new Map());
            row.set(model.slotPeriod[slot], value);
          }
        }
      }
      for (const [, row] of perDay) {
        const ps = [...row.keys()].sort((a, b) => a - b);
        let changes = 0;
        for (let i = 1; i < ps.length; i++) {
          if (ps[i] === ps[i - 1] + 1 && row.get(ps[i]) !== row.get(ps[i - 1])) changes += 1;
        }
        if (changes > p1) penalty += changes - p1;
      }
      continue;
    }

    // a_54 — distinct subjects in a day. Needs the subject identity per
    // placement, so it is recorded during the mask build above.
    if (typ === "a_54") {
      for (const [, e] of masks) {
        if (!e.subj || !e.subj.size) continue;
        if (e.subj.size > p1) penalty += e.subj.size - p1;
      }
      continue;
    }

    if (typ === "a_37") {
      // Longest combined A+B run in a day ("max consecutive periods (A&B)").
      for (const [, e] of masks) {
        if (!e.all) continue;
        const run = longestRun(e.all, ppd);
        if (run > p1) penalty += run - p1;
      }
      continue;
    }

    if (typ === "a_11") {
      // "No A on one day AND B on the next day" — the last-period-tonight /
      // first-period-tomorrow pattern GDG asked about. Positions are the whole
      // day here: any A day followed by a B day is the violation.
      for (const [, w] of week) {
        for (let d = 0; d + 1 < days; d++) {
          if ((w.dayMaskA >> d) & 1 && (w.dayMaskB >> (d + 1)) & 1) penalty += 1;
        }
      }
      continue;
    }

    if (typ === "a_23") {
      // Max consecutive days that carry the watched lessons.
      for (const [, w] of week) {
        let best = 0, run = 0;
        for (let d = 0; d < days; d++) {
          if ((w.dayMask >> d) & 1) { run++; if (run > best) best = run; } else run = 0;
        }
        if (best > p1) penalty += best - p1;
      }
      continue;
    }

    if (typ === "a_20") {
      // Max free days between two used days: runs of empty days strictly inside
      // the first and last used day.
      for (const [, w] of week) {
        if (!w.dayMask) continue;
        const first = 31 - Math.clz32(w.dayMask & -w.dayMask);
        const last = 31 - Math.clz32(w.dayMask);
        let run = 0;
        for (let d = first; d <= last; d++) {
          if ((w.dayMask >> d) & 1) { run = 0; continue; }
          run++;
          if (run > p1) penalty += 1;
        }
      }
      continue;
    }

    if (typ === "a_48") {
      // Max free weeks between cards per year (multi-week analogue of a_20).
      const byBucket = new Map();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const wm = model.lessonWeekMask ? model.lessonWeekMask[i] : 1;
        for (const bkt of bucketsFor(i)) {
          byBucket.set(bkt.key, ((byBucket.get(bkt.key) || 0) | wm) >>> 0);
        }
      }
      for (const [, wMask] of byBucket) {
        if (!wMask) continue;
        const first = 31 - Math.clz32(wMask & -wMask);
        const last = 31 - Math.clz32(wMask);
        let run = 0;
        for (let w = first; w <= last; w++) {
          if ((wMask >>> w) & 1) { run = 0; continue; }
          run++;
          if (run > p1) penalty += 1;
        }
      }
      continue;
    }

    if (typ === "a_57") {
      // Max weeks/terms on one period: at any (bucket, day, period), count
      // distinct (week, term) slices occupied by the relation's lessons.
      const byBucketSlot = new Map();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const sm = model.lessonSliceMask ? model.lessonSliceMask[i] : 1;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot], bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            const key = `${bkt.key}|${slot}`;
            byBucketSlot.set(key, ((byBucketSlot.get(key) || 0) | sm) >>> 0);
          }
        }
      }
      for (const [, sm] of byBucketSlot) {
        const cnt = popcount32(sm);
        if (cnt > p1) penalty += cnt - p1;
      }
      continue;
    }

    if (typ === "a_73") {
      // Max free days between cards per all weeks: unroll (week, day) onto a
      // linear timeline t = week * days + day across all active weeks.
      const byBucketDays = new Map();
      const wkCount = model.weekCount || 1;
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const wm = model.lessonWeekMask ? model.lessonWeekMask[i] : 1;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot];
          const bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            let set = byBucketDays.get(bkt.key);
            if (!set) byBucketDays.set(bkt.key, set = new Set());
            for (let w = 0; w < wkCount; w++) {
              if ((wm >>> w) & 1) set.add(w * days + d);
            }
          }
        }
      }
      for (const [, set] of byBucketDays) {
        if (set.size < 2) continue;
        const sorted = Array.from(set).sort((a, b) => a - b);
        for (let idx = 1; idx < sorted.length; idx++) {
          const gap = sorted[idx] - sorted[idx - 1] - 1;
          if (gap > p1) penalty += gap - p1;
        }
      }
      continue;
    }

    if (typ === "a_86") {
      // Min free days between cards per ALL weeks: the multi-week twin of
      // a_77. Occurrences unroll onto t = week*days + day across every week
      // the lesson runs in; each gap between consecutive used days must
      // hold at least param1 empty days.
      const byBucketDays86 = new Map();
      const wkCount86 = model.weekCount || 1;
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const wm = model.lessonWeekMask ? model.lessonWeekMask[i] : 1;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot];
          const bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (const bkt of bucketsFor(i)) {
            let set = byBucketDays86.get(bkt.key);
            if (!set) byBucketDays86.set(bkt.key, set = new Set());
            for (let w = 0; w < wkCount86; w++) {
              if ((wm >>> w) & 1) set.add(w * days + d);
            }
          }
        }
      }
      for (const [, set] of byBucketDays86) {
        if (set.size < 2) continue;
        const sorted = Array.from(set).sort((a, b) => a - b);
        for (let idx = 1; idx < sorted.length; idx++) {
          const free = sorted[idx] - sorted[idx - 1] - 1;
          if (free < p1) penalty += p1 - free;
        }
      }
      continue;
    }

    if (typ === "a_63" || typ === "a_64") {
      // Curriculum pacing locks across parallel classes, per subject:
      // cumulative placed periods per (subject, class) may diverge by at
      // most param1 (default 0). a_63 checks at each week end; a_64 at
      // each day end on the unrolled (week, day) timeline. Matching still
      // follows the relation's side-A filters; time maps gate counted slots.
      const wkCountP = model.weekCount || 1;
      const classesBySubject = new Map(); // subj -> Set(classIdx) (scoped, placed or not)
      const occList = [];                  // {t, subj, c}
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        const subj = model.subjectIds[model.lessonSubject[i]];
        const cs = model.lessonClassStart[i], cc = model.lessonClassCount[i];
        let scoped = classesBySubject.get(subj);
        if (!scoped) classesBySubject.set(subj, scoped = new Set());
        for (let j = 0; j < cc; j++) scoped.add(model.lessonClassFlat[cs + j]);
        if (!state.lessonAssigned[i]) continue;
        const wm = model.lessonWeekMask ? model.lessonWeekMask[i] : 1;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot];
          const bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          for (let w = 0; w < wkCountP; w++) {
            if (!((wm >>> w) & 1)) continue;
            for (let j = 0; j < cc; j++) {
              occList.push({ t: w * days + d, subj, c: model.lessonClassFlat[cs + j] });
            }
          }
        }
      }
      const checkpoints = [];
      if (typ === "a_64") {
        for (let t = 0; t < wkCountP * days; t++) checkpoints.push(t);
      } else {
        for (let w = 0; w < wkCountP; w++) checkpoints.push((w + 1) * days - 1);
      }
      occList.sort((x, y) => x.t - y.t);
      for (const [subj, classSet] of classesBySubject) {
        if (classSet.size < 2) continue;
        const counts = new Map();
        for (const c of classSet) counts.set(c, 0);
        let ptr = 0;
        const mine = occList.filter((o) => o.subj === subj);
        for (const cp of checkpoints) {
          while (ptr < mine.length && mine[ptr].t <= cp) {
            const o = mine[ptr++];
            counts.set(o.c, (counts.get(o.c) || 0) + 1);
          }
          let hi = -Infinity, lo = Infinity;
          for (const v of counts.values()) { if (v > hi) hi = v; if (v < lo) lo = v; }
          const spread = hi - lo;
          if (spread > p1) penalty += spread - p1;
        }
      }
      continue;
    }

    if (typ === "a_61") {
      // Max different sections: distinct classes carrying placed gated
      // periods of the watched subject(s) may not exceed param1 (default
      // bucket is the subject, so this is a section-count cap per subject).
      const bySubject61 = new Map(); // subj -> Set(classIdx)
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        if (!state.lessonAssigned[i]) continue;
        const subj = model.subjectIds[model.lessonSubject[i]];
        const cs = model.lessonClassStart[i], cc = model.lessonClassCount[i];
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot];
          const bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          let set = bySubject61.get(subj);
          if (!set) bySubject61.set(subj, set = new Set());
          for (let j = 0; j < cc; j++) set.add(model.lessonClassFlat[cs + j]);
          break; // one gated slot proves the section
        }
      }
      for (const [, set] of bySubject61) if (set.size > p1) penalty += set.size - p1;
      continue;
    }

    if (typ === "a_40") {
      // All A lessons before all B lessons within the same day.
      for (const [, e] of masks) {
        if (!e.A || !e.B) continue;
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastA = 31 - Math.clz32(e.A);
        if (lastA > firstB) penalty += 1;
      }
      continue;
    }

    if (typ === "a_41") {
      // A before B across the WEEK (every A card earlier than every B card).
      for (const [, w] of week) {
        if (w.minA === Infinity || w.minB === Infinity) continue;
        if (w.maxA > w.minB) penalty += 1;
      }
      continue;
    }

    if (typ === "a_42") {
      // Every A day before every B day in the week.
      for (const [, w] of week) {
        if (!w.dayMaskA || !w.dayMaskB) continue;
        const firstB = 31 - Math.clz32(w.dayMaskB & -w.dayMaskB);
        const lastA = 31 - Math.clz32(w.dayMaskA);
        if (lastA > firstB) penalty += 1;
      }
      continue;
    }

    if (typ === "a_71" || typ === "a_72") {
      // a_71: emergency-tier periods per bucket must not exceed param1.
      // a_72: optimal-tier periods per bucket must reach param1 (buckets
      // exist for every scoped bucket even with zero placements).
      const wantTier = typ === "a_71" ? 3 : 0;
      const perBucket = new Map();   // bucketKey -> tier periods
      const expected = new Set();
      for (let k = 0; k < rel.lessonIdxs.length; k++) {
        const i = rel.lessonIdxs[k];
        for (const bkt of bucketsFor(i)) expected.add(bkt.key);
        if (!state.lessonAssigned[i]) continue;
        const room = state.lessonAssignedRoom ? state.lessonAssignedRoom[i] : -1;
        if (room < 0 || !model.lessonRoomTierMap) continue;
        if (model.lessonRoomTierMap[i * model.roomCount + room] !== wantTier) continue;
        let periods = 0;
        for (const slot of _slotsOfLesson(model, state, i)) {
          const d = model.slotDay[slot], bit = (1 << model.slotPeriod[slot]) >>> 0;
          if (rel.timeMapA && !(rel.timeMapA[d] & bit)) continue;
          periods++;
        }
        if (!periods) continue;
        for (const bkt of bucketsFor(i)) perBucket.set(bkt.key, (perBucket.get(bkt.key) || 0) + periods);
      }
      for (const bk of expected) {
        const n = perBucket.get(bk) || 0;
        if (typ === "a_71" && n > p1) penalty += n - p1;
        if (typ === "a_72" && n < p1) penalty += p1 - n;
      }
      continue;
    }

    // Ordering family — needs both sides.
    for (const [, e] of masks) {
      if (!e.all) continue;
      const daysA = e.A, daysB = e.B;
      if (typ === "a_1") {
        // aSc allows `param1` exceptions per week; count the days that break
        // the rule and only the excess is penalised.
        if (daysA && daysB) (e._v = (e._v || 0) + 1);
        continue;
      }
      if (!daysA || !daysB) continue;
      const firstA = 31 - Math.clz32(daysA & -daysA);
      const lastA = 31 - Math.clz32(daysA);
      const firstB = 31 - Math.clz32(daysB & -daysB);
      const lastB = 31 - Math.clz32(daysB);
      if (typ === "a_22") {
        // "Cards can not follow (in specified order)": B may not start
        // within param1 empty periods after A ends. aSc param1 = gap - 1,
        // so param1 = 0 forbids an immediate follow (B at A's next period)
        // and param1 = 1 requires at least 2 periods between them:
        // forbidden iff pb - pa <= p1 + 1 (pa/pb are 0-based period bits).
        for (let pa = firstA; pa <= lastA; pa++) {
          if (!(daysA & (1 << pa))) continue;
          for (let pb = nextSetBit(daysB, pa + 1); pb >= 0 && pb < ppd; pb = nextSetBit(daysB, pb + 1)) {
            if (pb - pa <= p1 + 1) penalty += 1;
          }
        }
      } else if (typ === "a_82") {
        // At least one A before a B in the day.
        if (!(firstA < lastB)) penalty += 1;
      } else if (typ === "a_83") {
        // At least one B after an A in the day.
        if (!(lastB > firstA)) penalty += 1;
      }
    }
    if (typ === "a_1") {
      let violations = 0;
      for (const [, e] of masks) violations += e._v || 0;
      if (violations > p1) penalty += violations - p1;
    }
  }
  return penalty;
}

/** Lowest set bit index >= from, or -1. */
function nextSetBit(mask, from) {
  const shifted = (mask >>> from) << from;
  if (!shifted) return -1;
  return 31 - Math.clz32(shifted & -shifted);
}

function snapshotBest(state) {
  state.bestLessonAssigned.set(state.lessonAssigned);
  state.bestLessonAssignedSlot.set(state.lessonAssignedSlot);
  state.bestLessonAssignedRoom.set(state.lessonAssignedRoom);
  state.bestAssignedEntries = state.assignedLessonCount;
}

// ---------------------------------------------------------------------------
// Variable selection (MRV + degree)
// ---------------------------------------------------------------------------

function countFeasibleCandidates(model, state, lessonIdx) {
  const start = model.lessonCandidateStart[lessonIdx];
  const count = model.lessonCandidateCount[lessonIdx];
  let n = 0;
  for (let i = start; i < start + count; i++) {
    if (canPlace(model, state, lessonIdx, model.candidateSlot[i], model.candidateRoom[i]) === null) n++;
  }
  return n;
}

// A union of legal start windows is an upper bound on usable teacher
// periods. Count each period only once, even when several rooms fit.
// Keep this proof conservative for alternate weeks and flexible patterns.
function searchProfile(m, school) {
  const demand = new Int32Array(m.teacherCount);
  const windows = new Uint32Array(m.teacherCount * m.days);
  const starts = new Int32Array(m.lessonCount);
  const priority = new Float32Array(m.lessonCount);
  let tight = 0;
  for (let l = 0; l < m.lessonCount; l++) {
    const from = m.lessonCandidateStart[l], end = from + m.lessonCandidateCount[l];
    const span = m.lessonSpan[l];
    for (let j = from; j < end; j++) {
      const slot = m.candidateSlot[j];
      if (j > from && slot === m.candidateSlot[j - 1]) continue;
      starts[l]++;
      const mask = (span === 32 ? -1 : (1 << span) - 1) << m.slotPeriod[slot];
      for (let k = 0; k < m.lessonTeacherCount[l]; k++) {
        const t = m.lessonTeacherFlat[m.lessonTeacherStart[l] + k];
        windows[t * m.days + m.slotDay[slot]] |= mask;
      }
    }
    if (starts[l] <= 3) tight++;
    for (const t of new Set(m.lessonTeacherFlat.subarray(m.lessonTeacherStart[l],
        m.lessonTeacherStart[l] + m.lessonTeacherCount[l]))) demand[t] += span;
  }
  const pressure = new Float32Array(m.teacherCount);
  const issues = [];
  const simple = !m.multiSlice && !school.lessons.some(l => l.cardPatterns?.length);
  for (let t = 0; t < m.teacherCount; t++) {
    let available = 0;
    for (let d = 0; d < m.days; d++) available += popcount32(windows[t * m.days + d] & m.teacherAvailabilityMask[t * m.days + d]);
    pressure[t] = Math.min(1, demand[t] / Math.max(1, available));
    if (simple && demand[t] > available) {
      const id = m.teacherIds[t], teacher = school.teachers[t];
      issues.push({ teacherId: id, label: teacher.name || teacher.short || id,
        required: demand[t], available, shortage: demand[t] - available });
    }
  }
  for (let l = 0; l < m.lessonCount; l++) {
    let busy = 0;
    for (let k = 0; k < m.lessonTeacherCount[l]; k++) {
      busy = Math.max(busy, pressure[m.lessonTeacherFlat[m.lessonTeacherStart[l] + k]]);
    }
    priority[l] = busy * 3 + Math.min(3, m.lessonSpan[l] - 1) + 4 / (1 + starts[l]);
  }
  return { priority, tight, issues: issues.sort((a,b) => b.shortage - a.shortage) };
}

// Construct repeating weekly periods by colouring the teacher/class
// bipartite graph. An alternating path frees a common period without
// displacing any other class from its weekly allocation. Only accept a
// complete, canPlace-checked schedule. Otherwise use the ordinary search.
function recurringDraft(m, deadline) {
  const groups = new Map(), width = m.periodsPerDay;
  for (let i = 0; i < m.lessonCount; i++) {
    if (m.lessonTeacherCount[i] !== 1 || m.lessonClassCount[i] !== 1 ||
        m.lessonSpan[i] !== 1 || m.lessonFixedSlot[i] >= 0 || m.lessonHardLock[i] ||
        m.lessonCandidateCount[i] !== m.totalSlots || m.candidateRoom[m.lessonCandidateStart[i]] !== -1) return null;
    const key = m.lessons[i].srcId;
    if (!groups.has(key)) groups.set(key, {
      a: m.lessonClassFlat[m.lessonClassStart[i]],
      b: m.classCount + m.lessonTeacherFlat[m.lessonTeacherStart[i]], rows: []
    });
    groups.get(key).rows.push(i);
  }
  const edges = [...groups.values()].sort((a,b) => b.rows.length - a.rows.length);
  const at = Array.from({length: m.classCount + m.teacherCount}, () => Array(width).fill(null));
  const paint = (edge, p) => { edge.p = p; at[edge.a][p] = at[edge.b][p] = edge; };
  for (const edge of edges) {
    if (performance.now() >= deadline || edge.rows.length > m.days) return null;
    const a = at[edge.a], b = at[edge.b];
    const common = a.findIndex((e,p) => !e && !b[p]);
    if (common >= 0) { paint(edge, common); continue; }
    const x = a.indexOf(null), y = b.indexOf(null);
    if (x < 0 || y < 0) return null;
    const path = [];
    let v = edge.a, color = y;
    while (at[v][color]) {
      const e = at[v][color];
      path.push(e);
      v = e.a === v ? e.b : e.a;
      color = color === y ? x : y;
    }
    for (const e of path) at[e.a][e.p] = at[e.b][e.p] = null;
    for (const e of path) paint(e, e.p === x ? y : x);
    paint(edge, y);
  }
  const state = makeState(m);
  for (const e of edges) {
    if (performance.now() >= deadline) return null;
    for (let j = 0; j < e.rows.length; j++) {
      const i = e.rows[j], slot = Math.floor(j * m.days / e.rows.length) * width + e.p;
      if (canPlace(m, state, i, slot, -1) !== null) return null;
      applyPlacement(m, state, i, slot, -1, null);
    }
  }
  snapshotBest(state);
  refreshPeriodLoad(m, state);
  state.bestSoftScore = -softScore(m, state);
  return {state, assignedEntries: m.lessonCount, softScore: state.bestSoftScore};
}

function selectByMrvDegree(model, state, unassigned, unassignedCount, seed, depth, learning, domCache) {
  let bestLesson = -1, bestScore = Number.MAX_SAFE_INTEGER, bestDomain = Number.MAX_SAFE_INTEGER, bestDegree = -1, bestTie = Number.MAX_SAFE_INTEGER;
  for (let i = 0; i < unassignedCount; i++) {
    const l = unassigned[i];
    if (state.lessonAssigned[l]) continue;
    const dom = domCache ? cachedCount(model, state, domCache, l) : countFeasibleCandidates(model, state, l);
    const deg = model.lessonAdjacencyDegree[l];
    // ML: learned difficulty boosts priority (lower score = higher priority)
    const learnedPriority = learning ? learning.getVariablePriority(model, l) : 0;
    // Joint-lesson boost: multi-class / multi-teacher lessons (e.g. Sports
    // Meet Practice spanning 4 classes + 12 teachers) are the most constrained
    // cards in the school. Pinning them first lets everything else fill around
    // them. Each extra class/teacher beyond 1 counts as 2 fewer domain slots.
    const jointBoost = (Math.max(0, model.lessonClassCount[l] - 1) +
                        Math.max(0, model.lessonTeacherCount[l] - 1)) * 2;
    // Subject-day round-robin (spread schools): prioritise lessons whose
    // (class, subject) is behind its even-share of placements so far, so
    // multi-period subjects spread across days instead of bunching late.
    let rrBonus = 0;
    if (model.scorerFlags && model.scorerFlags.spreadPref && model._sessionsByClassSubject
        && state.classSubjectTotalPlaced && model.lessonCount > 0) {
      const c0 = model.lessonClassFlat[model.lessonClassStart[l]];
      const pair = c0 * model.subjectCount + model.lessonSubject[l];
      const total = model._sessionsByClassSubject[pair];
      if (total > 0) {
        const deficit = total * (state.assignedLessonCount / model.lessonCount)
          - state.classSubjectTotalPlaced[pair];
        if (deficit > 0) rrBonus = Math.min(6, deficit * 0.75);
      }
    }
    // Combined score: MRV (domain) - learned_priority_bonus - joint_boost + degree tiebreak
    const score = dom - learnedPriority * 0.5 - jointBoost - rrBonus - (model.searchPriority?.[l] || 0);
    const tie = mix32tie(seed, depth, l);
    const better =
      score < bestScore ||
      (score === bestScore && deg > bestDegree) ||
      (score === bestScore && deg === bestDegree && tie < bestTie) ||
      (score === bestScore && deg === bestDegree && tie === bestTie && l < bestLesson);
    if (better) {
      bestLesson = l; bestScore = score; bestDomain = dom; bestDegree = deg; bestTie = tie;
    }
  }
  return bestLesson;
}


// Soft-relation candidate preference — returns penalty for placing lessonIdx
// at the given slot. Used by fillFeasibleCandidates to sort candidates so
// the backtracking search tries soft-relation-friendly placements first.
// Returns 0 if the lesson has no soft relations, or a positive penalty.
function softRelationPref(model, state, lessonIdx, slot) {
  const groups = model.lessonSoftRelIdx && model.lessonSoftRelIdx[lessonIdx];
  if (!groups || !groups.length) return 0;
  const softRels = model.softRels;
  if (!softRels || !softRels.length) return 0;
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  const halfPoint = Math.floor(model.periodsPerDay / 2);
  const assigned = state.lessonAssigned;
  const assignedSlot = state.lessonAssignedSlot;
  let penalty = 0;
  for (let g = 0; g < groups.length; g++) {
    const { ri, gi } = groups[g];
    const rel = softRels[ri];
    if (gi < 0) {
      // n_17: penalty if this period is before afternoon cutoff
      if (rel.typ === "n_17" && p < halfPoint) penalty += 1;
    } else {
      // n_3/n_4/n_11/n_14/n_15: group-based
      const indices = rel.groups[gi];
      // Count already-placed cards in this group + this placement
      const daySet = new Set();
      const periodSet = new Set();
      let placed = 0;
      for (let k = 0; k < indices.length; k++) {
        const idx = indices[k];
        if (idx === lessonIdx) {
          // This is the candidate placement we're evaluating
          daySet.add(d);
          periodSet.add(p);
          placed++;
        } else if (assigned[idx]) {
          const sl = assignedSlot[idx];
          if (sl >= 0) {
            daySet.add(model.slotDay[sl]);
            periodSet.add(model.slotPeriod[sl]);
            placed++;
          }
        }
      }
      if (placed <= 1) continue;
      if (rel.typ === "n_3") {
        if (daySet.size < placed) penalty += (placed - daySet.size);
      } else if (rel.typ === "n_4") {
        const target = Math.max(1, Math.ceil(placed / 2));
        if (daySet.size < target) penalty += (target - daySet.size);
      } else if (rel.typ === "n_11") {
        if (daySet.size > 1) penalty += (daySet.size - 1);
      } else if (rel.typ === "n_14") {
        if (periodSet.size > 1) penalty += (periodSet.size - 1);
      } else if (rel.typ === "n_15") {
        const sorted = [...daySet].sort((a, b) => a - b);
        for (let sd = 1; sd < sorted.length; sd++) {
          if (sorted[sd] - sorted[sd - 1] <= 1) penalty += 1;
        }
      }
    }
  }
  return penalty;
}

// Day-shape candidate preference: incremental class-gap creation for the
// lesson's classes (gapless manual-block classes) plus subject per-day
// overage over the hard cap / soft spread target. Cheap delta over the
// already-maintained occupancy masks and counts; mirrors the full-scan
// scorers' terms so the greedy order steers toward them.
function gaplessCandidatePref(model, state, lessonIdx, slot) {
  const day = model.slotDay[slot];
  // Day-skeleton steer: off-assigned-day slots sort after every in-skeleton
  // candidate (soft restriction — backtracking may still spill there).
  if (model.scorerFlags && model.scorerFlags.spreadPref && model.lessonTargetDay) {
    const td = model.lessonTargetDay[lessonIdx];
    if (td >= 0 && day !== td) return 1500;
  }
  const p0 = model.slotPeriod[slot];
  const span = model.lessonSpan ? model.lessonSpan[lessonIdx] : 1;
  let addMask = 0;
  for (let off = 0; off < span; off++) addMask |= (1 << (p0 + off)) >>> 0;
  const w = model.weights;
  const classW = w[1] || 10;
  const subjW = w[2] || 20;
  const subj = model.lessonSubject[lessonIdx];
  let pen = 0;
  if (model.scorerFlags && model.scorerFlags.tentativeCap) {
    const tCap = model.teacherMaxOnConditional;
    const tMask = model.teacherConditionalMask;
    if (tCap && tMask) {
      const ts = model.lessonTeacherStart[lessonIdx], tc = model.lessonTeacherCount[lessonIdx];
      for (let k = 0; k < tc; k++) {
        const t = model.lessonTeacherFlat[ts + k];
        if (tCap[t] >= 0 && conditionalPeriods(tMask[t * model.days + day], p0, span) > 0) {
          pen += 3000;
        }
      }
    }
    const cCap = model.classMaxQuestionMarked;
    const cMask = model.classTimeOff && model.classTimeOff.conditional;
    if (cCap && cMask) {
      const cs = model.lessonClassStart[lessonIdx], cc = model.lessonClassCount[lessonIdx];
      for (let k = 0; k < cc; k++) {
        const c = model.lessonClassFlat[cs + k];
        if (c >= 0 && cCap[c] >= 0 && conditionalPeriods(cMask[c * model.days + day], p0, span) > 0) {
          pen += 3000;
        }
      }
    }
  }
  const cStart = model.lessonClassStart[lessonIdx];
  const cCount = model.lessonClassCount[lessonIdx];
  for (let k = 0; k < cCount; k++) {
    const c = model.lessonClassFlat[cStart + k];
    const manual = model.classManualnyBlok ? model.classManualnyBlok[c] : 0;
    if (manual) {
      const mask = state.classOcc[c * model.days + day];
      const delta = gapPenalty32((mask | addMask) >>> 0) - gapPenalty32(mask);
      if (delta > 0) pen += delta * classW * (manual === 2 ? 8 : 4);
    }
    const distMode = model.subjectCardDistMode ? model.subjectCardDistMode[subj] : 3;
    const distWeight = model.subjectCardDistWeight ? model.subjectCardDistWeight[subj] : 1.0;
    const skey = ((c * model.subjectCount) + subj) * model.days + day;
    if (distMode !== 0) {
      let limit = model.subjectDailyLimit ? model.subjectDailyLimit[skey] : -1;
      if (limit < 0 && model.subjectSpreadTarget) limit = model.subjectSpreadTarget[skey];
      if (limit >= 0) {
        const cnt = state.classSubjectDayCount[skey];
        const before = cnt > limit ? cnt - limit : 0;
        const after = cnt + span > limit ? cnt + span - limit : 0;
        if (after > before) pen += (after - before) * subjW * distWeight * ((model.scorerFlags && model.scorerFlags.spreadPref) ? 2 : 1);
      }
      if (distMode === 4) {
        if ((day > 0 && state.classSubjectDayCount[skey - 1] > 0) ||
            (day < model.days - 1 && state.classSubjectDayCount[skey + 1] > 0)) {
          pen += subjW * 4;
        }
      }
    }
  }
  return pen;
}

function classTeacherCandidatePref(model, state, lessonIdx, slot) {
  const mask = model.classTeacherPosMask;
  const hrArr = model.classHomeroomTeacher;
  if (!mask || !hrArr) return 0;
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  const span = model.lessonSpan[lessonIdx];
  const days = model.days;
  const ppd = model.periodsPerDay;
  const cStart = model.lessonClassStart[lessonIdx];
  const cCount = model.lessonClassCount[lessonIdx];
  const tStart = model.lessonTeacherStart[lessonIdx];
  const tCount = model.lessonTeacherCount[lessonIdx];
  let pen = 0;
  for (let k = 0; k < cCount; k++) {
    const c = model.lessonClassFlat[cStart + k];
    const hr = hrArr[c];
    if (hr < 0) continue;
    let isHr = false;
    for (let j = 0; j < tCount; j++) {
      if (model.lessonTeacherFlat[tStart + j] === hr) { isHr = true; break; }
    }
    const base = (c * days + d) * ppd + p;
    const isParallelHr = model.lessonParallelHrExempt?.[lessonIdx]?.has(c) || false;
    for (let off = 0; off < span; off++) {
      const mode = mask[base + off];
      if (!mode) continue;
      if (isHr) pen -= (mode === 2 ? 500 : 250);
      else if (!isParallelHr) pen += 250;
    }
  }
  return pen;
}

function fillFeasibleCandidates(model, state, lessonIdx, out) {
  const start = model.lessonCandidateStart[lessonIdx];
  const count = model.lessonCandidateCount[lessonIdx];
  let k = 0;
  for (let i = start; i < start + count; i++) {
    if (canPlace(model, state, lessonIdx, model.candidateSlot[i], model.candidateRoom[i]) === null) {
      out[k++] = i;
    }
  }
  // Phase 4: Sort feasible candidates by soft-relation preference so
  // the search tries relation-friendly placements first. Candidates with
  // no soft-relation involvement stay at the top (penalty=0).
  const hasSoftRel = model.lessonSoftRelIdx && model.lessonSoftRelIdx[lessonIdx];
  const useGaplessPref = model.scorerFlags && model.scorerFlags.gaplessPref;
  const useTeacherPosPref = !!(model.scorerFlags && model.scorerFlags.teacherPos);
  if (k > 1 && (hasSoftRel || useGaplessPref || useTeacherPosPref)) {
    // Build (candidateIdx, penalty) pairs, sort, reorder
    const scored = new Array(k);
    for (let m = 0; m < k; m++) {
      const slot = model.candidateSlot[out[m]];
      let penalty = hasSoftRel ? softRelationPref(model, state, lessonIdx, slot) : 0;
      if (useGaplessPref) penalty += gaplessCandidatePref(model, state, lessonIdx, slot);
      if (useTeacherPosPref) penalty += classTeacherCandidatePref(model, state, lessonIdx, slot);
      scored[m] = { idx: out[m], penalty };
    }
    scored.sort((a, b) => a.penalty - b.penalty);
    for (let m = 0; m < k; m++) out[m] = scored[m].idx;
  }
  return k;
}

function prioritizeParallelSlots(model, state, lessonIdx, candidates, count) {
  const partners = model.lessonParallel[lessonIdx];
  if (!partners || count < 2) return;
  const support = new Int32Array(model.totalSlots);
  const seen = new Set([lessonIdx]);
  const pending = [...partners];
  for (const partner of pending) {
    if (seen.has(partner)) continue;
    seen.add(partner);
    if (state.lessonAssigned[partner]) continue;
    // Follow the shared lesson into the other classes for search ordering.
    // Only direct partners are mandatory when a result is partial.
    for (const next of model.lessonParallel[partner]) if (!seen.has(next)) pending.push(next);
    const slots = new Set();
    const start = model.lessonCandidateStart[partner];
    const end = start + model.lessonCandidateCount[partner];
    for (let i = start; i < end; i++) {
      const slot = model.candidateSlot[i];
      if (slots.has(slot) || canPlace(model, state, partner, slot, model.candidateRoom[i]) !== null) continue;
      slots.add(slot);
      support[slot]++;
    }
  }
  // Keep all candidates, including those where a partner has no place.
  candidates.subarray(0, count).sort((a, b) => support[model.candidateSlot[b]] - support[model.candidateSlot[a]]);
}

// The generator may skip a card, restart, or return a partial timetable.
// For a relationship test, share its model and placement checks, but exhaust
// every branch (or return null when the candidate-check budget runs out).
export function searchRelationPlacements(school, budget) {
  const model = buildModel(blockSchool(school), { relationTest: true });
  if (model.weekCount > 1 || model.termCount > 1) {
    return { ok: null, reason: "Relationship testing for multiple weeks or terms is not supported yet." };
  }
  // The test uses resource conflicts and availability, not the generator's
  // distribution, daily load, or subject-period preferences.
  model.teacherMaxPerDay.fill(-1);
  model.classMaxPerDay.fill(-1);
  model.subjectDailyLimit.fill(-1);
  if (model.subjectSpreadTarget) model.subjectSpreadTarget.fill(-1);
  model.subjectDailyMin.fill(0);
  model.subjectMaxParallel.fill(-1);
  model.subjectStartBan.fill(0);
  model.subjectEndBan.fill(0);

  const state = makeState(model);
  const domains = [];
  const bell = school.bell?.periods || school.bells?.[0]?.periods || [];
  const teachingPeriods = new Set(bell.filter(p => p.isTeaching !== false).map(p => p.index));
  for (let i = 0; i < model.lessonCount; i++) {
    const { fixedDay, fixedPeriod } = model.lessons[i];
    const start = model.lessonCandidateStart[i];
    const end = start + model.lessonCandidateCount[i];
    const candidates = [];
    for (let j = start; j < end; j++) {
      if (--budget.remaining < 0) return { ok: null };
      const slot = model.candidateSlot[j];
      const day = model.slotDay[slot];
      const period = model.slotPeriod[slot] + 1;
      if ((fixedDay != null && fixedDay !== day) || (fixedPeriod != null && fixedPeriod !== period)) continue;
      if (model.lessonClassCount[i] === 0 && bell.length &&
          Array.from({ length: model.lessonSpan[i] }, (_, offset) => period + offset)
            .some(p => !teachingPeriods.has(p))) continue;
      if (canPlace(model, state, i, slot, model.candidateRoom[j]) === null) candidates.push(j);
    }
    if (!candidates.length) return { ok: false };
    domains.push(candidates);
  }

  function search() {
    let next = -1;
    let choices = null;
    for (let i = 0; i < domains.length; i++) {
      if (state.lessonAssigned[i]) continue;
      const feasible = [];
      for (const j of domains[i]) {
        if (--budget.remaining < 0) return null;
        if (canPlace(model, state, i, model.candidateSlot[j], model.candidateRoom[j]) === null) {
          feasible.push(j);
          if (choices && feasible.length >= choices.length) break;
        }
      }
      if (!feasible.length) return false;
      if (!choices || feasible.length < choices.length) {
        next = i;
        choices = feasible;
      }
    }
    if (next === -1) return true;
    for (const j of choices) {
      const slot = model.candidateSlot[j];
      const room = model.candidateRoom[j];
      applyPlacement(model, state, next, slot, room);
      const ok = search();
      undoPlacement(model, state, { lessonIdx: next, slot, roomIdx: room });
      if (ok !== false) return ok;
    }
    return false;
  }
  return { ok: search() };
}

// ---------------------------------------------------------------------------
// MAC (Maintaining Arc Consistency) — Phase 2 enhancement
//
// After each placement, check if any unassigned neighbor lesson (sharing a
// teacher or class) has its domain reduced to zero. If so, the placement is
// futile — bail out immediately instead of exploring the entire dead subtree.
//
// This is lighter than full AC-3 (which would propagate transitively through
// all binary constraints). For timetable CSPs, most pruning is direct:
// placing lesson X at slot S blocks neighbors sharing the same resource.
// Checking only direct neighbors catches the vast majority of dead-ends early.
//
// Returns: null if propagation succeeds, or the lesson index whose domain
// was wiped out (the "failure lesson" for conflict-directed backjumping).
// ---------------------------------------------------------------------------

function macPropagate(model, state, placedLessonIdx) {
  const nStart = model.lessonNeighborStart[placedLessonIdx];
  const nCount = model.lessonNeighborCount[placedLessonIdx];
  for (let n = nStart; n < nStart + nCount; n++) {
    const neighbor = model.lessonNeighborFlat[n];
    if (state.lessonAssigned[neighbor]) continue;
    // Count remaining feasible candidates for this neighbor
    const cStart = model.lessonCandidateStart[neighbor];
    const cCount = model.lessonCandidateCount[neighbor];
    let feasible = 0;
    for (let i = cStart; i < cStart + cCount; i++) {
      if (canPlace(model, state, neighbor, model.candidateSlot[i], model.candidateRoom[i]) === null) {
        feasible++;
        if (feasible > 1) break;  // early exit: we only care if it's 0 or >0
      }
    }
    if (feasible === 0) return neighbor;  // domain wipe-out
  }
  return null;  // all neighbors still have feasible candidates
}

function removeFromUnassigned(arr, count, value) {
  for (let i = 0; i < count; i++) {
    if (arr[i] === value) { arr[i] = arr[count - 1]; return count - 1; }
  }
  return count;
}
function addToUnassigned(arr, count, value) { arr[count] = value; return count + 1; }

// ---------------------------------------------------------------------------
// Backtracking search
// ---------------------------------------------------------------------------

// Best-so-far assignment in SolveResponse.assignment[] shape. Attached
// (throttled) to progress events so "Accept partial result" in the UI has an
// actual placement to apply mid-run — previously progress carried only
// counters and the button could silently no-op.
function buildAssignmentSnapshot(model, assignedArr, slotArr, roomArr) {
  const assignment = [];
  for (let i = 0; i < model.lessonCount; i++) {
    if (!assignedArr[i]) continue;
    const slot = slotArr[i];
    if (slot < 0) continue;
    const l = model.lessons[i];
    assignment.push({
      lessonId: l.srcId,
      day: model.slotDay[slot],
      period: model.slotPeriod[slot] + 1, // 1-based per DATA_SHAPES
      classroomId: roomArr[i] >= 0 ? model.roomIds[roomArr[i]] : null,
      ...(l.explicitSpan ? { span: model.lessonSpan[i] } : {}),
      ...(l.weeksBits ? { weeks: l.weeksBits } : {}),
      ...(l.termsBits ? { terms: l.termsBits } : {}),
      teacherId: l.teacherIds[0],
      classIds: l.classIds,
    });
  }
  return assignment;
}

const SNAPSHOT_EVERY_MS = 2000;

// Attach a snapshot to `payload` when due (>=2s since the last one on this
// ctx and at least one lesson placed). `assignedArr/slotArr/roomArr` select
// which state arrays to serialize (BT uses best*, repair uses live).
function maybeAttachSnapshot(ctx, model, payload, assignedArr, slotArr, roomArr, placedCount) {
  if (!placedCount) return;
  const now = performance.now();
  if (ctx._lastSnapshotMs != null && now - ctx._lastSnapshotMs < SNAPSHOT_EVERY_MS) return;
  ctx._lastSnapshotMs = now;
  const assignment = buildAssignmentSnapshot(model, assignedArr, slotArr, roomArr);
  payload.snapshot = {
    assignment,
    placed: assignment.length,
    unplaced: model.lessonCount - assignment.length,
  };
}

function maybeEmitProgress(ctx, state, unassignedCount0, initiallyInfeasibleCount, t0) {
  if (!ctx.onProgress) return;
  const now = performance.now();
  const iterDelta = ctx.nodesVisited - ctx.progressLastIter;
  const timeDelta = now - ctx.progressLastMs;
  if (iterDelta < 500 && timeDelta < 500) return;
  ctx.progressLastIter = ctx.nodesVisited;
  ctx.progressLastMs = now;

  // Per-fault sample for the live Test/Generate dialog (Top-30 #4). Scan
  // state.lessonAssigned[] and pull up to 5 currently-unassigned lesson
  // labels. Rotating window starts from progressEmitCount so the user
  // sees different stuck lessons across ticks even when the count is
  // larger than 5.
  let latestViolations = null;
  const labels = ctx.lessonLabels;
  if (labels && state.lessonAssigned && labels.length) {
    const out = [];
    const start = ctx.progressEmitCount * 5;
    const n = labels.length;
    for (let off = 0; off < n && out.length < 5; off++) {
      const i = (start + off) % n;
      if (!state.lessonAssigned[i]) {
        out.push({
          ruleId: "unassigned",
          severity: "hard",
          description: labels[i] + " — not yet placed",
        });
      }
    }
    if (out.length) latestViolations = out;
    ctx.progressEmitCount = (ctx.progressEmitCount + 1) | 0;
  }

  try {
    // Count placed lessons for multi-branch comparison
    let assignedCount = 0;
    for (let i = 0; i < state.lessonAssigned.length; i++) {
      if (state.lessonAssigned[i]) assignedCount++;
    }
    const payload = {
      iter: ctx.nodesVisited,
      softScore: state.bestSoftScore === -Number.MAX_SAFE_INTEGER ? 0 : state.bestSoftScore,
      hardConflicts: (state.bestHardCount === Number.MAX_SAFE_INTEGER ? unassignedCount0 : state.bestHardCount) + initiallyInfeasibleCount,
      backtracks: ctx.backtracks,
      durationMs: Math.round(now - t0),
      placed: assignedCount,
      unplaced: state.lessonAssigned.length - assignedCount,
      currentlyPlacing: ctx.currentlyPlacingLabel || null
    };
    if (latestViolations) payload.latestViolations = latestViolations;
    if (ctx.model) {
      maybeAttachSnapshot(ctx, ctx.model, payload,
        state.bestLessonAssigned, state.bestLessonAssignedSlot, state.bestLessonAssignedRoom,
        state.bestAssignedEntries);
    }
    ctx.onProgress(payload);
  } catch {}
}

// Deepest recursion backtrack() may reach before treating the node as a
// leaf. Sized for Web Worker stacks (smaller than the main thread's): in
// Chromium the sample school overflows between 900 and 946 frames, so stop at
// 800 and leave the rest to the repair phases. The RangeError salvage at the call site covers tighter stacks.
const MAX_STACK_DEPTH = 800;

function backtrack(model, state, unassigned, unassignedCount, ctx) {
  if (ctx.timedOut) return;
  // Recursion-depth guard: one stack frame per placement (plus one per
  // skipped 0-domain lesson) means a ~1400-card school overflows a Web
  // Worker's stack — workers get less stack than the main thread, so the
  // same school solved inline but killed every branch worker with
  // "Maximum call stack size exceeded". Past the cap, record the current
  // partial as best-so-far and let the repair phases finish placement.
  if (ctx.stackDepth >= MAX_STACK_DEPTH) {
    const entries = state.assignedLessonCount;
    if (entries >= state.bestAssignedEntries) {
      const score = -softScore(model, state);
      if (entries > state.bestAssignedEntries ||
          (entries === state.bestAssignedEntries && score > state.bestSoftScore)) {
        state.bestSoftScore = score;
        state.bestAssignedEntries = entries;
        state.bestHardCount = unassignedCount;
        snapshotBest(state);
      }
    }
    return;
  }
  // Track search progress: a new maximum placement depth means the run is
  // still productive. Used by the stagnation bail below.
  if (state.assignedLessonCount > ctx.runMaxAssigned) {
    ctx.runMaxAssigned = state.assignedLessonCount;
    ctx.madeProgress = true;
  }
  // Deadline check every 32 nodes — performance.now() per node measurably
  // slows the search; an overshoot of <=31 nodes is harmless. The candidate
  // loop below still checks per-placement (each covers a whole subtree).
  if ((ctx.nodesVisited & 31) === 0) {
    const now = performance.now();
    // Count nodes rather than elapsed time so contention between workers
    // cannot cut a branch off during construction. Only race branches opt in.
    if (ctx.repairOnPlateau && state.bestAssignedEntries > 0) {
      if (state.bestAssignedEntries > ctx.plateauPlaced ||
          (state.bestAssignedEntries === ctx.plateauPlaced && state.bestSoftScore > ctx.plateauScore)) {
        ctx.plateauPlaced = state.bestAssignedEntries;
        ctx.plateauScore = state.bestSoftScore;
        ctx.lastGainNode = ctx.nodesVisited;
      } else if (ctx.nodesVisited - ctx.lastGainNode >= 32768) {
        ctx.timedOut = true;
        ctx.stagnationBail = true;
        return;
      }
    }
    if (ctx.madeProgress) {
      ctx.madeProgress = false;
      ctx.lastImproveMs = now;
    } else if (ctx.stagnationMs > 0 && now - ctx.lastImproveMs > ctx.stagnationMs) {
      // Stagnation bail: the search hasn't reached a new placement depth in
      // stagnationMs. Measured on these plateaus, more backtracking adds
      // nothing (BT-only at 10s places the same count as at 6s) while the
      // repair phase finishes instantly once it gets the budget — so hand
      // the remaining time over instead of thrashing in place.
      ctx.timedOut = true;
      ctx.stagnationBail = true;
      return;
    }
    if (now >= ctx.deadlineMs) {
      ctx.timedOut = true;
      return;
    }
    // Deterministic mode (options.maxNodes): same stop condition, counted in
    // nodes instead of milliseconds. Checked with the deadline above so the
    // 32-node sampling window is shared.
    if (ctx.nodeCap > 0 && ctx.nodeBase + ctx.nodesVisited >= ctx.nodeCap) {
      ctx.timedOut = true;
      return;
    }
  }
  // Luby restart: if this run's node budget is exhausted, bail out so the
  // outer loop can start a fresh run with a new seed and longer budget.
  if (ctx.restartNodeBudget >= 0 && ctx.nodesVisited >= ctx.restartNodeBudget) {
    ctx.timedOut = true;
    return;
  }
  ctx.nodesVisited += 1;
  // Emit progress every 500 iterations (the wall-clock interval in solve()
  // covers the time-based path, calling maybeEmitProgress directly).
  if (ctx.onProgress && ctx.nodesVisited - ctx.progressLastIter >= 500) {
    maybeEmitProgress(ctx, state, ctx.unassignedCount0, ctx.initiallyInfeasibleCount, ctx.t0);
  }

  if (unassignedCount === 0) {
    const score = -softScore(model, state);
    const entries = state.assignedLessonCount;
    if (score > state.bestSoftScore ||
        (score === state.bestSoftScore && entries > state.bestAssignedEntries)) {
      state.bestSoftScore = score;
      state.bestHardCount = 0;
      snapshotBest(state);
      // ML: record all currently assigned lessons as successes
      if (ctx.learning) {
        for (let i = 0; i < model.lessonCount; i++) {
          if (state.lessonAssigned[i]) {
            ctx.learning.onSuccess(model, i, state.lessonAssignedSlot[i], state.lessonAssignedRoom[i]);
          }
        }
      }
    }
    return;
  }

  // Pick the next lesson via MRV+degree + learned difficulty. If the chosen
  // lesson has 0 feasible candidates, REMOVE it from the active unassigned
  // set (treat as unplaceable for this branch) and recurse.
  const selected = selectByMrvDegree(model, state, unassigned, unassignedCount, ctx.branchSeed, ctx.depth, ctx.learning, ctx.domCache);
  if (selected < 0) return;
  if (ctx.lessonLabels && selected >= 0) {
    ctx.currentlyPlacingLabel = ctx.lessonLabels[selected];
  }

  // Phase 1 (audit fix #1) — recursion-safe candidates.
  // Each recursion level gets its own Int32Array; nested backtrack() calls can
  // never overwrite the parent's candidate list mid-iteration.
  if (!ctx.candidateScratchByDepth) ctx.candidateScratchByDepth = [];
  if (!ctx.candidateScratchByDepth[ctx.stackDepth]) {
    ctx.candidateScratchByDepth[ctx.stackDepth] = new Int32Array(maxCandidatesPerLesson(model));
  }
  const candidates = ctx.candidateScratchByDepth[ctx.stackDepth];
  let feasibleCount = fillFeasibleCandidates(model, state, selected, candidates);

  if (feasibleCount === 0) {
    // Record current state as best partial then skip this lesson. Only pay
    // for softScore (a dozen O(L) scans) when the entry count can actually
    // win — dead ends are frequent and most can't beat the best.
    const entries = state.assignedLessonCount;
    if (entries >= state.bestAssignedEntries) {
      const score = -softScore(model, state);
      if (entries > state.bestAssignedEntries ||
          (entries === state.bestAssignedEntries && score > state.bestSoftScore)) {
        state.bestSoftScore = score;
        state.bestAssignedEntries = entries;
        state.bestHardCount = unassignedCount;
        snapshotBest(state);
      }
    }
    // ML: record this lesson as a backtrack (will get priority next time)
    if (ctx.learning) ctx.learning.onBacktrack(selected);
    // Drop the 0-domain lesson from the active set, recurse, then restore.
    const reducedCount = removeFromUnassigned(unassigned, unassignedCount, selected);
    ctx.stackDepth += 1;
    backtrack(model, state, unassigned, reducedCount, ctx);
    ctx.stackDepth -= 1;
    addToUnassigned(unassigned, reducedCount, selected);
    ctx.backtracks += 1;
    return;
  }

  // ML: sort candidates by learned slot success rate (best slots first)
  // Phase 2b symmetry: tie-break by room canonical preference (lower = better)
  // Gapless day-shape preference (fillFeasibleCandidates) outranks both
  // sorts when active — re-sorting by slot here would silently discard it.
  const useGaplessPref = model.scorerFlags && model.scorerFlags.gaplessPref;
  if (ctx.learning && feasibleCount > 1 && !useGaplessPref) {
    const rates = new Float32Array(feasibleCount);
    for (let i = 0; i < feasibleCount; i++) {
      const slot = model.candidateSlot[candidates[i]];
      rates[i] = ctx.learning.getSlotSuccessRate(model, selected, slot);
    }
    // Simple insertion sort on rates (feasibleCount is typically small, <50)
    for (let i = 1; i < feasibleCount; i++) {
      const r = rates[i];
      const c = candidates[i];
      let j = i;
      while (j > 0 && rates[j - 1] < r) {
        rates[j] = rates[j - 1];
        candidates[j] = candidates[j - 1];
        j--;
      }
      rates[j] = r;
      candidates[j] = c;
    }
    // Override iterStep to be sequential (best-first order already learned)
    var iterStep = 1;
  } else if (feasibleCount > 1) {
    // Phase 2b: Without ML, sort by room canonical preference (symmetry breaking).
    // For same-slot candidates, prefer the canonical room (lowest in eq. class).
    // This prunes symmetric branches where room A↔B↔C are interchangeable.
    // With gapless preference active the key is (prefPenalty, slot, canon, room).
    const _pens = useGaplessPref ? new Int32Array(feasibleCount) : null;
    if (_pens) {
      const _hasSoftRel = model.lessonSoftRelIdx && model.lessonSoftRelIdx[selected];
      for (let i = 0; i < feasibleCount; i++) {
        const slot = model.candidateSlot[candidates[i]];
        _pens[i] = gaplessCandidatePref(model, state, selected, slot)
          + (_hasSoftRel ? softRelationPref(model, state, selected, slot) : 0);
      }
    }
    for (let i = 1; i < feasibleCount; i++) {
      const c = candidates[i];
      const cSlot = model.candidateSlot[c];
      const cRoom = model.candidateRoom[c];
      const cCanon = cRoom >= 0 ? model.roomEquivalenceClass[cRoom] : -1;
      const cPen = _pens ? _pens[i] : 0;
      let j = i;
      while (j > 0) {
        const pSlot = model.candidateSlot[candidates[j - 1]];
        const pRoom = model.candidateRoom[candidates[j - 1]];
        const pCanon = pRoom >= 0 ? model.roomEquivalenceClass[pRoom] : -1;
        const pPen = _pens ? _pens[j - 1] : 0;
        // Sort by: preference penalty, then slot ascending, then canonical
        // room ascending, then room ascending
        if (cPen < pPen ||
            (cPen === pPen && (cSlot < pSlot ||
            (cSlot === pSlot && cCanon < pCanon) ||
            (cSlot === pSlot && cCanon === pCanon && cRoom < pRoom)))) {
          candidates[j] = candidates[j - 1];
          if (_pens) _pens[j] = _pens[j - 1];
          j--;
        } else break;
      }
      candidates[j] = c;
      if (_pens) _pens[j] = cPen;
    }
    var iterStep = 1;
  } else {
    var iterStep = deterministicStep(mix32tie(ctx.branchSeed, selected << 1, ctx.depth), feasibleCount);
  }
  prioritizeParallelSlots(model, state, selected, candidates, feasibleCount);
  const reducedCount = removeFromUnassigned(unassigned, unassignedCount, selected);

  for (let offset = 0; offset < feasibleCount; offset++) {
    if (performance.now() >= ctx.deadlineMs ||
        (ctx.nodeCap > 0 && ctx.nodeBase + ctx.nodesVisited >= ctx.nodeCap)) { ctx.timedOut = true; break; }
    const idx = (offset * iterStep) % feasibleCount;
    const candidate = candidates[idx];
    const slot = model.candidateSlot[candidate];
    const room = model.candidateRoom[candidate];
    if (canPlace(model, state, selected, slot, room) !== null) continue;

    // ML: record slot attempt
    if (ctx.learning) ctx.learning.onSlotTried(selected, slot);

    const mark = ctx.undoStack.length;
    applyPlacement(model, state, selected, slot, room, ctx.undoStack);

    // MAC DISABLED: Mac propagation proved too aggressive for the multi-phase
    // solver architecture. It prevented placements that the iterative repair
    // phase would have resolved later. Re-enable with smarter heuristics if needed.
    // const macFailure = macPropagate(model, state, selected);
    // if (macFailure !== null) {
    //   undoToMark(model, state, ctx.undoStack, mark);
    //   ctx.macPruneCount = (ctx.macPruneCount || 0) + 1;
    //   continue;
    // }

    ctx.depth += 1;
    ctx.stackDepth += 1;
    backtrack(model, state, unassigned, reducedCount, ctx);
    ctx.stackDepth -= 1;
    ctx.depth -= 1;

    undoToMark(model, state, ctx.undoStack, mark);
    if (ctx.timedOut) break;
    if (state.bestAssignedEntries === model.lessonCount && state.bestHardCount === 0) break;
  }

  addToUnassigned(unassigned, reducedCount, selected);
  // ML: record that this lesson had to backtrack (hard to place)
  if (ctx.learning) ctx.learning.onBacktrack(selected);
  ctx.backtracks += 1;
}

// ---------------------------------------------------------------------------
// Iterative repair — min-conflicts + displacement chain post-processing.
//
// Why this exists: MRV+degree backtracking finds a CONSISTENT partial
// assignment, but on dense schedules (e.g. GD Goenka 951 lessons / 60 teachers
// / 30 sections / 8 periods × 6 days) it walks itself into corners and the
// 4-branch driver can leave 600+ lessons unplaced.
//
// Min-conflicts + displacement runs AFTER backtracking, on the materialised
// "best" assignment. For each unplaced lesson L:
//   1. Try direct feasible placement (any (slot, room) where canPlace == null).
//   2. If none feasible: pick the candidate with the FEWEST blocking lessons,
//      evict them, place L, and re-place each evicted lesson via the same
//      logic (bounded chain depth). Rolls back if the chain leaves more
//      lessons unplaced than it started with.
// ---------------------------------------------------------------------------

const REPAIR_MAX_CHAIN_DEPTH = 6;     // displacement chain length cap
const REPAIR_MAX_SLOTS_PER_LESSON = 512; // candidate cap per unplaced lesson
const REPAIR_NO_IMPROVE_BUDGET = 4;   // outer passes without progress → stop
const REPAIR_MAX_BLOCKERS = 3;        // skip candidate if >this many blockers

/**
 * Rebuild `state` live occupancy + scoring totals from the bestLessonAssigned*
 * snapshot. After `backtrack` returns to `solve()`, the undo stack has fully
 * unwound and `state.teacherOcc/classOcc/roomOcc` are zero — only the best*
 * arrays carry the placements. This helper re-applies them so iterative
 * repair has a live working state.
 */
function materializeBestIntoState(model, state) {
  // Clear live state — bestLessonAssigned is the new ground truth.
  state.teacherOcc.fill(0);
  state.classOcc.fill(0);
  if (state.classGroupOcc) state.classGroupOcc.fill(0);
  state.roomOcc.fill(0);
  if (state.classDayBldgMask) state.classDayBldgMask.fill(0);
  if (state.classDayBldgCount) state.classDayBldgCount.fill(0);
  if (state.roomSlotCount) state.roomSlotCount.fill(0);
  if (state.roomSlotStudents) state.roomSlotStudents.fill(0);
  if (state.classReservedPlaced) state.classReservedPlaced.fill(0);
  if (state.classSlotPlaced) state.classSlotPlaced.fill(0);
  if (state.teacherSliceOcc) state.teacherSliceOcc.fill(0);
  if (state.roomSliceOcc) state.roomSliceOcc.fill(0);
  if (state.classSliceGroupOcc) state.classSliceGroupOcc.fill(0);
  state.teacherDayLoad.fill(0);
  state.classDayLoad.fill(0);
  if (state.subjectSlotCount) state.subjectSlotCount.fill(0);
  state.classSubjectDayCount.fill(0);
  state.classSubjectTotalPlaced.fill(0);
  state.teacherLastPeriodCount.fill(0);
  state.teacherDistinctRooms.fill(0);
  state.teacherRoomUsage.fill(0);
  state.slotLoad.fill(0);
  state.lessonAssigned.fill(0);
  state.lessonAssignedSlot.fill(-1);
  state.lessonAssignedRoom.fill(-1);
  state.assignedLessonCount = 0;
  // Zero per-cell scoring buckets — applySingle() re-derives them.
  state.totalTeacherGap = 0;
  state.totalClassGap = 0;
  state.totalSubjectDistribution = 0;
  state.totalTeacherRoomStability = 0;
  state.totalTeacherConsecutiveOverload = 0;
  state.totalClassConsecutiveOverload = 0;
  state.totalTeacherLastPeriodOverflow = 0;
  state.totalPeriodLoadBalance = 0;
  state.teacherDayGap.fill(0);
  state.classDayGap.fill(0);
  state.teacherDayOverload.fill(0);
  state.classDayOverload.fill(0);
  state.subjectDayOverflow.fill(0);
  state.teacherRoomPenalty.fill(0);
  state.teacherLastOverflow.fill(0);
  state.totalSiblingDeficit = model.siblingTargetSum | 0;
  state.totalTeacherConsecHeavy = 0;
  state.teacherHeavyPenalty.fill(0);

  // Allocate inverse-occupancy arrays (used by repair to find blockers).
  const ts = model.teacherCount * model.totalSlots;
  const cs = model.classCount * model.totalSlots;
  const rs = model.roomCount * model.totalSlots;
  state.teacherSlotOccupant = new Int32Array(ts).fill(-1);
  state.classSlotOccupant = new Int32Array(cs).fill(-1);
  state.roomSlotOccupant = new Int32Array(rs).fill(-1);

  // Re-apply each placement from the snapshot.
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.bestLessonAssigned[i]) continue;
    const slot = state.bestLessonAssignedSlot[i];
    const roomIdx = state.bestLessonAssignedRoom[i];
    // Note: roomIdx may legitimately be -1 (no-room sentinel) — only skip on
    // unset slot. applySingle/removeSingle handle -1 correctly.
    if (slot < 0) continue;
    const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      applySingle(model, state, i, slot + off, roomIdx);
    }
    state.lessonAssigned[i] = 1;
    state.lessonAssignedSlot[i] = slot;
    state.lessonAssignedRoom[i] = roomIdx;
    state.assignedLessonCount += 1;
  }
  // Period-load total is computed from slotLoad in one sweep.
  refreshPeriodLoad(model, state);
}

/**
 * Walk lesson `lessonIdx`'s candidate list, counting blockers at each
 * (slot, room). Returns the best candidates first (fewest blockers).
 *
 * Each output entry: { candidateIdx, slot, room, blockers: Set<lessonIdx> }
 *  - blockers is empty → directly placeable (canPlace returns null).
 *  - blockers.size === 1 → single-eviction displacement.
 *  - blockers.size >= 2 → chain candidate (more disruptive).
 *
 * Hard-unsatisfiable candidates (fixed-slot mismatch, teacher-unavailable,
 * required-room-type) are dropped — those reasons cannot be repaired by
 * displacement. Returns up to REPAIR_MAX_SLOTS_PER_LESSON entries.
 */
function rankRepairCandidates(model, state, lessonIdx) {
  const start = model.lessonCandidateStart[lessonIdx];
  const count = model.lessonCandidateCount[lessonIdx];
  const out = [];
  for (let i = start; i < start + count; i++) {
    const slot = model.candidateSlot[i];
    const room = model.candidateRoom[i];
    const blockers = listBlockers(model, state, lessonIdx, slot, room);
    if (blockers === null) continue; // hard-infeasible / too many blockers
    out.push({ slot, room, blockers });
    if (out.length >= REPAIR_MAX_SLOTS_PER_LESSON * 2) break;
  }
  // Sort by blocker count ascending (0 = direct placement first).
  out.sort((a, b) => a.blockers.length - b.blockers.length);
  if (out.length > REPAIR_MAX_SLOTS_PER_LESSON) out.length = REPAIR_MAX_SLOTS_PER_LESSON;
  return out;
}

/**
 * Return a list of currently-placed lessons that block placing
 * (lessonIdx, slot, room). Returns `null` if the placement is hard-infeasible
 * (teacher unavailable, fixed-slot mismatch, lab-double OOB) — such candidates
 * cannot be repaired by displacement, only by giving up on that slot.
 *
 * Duplicates removed via set semantics (a lesson may block on multiple axes).
 */
function listBlockers(model, state, lessonIdx, slot, room, limit = REPAIR_MAX_BLOCKERS) {
  const d = model.slotDay[slot];
  const p = model.slotPeriod[slot];
  // Fixed-slot mismatch / OOB / unavailable are non-repairable.
  const fixed = model.lessonFixedSlot[lessonIdx];
  if (fixed >= 0 && fixed !== slot) return null;
  const span = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] === 1 ? 2 : 1);
  if (p + span > model.periodsPerDay) return null;
  if (model.hasNonTeacherTimeOff && nonTeacherTimeOffFailure(model, lessonIdx, room, d, p, span) !== null) return null;

  // Blocker lists are tiny (capped at REPAIR_MAX_BLOCKERS) — dedupe with a
  // linear scan instead of a Set, and bail as soon as the cap is exceeded
  // (such candidates are discarded by the displacement pass anyway). This
  // function is the repair phase's inner loop; allocation here was hot.
  const blockers = [];
  function addBlocker(occ) {
    if (occ < 0 || occ === lessonIdx) return true;
    if (model.lessonHardLock && model.lessonHardLock[occ]) return false;
    for (let i = 0; i < blockers.length; i++) if (blockers[i] === occ) return true;
    blockers.push(occ);
    return blockers.length <= limit;
  }

  const teacherStart = model.lessonTeacherStart[lessonIdx];
  const teacherCount = model.lessonTeacherCount[lessonIdx];
  const classStart = model.lessonClassStart[lessonIdx];
  const classCount = model.lessonClassCount[lessonIdx];

  for (let offset = 0; offset < span; offset++) {
    const s = slot + offset;
    const pCur = p + offset;
    for (let k = 0; k < teacherCount; k++) {
      const t = model.lessonTeacherFlat[teacherStart + k];
      const td = t * model.days + d;
      if ((model.teacherAvailabilityMask[td] & ((1 << pCur) >>> 0)) === 0) return null;
      if (!addBlocker(state.teacherSlotOccupant[t * model.totalSlots + s])) return null;
    }
    for (let k = 0; k < classCount; k++) {
      const c = model.lessonClassFlat[classStart + k];
      if (model.scorerFlags?.teacherPos) {
        const maskVal = model.classTeacherPosMask[(c * model.days + d) * model.periodsPerDay + pCur];
        if (maskVal === 2 && !model.lessonParallelHrExempt?.[lessonIdx]?.has(c)) {
          const hr = model.classHomeroomTeacher[c];
          let hasHr = false;
          for (let j = 0; j < teacherCount; j++) {
            if (model.lessonTeacherFlat[teacherStart + j] === hr) { hasHr = true; break; }
          }
          if (!hasHr) return null;
        }
      }
      if (!addBlocker(state.classSlotOccupant[c * model.totalSlots + s])) return null;
    }
    if (room >= 0) {
      if (!addBlocker(state.roomSlotOccupant[room * model.totalSlots + s])) return null;
    }
  }

  // Subject-order conflicts can be repaired by moving the partner even when
  // the two lessons share no teacher, class or room. Locked partners stay put.
  const before = model.lessonOrderedBefore[lessonIdx];
  if (before) for (const partner of before) {
    if (!state.lessonAssigned[partner]) continue;
    const ps = state.lessonAssignedSlot[partner];
    if (model.slotDay[ps] !== d || p + span > model.slotPeriod[ps]) {
      if (!addBlocker(partner)) return null;
    }
  }
  const after = model.lessonOrderedAfter[lessonIdx];
  if (after) for (const partner of after) {
    if (!state.lessonAssigned[partner]) continue;
    const ps = state.lessonAssignedSlot[partner];
    const partnerSpan = model.lessonSpan ? model.lessonSpan[partner] : (model.lessonLabDouble[partner] ? 2 : 1);
    if (model.slotDay[ps] !== d || model.slotPeriod[ps] + partnerSpan > p) {
      if (!addBlocker(partner)) return null;
    }
  }
  return blockers;
}

/**
 * Place lessonIdx via direct placement if possible, otherwise via
 * displacement chain. Returns true on success.
 *
 * Algorithm (per spec):
 *   1. Rank candidate (slot, room) by blocker count.
 *   2. First pass: try blocker-count == 0 (direct). If any works, place + return.
 *   3. Second pass: try blocker-count > 0 (displacement). For each candidate:
 *        - Evict the blockers (track in undo).
 *        - Place lessonIdx.
 *        - Recursively try to place each evicted blocker (chainDepth + 1).
 *        - If all blockers re-placed: commit. If any fail: rollback.
 *   4. If nothing works: return false (leave lessonIdx unplaced).
 *
 * Chain-depth cap prevents infinite cycles when a lesson L1 displaces L2
 * which can only fit by displacing L1 again. Beyond REPAIR_MAX_CHAIN_DEPTH,
 * recursive placement falls back to direct-only.
 */
function tryPlaceViaRepair(model, state, lessonIdx, chainDepth, evictedThisChain, deadlineMs) {
  if (performance.now() >= deadlineMs) return false;
  if (state.lessonAssigned[lessonIdx]) return true;

  const candidates = rankRepairCandidates(model, state, lessonIdx);
  if (candidates.length === 0) return false;

  // First pass: directly placeable candidates.
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (c.blockers.length !== 0) break; // sorted: zeros come first
    if (canPlace(model, state, lessonIdx, c.slot, c.room) === null) {
      applyPlacement(model, state, lessonIdx, c.slot, c.room, null);
      return true;
    }
  }

  // At the chain-depth cap, only allow direct placement (which we just
  // exhausted). Bail to avoid runaway recursion.
  if (chainDepth >= REPAIR_MAX_CHAIN_DEPTH) return false;

  // Second pass: displacement.
  for (let i = 0; i < candidates.length; i++) {
    if (performance.now() >= deadlineMs) return false;
    const c = candidates[i];
    if (c.blockers.length === 0) continue; // already tried in pass 1
    // Don't allow displacement of lessons that are part of this chain — that
    // would re-introduce the lesson we just evicted.
    let valid = true;
    for (let k = 0; k < c.blockers.length; k++) {
      if (evictedThisChain.has(c.blockers[k])) { valid = false; break; }
    }
    if (!valid) continue;
    // Multi-blocker displacement is more disruptive; cap to keep recursion bounded.
    if (c.blockers.length > REPAIR_MAX_BLOCKERS) continue;

    // Snapshot evicted lessons' (slot, room) so we can restore on rollback.
    // room may be -1 (no-room sentinel) — that's legitimate; only slot < 0
    // means the lesson isn't actually placed.
    const evicted = [];
    for (let k = 0; k < c.blockers.length; k++) {
      const b = c.blockers[k];
      const bs = state.lessonAssignedSlot[b];
      const br = state.lessonAssignedRoom[b];
      if (bs < 0) continue;
      const bSpan = model.lessonSpan ? model.lessonSpan[b] : (model.lessonLabDouble[b] === 1 ? 2 : 1);
      for (let off = 0; off < bSpan; off++) {
        removeSingle(model, state, b, bs + off, br);
      }
      state.lessonAssignedSlot[b] = -1;
      state.lessonAssignedRoom[b] = -1;
      state.lessonAssigned[b] = 0;
      state.assignedLessonCount -= 1;
      evicted.push({ idx: b, slot: bs, room: br });
      evictedThisChain.add(b);
    }

    // Now place lessonIdx (should fit if blockers were the only obstacle).
    if (canPlace(model, state, lessonIdx, c.slot, c.room) !== null) {
      // Should be rare; rollback. Guard with canPlace to avoid placing on
      // top of a lesson that was placed by an earlier chain step.
      for (let k = evicted.length - 1; k >= 0; k--) {
        const e = evicted[k];
        if (canPlace(model, state, e.idx, e.slot, e.room) === null) {
          applyPlacement(model, state, e.idx, e.slot, e.room, null);
        }
        evictedThisChain.delete(e.idx);
      }
      continue;
    }
    applyPlacement(model, state, lessonIdx, c.slot, c.room, null);

    // Try to re-place each evicted lesson elsewhere via recursion.
    let allRehomed = true;
    for (let k = 0; k < evicted.length; k++) {
      const e = evicted[k];
      if (!tryPlaceViaRepair(model, state, e.idx, chainDepth + 1, evictedThisChain, deadlineMs)) {
        allRehomed = false;
        break;
      }
    }

    if (allRehomed) {
      // Commit: leave evictedThisChain populated for the caller's bookkeeping.
      for (let k = 0; k < evicted.length; k++) evictedThisChain.delete(evicted[k].idx);
      return true;
    }

    // Rollback: undo lessonIdx, undo any re-homes (handled by recursion's own
    // rollback), restore original positions of all evicted.
    if (state.lessonAssigned[lessonIdx]) {
      const ls = state.lessonAssignedSlot[lessonIdx];
      const lr = state.lessonAssignedRoom[lessonIdx];
      const lSpan = model.lessonSpan ? model.lessonSpan[lessonIdx] : (model.lessonLabDouble[lessonIdx] === 1 ? 2 : 1);
      for (let off = 0; off < lSpan; off++) {
        removeSingle(model, state, lessonIdx, ls + off, lr);
      }
      state.lessonAssignedSlot[lessonIdx] = -1;
      state.lessonAssignedRoom[lessonIdx] = -1;
      state.lessonAssigned[lessonIdx] = 0;
      state.assignedLessonCount -= 1;
    }
    // Un-place any of the previously-evicted lessons that got re-placed
    // (recursive calls may have rehomed some before bailing).
    for (let k = 0; k < evicted.length; k++) {
      const e = evicted[k];
      if (state.lessonAssigned[e.idx]) {
        const ns = state.lessonAssignedSlot[e.idx];
        const nr = state.lessonAssignedRoom[e.idx];
        const eSpan = model.lessonSpan ? model.lessonSpan[e.idx] : (model.lessonLabDouble[e.idx] === 1 ? 2 : 1);
        for (let off = 0; off < eSpan; off++) {
          removeSingle(model, state, e.idx, ns + off, nr);
        }
        state.lessonAssignedSlot[e.idx] = -1;
        state.lessonAssignedRoom[e.idx] = -1;
        state.lessonAssigned[e.idx] = 0;
        state.assignedLessonCount -= 1;
      }
    }
    // Restore original positions. canPlace re-check is required: during
    // recursion (line 2597) the chain may have placed OTHER lessons at
    // these original slots, and applyPlacement without a guard would
    // commit a conflicting overlay. Before this guard the post-solve
    // scrubber dropped ~30 placements per real-school cold solve — the
    // source of the "1198/1240 stuck around 97%" symptom on
    // sample-school (4).xml. If a slot is no longer free, leave the lesson
    // unplaced; backtrack will retry via its normal candidate list.
    for (let k = 0; k < evicted.length; k++) {
      const e = evicted[k];
      if (canPlace(model, state, e.idx, e.slot, e.room) === null) {
        applyPlacement(model, state, e.idx, e.slot, e.room, null);
      }
      evictedThisChain.delete(e.idx);
    }
  }
  return false;
}

/**
 * Outer iterative-repair driver. Materialises the best snapshot into the
 * live state, then loops over unplaced lessons trying repair-placement.
 * On stagnation, evicts K random placed lessons (CLASSIC `improveByRandomRestart`
 * parity) to escape local minima, then resumes.
 *
 * Stops on:
 *   - all lessons placed
 *   - deadline reached
 *   - REPAIR_NO_IMPROVE_BUDGET stagnant passes AND restart budget exhausted
 *
 * Returns the number of additional lessons placed (≥ 0).
 */
// Re-solve just the cards directly blocking a missing occurrence. A move
// is committed only after every displaced card has a legal new home.
// The small undo trail keeps unrelated placements and locks untouched.
function repairNeighborhood(m, s, target, deadline) {
  if (m.multiSlice || s.lessonAssigned[target]) return false;
  const start = m.lessonCandidateStart[target], count = m.lessonCandidateCount[target];
  const options = [];
  for (let j = start; j < start + count && performance.now() < deadline; j++) {
    const slot = m.candidateSlot[j], room = m.candidateRoom[j];
    const blockers = listBlockers(m, s, target, slot, room, 8);
    if (!blockers || blockers.some(i => m.lessonFixedSlot[i] >= 0 || m.lessonHardLock[i])) continue;
    options.push({ slot, room, blockers });
  }
  options.sort((a,b) => a.blockers.length - b.blockers.length);
  let checks = 0;
  for (const {slot,room,blockers} of options) {
    if (performance.now() >= deadline || checks >= 4096) break;
    const old = blockers.map(lessonIdx => ({lessonIdx, slot:s.lessonAssignedSlot[lessonIdx],
      roomIdx:s.lessonAssignedRoom[lessonIdx]}));
    for (const record of old) undoPlacement(m, s, record);
    const trail = [];
    function rehome(left) {
      if (!left.length) return true;
      let selected, choices;
      for (const i of left) {
        const feasible = [];
        const begin = m.lessonCandidateStart[i];
        for (let j = begin; j < begin + m.lessonCandidateCount[i]; j++) {
          if (++checks > 4096 || performance.now() >= deadline) return false;
          if (canPlace(m,s,i,m.candidateSlot[j],m.candidateRoom[j]) === null) feasible.push(j);
          if (choices && feasible.length >= choices.length) break;
        }
        if (!feasible.length) return false;
        if (!choices || feasible.length < choices.length) { selected = i; choices = feasible; }
      }
      const rest = left.filter(i => i !== selected);
      for (const j of choices) {
        if (performance.now() >= deadline) break;
        const mark = trail.length;
        applyPlacement(m,s,selected,m.candidateSlot[j],m.candidateRoom[j],trail);
        if (rehome(rest)) return true;
        undoToMark(m,s,trail,mark);
      }
      return false;
    }
    if (canPlace(m,s,target,slot,room) === null) {
      applyPlacement(m,s,target,slot,room,trail);
      if (rehome(blockers)) return true;
    }
    undoToMark(m,s,trail,0);
    for (const r of old) applyPlacement(m,s,r.lessonIdx,r.slot,r.roomIdx,null);
  }
  return false;
}

// Densely occupied classes rarely have a free destination. Exchange two
// lessons in the same class, occasionally moving into a free slot instead.
// Keep the best feasible snapshot while cooling through temporary setbacks.
function dayTeachingGaps32(mask, teachMask) {
  if (mask === 0) return 0;
  const tz = 31 - Math.clz32(mask & -mask);
  const hi = 31 - Math.clz32(mask);
  if (hi <= tz) return 0;
  const spanMask = ((hi >= 31 ? 0xffffffff : ((1 << (hi + 1)) - 1)) ^ ((1 << tz) - 1)) >>> 0;
  return popcount32((spanMask & ~mask & teachMask) >>> 0);
}

function dayConsecCost32(mask, limit, ppd) {
  if (limit <= 0 || mask === 0) return 0;
  const dayMask = ppd >= 32 ? 0xffffffff : ((1 << ppd) - 1) >>> 0;
  let m = (mask & dayMask) >>> 0;
  let pen = 0;
  while (m !== 0) {
    const tz = 31 - Math.clz32(m & -m);
    m >>>= tz;
    let run = 0;
    while ((m & 1) === 1) { run++; m >>>= 1; }
    if (run > limit) {
      const ex = run - limit;
      pen += 1200 * ex * ex + 800 * ex;
    }
  }
  return pen;
}

function balanceComplete(m, s, deadline, seed, score) {
  const groups = Array.from({ length: m.classCount }, () => []);
  const groupsBySpan = Array.from({ length: m.classCount }, () => new Map());
  const eligible = [];
  const bundles = new Map();
  const bundleTeachers = new Map();
  for (let i = 0; i < m.lessonCount; i++) {
    const members = [i, ...(m.lessonParallel[i] || [])];
    const c = m.lessonClassFlat[m.lessonClassStart[i]];
    if (
      members.some(
        (k) =>
          k < i ||
          m.lessonHardLock[k] ||
          m.lessonFixedSlot[k] >= 0 ||
          m.lessonClassCount[k] !== 1 ||
          m.lessonClassFlat[m.lessonClassStart[k]] !== c ||
          !m.lessonCandidateCount[k] ||
          s.lessonAssignedSlot[k] !== s.lessonAssignedSlot[i],
      )
    )
      continue;
    // Preserve required class-teacher positions even when a move would
    // leave the old slot empty (canPlace checks only the destination).
    const slot = s.lessonAssignedSlot[i];
    const offset = (c * m.days + m.slotDay[slot]) * m.periodsPerDay + m.slotPeriod[slot];
    if (members.some((k) => m.classTeacherPosMask.subarray(offset, offset + m.lessonSpan[k]).includes(2)))
      continue;
    bundles.set(i, members);
    groups[c].push(i);
    const sp = m.lessonSpan[i];
    if (!groupsBySpan[c].has(sp)) groupsBySpan[c].set(sp, []);
    groupsBySpan[c].get(sp).push(i);
    const tSet = [];
    for (const k of members) {
      const ts = m.lessonTeacherStart[k], te = ts + m.lessonTeacherCount[k];
      for (let ti = ts; ti < te; ti++) {
        const t = m.lessonTeacherFlat[ti];
        if (!tSet.includes(t)) tSet.push(t);
      }
    }
    bundleTeachers.set(i, tSet);
    eligible.push(i);
  }
  if (!eligible.length) return 0;

  const ppd = m.periodsPerDay;
  const fullDayMask = ppd >= 32 ? 0xffffffff : ((1 << ppd) - 1) >>> 0;
  const dayTeachMasks = new Uint32Array(m.days);
  for (let d = 0; d < m.days; d++) {
    const wm = m.weekdayMasks ? m.weekdayMasks[d] : fullDayMask;
    dayTeachMasks[d] = (wm & fullDayMask) >>> 0;
  }

  const tConsecLimit = new Int32Array(m.teacherCount);
  const tIdealMax = new Int32Array(m.teacherCount);
  const tAvailDayMask = new Uint8Array(m.teacherCount * m.days);
  for (let t = 0; t < m.teacherCount; t++) {
    tConsecLimit[t] = m.teacherMaxConsec && m.teacherMaxConsec[t] > 0 ? m.teacherMaxConsec[t] : 4;
    let availDays = 0, weeklyLoad = 0;
    const base = t * m.days;
    for (let d = 0; d < m.days; d++) {
      const td = base + d;
      weeklyLoad += s.teacherDayLoad[td];
      const av = m.teacherAvailabilityMask ? (m.teacherAvailabilityMask[td] & dayTeachMasks[d]) : dayTeachMasks[d];
      if (av !== 0) { tAvailDayMask[td] = 1; availDays++; }
    }
    tIdealMax[t] = Math.ceil(weeklyLoad / Math.max(1, availDays));
  }

  // canPlace rejects the wrong teacher but cannot require that an
  // otherwise empty slot is filled. Prefer filling those slots first.
  const required = new Uint32Array(s.classOcc.length);
  // p397: track exact (class, slot, homeroomTeacher) entries for preferred-mode
  // classTeacherPos so cost(), isWorkloadPerfect(), and refreshHot() verify the
  // homeroom teacher is actually teaching *that* class at the marked slot (not
  // merely busy in another class) and do not exit polish early when misses remain.
  const preferredCtSlots = [];
  const hrLessonsByClass = new Map();
  m.classTeacherPosMask.forEach((mode, index) => {
    const cd = Math.floor(index / ppd), p = index % ppd, bit = 1 << p;
    if (mode === 2) {
      required[cd] |= bit;
    } else if (mode === 1) {
      const cIdx = Math.floor(cd / m.days);
      const d = cd % m.days;
      const hr = m.classHomeroomTeacher[cIdx];
      if (hr >= 0) {
        preferredCtSlots.push({ cIdx, slot: d * ppd + p, hr, td: hr * m.days + d, bit });
        if (!hrLessonsByClass.has(cIdx)) {
          const list = [];
          for (let l = 0; l < m.lessonCount; l++) {
            let hasC = false, hasT = false;
            const cs = m.lessonClassStart[l], ce = cs + m.lessonClassCount[l];
            for (let ci = cs; ci < ce; ci++) if (m.lessonClassFlat[ci] === cIdx) { hasC = true; break; }
            if (!hasC) continue;
            const ts = m.lessonTeacherStart[l], te = ts + m.lessonTeacherCount[l];
            for (let ti = ts; ti < te; ti++) if (m.lessonTeacherFlat[ti] === hr) { hasT = true; break; }
            if (hasT) list.push(l);
          }
          hrLessonsByClass.set(cIdx, list);
        }
      }
    }
  });
  const preferredCtMisses = () => {
    if (!preferredCtSlots.length) return 0;
    let misses = 0;
    for (let idx = 0; idx < preferredCtSlots.length; idx++) {
      const entry = preferredCtSlots[idx];
      if ((s.teacherOcc[entry.td] & entry.bit) === 0) { misses++; continue; }
      const list = hrLessonsByClass.get(entry.cIdx);
      let covered = false;
      if (list) {
        for (let k = 0; k < list.length; k++) {
          const l = list[k];
          const sl = s.lessonAssignedSlot[l];
          if (sl >= 0 && entry.slot >= sl && entry.slot < sl + m.lessonSpan[l]) {
            covered = true;
            break;
          }
        }
      }
      if (!covered) misses++;
    }
    return misses;
  };

  const hasClassNeedsPrep = !!(m.classMaxNeedsPrep && m.subjectHomeworkPrep &&
    m.classMaxNeedsPrep.some((v) => v >= 0) && m.subjectHomeworkPrep.some((v) => v > 0));
  const prepLessons = [];
  if (hasClassNeedsPrep) {
    for (let i = 0; i < m.lessonCount; i++) {
      const subj = m.lessonSubject[i];
      if (subj >= 0 && m.subjectHomeworkPrep[subj]) prepLessons.push(i);
    }
  }
  const prepDayCount = hasClassNeedsPrep ? new Uint16Array(m.classCount * m.days) : null;
  const classNeedsPrepExcess = () => {
    if (!hasClassNeedsPrep) return 0;
    prepDayCount.fill(0);
    for (let idx = 0; idx < prepLessons.length; idx++) {
      const l = prepLessons[idx];
      if (!s.lessonAssigned[l]) continue;
      const sl = s.lessonAssignedSlot[l];
      if (sl < 0) continue;
      const d = m.slotDay[sl];
      const cStart = m.lessonClassStart[l];
      const cCount = m.lessonClassCount[l];
      for (let k = 0; k < cCount; k++) {
        const c = m.lessonClassFlat[cStart + k];
        if (c >= 0) prepDayCount[c * m.days + d] += 1;
      }
    }
    let excess = 0;
    for (let c = 0; c < m.classCount; c++) {
      const limit = m.classMaxNeedsPrep[c];
      if (limit < 0) continue;
      const base = c * m.days;
      for (let d = 0; d < m.days; d++) {
        const n = prepDayCount[base + d];
        if (n > limit) excess += n - limit;
      }
    }
    return excess;
  };

  const hasAdvOrSoftRels = !!((m.advRels && m.advRels.length) || (m.softRels && m.softRels.length));
  const relLessonMask = hasAdvOrSoftRels ? new Uint8Array(m.lessonCount) : null;
  if (hasAdvOrSoftRels) {
    if (m.advRels) {
      for (let r = 0; r < m.advRels.length; r++) {
        const idxs = m.advRels[r].lessonIdxs;
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) relLessonMask[idxs[k]] = 1;
      }
    }
    if (m.softRels) {
      for (let r = 0; r < m.softRels.length; r++) {
        const idxs = m.softRels[r].flatIndices;
        if (!idxs) continue;
        for (let k = 0; k < idxs.length; k++) relLessonMask[idxs[k]] = 1;
      }
    }
  }

  const cost = () => {
    // Keep soft preferredCt (1200), classMinPerDay (1350), teacherMinPerDay (1400),
    // and classNeedsPrep (1450) below consecutive-overload (2000+) so soft preferences
    // never trade away a teacher consecutive-period violation.
    let value = 900 * s.totalSiblingDeficit + 1200 * preferredCtMisses() + 1450 * classNeedsPrepExcess();
    if (m.scorerFlags && m.scorerFlags.lunch) value += 1100 * classLunchWindowPenalty(m, s);
    if (m.scorerFlags && m.scorerFlags.classMaxDaysWeek) value += 1500 * classMaxDaysWeekPenalty(m, s);
    if (m.scorerFlags && m.scorerFlags.tentativeCap) value += 3000 * conditionalCapPenalty(m, s);
    if (m.scorerFlags && m.scorerFlags.subjectCardDist) value += 1200 * subjectCardDistPenalty(m, s);
    if (hasAdvOrSoftRels) value += 1800 * (advancedRelationPenalty(m, s) + softRelationPenalty(m, s));
    for (let cd = 0; cd < s.classDayGap.length; cd++) {
      const cIdx = Math.floor(cd / m.days);
      value += 1000000 * popcount32(required[cd] & ~s.classOcc[cd]);
      if (m.classManualnyBlok[cIdx]) value += 20000 * s.classDayGap[cd];
      const cl = s.classDayLoad[cd];
      const cMinFloor = m.classMinPerDay ? m.classMinPerDay[cIdx] : -1;
      if (cMinFloor > 0 && cl > 0 && cl < cMinFloor) value += 1350 * (cMinFloor - cl);
      value += 20 * cl * cl;
    }
    for (let t = 0; t < m.teacherCount; t++) {
      const limit = tConsecLimit[t];
      const ideal = tIdealMax[t];
      let tMin = 99, tMax = 0;
      const base = t * m.days;
      for (let d = 0; d < m.days; d++) {
        const td = base + d;
        const load = s.teacherDayLoad[td];
        if (tAvailDayMask[td]) {
          if (load < tMin) tMin = load;
          if (load > tMax) tMax = load;
        }
        const occ = s.teacherOcc[td];
        if (!occ) continue;
        const gaps = dayTeachingGaps32(occ, dayTeachMasks[d]);
        const ov = dayConsecCost32(occ, limit, ppd);
        const excess = load > ideal ? load - ideal : 0;
        const minFloor = m.teacherMinPerDay ? m.teacherMinPerDay[t] : -1;
        const under = (minFloor > 0 && load > 0 && load < minFloor) ? (minFloor - load) : 0;
        value += ov + 1400 * under + 600 * Math.max(0, gaps - 1) + 320 * gaps + 25 * excess * excess + 6 * load * load;
      }
      if (tMax > tMin) value += 15 * (tMax - tMin);
    }
    return value;
  };

  const isWorkloadPerfect = () => {
    if (preferredCtMisses() > 0) return false;
    if (classNeedsPrepExcess() > 0) return false;
    if (m.scorerFlags && m.scorerFlags.lunch && classLunchWindowPenalty(m, s) > 0) return false;
    if (m.scorerFlags && m.scorerFlags.classMaxDaysWeek && classMaxDaysWeekPenalty(m, s) > 0) return false;
    if (m.scorerFlags && m.scorerFlags.tentativeCap && conditionalCapPenalty(m, s) > 0) return false;
    if (m.scorerFlags && m.scorerFlags.subjectCardDist && subjectCardDistPenalty(m, s) > 0) return false;
    if (hasAdvOrSoftRels && (advancedRelationPenalty(m, s) > 0 || softRelationPenalty(m, s) > 0)) return false;
    for (let cd = 0; cd < s.classDayGap.length; cd++) {
      const cIdx = Math.floor(cd / m.days);
      if (required[cd] & ~s.classOcc[cd]) return false;
      if (m.classManualnyBlok[cIdx] && s.classDayGap[cd] > 0) return false;
      const cMinFloor = m.classMinPerDay ? m.classMinPerDay[cIdx] : -1;
      const cl = s.classDayLoad[cd];
      if (cMinFloor > 0 && cl > 0 && cl < cMinFloor) return false;
    }
    for (let t = 0; t < m.teacherCount; t++) {
      const limit = tConsecLimit[t], ideal = tIdealMax[t], base = t * m.days;
      for (let d = 0; d < m.days; d++) {
        const td = base + d;
        const load = s.teacherDayLoad[td];
        if (load > ideal) return false;
        const minFloor = m.teacherMinPerDay ? m.teacherMinPerDay[t] : -1;
        if (minFloor > 0 && load > 0 && load < minFloor) return false;
        const occ = s.teacherOcc[td];
        if (!occ) continue;
        if (dayTeachingGaps32(occ, dayTeachMasks[d]) > 0) return false;
        if (dayConsecCost32(occ, limit, ppd) > 0) return false;
      }
    }
    return true;
  };

  // Front-load possible repairs. Random exchanges alone can spend the
  // entire short run without ever selecting the single empty period.
  const repairs = [];
  for (let cd = 0; cd < required.length; cd++) {
    const c = Math.floor(cd / m.days);
    const mask = s.classOcc[cd];
    for (let p = 0; p < ppd; p++) {
      if ((mask >>> p) & 1) continue;
      const inside = p > 0 && p < 31 && (mask & ((1 << p) - 1)) && (mask >>> (p + 1));
      if (!((required[cd] >>> p) & 1) && !(inside && m.classManualnyBlok[c])) continue;
      const slot = (cd % m.days) * ppd + p;
      for (const i of groups[c]) repairs.push({ i, slot });
    }
  }

  let hotEligible = [];
  const refreshHot = () => {
    const hotTeachers = new Uint8Array(m.teacherCount);
    for (let t = 0; t < m.teacherCount; t++) {
      const limit = tConsecLimit[t], ideal = tIdealMax[t], base = t * m.days;
      for (let d = 0; d < m.days; d++) {
        const td = base + d;
        const occ = s.teacherOcc[td];
        const minFloor = m.teacherMinPerDay ? m.teacherMinPerDay[t] : -1;
        if (s.teacherDayLoad[td] > ideal || (minFloor > 0 && s.teacherDayLoad[td] > 0 && s.teacherDayLoad[td] < minFloor) || (occ && (dayTeachingGaps32(occ, dayTeachMasks[d]) > 0 || dayConsecCost32(occ, limit, ppd) > 0))) {
          hotTeachers[t] = 1;
          break;
        }
      }
    }
    if (preferredCtSlots.length) {
      for (let idx = 0; idx < preferredCtSlots.length; idx++) {
        const entry = preferredCtSlots[idx];
        const list = hrLessonsByClass.get(entry.cIdx);
        let covered = false;
        if (list) {
          for (let k = 0; k < list.length; k++) {
            const l = list[k];
            const sl = s.lessonAssignedSlot[l];
            if (sl >= 0 && entry.slot >= sl && entry.slot < sl + m.lessonSpan[l]) {
              covered = true;
              break;
            }
          }
        }
        if (!covered) hotTeachers[entry.hr] = 1;
      }
    }
    const hotClasses = new Uint8Array(m.classCount);
    let anyHotClass = false;
    if (m.classMinPerDay) {
      for (let cd = 0; cd < s.classDayLoad.length; cd++) {
        const cIdx = Math.floor(cd / m.days);
        const cMinFloor = m.classMinPerDay[cIdx];
        const cl = s.classDayLoad[cd];
        if (cMinFloor > 0 && cl > 0 && cl < cMinFloor) {
          hotClasses[cIdx] = 1;
          anyHotClass = true;
        }
      }
    }
    if (hasClassNeedsPrep && classNeedsPrepExcess() > 0) {
      for (let c = 0; c < m.classCount; c++) {
        const limit = m.classMaxNeedsPrep[c];
        if (limit < 0) continue;
        const base = c * m.days;
        for (let d = 0; d < m.days; d++) {
          if (prepDayCount[base + d] > limit) {
            hotClasses[c] = 1;
            anyHotClass = true;
            break;
          }
        }
      }
    }
    if (m.scorerFlags && m.scorerFlags.lunch && classLunchWindowPenalty(m, s) > 0) {
      for (let c = 0; c < m.classCount; c++) {
        if (m.classLunchMask && m.classLunchMask[c]) {
          hotClasses[c] = 1;
          anyHotClass = true;
        }
      }
    }
    const hotRels = hasAdvOrSoftRels && (advancedRelationPenalty(m, s) > 0 || softRelationPenalty(m, s) > 0);
    hotEligible = [];
    for (const i of eligible) {
      const ts = bundleTeachers.get(i);
      let hot = !!(ts && ts.some((t) => hotTeachers[t]));
      if (!hot && anyHotClass) {
        const cStart = m.lessonClassStart[i];
        const cCount = m.lessonClassCount[i];
        for (let k = 0; k < cCount; k++) {
          if (hotClasses[m.lessonClassFlat[cStart + k]]) { hot = true; break; }
        }
      }
      if (!hot && hotRels && relLessonMask[i]) hot = true;
      if (hot) hotEligible.push(i);
    }
  };
  refreshHot();

  const start = performance.now(),
    width = deadline - start;
  const iterations = Math.min(500000, eligible.length * 4000);
  let current = cost(),
    best = current,
    gains = 0,
    lastBestStep = 0;
  const relationCost = () => softRelationPenalty(m, s) + advancedRelationPenalty(m, s);
  const maxRelation = relationCost();
  const spread = s.totalSiblingDeficit;
  // cost() replaces the general gap, run and period-load terms. Everything
  // else in the full score is a preference the school set: never worsen it.
  const preferenceCost = () => {
    const w = m.weights;
    const w0 = w[0] || 1;
    return score() - s.totalTeacherGap * w[0] - s.totalClassGap * w[1] -
      s.totalTeacherConsecutiveOverload * w[4] - s.totalClassConsecutiveOverload * w[5] -
      s.totalPeriodLoadBalance * w[7] - s.totalTeacherConsecHeavy * w[9] - s.totalSiblingDeficit * w[10] -
      classMinPerDayPenalty(m, s) * w0 - teacherMinPerDayPenalty(m, s) * w0 -
      classNeedsPrepPenalty(m, s) * w0 * 10 -
      classLunchWindowPenalty(m, s) * (w[1] || 1);
  };
  const maxPreference = preferenceCost();
  const pick = (n) => Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const slotOf = (i) => ({ lessonIdx: i, slot: s.lessonAssignedSlot[i], roomIdx: s.lessonAssignedRoom[i] });
  const allowed = (i, slot, r) => {
    const end = m.lessonCandidateStart[i] + m.lessonCandidateCount[i];
    for (let k = m.lessonCandidateStart[i]; k < end; k++)
      if (m.candidateSlot[k] === slot && m.candidateRoom[k] === r) return true;
    return false;
  };
  const put = (a) => applyPlacement(m, s, a.lessonIdx, a.slot, a.roomIdx, null);
  const fits = (a) => canPlace(m, s, a.lessonIdx, a.slot, a.roomIdx) === null;

  const findAdjSingle = (c, slot, excludeIdx) => {
    const singles = groupsBySpan[c].get(1);
    if (!singles) return -1;
    for (const k of singles) {
      if (k !== excludeIdx && s.lessonAssignedSlot[k] === slot) return k;
    }
    return -1;
  };

  // O(1) lookup tables for Kempe-chain construction, kept in sync with
  // state `s` via `put` and `unput` inside balanceComplete.
  const bundleOfLesson = new Int32Array(m.lessonCount).fill(-1);
  for (const [lead, members] of bundles.entries()) {
    for (const k of members) bundleOfLesson[k] = lead;
  }
  const slotTeacherLead = new Int32Array(m.teacherCount * m.totalSlots).fill(-2);
  const slotClassLead = new Int32Array(m.classCount * m.totalSlots).fill(-2);
  const slotRoomLead = m.roomCount > 0 ? new Int32Array(m.roomCount * m.totalSlots).fill(-2) : null;
  const rebuildIndex = () => {
    slotTeacherLead.fill(-2);
    slotClassLead.fill(-2);
    if (slotRoomLead) slotRoomLead.fill(-2);
    for (let l = 0; l < m.lessonCount; l++) {
      const sl = s.lessonAssignedSlot[l];
      if (sl < 0) continue;
      const lead = bundleOfLesson[l]; // -1 if locked/ineligible
      const span = m.lessonSpan[l];
      const cs = m.lessonClassStart[l], ce = cs + m.lessonClassCount[l];
      const ts = m.lessonTeacherStart[l], te = ts + m.lessonTeacherCount[l];
      const r = s.lessonAssignedRoom[l];
      for (let off = 0; off < span; off++) {
        const cur = sl + off;
        for (let ci = cs; ci < ce; ci++) {
          const idx = m.lessonClassFlat[ci] * m.totalSlots + cur;
          if (slotClassLead[idx] === -2 || lead < 0) slotClassLead[idx] = lead;
        }
        for (let ti = ts; ti < te; ti++) {
          const idx = m.lessonTeacherFlat[ti] * m.totalSlots + cur;
          if (slotTeacherLead[idx] === -2 || lead < 0) slotTeacherLead[idx] = lead;
        }
        if (slotRoomLead && r >= 0 && (!m.roomMaxLessons || m.roomMaxLessons[r] <= 1)) {
          const idx = r * m.totalSlots + cur;
          if (slotRoomLead[idx] === -2 || lead < 0) slotRoomLead[idx] = lead;
        }
      }
    }
  };
  const indexSet = (a, val) => {
    const l = a.lessonIdx, sl = a.slot, span = m.lessonSpan[l];
    const cs = m.lessonClassStart[l], ce = cs + m.lessonClassCount[l];
    const ts = m.lessonTeacherStart[l], te = ts + m.lessonTeacherCount[l];
    const r = a.roomIdx;
    for (let off = 0; off < span; off++) {
      const cur = sl + off;
      for (let ci = cs; ci < ce; ci++) slotClassLead[m.lessonClassFlat[ci] * m.totalSlots + cur] = val;
      for (let ti = ts; ti < te; ti++) slotTeacherLead[m.lessonTeacherFlat[ti] * m.totalSlots + cur] = val;
      if (slotRoomLead && r >= 0 && (!m.roomMaxLessons || m.roomMaxLessons[r] <= 1)) {
        slotRoomLead[r * m.totalSlots + cur] = val;
      }
    }
  };
  rebuildIndex();

  const applyMove = (a) => {
    put(a);
    indexSet(a, bundleOfLesson[a.lessonIdx]);
  };
  const revertMove = (a) => {
    undoPlacement(m, s, a);
    indexSet(a, -2);
  };

  // Build a Kempe chain swapping two slots s1 <-> s2 in O(chain) via index tables.
  const buildKempeChain = (startLead, s1, s2) => {
    if (s1 === s2 || m.lessonSpan[startLead] !== 1) return null;
    const seenLeads = new Set();
    const seenClasses = new Set();
    const queue = [startLead];
    seenLeads.add(startLead);
    const oldList = [];
    const moveList = [];
    const maxChainLeads = Math.min(24, Math.max(8, m.classCount * 2));

    while (queue.length) {
      if (seenLeads.size > maxChainLeads) return null;
      const lead = queue.shift();
      const curSlot = s.lessonAssignedSlot[lead];
      const dstSlot = curSlot === s1 ? s2 : s1;
      const members = bundles.get(lead);
      if (!members) return null;
      const c = m.lessonClassFlat[m.lessonClassStart[lead]];

      for (const k of members) {
        if (m.lessonSpan[k] !== 1) return null;
        const r = s.lessonAssignedRoom[k];
        if (!allowed(k, dstSlot, r)) return null;
        oldList.push({ lessonIdx: k, slot: curSlot, roomIdx: r });
        moveList.push({ lessonIdx: k, slot: dstSlot, roomIdx: r });
      }

      if (!seenClasses.has(c)) {
        seenClasses.add(c);
        for (const sl of [s1, s2]) {
          const ol = slotClassLead[c * m.totalSlots + sl];
          if (ol === -1) return null; // locked/ineligible lesson occupies sl
          if (ol >= 0 && !seenLeads.has(ol)) {
            if (m.lessonSpan[ol] !== 1) return null;
            seenLeads.add(ol);
            queue.push(ol);
          }
        }
      }

      const ts = bundleTeachers.get(lead) || [];
      for (const t of ts) {
        const ol = slotTeacherLead[t * m.totalSlots + dstSlot];
        if (ol === -1) return null;
        if (ol >= 0 && !seenLeads.has(ol)) {
          if (m.lessonSpan[ol] !== 1) return null;
          seenLeads.add(ol);
          queue.push(ol);
        }
      }

      if (slotRoomLead) {
        for (const k of members) {
          const r = s.lessonAssignedRoom[k];
          if (r < 0 || (m.roomMaxLessons && m.roomMaxLessons[r] > 1)) continue;
          const ol = slotRoomLead[r * m.totalSlots + dstSlot];
          if (ol === -1) return null;
          if (ol >= 0 && !seenLeads.has(ol)) {
            if (m.lessonSpan[ol] !== 1) return null;
            seenLeads.add(ol);
            queue.push(ol);
          }
        }
      }
    }
    return oldList.length ? { old: oldList, moves: moveList } : null;
  };

  const tryApply = (old, moves, acceptFn) => {
    if (!moves || !moves.every((a) => allowed(a.lessonIdx, a.slot, a.roomIdx))) return false;
    for (const a of old) revertMove(a);
    let placed = 0;
    for (const a of moves) {
      if (!fits(a)) break;
      applyMove(a);
      placed++;
    }
    if (placed === moves.length) {
      const next = cost();
      if (acceptFn(next) && relationCost() <= maxRelation) {
        current = next;
        if (next < best && s.totalSiblingDeficit <= spread && preferenceCost() <= maxPreference) {
          best = next;
          snapshotBest(s);
          gains++;
        }
        return true;
      }
    }
    while (placed) revertMove(moves[--placed]);
    for (const a of old) applyMove(a);
    return false;
  };

  // Multi-cycle simulated annealing (4 cooling cycles, each re-anchoring to
  // best snapshot) + reserve 250ms at the end for deterministic greedy sweep.
  const saWidth = Math.max(100, width - 250);
  const cycles = 4;
  let perfect = false, elapsed = 0;

  for (let step = 0; step < iterations; step++) {
    if ((step & 15) === 0) {
      elapsed = performance.now() - start;
      if (elapsed >= saWidth) break;
      if ((step & 255) === 0) refreshHot();
    }
    // Cool over the time allowed, so a longer run searches for longer.
    const phase = cycles * Math.max(step / iterations, elapsed / saWidth);
    const cycleIdx = Math.min(cycles - 1, Math.floor(phase));
    const cycleProg = Math.min(1, phase - cycleIdx);
    if (step > 0 && cycleIdx > lastBestStep && current > best) {
      materializeBestIntoState(m, s);
      rebuildIndex();
      current = cost();
      lastBestStep = cycleIdx;
      refreshHot();
    }

    const repair = step < repairs.length ? repairs[step] : null;
    const i = repair
      ? repair.i
      : (hotEligible.length && pick(10) < 7 ? hotEligible[pick(hotEligible.length)] : eligible[pick(eligible.length)]);
    const c = m.lessonClassFlat[m.lessonClassStart[i]];
    const spanI = m.lessonSpan[i];
    const from = s.lessonAssignedSlot[i];
    let old = null;
    let moves = null;

    if (repair) {
      const to = repair.slot;
      if (from === to) continue;
      old = bundles.get(i).map(slotOf);
      moves = old.map((a) => ({ ...a, slot: to }));
    } else if (spanI === 2 && pick(10) < 5) {
      const singles = groupsBySpan[c].get(1);
      if (!singles || singles.length < 2) continue;
      const j1 = singles[pick(singles.length)];
      const s1 = s.lessonAssignedSlot[j1];
      if (m.slotPeriod[s1] + 1 >= ppd) continue;
      const j2 = findAdjSingle(c, s1 + 1, j1);
      if (j2 < 0) continue;
      old = [...bundles.get(i).map(slotOf), ...bundles.get(j1).map(slotOf), ...bundles.get(j2).map(slotOf)];
      moves = [
        ...bundles.get(i).map((k) => ({ ...slotOf(k), slot: s1 })),
        ...bundles.get(j1).map((k) => ({ ...slotOf(k), slot: from })),
        ...bundles.get(j2).map((k) => ({ ...slotOf(k), slot: from + 1 })),
      ];
    } else if (spanI === 1 && groupsBySpan[c].get(2)?.length && pick(20) === 0) {
      const doubles = groupsBySpan[c].get(2);
      const j = doubles[pick(doubles.length)];
      const sj = s.lessonAssignedSlot[j];
      const i2 = m.slotPeriod[from] + 1 < ppd ? findAdjSingle(c, from + 1, i) : -1;
      if (i2 < 0) continue;
      old = [...bundles.get(i).map(slotOf), ...bundles.get(i2).map(slotOf), ...bundles.get(j).map(slotOf)];
      moves = [
        ...bundles.get(i).map((k) => ({ ...slotOf(k), slot: sj })),
        ...bundles.get(i2).map((k) => ({ ...slotOf(k), slot: sj + 1 })),
        ...bundles.get(j).map((k) => ({ ...slotOf(k), slot: from })),
      ];
    } else {
      const sameSpan = groupsBySpan[c].get(spanI) || groups[c];
      const dFrom = m.slotDay[from];
      const moveType = pick(20);
      if (spanI === 1 && moveType < 9) {
        // Same-day Kempe-chain multi-class swap (preserves subject spread & class gaps).
        const pTo = pick(ppd);
        const to = dFrom * ppd + pTo;
        if (from === to) continue;
        const chain = buildKempeChain(i, from, to);
        if (!chain) continue;
        old = chain.old;
        moves = chain.moves;
      } else if (moveType < 14 && sameSpan.length >= 2) {
        // Spread-preserving cross-day same-class 2-way swap: only pick j on
        // another day d2 where swapping subjects adds 0 duplicate-subject days.
        const subI = m.lessonSubject[i];
        const cands = [];
        for (const cand of sameSpan) {
          if (cand === i) continue;
          const d2 = m.slotDay[s.lessonAssignedSlot[cand]];
          if (d2 === dFrom) continue;
          const subJ = m.lessonSubject[cand];
          if (subI === subJ) { cands.push(cand); continue; }
          const kI2 = (c * m.subjectCount + subI) * m.days + d2;
          const kJ1 = (c * m.subjectCount + subJ) * m.days + dFrom;
          if (s.classSubjectDayCount[kI2] === 0 && s.classSubjectDayCount[kJ1] === 0) {
            cands.push(cand);
          }
        }
        const j = cands.length ? cands[pick(cands.length)] : sameSpan[pick(sameSpan.length)];
        if (i === j) continue;
        const to = s.lessonAssignedSlot[j];
        if (from === to) continue;
        old = [...bundles.get(i).map(slotOf), ...bundles.get(j).map(slotOf)];
        moves = [
          ...bundles.get(i).map((x) => ({ ...slotOf(x), slot: to })),
          ...bundles.get(j).map((x) => ({ ...slotOf(x), slot: from })),
        ];
      } else if (moveType < 16 && sameSpan.length >= 3) {
        // 3-way cyclic same-day or same-class swap.
        const j = sameSpan[pick(sameSpan.length)];
        const k = sameSpan[pick(sameSpan.length)];
        if (i === j || j === k || i === k) continue;
        const sj = s.lessonAssignedSlot[j], sk = s.lessonAssignedSlot[k];
        if (from === sj || sj === sk || from === sk) continue;
        old = [...bundles.get(i).map(slotOf), ...bundles.get(j).map(slotOf), ...bundles.get(k).map(slotOf)];
        moves = [
          ...bundles.get(i).map((x) => ({ ...slotOf(x), slot: sj })),
          ...bundles.get(j).map((x) => ({ ...slotOf(x), slot: sk })),
          ...bundles.get(k).map((x) => ({ ...slotOf(x), slot: from })),
        ];
      } else if (spanI === 1 && moveType < 18) {
        // Cross-day Kempe chain to rebalance teacher daily loads across days.
        const dTo = pick(m.days);
        const pTo = pick(ppd);
        const to = dTo * ppd + pTo;
        if (from === to) continue;
        const chain = buildKempeChain(i, from, to);
        if (!chain) continue;
        old = chain.old;
        moves = chain.moves;
      } else {
        // Compact free-slot move: try moving a lesson (or swapping end-of-day
        // lesson) into the first empty trailing slot of a lighter day for class c.
        const subI = m.lessonSubject[i];
        const dTo = pick(m.days);
        const maskTo = s.classOcc[c * m.days + dTo];
        const tailP = maskTo ? (32 - Math.clz32(maskTo)) : 0;
        const to = (dTo !== dFrom && tailP < ppd && s.classSubjectDayCount[(c * m.subjectCount + subI) * m.days + dTo] === 0)
          ? (dTo * ppd + tailP)
          : m.candidateSlot[m.lessonCandidateStart[i] + pick(m.lessonCandidateCount[i])];
        if (from === to) continue;
        old = bundles.get(i).map(slotOf);
        moves = old.map((a) => ({ ...a, slot: to }));
      }
    }

    const tempScale = cycleIdx === 0 ? 360 : cycleIdx === 1 ? 240 : cycleIdx === 2 ? 150 : 80;
    const temperature = 0.5 + tempScale * (1 - cycleProg) ** 2;
    const prevBest = best;
    tryApply(old, moves, (next) => next <= current || pick(1000000) < 1e6 * Math.exp((current - next) / temperature));
    if (best < prevBest && isWorkloadPerfect()) { perfect = true; break; }
  }

  // Final deterministic greedy sweep from best snapshot: exhaustively test
  // hot-teacher same-day Kempe chains and same-class 2-way swaps.
  materializeBestIntoState(m, s);
  rebuildIndex();
  current = cost();
  for (let pass = 0; !perfect && pass < 4 && performance.now() < deadline; pass++) {
    refreshHot();
    let improved = false;
    for (const i of hotEligible) {
      if (performance.now() >= deadline) break;
      const from = s.lessonAssignedSlot[i];
      if (m.lessonSpan[i] === 1) {
        const dFrom = m.slotDay[from];
        for (let p2 = 0; p2 < ppd; p2++) {
          const to = dFrom * ppd + p2;
          if (to === from) continue;
          const chain = buildKempeChain(i, from, to);
          if (!chain) continue;
          const prevBest = best;
          if (tryApply(chain.old, chain.moves, (next) => next < best && s.totalSiblingDeficit <= spread)) {
            if (best < prevBest) { improved = true; break; }
          }
        }
      }
      if (improved) break;
    }
    if (!improved) break;
    if (isWorkloadPerfect()) { perfect = true; break; }
  }
  materializeBestIntoState(m, s);
  s.bestSoftScore = -score();
  return gains;
}

// Lightweight swap/move pass to place homeroom teachers into marked
// classTeacherPos slots (both preferred and mandatory) even on large schools
// (>500 cards) or schedules with a few unrelated unplaced cards.
function polishClassTeacherPositions(m, s, deadline) {
  const mask = m.classTeacherPosMask;
  const hrArr = m.classHomeroomTeacher;
  if (!mask || !hrArr) return 0;
  s._domCache = null;
  materializeBestIntoState(m, s);
  const ppd = m.periodsPerDay;
  const days = m.days;
  let moves = 0;

  // Pre-collect unlocked, non-parallel homeroom lessons per class
  const hrLessonsByClass = new Map();
  for (let c = 0; c < m.classCount; c++) {
    const hr = hrArr[c];
    if (hr < 0) continue;
    let hasMarked = false;
    const base = c * days * ppd;
    for (let k = 0; k < days * ppd; k++) { if (mask[base + k]) { hasMarked = true; break; } }
    if (!hasMarked) continue;
    const list = [];
    for (let l = 0; l < m.lessonCount; l++) {
      if (m.lessonHardLock[l] || m.lessonFixedSlot[l] >= 0 || m.lessonParallel[l]?.size) continue;
      if (m.lessonClassCount[l] !== 1 || m.lessonClassFlat[m.lessonClassStart[l]] !== c) continue;
      const ts = m.lessonTeacherStart[l], te = ts + m.lessonTeacherCount[l];
      let hasHr = false;
      for (let ti = ts; ti < te; ti++) if (m.lessonTeacherFlat[ti] === hr) { hasHr = true; break; }
      if (hasHr) list.push(l);
    }
    if (list.length) hrLessonsByClass.set(c, list);
  }
  if (!hrLessonsByClass.size) return 0;

  const roomsFor = (l, fallback) => {
    const out = [fallback];
    const st = m.lessonCandidateStart[l], end = st + m.lessonCandidateCount[l];
    for (let k = st; k < end; k++) {
      const r = m.candidateRoom[k];
      if (!out.includes(r)) out.push(r);
    }
    return out;
  };
  const isMarkedForClass = (c, slot, span) => {
    const d = m.slotDay[slot], p = m.slotPeriod[slot];
    const base = (c * days + d) * ppd + p;
    for (let off = 0; off < span; off++) if (mask[base + off]) return true;
    return false;
  };

  for (let pass = 0; pass < 2 && performance.now() < deadline; pass++) {
    let passMoves = 0;
    for (const [c, hrLessons] of hrLessonsByClass) {
      const hr = hrArr[c];
      for (let d = 0; d < days && performance.now() < deadline; d++) {
        for (let p = 0; p < ppd; p++) {
          if (!mask[(c * days + d) * ppd + p]) continue;
          const targetSlot = d * ppd + p;
          // Already covered by homeroom teacher?
          let covered = false;
          for (const hl of hrLessons) {
            if (!s.lessonAssigned[hl]) continue;
            const sl = s.lessonAssignedSlot[hl];
            if (sl >= 0 && targetSlot >= sl && targetSlot < sl + m.lessonSpan[hl]) { covered = true; break; }
          }
          if (covered) continue;

          const occ = s.classSlotOccupant[c * m.totalSlots + targetSlot];
          if (occ >= 0) {
            if (m.lessonHardLock[occ] || m.lessonFixedSlot[occ] >= 0 || m.lessonParallel[occ]?.size) continue;
            if (m.lessonClassCount[occ] !== 1) continue;
          }

          // Try moving/swapping an eligible homeroom lesson into targetSlot
          let fixed = false;
          for (const hl of hrLessons) {
            if (!s.lessonAssigned[hl]) continue;
            const fromSlot = s.lessonAssignedSlot[hl];
            const fromRoom = s.lessonAssignedRoom[hl];
            const hSpan = m.lessonSpan[hl];
            if (isMarkedForClass(c, fromSlot, hSpan)) continue;
            if (occ < 0) {
              // Empty target slot: try direct move
              if (p + hSpan > ppd) continue;
              const oldH = { lessonIdx: hl, slot: fromSlot, roomIdx: fromRoom };
              undoPlacement(m, s, oldH);
              const rCands = roomsFor(hl, fromRoom);
              let placedRoom = null;
              for (const r of rCands) {
                if (canPlace(m, s, hl, targetSlot, r) === null) { placedRoom = r; break; }
              }
              if (placedRoom !== null) {
                applyPlacement(m, s, hl, targetSlot, placedRoom, null);
                fixed = true; moves++; passMoves++;
                break;
              }
              applyPlacement(m, s, hl, fromSlot, fromRoom, null);
            } else {
              // Occupied target slot: try 1-for-1 swap of same-span cards
              const occSlot = s.lessonAssignedSlot[occ];
              const occRoom = s.lessonAssignedRoom[occ];
              const oSpan = m.lessonSpan[occ];
              if (oSpan !== hSpan || occSlot !== targetSlot) continue;
              const oldH = { lessonIdx: hl, slot: fromSlot, roomIdx: fromRoom };
              const oldO = { lessonIdx: occ, slot: occSlot, roomIdx: occRoom };
              undoPlacement(m, s, oldH);
              undoPlacement(m, s, oldO);
              const hRooms = roomsFor(hl, fromRoom);
              const oRooms = roomsFor(occ, occRoom);
              let hR = null, oR = null;
              for (const r of hRooms) { if (canPlace(m, s, hl, targetSlot, r) === null) { hR = r; break; } }
              if (hR !== null) {
                applyPlacement(m, s, hl, targetSlot, hR, null);
                for (const r of oRooms) { if (canPlace(m, s, occ, fromSlot, r) === null) { oR = r; break; } }
                if (oR !== null) {
                  applyPlacement(m, s, occ, fromSlot, oR, null);
                  fixed = true; moves++; passMoves++;
                  break;
                }
                undoPlacement(m, s, { lessonIdx: hl, slot: targetSlot, roomIdx: hR });
              }
              applyPlacement(m, s, hl, fromSlot, fromRoom, null);
              applyPlacement(m, s, occ, occSlot, occRoom, null);
            }
          }
          if (fixed) continue;
        }
      }
    }
    if (!passMoves) break;
  }
  if (moves > 0) {
    s.bestLessonAssigned.set(s.lessonAssigned);
    s.bestLessonAssignedSlot.set(s.lessonAssignedSlot);
    s.bestLessonAssignedRoom.set(s.lessonAssignedRoom);
    s._scoreDirty = true;
  }
  return moves;
}

// A bounded coordinate descent pass over an already complete schedule.
// Evaluate real preference costs after every trial, including the period
// term that the constructive search only refreshes at snapshot boundaries.
function improveComplete(m, s, deadline, seed, stopOnPlateau = false) {
  if (m.multiSlice || performance.now() >= deadline || s.bestAssignedEntries !== m.lessonCount) return 0;
  s._domCache = null;
  materializeBestIntoState(m,s);
  const score = () => {
    refreshPeriodLoad(m,s);
    s._scoreDirty = true;
    return softScore(m,s);
  };
  // A single-card pass can consume the whole budget, or re-open a
  // class gap after an exchange. Use the joint search for compact days.
  if (m.lessonCount <= 500) {
    return balanceComplete(m,s,deadline,seed,score);
  }
  let penalty = score(), moved = 0;
  // A few immovable cards do not establish a plateau. Require a quarter
  // of a pass without an improving move as well as 100 ms of no progress.
  let lastGain = stopOnPlateau ? performance.now() : 0, lastMove = 0;
  for (let k = 0; k < m.lessonCount && performance.now() < deadline; k++) {
    const i = (k + (seed >>> 0)) % m.lessonCount;
    if (m.lessonHardLock[i] || m.lessonFixedSlot[i] >= 0 || m.lessonParallel[i]?.size) continue;
    const old = {lessonIdx:i, slot:s.lessonAssignedSlot[i], roomIdx:s.lessonAssignedRoom[i]};
    let slot = old.slot, room = old.roomIdx;
    undoPlacement(m,s,old);
    const start = m.lessonCandidateStart[i];
    for (let j = start; j < start + m.lessonCandidateCount[i]; j++) {
      if (performance.now() >= deadline) break;
      const next = m.candidateSlot[j], r = m.candidateRoom[j];
      if ((next === old.slot && r === old.roomIdx) || canPlace(m,s,i,next,r) !== null) continue;
      applyPlacement(m,s,i,next,r,null);
      const cost = score();
      undoPlacement(m,s,{lessonIdx:i, slot:next, roomIdx:r});
      if (cost < penalty) { penalty = cost; slot = next; room = r; }
    }
    applyPlacement(m,s,i,slot,room,null);
    if (slot !== old.slot || room !== old.roomIdx) {
      moved++;
      if (stopOnPlateau) { lastGain = performance.now(); lastMove = k; }
    } else if (stopOnPlateau && k - lastMove >= m.lessonCount / 4 &&
               performance.now() - lastGain >= 100) break;
  }
  if (moved) { snapshotBest(s); s.bestSoftScore = -penalty; }
  return moved;
}

function iterativeRepair(model, state, deadlineMs, ctx) {
  if (performance.now() >= deadlineMs) return 0;
  // The domain cache belongs to the backtracking phase; repair never reads
  // it, but applyPlacement would keep paying invalidation for every move.
  state._domCache = null;
  materializeBestIntoState(model, state);

  const before = state.assignedLessonCount;
  let totalGained = 0;
  let noImproveStreak = 0;
  let restartAttempts = 0;
  const MAX_RESTART_ATTEMPTS = 50;
  let rngState = (ctx.seed | 0) ^ 0x9e3779b9;

  // Best-ever snapshot inside the repair phase (so a restart that regresses
  // is rolled back automatically).
  let bestCount = state.assignedLessonCount;
  let bestAssignedSnap = new Uint8Array(state.lessonAssigned);
  let bestSlotSnap = new Int32Array(state.lessonAssignedSlot);
  let bestRoomSnap = new Int32Array(state.lessonAssignedRoom);

  // We'll loop while there's budget.
  while (performance.now() < deadlineMs) {
    // Snapshot the unplaced list at the start of this pass.
    const unplaced = [];
    for (let i = 0; i < model.lessonCount; i++) {
      if (!state.lessonAssigned[i] && model.lessonCandidateCount[i] > 0) {
        unplaced.push(i);
      }
    }
    if (unplaced.length === 0) break;

    // Order: lessons with fewer candidate slots first (hardest to place).
    unplaced.sort((a, b) => model.lessonCandidateCount[a] - model.lessonCandidateCount[b]);

    let passGained = 0;
    for (let i = 0; i < unplaced.length; i++) {
      if (performance.now() >= deadlineMs) break;
      const L = unplaced[i];
      if (state.lessonAssigned[L]) continue;
      const evictedThisChain = new Set([L]);
      const local = unplaced.length <= 12 && restartAttempts === 0 && noImproveStreak === 0 &&
        repairNeighborhood(model, state, L, Math.min(deadlineMs, performance.now() + 20));
      if (local) model.localRepairs = (model.localRepairs || 0) + 1;
      if (local || tryPlaceViaRepair(model, state, L, 0, evictedThisChain, deadlineMs)) {
        passGained += 1;
        totalGained += 1;
        // Emit a progress event so the UI updates.
        if (ctx && ctx.onProgress) {
          try {
            const payload = {
              iter: (ctx.nodesVisited | 0) + totalGained,
              softScore: 0,
              hardConflicts: unplaced.length - passGained,
              backtracks: ctx.backtracks | 0,
              durationMs: Math.round(performance.now() - ctx.t0),
              phase: "repair",
              placed: state.assignedLessonCount,
              unplaced: model.lessonCount - state.assignedLessonCount,
            };
            // Live state during repair is always a valid (canPlace-gated)
            // partial placement — snapshot it for Accept-partial.
            maybeAttachSnapshot(ctx, model, payload,
              state.lessonAssigned, state.lessonAssignedSlot, state.lessonAssignedRoom,
              state.assignedLessonCount);
            ctx.onProgress(payload);
          } catch {}
        }
      }
    }

    // Track best-ever and decide whether to restart.
    if (state.assignedLessonCount > bestCount) {
      bestCount = state.assignedLessonCount;
      bestAssignedSnap = new Uint8Array(state.lessonAssigned);
      bestSlotSnap = new Int32Array(state.lessonAssignedSlot);
      bestRoomSnap = new Int32Array(state.lessonAssignedRoom);
    }

    if (passGained === 0) {
      noImproveStreak += 1;
      if (noImproveStreak >= REPAIR_NO_IMPROVE_BUDGET) {
        // Try a random-restart eviction to escape this basin.
        if (restartAttempts >= MAX_RESTART_ATTEMPTS) break;
        restartAttempts += 1;
        noImproveStreak = 0;
        // K scales with unplaced count: evict ~10% of unplaced or 8 cards,
        // whichever is larger, capped at 40.
        const K = Math.min(40, Math.max(8, Math.round(unplaced.length * 0.10)));
        rngState = randomEvictPlaced(model, state, K, rngState);
      }
    } else {
      noImproveStreak = 0;
    }
  }

  // Restore the best-ever assignment we found during repair (in case the
  // last restart left us regressed).
  if (state.assignedLessonCount < bestCount) {
    // Clear and re-materialise from snapshot.
    state.bestLessonAssigned = bestAssignedSnap;
    state.bestLessonAssignedSlot = bestSlotSnap;
    state.bestLessonAssignedRoom = bestRoomSnap;
    materializeBestIntoState(model, state);
  }

  // Re-snapshot bestLessonAssigned* from the (now-larger) live state.
  if (state.assignedLessonCount >= state.bestAssignedEntries) {
    state.bestLessonAssigned.set(state.lessonAssigned);
    state.bestLessonAssignedSlot.set(state.lessonAssignedSlot);
    state.bestLessonAssignedRoom.set(state.lessonAssignedRoom);
    state.bestAssignedEntries = state.assignedLessonCount;
    state.bestSoftScore = -softScore(model, state);
    state.bestHardCount = model.lessonCount - state.assignedLessonCount;
  }
  return state.assignedLessonCount - before;
}

/**
 * Large-Neighborhood Search — runs AFTER iterativeRepair settles, with the
 * goal of escaping the local optimum the warm-start lands in.
 *
 * Algorithm:
 *   1. Snapshot current best state (placement + soft score).
 *   2. Loop until deadline:
 *      a. Pick a destroy strategy (random / class-focused / day-focused /
 *         subject-focused).
 *      b. Evict K cards under that strategy. K scales with school size.
 *      c. Run iterativeRepair on the perturbed state.
 *      d. If the result strictly improves on the snapshot (more placements,
 *         or equal placements with better soft score), commit it as the
 *         new best. Otherwise revert from snapshot and try a different
 *         strategy / K.
 *
 * The key difference vs `iterativeRepair`'s internal randomEvictPlaced:
 *   - LNS uses LARGER K (10-30% of placed cards vs 8-40 cards flat)
 *   - LNS uses STRUCTURED destruction (whole-day / whole-class) not just random
 *   - LNS keeps running until the deadline, not just 50 restart attempts
 *   - LNS accepts on (placed > best) OR (placed == best AND soft > best)
 *
 * Returns count of additional lessons placed (could be 0 or negative — caller
 * checks state to see final result).
 */
function largeNeighborhoodSearch(model, state, deadlineMs, ctx) {
  if (performance.now() >= deadlineMs) return 0;
  materializeBestIntoState(model, state);

  const before = state.assignedLessonCount;
  let rngState = (ctx.seed | 0) ^ 0xA8E5F31D;
  const rand = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Snapshot the best-so-far. We restore from this on any non-improvement.
  let bestCount = state.assignedLessonCount;
  let bestSoft  = -softScore(model, state);
  let bestAssigned = new Uint8Array(state.lessonAssigned);
  let bestSlot     = new Int32Array(state.lessonAssignedSlot);
  let bestRoom     = new Int32Array(state.lessonAssignedRoom);

  // Strategies cycle so we don't get stuck on one perturbation pattern.
  // "twoPeriods" is the Kempe-chain-inspired pair-swap perturbation
  // ported from the CSP-timetabling literature.
  const strategies = ["random", "byClass", "byDay", "bySubject", "twoPeriods"];
  let strategyIdx = 0;
  let iterations = 0;
  let accepted   = 0;
  // K is the number of cards to destroy per LNS round. Start small (1-2%
  // of placed) and ramp up after several rejections, so the search can both
  // exploit (small K) and explore (larger K).
  const baseK = Math.max(5, Math.min(30, Math.round(bestCount * 0.015)));
  let kMul = 1; // grows on stagnation

  // Inner repair ctx — silent (no progress) so we don't spam onProgress.
  const innerCtx = { onProgress: null, nodesVisited: 0, backtracks: 0, t0: ctx.t0, seed: ctx.seed };

  let rejectStreak = 0;
  let noImproveStreak = 0;
  let lastImproveMs = performance.now();
  // A short time window prevents the opt-in metaheuristics from spinning to
  // the full deadline when they are only cycling through lateral moves. The
  // streak keeps the timer from firing on a tiny burst of LAHC lateral moves.
  const noImproveBudgetMs = Math.max(250, Math.min(1000, (deadlineMs - performance.now()) * 0.05));
  // Late Acceptance Hill-Climbing (Timefold port) — opt-in via
  // ctx.useLAHC. Maintains a sliding history of the last L scores; a
  // move is accepted if it beats either the current score OR the score
  // from L steps ago. Single tunable parameter (L), no temperature
  // schedule. Climbs through plateaus where strict-improvement LNS
  // would reject and revert.
  const useLAHC = !!(ctx && ctx.useLAHC);
  const lahcLen = Math.max(20, Math.min(500, (ctx && ctx.lahcLen) || 100));
  const lahcHist = useLAHC ? new Float64Array(lahcLen).fill(bestSoft) : null;
  let lahcIdx = 0;
  // Tier-C — Great Deluge (single water-level threshold). Accept if
  // candidate score >= waterLevel. Water level decays slowly toward
  // bestSoft as the search progresses (we're MAXIMIZING the soft score,
  // so "water level rises" in the maximisation sense).
  const useGreatDeluge = !!(ctx && ctx.useGreatDeluge);
  const gdRiseRate = Math.max(0.0001, Math.min(0.1, (ctx && ctx.gdRiseRate) || 0.005));
  let waterLevel = useGreatDeluge ? (bestSoft * 1.5) : 0;
  // Tier-C — Tabu list. Track last K destroy "fingerprints" (which
  // lessons got evicted) and refuse to re-apply them for tabuTenure
  // iterations. Light implementation: hash of evicted lesson IDs.
  const useTabu = !!(ctx && ctx.useTabu);
  const tabuTenure = Math.max(5, Math.min(100, (ctx && ctx.tabuTenure) || 20));
  const tabuList = useTabu ? [] : null;
  function tabuHash() {
    let h = 0;
    for (let i = 0; i < model.lessonCount; i++) {
      if (!state.lessonAssigned[i]) h = (h * 31 + i) | 0;
    }
    return h >>> 0;
  }

  while (performance.now() < deadlineMs) {
    if (performance.now() - lastImproveMs > noImproveBudgetMs && noImproveStreak >= 10) break;
    iterations += 1;
    const strategy = strategies[strategyIdx % strategies.length];
    strategyIdx += 1;
    let K = Math.max(5, Math.min(60, baseK * kMul));

    // Destroy step.
    if (strategy === "random") {
      rngState = randomEvictPlaced(model, state, K, rngState);
    } else if (strategy === "byClass") {
      rngState = evictByClass(model, state, K, rngState, rand);
    } else if (strategy === "byDay") {
      rngState = evictByDay(model, state, K, rngState, rand);
    } else if (strategy === "bySubject") {
      rngState = evictBySubject(model, state, K, rngState, rand);
    } else if (strategy === "twoPeriods") {
      rngState = evictByTwoPeriods(model, state, K, rngState, rand);
    }

    // CRUCIAL: sync the best snapshot to the perturbed live state.
    // iterativeRepair's first action is materializeBestIntoState, which
    // restores from state.bestLessonAssigned*. Without this sync, repair
    // would undo our destruction immediately.
    state.bestLessonAssigned.set(state.lessonAssigned);
    state.bestLessonAssignedSlot.set(state.lessonAssignedSlot);
    state.bestLessonAssignedRoom.set(state.lessonAssignedRoom);
    state.bestAssignedEntries = state.assignedLessonCount;
    state.bestSoftScore = -softScore(model, state);
    state.bestHardCount = model.lessonCount - state.assignedLessonCount;

    // Repair step — give it a slice of the remaining budget.
    const remaining = Math.max(0, deadlineMs - performance.now());
    if (remaining < 100) break;
    const innerDeadline = performance.now() + Math.min(remaining, 1500);
    iterativeRepair(model, state, innerDeadline, innerCtx);

    // Evaluate.
    const newCount = state.assignedLessonCount;
    const newSoft  = -softScore(model, state);
    const improved =
      newCount > bestCount ||
      (newCount === bestCount && newSoft > bestSoft);

    // LAHC acceptance: accept if candidate beats either current best OR
    // the score recorded L iterations ago. Cycles through history slot
    // even on rejections so the rolling window remains current.
    let accept = improved;
    if (!accept && useLAHC) {
      const old = lahcHist[lahcIdx];
      if (newCount >= bestCount && newSoft > old) accept = true;
    }
    if (useLAHC) {
      lahcHist[lahcIdx] = newSoft;
      lahcIdx = (lahcIdx + 1) % lahcLen;
    }
    // Great Deluge acceptance: accept if candidate score >= waterLevel.
    if (!accept && useGreatDeluge && newCount >= bestCount && newSoft >= waterLevel) {
      accept = true;
    }
    if (useGreatDeluge) {
      // Move waterLevel toward bestSoft (so the search becomes stricter).
      waterLevel = waterLevel - (waterLevel - bestSoft) * gdRiseRate;
    }
    // Tabu check — if the destroy fingerprint was used recently, force reject.
    if (useTabu) {
      const h = tabuHash();
      if (tabuList.includes(h)) { accept = false; }
      tabuList.push(h);
      if (tabuList.length > tabuTenure) tabuList.shift();
    }

    if (improved) {
      accepted += 1;
      rejectStreak = 0;
      noImproveStreak = 0;
      lastImproveMs = performance.now();
      kMul = 1;                       // back to exploiting small moves
      bestCount = newCount;
      bestSoft  = newSoft;
      bestAssigned.set(state.lessonAssigned);
      bestSlot.set(state.lessonAssignedSlot);
      bestRoom.set(state.lessonAssignedRoom);
      // Emit a progress event so the UI / harness can see LNS working.
      if (ctx.onProgress) {
        try {
          const payload = {
            iter: (ctx.nodesVisited | 0) + iterations,
            softScore: bestSoft,
            hardConflicts: model.lessonCount - bestCount,
            backtracks: ctx.backtracks | 0,
            durationMs: Math.round(performance.now() - ctx.t0),
            phase: "lns",
            placed: bestCount,
            unplaced: model.lessonCount - bestCount,
          };
          maybeAttachSnapshot(ctx, model, payload, bestAssigned, bestSlot, bestRoom, bestCount);
          ctx.onProgress(payload);
        } catch {}
      }
    } else if (accept) {
      // LAHC late-accept — keep the current state to descend through a
      // plateau, but do NOT promote it as the global best. The best
      // snapshot stays unchanged so a future improvement can still
      // measure against it; only the live state advances.
      rejectStreak = 0;
      noImproveStreak += 1;
    } else {
      rejectStreak += 1;
      noImproveStreak += 1;
      // Adaptive K: 3 rejects in a row → broaden search; cap at 4×.
      if (rejectStreak >= 3 && kMul < 4) { kMul += 1; rejectStreak = 0; }
      // Revert from snapshot.
      restoreFromSnapshot(model, state, bestAssigned, bestSlot, bestRoom);
    }
  }

  // Final write: ensure state.bestLessonAssigned* reflect the LNS best.
  state.lessonAssigned.set(bestAssigned);
  state.lessonAssignedSlot.set(bestSlot);
  state.lessonAssignedRoom.set(bestRoom);
  state.assignedLessonCount = bestCount;
  state.bestLessonAssigned.set(bestAssigned);
  state.bestLessonAssignedSlot.set(bestSlot);
  state.bestLessonAssignedRoom.set(bestRoom);
  state.bestAssignedEntries = bestCount;
  state.bestSoftScore = bestSoft;
  state.bestHardCount = model.lessonCount - bestCount;
  return bestCount - before;
}

function restoreFromSnapshot(model, state, assignedSnap, slotSnap, roomSnap) {
  // Diff-based restore: a rejected LNS round only moved the lessons the
  // destroy+repair cycle touched, so remove/re-apply just the differing
  // placements instead of replaying the whole school (the previous full
  // replay made every rejected round cost O(allPlacements)).
  for (let i = 0; i < model.lessonCount; i++) {
    if (!state.lessonAssigned[i]) continue;
    const slot = state.lessonAssignedSlot[i];
    const room = state.lessonAssignedRoom[i];
    const matches = assignedSnap[i] && slotSnap[i] === slot && roomSnap[i] === room;
    if (matches) continue;
    if (slot >= 0) {
      const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
      for (let off = 0; off < span; off++) {
        removeSingle(model, state, i, slot + off, room);
      }
    }
    state.lessonAssigned[i] = 0;
    state.lessonAssignedSlot[i] = -1;
    state.lessonAssignedRoom[i] = -1;
    state.assignedLessonCount -= 1;
  }
  for (let i = 0; i < model.lessonCount; i++) {
    if (!assignedSnap[i] || state.lessonAssigned[i]) continue;
    const slot = slotSnap[i];
    if (slot < 0) continue;
    const room = roomSnap[i];
    const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      applySingle(model, state, i, slot + off, room);
    }
    state.lessonAssigned[i] = 1;
    state.lessonAssignedSlot[i] = slot;
    state.lessonAssignedRoom[i] = room;
    state.assignedLessonCount += 1;
  }
}

// ── Day-shape polish (gapless schools) ────────────────────────────────────
// Targeted destroy-and-repair on the worst class-day (internal gaps) or
// subject-day (over the spread target / >2 periods), with strict
// lexicographic acceptance: placed desc, class gaps asc, repeat-days asc,
// subject excess asc, softScore desc. Runs only when gaplessPref is on
// (classesNoGaps default or soft spread targets), so legacy schools and
// the builtin sample are untouched.
function dayShapeMeasure(model, state) {
  let classGaps = 0;
  for (let c = 0; c < model.classCount; c++) {
    for (let d = 0; d < model.days; d++) {
      classGaps += gapPenalty32(state.classOcc[c * model.days + d]);
    }
  }
  let excess = 0, repeats = 0;
  const cells = state.classSubjectDayCount.length;
  for (let key = 0; key < cells; key++) {
    const cnt = state.classSubjectDayCount[key];
    if (!cnt) continue;
    if (cnt > 2) repeats += 1;
    let limit = model.subjectDailyLimit ? model.subjectDailyLimit[key] : -1;
    if (limit < 0 && model.subjectSpreadTarget) limit = model.subjectSpreadTarget[key];
    if (limit >= 0 && limit < 365 && cnt > limit) excess += cnt - limit;
  }
  return {
    placed: state.assignedLessonCount, classGaps, repeats, excess,
    soft: -softScore(model, state),
  };
}

function dayShapeBetter(a, b) {
  if (a.placed !== b.placed) return a.placed > b.placed;
  if (a.classGaps !== b.classGaps) return a.classGaps < b.classGaps;
  if (a.repeats !== b.repeats) return a.repeats < b.repeats;
  if (a.excess !== b.excess) return a.excess < b.excess;
  return a.soft > b.soft;
}

function polishUnassign(model, state, i) {
  if (!state.lessonAssigned[i]) return;
  const slot = state.lessonAssignedSlot[i];
  const room = state.lessonAssignedRoom[i];
  const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
  for (let off = 0; off < span; off++) removeSingle(model, state, i, slot + off, room);
  state.lessonAssigned[i] = 0;
  state.lessonAssignedSlot[i] = -1;
  state.lessonAssignedRoom[i] = -1;
  state.assignedLessonCount -= 1;
}

function dayShapePolish(model, state, deadlineMs, ctx) {
  if (performance.now() >= deadlineMs) return 0;
  materializeBestIntoState(model, state);
  const before = state.assignedLessonCount;
  let rngState = (ctx.seed | 0) ^ 0x9E3779B9;
  const rand = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let best = dayShapeMeasure(model, state);
  let bestAssigned = new Uint8Array(state.lessonAssigned);
  let bestSlot = new Int32Array(state.lessonAssignedSlot);
  let bestRoom = new Int32Array(state.lessonAssignedRoom);
  let noImprove = 0;
  let round = 0;

  const feasibleSorted = (i) => {
    const s = model.lessonCandidateStart[i], n = model.lessonCandidateCount[i];
    const feas = [];
    for (let j = s; j < s + n; j++) {
      const slot = model.candidateSlot[j], room = model.candidateRoom[j];
      if (canPlace(model, state, i, slot, room) === null) {
        feas.push({ slot, room, pen: gaplessCandidatePref(model, state, i, slot) });
      }
    }
    feas.sort((a, b) => a.pen - b.pen || a.slot - b.slot);
    return feas;
  };

  while (performance.now() < deadlineMs) {
    if (best.classGaps === 0 && best.repeats === 0 && best.excess === 0) break;
    if (noImprove >= 150) break;
    round += 1;

    // Pick the destroy target: whole worst class (all days — single-day
    // evictions rarely repack because fixing a day needs cross-day swaps)
    // or the worst subject-day cell.
    let evict = null;
    const useSubject = best.classGaps === 0 || (round % 3 === 0 && best.excess > 0);
    if (!useSubject) {
      let worst = -1; const tied = [];
      for (let c = 0; c < model.classCount; c++) {
        let g = 0;
        for (let d = 0; d < model.days; d++) g += gapPenalty32(state.classOcc[c * model.days + d]);
        if (g > worst) { worst = g; tied.length = 0; tied.push(c); }
        else if (g === worst && g > 0) tied.push(c);
      }
      if (worst > 0 && tied.length) {
        const c = tied[Math.floor(rand() * tied.length)];
        evict = [];
        for (let i = 0; i < model.lessonCount; i++) {
          if (!state.lessonAssigned[i] || model.lessonFixedSlot[i] >= 0) continue;
          const cs = model.lessonClassStart[i], cn = model.lessonClassCount[i];
          for (let k = 0; k < cn; k++) if (model.lessonClassFlat[cs + k] === c) { evict.push(i); break; }
        }
      }
    }
    if (!evict || !evict.length) {
      // Worst subject-day cell (over >2 or over the spread/hard limit).
      let worstScore = 0; const tied = [];
      const cells = state.classSubjectDayCount.length;
      for (let key = 0; key < cells; key++) {
        const cnt = state.classSubjectDayCount[key];
        if (!cnt) continue;
        let limit = model.subjectDailyLimit ? model.subjectDailyLimit[key] : -1;
        if (limit < 0 && model.subjectSpreadTarget) limit = model.subjectSpreadTarget[key];
        const score = Math.max(0, cnt - 2) + (limit >= 0 && limit < 365 ? Math.max(0, cnt - limit) : 0);
        if (score > worstScore) { worstScore = score; tied.length = 0; tied.push(key); }
        else if (score === worstScore && score > 0) tied.push(key);
      }
      if (worstScore <= 0 || !tied.length) break;
      const key = tied[Math.floor(rand() * tied.length)];
      const subj = Math.floor(key / model.days) % model.subjectCount;
      const c = Math.floor(key / (model.days * model.subjectCount));
      // Evict the whole (class, subject) week, not just the bunched day:
      // reinsertion with the excess-aware preference can then re-spread
      // the subject across days instead of recreating the bunch.
      evict = [];
      for (let i = 0; i < model.lessonCount; i++) {
        if (!state.lessonAssigned[i] || model.lessonFixedSlot[i] >= 0) continue;
        if (model.lessonSubject[i] !== subj) continue;
        const cs = model.lessonClassStart[i], cn = model.lessonClassCount[i];
        for (let k = 0; k < cn; k++) if (model.lessonClassFlat[cs + k] === c) { evict.push(i); break; }
      }
      if (!evict.length) break;
    }

    for (const i of evict) polishUnassign(model, state, i);
    const queue = [...evict];
    let guard = 0;
    let failed = false;
    while (queue.length && guard++ < 300) {
      // Reinsert the most-constrained queued lesson first (fewest feasible).
      let pickPos = -1, pickFeas = null;
      for (let qi = 0; qi < queue.length; qi++) {
        const feas = feasibleSorted(queue[qi]);
        if (pickFeas === null || feas.length < pickFeas.length) {
          pickPos = qi; pickFeas = feas;
          if (feas.length <= 1) break;
        }
      }
      const lesson = queue[pickPos];
      if (pickFeas.length) {
        const { slot, room } = pickFeas[0];
        applyPlacement(model, state, lesson, slot, room, null);
        queue.splice(pickPos, 1);
        continue;
      }
      // Displacement: evict 1-3 blockers at its best-pref candidate.
      const s = model.lessonCandidateStart[lesson], n = model.lessonCandidateCount[lesson];
      const cands = [];
      for (let j = s; j < s + n; j++) {
        const slot = model.candidateSlot[j], room = model.candidateRoom[j];
        cands.push({ slot, room, pen: gaplessCandidatePref(model, state, lesson, slot) });
      }
      cands.sort((a, b) => a.pen - b.pen || a.slot - b.slot);
      let placed = false;
      for (const cand of cands) {
        const blockers = listBlockers(model, state, lesson, cand.slot, cand.room);
        if (!blockers || !blockers.length || blockers.length > 3) continue;
        if (blockers.some(b => model.lessonFixedSlot[b] >= 0)) continue;
        for (const b of blockers) { polishUnassign(model, state, b); queue.push(b); }
        applyPlacement(model, state, lesson, cand.slot, cand.room, null);
        queue.splice(pickPos, 1);
        placed = true;
        break;
      }
      if (!placed) { failed = true; break; }
    }
    if (failed || queue.length) {
      restoreFromSnapshot(model, state, bestAssigned, bestSlot, bestRoom);
      noImprove += 1;
      continue;
    }
    const now = dayShapeMeasure(model, state);
    if (dayShapeBetter(now, best)) {
      best = now;
      bestAssigned = new Uint8Array(state.lessonAssigned);
      bestSlot = new Int32Array(state.lessonAssignedSlot);
      bestRoom = new Int32Array(state.lessonAssignedRoom);
      noImprove = 0;
    } else {
      restoreFromSnapshot(model, state, bestAssigned, bestSlot, bestRoom);
      noImprove += 1;
    }
  }

  // Final write: state.best* reflect the polished best (mirrors LNS).
  state.lessonAssigned.set(bestAssigned);
  state.lessonAssignedSlot.set(bestSlot);
  state.lessonAssignedRoom.set(bestRoom);
  state.assignedLessonCount = best.placed;
  state.bestLessonAssigned.set(bestAssigned);
  state.bestLessonAssignedSlot.set(bestSlot);
  state.bestLessonAssignedRoom.set(bestRoom);
  state.bestAssignedEntries = best.placed;
  state.bestSoftScore = best.soft;
  state.bestHardCount = model.lessonCount - best.placed;
  return best.placed - before;
}

function evictByClass(model, state, K, rngState, rand) {
  // Pick a random class, evict all currently-placed cards belonging to that
  // class. K is the cap so we don't blow out the budget on huge classes.
  const classCount = model.classCount;
  if (classCount === 0) return rngState;
  const targetClass = Math.floor(rand() * classCount);
  let evicted = 0;
  for (let i = 0; i < model.lessonCount && evicted < K; i++) {
    if (!state.lessonAssigned[i]) continue;
    if (model.lessonFixedSlot[i] >= 0) continue;
    const start = model.lessonClassStart[i];
    const count = model.lessonClassCount[i];
    let hit = false;
    for (let k = 0; k < count; k++) {
      if (model.lessonClassFlat[start + k] === targetClass) { hit = true; break; }
    }
    if (!hit) continue;
    const slot = state.lessonAssignedSlot[i];
    const room = state.lessonAssignedRoom[i];
    const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      removeSingle(model, state, i, slot + off, room);
    }
    state.lessonAssigned[i] = 0;
    state.lessonAssignedSlot[i] = -1;
    state.lessonAssignedRoom[i] = -1;
    state.assignedLessonCount -= 1;
    evicted += 1;
  }
  return rngState;
}

function evictByDay(model, state, K, rngState, rand) {
  // Pick a random day, evict all cards on that day up to K cap.
  const days = model.days;
  if (days === 0) return rngState;
  const targetDay = Math.floor(rand() * days);
  const periodsPerDay = model.periodsPerDay;
  let evicted = 0;
  for (let i = 0; i < model.lessonCount && evicted < K; i++) {
    if (!state.lessonAssigned[i]) continue;
    if (model.lessonFixedSlot[i] >= 0) continue;
    const slot = state.lessonAssignedSlot[i];
    if (model.slotDay[slot] !== targetDay) continue;
    const room = state.lessonAssignedRoom[i];
    const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      removeSingle(model, state, i, slot + off, room);
    }
    state.lessonAssigned[i] = 0;
    state.lessonAssignedSlot[i] = -1;
    state.lessonAssignedRoom[i] = -1;
    state.assignedLessonCount -= 1;
    evicted += 1;
  }
  return rngState;
}

// Kempe-chain-inspired eviction (CSP-literature port). Pick TWO random
// periods within the same day and evict every card assigned to either
// of them. The subsequent repair phase then re-packs the freed slots
// with whatever order/room combination scores best — equivalent in spirit
// to a Kempe-chain pair swap but works inside the existing
// destroy-then-repair LNS scaffold without needing a separate graph
// builder. Strong at escaping local optima where single-day or
// single-class evictions don't break a tight overlap pattern.
function evictByTwoPeriods(model, state, K, rngState, rand) {
  const days = model.days, ppd = model.periodsPerDay;
  if (days === 0 || ppd < 2) return rngState;
  const d  = Math.floor(rand() * days);
  let p1 = Math.floor(rand() * ppd);
  let p2 = Math.floor(rand() * ppd);
  if (p1 === p2) p2 = (p1 + 1) % ppd;
  let evicted = 0;
  for (let i = 0; i < model.lessonCount && evicted < K; i++) {
    if (!state.lessonAssigned[i]) continue;
    if (model.lessonFixedSlot[i] >= 0) continue;
    const slot = state.lessonAssignedSlot[i];
    if (model.slotDay[slot] !== d) continue;
    const p = model.slotPeriod[slot];
    if (p !== p1 && p !== p2) continue;
    const room = state.lessonAssignedRoom[i];
    const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      removeSingle(model, state, i, slot + off, room);
    }
    state.lessonAssigned[i] = 0;
    state.lessonAssignedSlot[i] = -1;
    state.lessonAssignedRoom[i] = -1;
    state.assignedLessonCount -= 1;
    evicted += 1;
  }
  return rngState;
}

function evictBySubject(model, state, K, rngState, rand) {
  const subjectCount = model.subjectCount;
  if (subjectCount === 0) return rngState;
  const targetSubj = Math.floor(rand() * subjectCount);
  let evicted = 0;
  for (let i = 0; i < model.lessonCount && evicted < K; i++) {
    if (!state.lessonAssigned[i]) continue;
    if (model.lessonFixedSlot[i] >= 0) continue;
    if (model.lessonSubject[i] !== targetSubj) continue;
    const slot = state.lessonAssignedSlot[i];
    const room = state.lessonAssignedRoom[i];
    const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      removeSingle(model, state, i, slot + off, room);
    }
    state.lessonAssigned[i] = 0;
    state.lessonAssignedSlot[i] = -1;
    state.lessonAssignedRoom[i] = -1;
    state.assignedLessonCount -= 1;
    evicted += 1;
  }
  return rngState;
}

/**
 * Random-eviction escape: pick K currently-placed lessons at random and
 * evict them. Used by `iterativeRepair` when no-improve streak hits the
 * budget. Returns the new rngState so the caller can persist it.
 *
 * Uses a tiny mulberry32-style PRNG so eviction is deterministic per seed.
 * Lessons that are fixed-slot (Forced placements per the input) are
 * skipped — evicting them only causes them to be re-placed identically.
 */
function randomEvictPlaced(model, state, K, rngState) {
  const placedIdx = [];
  for (let i = 0; i < model.lessonCount; i++) {
    if (state.lessonAssigned[i] && model.lessonFixedSlot[i] < 0) {
      placedIdx.push(i);
    }
  }
  if (placedIdx.length === 0) return rngState;
  // Mulberry32 PRNG.
  function rand() {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  const want = Math.min(K, placedIdx.length);
  const seen = new Set();
  let attempts = 0;
  while (seen.size < want && attempts < want * 8) {
    attempts += 1;
    const pick = placedIdx[Math.floor(rand() * placedIdx.length)];
    if (seen.has(pick)) continue;
    seen.add(pick);
    const slot = state.lessonAssignedSlot[pick];
    const room = state.lessonAssignedRoom[pick];
    if (slot < 0) continue; // room may be -1 (no-room) — legitimate.
    const span = model.lessonSpan ? model.lessonSpan[pick] : (model.lessonLabDouble[pick] === 1 ? 2 : 1);
    for (let off = 0; off < span; off++) {
      removeSingle(model, state, pick, slot + off, room);
    }
    state.lessonAssigned[pick] = 0;
    state.lessonAssignedSlot[pick] = -1;
    state.lessonAssignedRoom[pick] = -1;
    state.assignedLessonCount -= 1;
  }
  return rngState;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Solve a SchoolData payload.
 * @param {object} school - SchoolData per DATA_SHAPES.md
 * @param {object} [options] - { timeLimitSec=30, seed=0, onProgress,
 *                               useIterativeRepair=true }
 * @returns {object} SolveResponse per DATA_SHAPES.md
 */

// ---------------------------------------------------------------------------
// Phase 4: Input validation — catch malformed data before buildModel crashes
// ---------------------------------------------------------------------------
function validateSchool(school) {
  const issues = [];
  if (!school || typeof school !== "object") {
    issues.push({ severity: "error", msg: "school is null or not an object" });
    return issues;
  }
  if (!Array.isArray(school.teachers)) issues.push({ severity: "error", msg: "school.teachers is not an array" });
  if (!Array.isArray(school.classes)) issues.push({ severity: "error", msg: "school.classes is not an array" });
  if (!Array.isArray(school.subjects)) issues.push({ severity: "error", msg: "school.subjects is not an array" });
  if (!Array.isArray(school.lessons)) issues.push({ severity: "error", msg: "school.lessons is not an array" });
  if (!Array.isArray(school.classrooms)) {
    issues.push({ severity: "warn", msg: "school.classrooms missing — lessons requiring rooms will be infeasible" });
  }
  if (issues.length) return issues;

  // Check for duplicate ids
  const seen = { teachers: new Set(), classes: new Set(), subjects: new Set(), classrooms: new Set() };
  for (const t of school.teachers) {
    if (seen.teachers.has(t.id)) issues.push({ severity: "warn", msg: `Duplicate teacher id: ${t.id}` });
    seen.teachers.add(t.id);
  }
  for (const c of school.classes) {
    if (seen.classes.has(c.id)) issues.push({ severity: "warn", msg: `Duplicate class id: ${c.id}` });
    seen.classes.add(c.id);
  }
  for (const s of school.subjects) {
    if (seen.subjects.has(s.id)) issues.push({ severity: "warn", msg: `Duplicate subject id: ${s.id}` });
    seen.subjects.add(s.id);
  }
  if (school.classrooms) {
    for (const r of school.classrooms) {
      if (seen.classrooms.has(r.id)) issues.push({ severity: "warn", msg: `Duplicate classroom id: ${r.id}` });
      seen.classrooms.add(r.id);
    }
  }

  // Check lesson references
  for (let i = 0; i < school.lessons.length; i++) {
    const l = school.lessons[i];
    if (!seen.subjects.has(l.subjectId)) {
      issues.push({ severity: "error", msg: `Lesson ${l.id || i}: subjectId "${l.subjectId}" not found` });
    }
    for (const tid of (l.teacherIds || [])) {
      if (!seen.teachers.has(tid)) {
        issues.push({ severity: "error", msg: `Lesson ${l.id || i}: teacherId "${tid}" not found` });
      }
    }
    for (const cid of (l.classIds || [])) {
      if (!seen.classes.has(cid)) {
        issues.push({ severity: "error", msg: `Lesson ${l.id || i}: classId "${cid}" not found` });
      }
    }
    if (l.periodsPerWeek != null && l.periodsPerWeek < 1) {
      issues.push({ severity: "warn", msg: `Lesson ${l.id || i}: periodsPerWeek=${l.periodsPerWeek} (<1, will skip)` });
    }
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Phase 4: Diagnostic analyzer — explain WHY lessons are unplaceable
// ---------------------------------------------------------------------------
function diagnoseUnplaceabled(model, state, unplaceableIndices) {
  const diagnostics = [];
  // Aggregate by source lesson id: a multi-session lesson expands to several
  // cards ("X#1", "X#2"), but the user knows it as one lesson ("X"). Report one
  // row per srcId so the count matches the input (and assignment[]/violations).
  const seenSrc = new Set();
  for (const idx of unplaceableIndices) {
    const srcId = model.lessons[idx].srcId;
    if (seenSrc.has(srcId)) continue;
    seenSrc.add(srcId);
    const start = model.lessonCandidateStart[idx];
    const count = model.lessonCandidateCount[idx];
    if (count === 0) {
      // No candidates at all — check why
      const l = model.lessons[idx];
      const reasons = [];
      if (l.requiredRoomType) {
        const hasRoom = model.roomIds.length > 0;
        if (!hasRoom) reasons.push(`no classrooms of type "${l.requiredRoomType}" defined`);
      }
      if (l.fixedDay != null) reasons.push(`fixed to day ${l.fixedDay}`);
      // Check teacher availability
      const teacherStart = model.lessonTeacherStart[idx];
      const teacherCount = model.lessonTeacherCount[idx];
      for (let k = 0; k < teacherCount; k++) {
        const t = model.lessonTeacherFlat[teacherStart + k];
        let totalAvailable = 0;
        for (let d = 0; d < model.days; d++) {
          totalAvailable += popcount32(model.teacherAvailabilityMask[t * model.days + d]);
        }
        if (totalAvailable === 0) reasons.push(`teacher ${model.teacherIds[t]} has 0 available periods`);
      }
      diagnostics.push({
        lessonIdx: idx,
        lessonId: srcId,
        subjectId: l.subjectId,
        // IMPOSSIBLE = zero candidate slots even in an empty timetable, so no
        // arrangement and no amount of search can place it — the input must be
        // changed (free the teacher, add a room, relax a fixed slot).
        verdict: "IMPOSSIBLE",
        reason: reasons.length ? reasons.join("; ") : "no valid (slot, room) candidates for this lesson",
      });
      continue;
    }
    // Has candidates but none feasible — count rejection reasons
    const rejectCounts = {};
    for (let i = start; i < start + count; i++) {
      const fail = canPlace(model, state, idx, model.candidateSlot[i], model.candidateRoom[i]);
      if (fail !== null) {
        const name = FAIL_NAME[fail] || `code_${fail}`;
        rejectCounts[name] = (rejectCounts[name] || 0) + 1;
      }
    }
    const sorted = Object.entries(rejectCounts).sort((a, b) => b[1] - a[1]);
    diagnostics.push({
      lessonIdx: idx,
      lessonId: srcId,
      subjectId: model.lessons[idx].subjectId,
      // CONTENTION = the lesson has feasible slots in isolation, but every one
      // is taken by another lesson in this arrangement. The file is not broken;
      // a different/better packing could place it (it's a search limit).
      verdict: "CONTENTION",
      reason: sorted.map(([name, n]) => `${name}: ${n}/${count}`).join(", "),
    });
  }
  return diagnostics;
}

// ---------------------------------------------------------------------------
// Phase 3: Cached domain counts — avoid re-scanning canPlace for unchanged lessons
// ---------------------------------------------------------------------------
function makeDomCache(model) {
  return {
    counts: new Int32Array(model.lessonCount).fill(-1),
  };
}

// When a lesson is placed/removed, invalidate the cached feasible-candidate
// counts of every lesson whose domain can have changed: itself, its
// neighbors (shared teacher/class + hard-relation partners — the flat list
// includes both), and every lesson competing for the placed room. Everything
// else keeps its cached count — the previous implementation bumped a global
// version on each placement, which invalidated ALL entries every node and
// made selectByMrvDegree recount every unassigned lesson's full domain.
function invalidateNeighbors(domCache, model, lessonIdx, roomIdx) {
  const counts = domCache.counts;
  counts[lessonIdx] = -1;
  const nStart = model.lessonNeighborStart[lessonIdx];
  const nCount = model.lessonNeighborCount[lessonIdx];
  for (let n = nStart; n < nStart + nCount; n++) {
    counts[model.lessonNeighborFlat[n]] = -1;
  }
  if (roomIdx >= 0 && model.roomToLessons) {
    const competitors = model.roomToLessons[roomIdx];
    for (let k = 0; k < competitors.length; k++) counts[competitors[k]] = -1;
  }
}

function cachedCount(model, state, domCache, lessonIdx) {
  const cached = domCache.counts[lessonIdx];
  if (cached >= 0) return cached;
  const n = countFeasibleCandidates(model, state, lessonIdx);
  domCache.counts[lessonIdx] = n;
  return n;
}

// ---------------------------------------------------------------------------
// Phase 5: Soft score auto-calibration — adjust weights based on violation patterns
// ---------------------------------------------------------------------------
function calibrateWeights(model, state, currentWeights) {
  // Analyze which soft constraint categories contribute most to the score
  // and suggest weight adjustments for the next solve
  const violationBreakdown = {};
  for (const key of Object.keys(DEFAULT_SOFT_WEIGHTS)) {
    violationBreakdown[key] = 0;
  }

  // Measure teacher gap violations
  for (let t = 0; t < model.teacherCount; t++) {
    let totalGaps = 0;
    for (let d = 0; d < model.days; d++) {
      totalGaps += state.teacherDayGap[t * model.days + d];
    }
    if (totalGaps > 0) violationBreakdown.teacherGaps = (violationBreakdown.teacherGaps || 0) + totalGaps;
  }

  // Measure class gap violations
  for (let c = 0; c < model.classCount; c++) {
    let totalGaps = 0;
    for (let d = 0; d < model.days; d++) {
      totalGaps += state.classDayGap[c * model.days + d];
    }
    if (totalGaps > 0) violationBreakdown.classGaps = (violationBreakdown.classGaps || 0) + totalGaps;
  }

  // Subject distribution violations
  if (state.totalSubjectDistribution > 0) {
    violationBreakdown.subjectDistribution = state.totalSubjectDistribution;
  }

  // Teacher room stability
  if (state.totalTeacherRoomStability > 0) {
    violationBreakdown.teacherRoomStability = state.totalTeacherRoomStability;
  }

  // Teacher consecutive overload
  if (state.totalTeacherConsecutiveOverload > 0) {
    violationBreakdown.consecutiveOverload = state.totalTeacherConsecutiveOverload;
  }

  // Last period overflow
  if (state.totalTeacherLastPeriodOverflow > 0) {
    violationBreakdown.lastPeriodOverflow = state.totalTeacherLastPeriodOverflow;
  }

  // Period load balance
  if (state.totalPeriodLoadBalance > 0) {
    violationBreakdown.periodLoadBalance = state.totalPeriodLoadBalance;
  }

  return violationBreakdown;
}

// Luby restart sequence: 1, 1, 2, 1, 1, 2, 4, 1, 1, 2, 1, 1, 2, 4, 8, ...
// Returns the i-th value (0-indexed) of the universal Luby sequence.
// Optimal for unknown heavy-tailed runtime distributions.
function lubySequence(i) {
  let k = 0;
  while ((1 << (k + 1)) - 1 <= i) k++;
  if (i === (1 << (k + 1)) - 2) return 1 << k;
  return lubySequence(i - (1 << k) + 1);
}

function makeMppContext(school, options) {
  if (!options || options.mode !== "mpp" || !Array.isArray(options.disruptedLessonIds) ||
      options.disruptedLessonIds.length === 0 || !school || typeof school !== "object") {
    return null;
  }
  const disruptedSet = new Set();
  for (const id of options.disruptedLessonIds) {
    if (id != null) disruptedSet.add(String(id));
  }
  if (disruptedSet.size === 0) return null;

  const baseCards = Array.isArray(school.cards) ? school.cards.slice() : [];
  const lockedCards = [];
  for (const c of baseCards) {
    if (!c || c.lessonId == null || disruptedSet.has(String(c.lessonId))) continue;
    lockedCards.push({
      ...c,
      locked: true,
      _mppLockRoom: true,
      _mppHardLock: true,
    });
  }

  return {
    disruptedSet,
    baseCards,
    school: { ...school, cards: lockedCards },
  };
}

function placementRoomKey(roomId) {
  return roomId == null || roomId === "" ? "" : String(roomId);
}

function placementRoomId(card) {
  return card.classroomId != null ? card.classroomId : card.roomId;
}

function placementKey(card) {
  return `${card.day | 0}:${card.period | 0}:${placementRoomKey(placementRoomId(card))}`;
}

function placementGroupsByLesson(cards) {
  const groups = new Map();
  for (const c of cards || []) {
    if (!c || c.lessonId == null) continue;
    const lessonId = String(c.lessonId);
    let arr = groups.get(lessonId);
    if (!arr) {
      arr = [];
      groups.set(lessonId, arr);
    }
    arr.push(placementKey(c));
  }
  for (const arr of groups.values()) arr.sort();
  return groups;
}

function samePlacementGroup(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function countPlacementPerturbations(baseCards, assignment) {
  const before = placementGroupsByLesson(baseCards);
  const after = placementGroupsByLesson(assignment);
  const lessonIds = new Set([...before.keys(), ...after.keys()]);
  let perturbation = 0;
  for (const lessonId of lessonIds) {
    if (!samePlacementGroup(before.get(lessonId), after.get(lessonId))) perturbation += 1;
  }
  return perturbation;
}

function expectedSessionsForLesson(lesson) {
  return lessonSpans(lesson, true).length;
}

function attachMppStatsAndWarnings(result, school, mppContext) {
  result.stats.perturbation = countPlacementPerturbations(mppContext.baseCards, result.assignment);

  const expectedByLesson = Object.create(null);
  for (const l of school.lessons || []) {
    if (l && l.id != null && mppContext.disruptedSet.has(String(l.id))) {
      expectedByLesson[String(l.id)] = expectedSessionsForLesson(l);
    }
  }
  const placedByLesson = Object.create(null);
  for (const a of result.assignment || []) {
    if (!a || a.lessonId == null) continue;
    const lessonId = String(a.lessonId);
    placedByLesson[lessonId] = (placedByLesson[lessonId] || 0) + 1;
  }

  const warnings = (result.warnings || []).slice();
  for (const lessonId of Object.keys(expectedByLesson)) {
    if ((placedByLesson[lessonId] || 0) < expectedByLesson[lessonId]) {
      warnings.push({ ruleId: "MPP_UNPLACED", lessonId });
    }
  }
  result.warnings = warnings;
}

export { resolveSolverBells };

export function solve(school, options = {}) {
  school = blockSchool(resolveSolverBells(school));
  if (!(school.lessons || []).some(lesson => lesson.cardPatterns?.length)) return solveFixedPatterns(school, options);
  const { addUnplaced, improveOnly } = generatorCardModes(options);
  const preserveLengths = addUnplaced || improveOnly;
  const search = cardPatternSearch(school, preserveLengths);
  if (!search.count) return incompatiblePatternResult(school);
  const budget = options.timeLimitSec ?? school.settings?.solverParams?.timeLimitSec ?? 30;
  const start = performance.now();
  let best;
  let tried = 0;
  for (const candidate of search.combinations()) {
    const remaining = budget - (performance.now() - start) / 1000;
    if (tried && remaining <= 0) break;
    const timeLimitSec = search.count === 1 ? budget : Math.max(0.001, remaining / Math.min(8, search.count - tried));
    tried++;
    if (mixedParallelMismatch(candidate)) continue;
    const totalCards = candidate.lessons.reduce((count, lesson) => count + lessonSpans(lesson, true).length, 0);
    const onProgress = options.onProgress && (event => options.onProgress({ ...event, totalCards }));
    const result = solveFixedPatterns(candidate, { ...options, timeLimitSec, onProgress });
    if (betterPatternResult(result, best, school)) best = result;
  }
  if (!best) return incompatiblePatternResult(school, "No shared card length pattern was found that keeps the locked and parallel cards.");
  best.stats.durationMs = Math.round(performance.now() - start);
  return best;
}

function solveFixedPatterns(school, options) {
  // Record input-level locked cards so temporary locks NEVER leak into result.assignment:
  const inputLockedKeys = new Set();
  if (Array.isArray(school.cards)) {
    for (const c of school.cards) {
      if (c && c.locked) {
        inputLockedKeys.add(`${c.lessonId}|${c.day}|${c.period}`);
        inputLockedKeys.add(`${String(c.lessonId).replace(/#\d+$/, "")}|${c.day}|${c.period}`);
      }
    }
  }

  // Wave 3b (Lane W3b-2) — Generator modes with exact guarantees:
  // - "Rebuild": current behaviour (may move anything not locked).
  // - "Improve only": keep every placed card on the timetable (no card becomes unplaced); only reduce soft penalties.
  // - "Add unplaced only": never move an already-placed card; try to place unplaced cards into free slots only.
  const { addUnplaced: isAddUnplaced, improveOnly: isImproveOnly } = generatorCardModes(options);
  let addUnplacedInitialCards = null;
  if (isAddUnplaced && Array.isArray(school.cards)) {
    addUnplacedInitialCards = school.cards
      .filter((c) => c && c.day != null && c.period != null)
      .map((c) => ({ ...c }));
    const lockedCards = school.cards.map((c) => {
      if (c && c.day != null && c.period != null) {
        return {
          ...c,
          locked: true,
          _mppLockRoom: true,
          _mppHardLock: true,
        };
      }
      return c;
    });
    school = { ...school, cards: lockedCards };
    options = { ...options, warmStart: true };
  }

  let improveOnlyInitialCards = null;
  if (isImproveOnly && Array.isArray(school.cards)) {
    improveOnlyInitialCards = school.cards
      .filter((c) => c && c.day != null && c.period != null)
      .map((c) => ({ ...c }));
    options = { ...options, warmStart: true, useLNS: true };
  }

  // Top 30 #16 — Improve solver mode. Alias for "warm-start the current
  // schedule + use LNS to search outward for improvements". Locked lessons
  // (fixedDay/fixedPeriod set) stay put through LNS because randomEvictPlaced
  // and the structured eviction strategies all skip lessons with
  // lessonFixedSlot >= 0. Callers can also pass these flags individually.
  if (options.mode === "improve") {
    options = { ...options, warmStart: true, useLNS: true };
  }
  // Tier-A wiring — merge school.settings.solverParams into options so
  // the user's Parameters dialog choices (LAHC, Great Deluge, Tabu, etc.)
  // actually reach the solver. Explicit options still win.
  const sp = (school && school.settings && school.settings.solverParams) || null;
  if (sp) {
    const merged = { ...sp, ...options };
    options = merged;
  }
  const mppContext = makeMppContext(school, options);
  if (mppContext) {
    school = mppContext.school;
    options = { ...options, warmStart: true };
  }
  // WASM hot-path warm-up — fire-and-forget load of the AssemblyScript
  // canPlace module. When the Promise resolves, globalThis.__chronexaWasmExports
  // is populated and the canPlace() hot loop starts dispatching to WASM
  // alongside the JS path. Doesn't block solve(); the JS solver runs
  // synchronously and authoritatively until the cutover binds real
  // flat-buffer pointers (next session).
  if (typeof globalThis.__chronexaWasmExports === "undefined" &&
      typeof globalThis.__chronexaWasmLoading === "undefined") {
    globalThis.__chronexaWasmLoading = true;
    import("./wasm/csp_wasm.js").then(async (m) => {
      try {
        const exports = await m.wasmExports();
        if (exports) globalThis.__chronexaWasmExports = exports;
      } catch (_e) { /* WASM not available — JS solver continues */ }
    }).catch(() => { /* import failed — ignore */ });
  }
  const t0 = performance.now();
  const timeLimitSec = options.timeLimitSec ?? 30;
  // Test-only determinism hook (lane W2-7). The wall-clock backtracking budget
  // makes solve() non-deterministic under CPU contention: on a loaded machine
  // the pre-search setup (buildModel/candidate build/learning init) can eat the
  // whole backtracking slice, the driver then bails before its very first run
  // and returns `placed: 0` for an instance that is trivially solvable. When
  // `options.maxNodes` is a positive number the backtracking phase is bounded
  // by a total node count instead of by the clock, so a fixed seed yields the
  // same answer on any machine. The repair/LNS phases keep the ordinary
  // timeLimitSec backstop, so the run can never become unbounded. Production
  // callers never pass `maxNodes`, so omitting it keeps the previous behaviour
  // exactly (btShare x timeLimitSec for backtracking, timeLimitSec overall).
  const nodeCap = Number.isFinite(options.maxNodes) && options.maxNodes > 0
    ? Math.floor(options.maxNodes)
    : -1;
  let totalDeadlineMs = t0 + timeLimitSec * 1000;
  // Budget split: ~30% backtracking, ~70% repair. The repair phase is what
  // closes the gap from 28% → 80%+ on dense fixtures; backtracking alone is
  // the constructor that gives repair something to work with.
  const useIterativeRepair = options.useIterativeRepair !== false;
  // Scale backtracking budget with school size. Tiny schools converge fast and
  // benefit from repair; large schools (1000+ solver-lessons after expansion)
  // need more initial placement time before repair makes sense, otherwise
  // backtracking ends with most lessons still unassigned and repair can't
  // recover. Empirical: 1338-lesson XML placed only 12% with btShare=0.3.
  let btShare = useIterativeRepair ? 0.30 : 1.0;
  if (useIterativeRepair) {
    // school.lessons.length is the raw count; expanded count comes later.
    const raw = (school.lessons || []).length;
    if (raw >= 400) btShare = 0.60;
    else if (raw >= 200) btShare = 0.45;
  }
  const btDeadlineMs = nodeCap > 0 ? Infinity : t0 + timeLimitSec * 1000 * btShare;
  let deadlineMs = btDeadlineMs; // legacy alias used inside the BT branch loop
  const seed = options.seed ?? 9881;
  const onProgress = options.onProgress;

  // Phase 4: Validate input before buildModel
  const validationIssues = validateSchool(school);
  const fatalIssues = validationIssues.filter(v => v.severity === "error");
  if (fatalIssues.length > 0) {
    return {
      status: "ERROR",
      assignment: [],
      stats: { placed: 0, unplaced: (school.lessons || []).length, hardConflicts: 0, softScore: 0, durationMs: Math.round(performance.now() - t0) },
      violations: fatalIssues.map(v => ({ ruleId: "validation_error", description: v.msg })),
      validationIssues,
    };
  }

  let model;
  try {
    model = buildModel(school);
  } catch (e) {
    return {
      status: "ERROR",
      assignment: [],
      stats: { placed: 0, unplaced: school.lessons.length, hardConflicts: 0, softScore: 0, durationMs: Math.round(performance.now() - t0) },
      violations: [{ ruleId: "build_model_error", description: String(e.message || e) }],
      validationIssues,
      warnings: [],
    };
  }

  const profile = searchProfile(model, school);
  // A proven capacity shortage already uses a separate, shorter search.
  // Keep every seed available for maximizing partial coverage in that case.
  const repairOnPlateau = options.repairOnPlateau && useIterativeRepair &&
    nodeCap < 0 && !profile.issues.length;
  if (options.strategy === "pressure") model.searchPriority = profile.priority;
  if (profile.issues.length && nodeCap < 0 && !options.warmStart && !options.preservePlaced) {
    // A longer search cannot overcome this shortage. Still return a
    // useful partial draft instead of throwing the entire school away.
    totalDeadlineMs = Math.min(totalDeadlineMs, performance.now() + 2500);
    deadlineMs = Math.min(deadlineMs, performance.now() + 1000);
  }

  // Phase 3 (WASM): pre-flatten relation partner sets into CSR so the
  // one-time cost is paid here, not in the hot loop. Cheap on small
  // schools, ~1ms on a 951-lesson XML.
  flattenAllRelations(model);
  // Pre-flight: check if wasm is available and user opted in.
  if (options.useWasm || options.validateWasm) {
    const w = globalThis.__chronexaWasmExports;
    if (w && w.setShape && w.bindArrays && w.canPlace) {
      model._wasmEnabled = true;
      model._wasmValidate = !!options.validateWasm;
    } else {
      if (options.useWasm) console.warn("[solver] options.useWasm=true but __chronexaWasmExports not loaded yet; falling back to JS. Reload after initial solve to warm the module.");
    }
  }

  // Lessons that have zero candidate (slot, room) pairs are INFEASIBLE.
  // Detect them up-front.
  const initiallyInfeasible = [];
  for (let i = 0; i < model.lessonCount; i++) {
    if (model.lessonCandidateCount[i] === 0) initiallyInfeasible.push(i);
  }
  const initiallyInfeasibleSet = new Set(initiallyInfeasible);

  // Per-lesson human label cache used by maybeEmitProgress() to stream a
  // sample of currently-unassigned lessons to the UI. Built once after
  // buildModel so the cost (subject/class/teacher name lookups) doesn't
  // re-pay on every progress tick. Each entry is "<Subject> <Classes>".
  const _subjById  = Object.fromEntries((school.subjects  || []).map(s => [s.id, s]));
  const _classById = Object.fromEntries((school.classes   || []).map(c => [c.id, c]));
  const _teachById = Object.fromEntries((school.teachers  || []).map(t => [t.id, t]));
  const lessonLabels = new Array(model.lessonCount);
  for (let i = 0; i < model.lessonCount; i++) {
    const l = model.lessons[i];
    const subj = _subjById[l.subjectId];
    const subjShort = subj ? (subj.abbr || subj.name) : l.subjectId;
    const cls = (l.classIds || []).map(cid => {
      const c = _classById[cid];
      return c ? (c.short || c.name) : cid;
    }).filter(Boolean).join("/");
    const tch = (l.teacherIds || []).map(tid => {
      const t = _teachById[tid];
      return t ? (t.abbr || t.name) : tid;
    }).filter(Boolean).join("/");
    lessonLabels[i] = subjShort + (cls ? " " + cls : "") + (tch ? " · " + tch : "");
  }

  // Warm-start: when the school has cards already placed (XML import or a
  // previous solver run that the user wants to keep), pre-populate each
  // branch's initial state from those placements. The search then has only
  // to fill gaps and optimise — it doesn't restart from zero, which on
  // dense real-world XML deadlocks at ~92% no matter the seed.
  // Computed once; replayed per-branch.
  const warmStartMoves = [];
  if (options.warmStart && Array.isArray(school.cards) && school.cards.length > 0) {
    const roomIdxById = new Map(model.roomIds.map((id, r) => [id, r]));
    const cardsBySrc = Object.create(null);
    for (const c of school.cards) {
      if (!c || !c.lessonId) continue;
      (cardsBySrc[c.lessonId] = cardsBySrc[c.lessonId] || []).push(c);
    }
    for (const sid in cardsBySrc) {
      cardsBySrc[sid].sort((a, b) => (a.day - b.day) || (a.period - b.period));
    }
    const cursor = Object.create(null);
    const sourcePatterns = new Map(school.lessons.filter(l => l.cardPatterns?.length)
      .map(l => [l.id, matchCardSpans(lessonSpans(l), cardsBySrc[l.id] || [])]));
    for (let i = 0; i < model.lessonCount; i++) {
      const l = model.lessons[i];
      const cards = cardsBySrc[l.srcId];
      if (!cards) continue;
      const ci = (cursor[l.srcId] || 0);
      if (ci >= cards.length) continue;
      const card = l.explicitSpan ? sourcePatterns.get(l.srcId)[l.occurrenceIndex] : cards[ci];
      if (!l.explicitSpan) cursor[l.srcId] = ci + 1;
      if (!card) continue;
      const day = card.day | 0;
      const period = ((card.period | 0) - 1);
      if (day < 0 || day >= model.days || period < 0 || period >= model.periodsPerDay) continue;
      const slot = day * model.periodsPerDay + period;
      let roomIdx = -1;
      if (card.classroomId) {
        const rx = roomIdxById.get(card.classroomId);
        if (rx != null) roomIdx = rx;
      }
      warmStartMoves.push({ lessonIdx: i, slot, roomIdx });
    }
  }

  // Baseline initial soft score for "Improve only" mode:
  // Score the INITIAL placement (cards passed in) before searching.
  // Direction: In csp_solver, softScore(model, state) computes the non-negative penalty sum (line 2470).
  // The solver reports stats.softScore as -softScore(model, state) (see line 5849 / line 5220),
  // which is <= 0 (e.g. -487270). Higher (closer to 0) is better; lower is worse.
  let baselineSoftScore = null;
  if (warmStartMoves.length > 0) {
    const baseState = makeState(model);
    for (const m of warmStartMoves) {
      if (baseState.lessonAssigned[m.lessonIdx]) continue;
      if (canPlace(model, baseState, m.lessonIdx, m.slot, m.roomIdx) === null) {
        applyPlacement(model, baseState, m.lessonIdx, m.slot, m.roomIdx, null);
      }
    }
    refreshPeriodLoad(model, baseState);
    baselineSoftScore = -softScore(model, baseState);
  }

  // The driver: Luby restart sequence — adaptive restarts with increasing budgets.
  // Replaces fixed branch count; early runs are short explorations, later runs
  // get exponentially more nodes. Escapes heavy-tailed dead-ends efficiently.
  // branches variable kept for backward compat with comments but unused.
  let globalBest = null;
  let totalMacPrunes = 0;

  const unassigned0 = new Int32Array(model.lessonCount);
  let unassignedCount0 = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (!initiallyInfeasibleSet.has(i)) {
      unassigned0[unassignedCount0++] = i;
    }
  }

  let totalNodes = 0, totalBacktracks = 0;
  let anyTimedOut = false;
  let stagnationBails = 0;
  let stagnantRuns = 0;
  
  // ML: Initialize learning module for this school structure
  const learning = options.disableLearning ? null : createLearningForSchool(school);
  if (learning && learning.getStats().variablePatterns > 0) {
    console.debug('[SolverLearning] Loaded', learning.getStats());
  }

  // Adaptive restart strategy:
  // - Small schools (≤100): Luby restarts — short explorations find good solutions fast
  // - Medium schools (101-400): Luby with higher base unit
  // - Large schools (400+): Traditional multi-branch — each run needs full budget to make progress
  //   (Luby restarts throw away large partial solutions on dense instances)
  const useLubyRestarts = model.lessonCount <= 400;
  const fixedBranches = model.lessonCount <= 6 ? 1 :
                        model.lessonCount >= 1000 ? 8 :
                        model.lessonCount >= 500 ? 6 : 4;

  const lubyBaseUnit = model.lessonCount <= 50 ? 2000 :
                       model.lessonCount <= 200 ? 5000 : 10000;
  const maxRestarts = useLubyRestarts ? 16 : fixedBranches;

  const recurring = model.lessonCount >= 500 && !options.warmStart && !options.preservePlaced &&
    nodeCap < 0 && !model.multiSlice && !profile.issues.length && !school.relations?.length &&
    !school.cards?.some(c => c.locked) && !school.lessons.some(l => l.cardPatterns?.length || l.groupIds?.length ||
      l.fixedDay != null || l.fixedPeriod != null) &&
    options.strategy !== "general" && recurringDraft(model, deadlineMs);
  if (recurring) globalBest = recurring;
  for (let run = 0; !recurring && run < maxRestarts; run++) {
    // Deterministic mode: stop on the node cap, not on the clock. Runs are also
    // capped from inside backtrack() so a single run cannot overshoot much.
    const restoreExisting = run === 0 && (addUnplacedInitialCards?.length || improveOnlyInitialCards?.length);
    if (!restoreExisting && (nodeCap > 0 ? totalNodes >= nodeCap : performance.now() >= deadlineMs)) {
      anyTimedOut = true;
      break;
    }
    // Stop early if we already have a full solution with zero hard conflicts
    if (globalBest && globalBest.assignedEntries === unassignedCount0 && globalBest.softScore > -1) break;

    let runBudget;
    const isLastRun = (run === maxRestarts - 1) || (performance.now() > deadlineMs - 3000);
    if (useLubyRestarts) {
      const lubyVal = lubySequence(run);
      const restartBudget = lubyVal * lubyBaseUnit;
      runBudget = isLastRun ? -1 : restartBudget;
    } else {
      // Traditional branches: no node budget, each run gets full time
      runBudget = -1;
    }

    const state = makeState(model);
    state.bestSoftScore = -Number.MAX_SAFE_INTEGER;
    state.bestHardCount = Number.MAX_SAFE_INTEGER;
    state.bestAssignedEntries = 0;
    // Phase 3: init domain cache for this branch run
    state._domCache = makeDomCache(model);
    // Phase 3 (WASM): bind fresh state arrays into wasm memory for this branch.
    // Only done if model._wasmEnabled was set during pre-flight. Safe no-op otherwise.
    if (model._wasmEnabled && !wasmBind(model, state)) {
      model._wasmEnabled = false;
    }

    // Replay warm-start moves into this branch's fresh state. Skips moves that
    // violate constraints — those fall through to backtrack as normal.
    let warmStarted = 0;
    if (warmStartMoves.length > 0) {
      for (const m of warmStartMoves) {
        if (state.lessonAssigned[m.lessonIdx]) continue;
        if (canPlace(model, state, m.lessonIdx, m.slot, m.roomIdx) === null) {
          applyPlacement(model, state, m.lessonIdx, m.slot, m.roomIdx, null);
          warmStarted++;
        }
      }
      // Snapshot warm state as initial best so even a 0-iteration branch reports it.
      if (warmStarted > 0) {
        const warmScore = -softScore(model, state);
        state.bestSoftScore = warmScore;
        state.bestAssignedEntries = state.assignedLessonCount;
        state.bestHardCount = unassignedCount0 - state.assignedLessonCount;
        snapshotBest(state);
      }
    }

    // Build the unassigned set excluding lessons already warm-started.
    const unassigned = new Int32Array(unassignedCount0);
    let actualUnassigned = 0;
    for (let k = 0; k < unassignedCount0; k++) {
      const lessonIdx = unassigned0[k];
      if (!state.lessonAssigned[lessonIdx]) {
        unassigned[actualUnassigned++] = lessonIdx;
      }
    }
    const ctx = {
      branchSeed: seed + run * 17 + run * run * 3,  // more diverse seeds for restarts
      depth: 0,
      stackDepth: 0,   // true recursion depth (incl. 0-domain skips) for the overflow guard
      undoStack: [],
      candidateScratch: null, // replaced by candidateScratchByDepth (audit fix #1)
      nodesVisited: 0,
      backtracks: 0,
      deadlineMs,
      timedOut: false,
      // Stagnation bail (only meaningful when repair can pick up the slack):
      // give up on this BT run when no new placement depth is reached for
      // this long, freeing the budget for repair/LNS. SMALL budgets only —
      // measured on demo_sample-school.xml at 120s × 8 branches, long
      // plateaus often break after >13.5s, and the UI's best-of-N branch
      // Stagnation bail = OFF by default. It was previously auto-enabled for
      // small budgets (<=40s) on the theory that repair finishes instantly so
      // bailing is "pure win". Measured the opposite on the real demo: with the
      // auto-bail ON, node seed 23799 returns 35-38 unplaced at 12-24s budgets
      // but 3 at 8s and 40s — a non-monotonic "dead zone" where the bail hands
      // backtracking off mid-construction and repair can't recover. With it OFF
      // every budget gives 3 (8/12/16/20/24/30/40s all = 3, no regression).
      // It also REGRESSED best-of-8 at 120s earlier (p181). Net: the heuristic
      // has never been validated to help and demonstrably hurts, so it is now
      // off unless explicitly requested via options.stagnationMs > 0.
      stagnationMs: options.stagnationMs != null
        ? (options.stagnationMs > 0 ? options.stagnationMs : -1)
        // Large schools only (wall-clock mode): once placement depth stops
        // improving, remaining BT time is thrash — bail to repair/other
        // branches. Demo-scale schools keep the historical always-off
        // behaviour above (the p181 dead-zone regression was demo-scale).
        : (nodeCap <= 0 && model.lessonCount >= 1000 ? 6000 : -1),
      repairOnPlateau,
      plateauPlaced: 0,
      stagnationBail: false,
      runMaxAssigned: state.assignedLessonCount,
      // Phase 1 (audit fix #1): recursion-safe per-depth candidate buffers.
      // ctx.candidateScratch is created lazily inside backtrack() per stack depth
      // so nested recursive calls never overwrite the parent's candidate list.
      candidateScratchByDepth: null,
      madeProgress: false,
      lastImproveMs: performance.now(),
      // Luby restart: per-run node budget (-1 = unlimited for last run)
      restartNodeBudget: runBudget,
      // Deterministic-mode node accounting (see options.maxNodes above):
      // nodeBase is the cumulative count when this run started, nodesVisited is
      // this run's own counter.
      nodeBase: totalNodes,
      nodeCap,
      macPruneCount: 0,
      domCache: state._domCache,
      // Progress emission state — inline in the search loop. See backtrack().
      onProgress,
      progressLastIter: 0,
      progressLastMs: performance.now(),
      t0,
      unassignedCount0,
      initiallyInfeasibleCount: initiallyInfeasible.length,
      // Per-fault streaming (Top-30 #4) — labels for the human-readable
      // unassigned sample, the model so maybeEmitProgress can scan
      // state.lessonAssigned[], and an event-counter to keep the sample
      // visibly rotating during long runs.
      lessonLabels,
      model,
      progressEmitCount: 0,
      // ML: learning module for variable/candidate ordering
      learning,
    };

    // Wall-clock safety net: even if the search never reaches a `backtrack`
    // tick within 500ms (huge candidate sets, slow expansions), still emit at
    // ~500ms via setInterval. The inline path is the primary source.
    const tickInterval = setIntervalShim(() => {
      maybeEmitProgress(ctx, state, unassignedCount0, initiallyInfeasible.length, t0);
    }, 500);
    try {
      backtrack(model, state, unassigned, actualUnassigned, ctx);
    } catch (e) {
      // Stack overflow despite the MAX_STACK_DEPTH guard (some engines give
      // workers even less stack). The best-so-far snapshot is intact and
      // materializeBestIntoState() rebuilds live state from it, so salvage
      // the run instead of failing the whole branch.
      if (!(e instanceof RangeError)) throw e;
      try { console.error("[solver] search hit the engine stack limit — continuing from best snapshot (" + state.bestAssignedEntries + " placed)"); } catch {}
    } finally {
      clearIntervalShim(tickInterval);
    }
    // Final flush at branch end so callers see the last state.
    if (onProgress) {
      try {
        onProgress({
          iter: ctx.nodesVisited,
          placed: state.bestAssignedEntries,
          softScore: state.bestSoftScore === -Number.MAX_SAFE_INTEGER ? 0 : state.bestSoftScore,
          hardConflicts: (state.bestHardCount === Number.MAX_SAFE_INTEGER ? unassignedCount0 : state.bestHardCount) + initiallyInfeasible.length,
          backtracks: ctx.backtracks,
          durationMs: Math.round(performance.now() - t0),
          macPrunes: ctx.macPruneCount,
          restartRun: run,
        });
      } catch {}
    }

    totalNodes += ctx.nodesVisited;
    totalBacktracks += ctx.backtracks;
    totalMacPrunes += ctx.macPruneCount || 0;
    if (ctx.timedOut && !ctx.stagnationBail && !isLastRun) {
      // Luby restart: this run hit its node budget — continue to next run
    } else if (ctx.timedOut && !ctx.stagnationBail) {
      anyTimedOut = true;
    }

    const improvedEntries = globalBest === null ||
        state.bestAssignedEntries > globalBest.assignedEntries;
    const improvedGlobal = improvedEntries ||
        (state.bestAssignedEntries === globalBest.assignedEntries && state.bestSoftScore > globalBest.softScore);
    if (improvedGlobal) {
      globalBest = {
        state,
        assignedEntries: state.bestAssignedEntries,
        softScore: state.bestSoftScore === -Number.MAX_SAFE_INTEGER ? 0 : state.bestSoftScore,
      };
    }

    // Stagnation handling — both flavors hand the remaining budget to the
    // repair phase, which on plateaued instances achieves in milliseconds
    // what further backtracking provably doesn't:
    //  - in-run bail: the run stopped reaching new placement depth;
    //  - run-level: several consecutive restarts failed to improve the
    //    global best (placement count or soft score).
    if (useIterativeRepair) {
      if (ctx.stagnationBail) {
        if (ctx.repairOnPlateau) break;
        stagnationBails += 1;
        if (stagnationBails >= 2) break;
      }
      // Placement count is the stagnation signal — soft-score-only gains are
      // cheaper to harvest in repair/LNS than by burning more BT restarts.
      stagnantRuns = improvedEntries ? 0 : stagnantRuns + 1;
      if (run > 0 && stagnantRuns >= 3) break;
    }
  }

  if (globalBest === null) {
    return {
      status: profile.issues.length ? "INFEASIBLE" : "TIMEOUT",
      capacityIssues: profile.issues,
      assignment: [],
      stats: { placed: 0, unplaced: model.lessonCount, hardConflicts: model.lessonCount, softScore: 0, durationMs: Math.round(performance.now() - t0) },
      violations: [],
    };
  }

  // ────────────────────────────────────────────────────────────────────────
  // Phase 2 — iterative repair (min-conflicts + displacement).
  //
  // After 4 BT branches, the best `state.bestLessonAssigned*` is what we ship.
  // On dense schedules this leaves many lessons unplaced. The repair phase
  // materialises that snapshot, then loops: for each unplaced lesson, try
  // direct placement; failing that, evict 1-2 blockers and try to re-home
  // them. This is what closes the 28% → 80%+ gap on GD Goenka.
  // ────────────────────────────────────────────────────────────────────────
  let repairGained = 0;
  if (useIterativeRepair && performance.now() < totalDeadlineMs) {
    const repairCtx = {
      onProgress,
      nodesVisited: totalNodes,
      backtracks: totalBacktracks,
      t0,
      seed,
    };
    // When LNS is enabled, cap repair at 40% of remaining post-BT so LNS
    // has time. With LNS off (default) give repair the full remainder.
    let repairDeadlineMs = totalDeadlineMs;
    if (options.useLNS === true) {
      const remainingPostBt = Math.max(0, totalDeadlineMs - performance.now());
      repairDeadlineMs = performance.now() + remainingPostBt * 0.4;
    }
    repairGained = iterativeRepair(model, globalBest.state, repairDeadlineMs, repairCtx);
    if (repairGained > 0) {
      globalBest.assignedEntries = globalBest.state.bestAssignedEntries;
      globalBest.softScore = globalBest.state.bestSoftScore === -Number.MAX_SAFE_INTEGER
        ? 0
        : globalBest.state.bestSoftScore;
    }
    // Final flush so the UI sees the repair gain.
    if (onProgress) {
      try {
        onProgress({
          iter: totalNodes + repairGained,
          placed: globalBest.assignedEntries,
          softScore: globalBest.softScore,
          hardConflicts: model.lessonCount - globalBest.assignedEntries,
          backtracks: totalBacktracks,
          durationMs: Math.round(performance.now() - t0),
          phase: "repair-done",
        });
      } catch {}
    }

    // Day-shape polish (gapless schools only): targeted destroy-and-repair
    // on the worst gapped class-days / over-target subject-days with
    // lexicographic acceptance. Skipped entirely unless gaplessPref is on,
    // so legacy schools keep their exact previous behaviour.
    if (model.scorerFlags && model.scorerFlags.gaplessPref && performance.now() < totalDeadlineMs) {
      const polishRemaining = Math.max(0, totalDeadlineMs - performance.now());
      const wantBalance = model.lessonCount <= 500 && globalBest.assignedEntries === model.lessonCount &&
        !isAddUnplaced && !options.preservePlaced && !options.deterministic && nodeCap < 0;
      const reserve = wantBalance
        ? Math.min(options.optimizeQuality ? 4000 : 1800, polishRemaining * 0.65)
        : 0;
      const polishDeadline = performance.now() + Math.min(polishRemaining - reserve,
        polishRemaining * (options.useLNS === true ? 0.5 : 0.9));
      const polishCtx = { onProgress: null, nodesVisited: totalNodes, backtracks: totalBacktracks, t0, seed };
      dayShapePolish(model, globalBest.state, polishDeadline, polishCtx);
      globalBest.assignedEntries = globalBest.state.bestAssignedEntries;
      globalBest.softScore = globalBest.state.bestSoftScore === -Number.MAX_SAFE_INTEGER
        ? 0 : globalBest.state.bestSoftScore;
    }

    // ──────────────────────────────────────────────────────────────────────
    // Phase 3 — Large-Neighborhood Search (LNS).
    //
    // Repair settles at a local optimum (warm-start on sample-school.xml
    // pins at 916/35/-4950 from t=75ms — `tools/warm_trajectory.mjs`
    // proves it). LNS perturbs with larger, structured destruction
    // (random / by-class / by-day / by-subject) and re-repairs, keeping
    // strictly-improving solutions. This is the path to ACTUALLY beating
    // Classic on this XML — anything else just confirms Classic's placement.
    // ──────────────────────────────────────────────────────────────────────
    if (options.useLNS === true && performance.now() < totalDeadlineMs) {
      const lnsCtx = {
        onProgress, t0, seed,
        nodesVisited: totalNodes + repairGained,
        backtracks: totalBacktracks,
        // Timefold port — opt-in Late Acceptance Hill-Climbing inside
        // the LNS accept rule. Single tunable: lahcLen window size.
        useLAHC: !!options.useLAHC,
        lahcLen: options.lahcLen,
        // Tier-C — Great Deluge + Tabu list opt-ins.
        useGreatDeluge: !!options.useGreatDeluge,
        gdRiseRate: options.gdRiseRate,
        useTabu: !!options.useTabu,
        tabuTenure: options.tabuTenure,
      };
      const lnsGained = largeNeighborhoodSearch(model, globalBest.state, totalDeadlineMs, lnsCtx);
      // Audit #23 — `lnsGained !== 0` only fires when placements changed. A
      // soft-score-only LNS improvement at equal placements previously left
      // globalBest.softScore stale even though state.bestSoftScore moved.
      // Always refresh both fields regardless of whether placement changed.
      globalBest.assignedEntries = globalBest.state.bestAssignedEntries;
      globalBest.softScore = globalBest.state.bestSoftScore === -Number.MAX_SAFE_INTEGER
        ? 0
        : globalBest.state.bestSoftScore;
      if (onProgress) {
        try {
          onProgress({
            iter: totalNodes + repairGained + lnsGained,
            placed: globalBest.assignedEntries,
            softScore: globalBest.softScore,
            hardConflicts: model.lessonCount - globalBest.assignedEntries,
            backtracks: totalBacktracks,
            durationMs: Math.round(performance.now() - t0),
            phase: "lns-done",
          });
        } catch {}
      }
    }
  }
  if (performance.now() >= totalDeadlineMs) anyTimedOut = true;

  // Allow a productive repair branch up to 1% of the preset budget for
  // scoring moves. The plateau check ends this pass when the gains stop.
  const smallComplete = model.lessonCount <= 500 && globalBest.assignedEntries === model.lessonCount;
  const polishMs = smallComplete
    ? (options.optimizeQuality || options.mode === "best" || isImproveOnly ? Math.min(4500, Math.max(2000, timeLimitSec * 250)) : Math.min(1800, Math.max(900, timeLimitSec * 150)))
    : repairOnPlateau ? Math.min(2000, Math.max(350, timeLimitSec * 10)) : 350;
  const qualityMoves = !isAddUnplaced && !options.preservePlaced && !options.deterministic &&
    nodeCap < 0 && ((smallComplete && options.mode === "generate") || options.optimizeQuality || options.mode === "best" || isImproveOnly)
    ? improveComplete(model, globalBest.state, Math.min(totalDeadlineMs, performance.now() + polishMs), seed, repairOnPlateau)
    : 0;

  if (model.scorerFlags?.teacherPos && !model.multiSlice && !isAddUnplaced && !options.preservePlaced) {
    polishClassTeacherPositions(model, globalBest.state, Math.min(totalDeadlineMs + 150, performance.now() + 200));
  }

  // Post-solve conflict scrub. The repair + LNS phases can occasionally
  // leave `bestLessonAssigned` with two lessons that share a (class,
  // day, period) with overlapping group masks, OR share a teacher or
  // room at the same slot — bugs observed on real schools but not yet
  // root-caused in iterativeRepair / LNS. Until that lands, scrub: walk
  // placements once in lessonIdx order, drop any lesson whose placement
  // collides with one already kept. The dropped lessons surface as
  // HARD_unplaced_lesson in the violation list. Count is exposed via
  // `stats.scrubbedConflicts` for the UI.
  let scrubbedConflicts = 0;
  {
    const ppd = model.periodsPerDay;
    const days = model.days;
    const sc = model.multiSlice ? model.sliceCount : 1;
    const classStride = model.classCount * days * ppd;
    const classMask    = new Uint32Array(sc * classStride);
    const teacherTaken = new Uint32Array(model.teacherCount * model.totalSlots);
    const roomTaken    = new Uint32Array(model.roomCount    * model.totalSlots);
    const roomStride   = model.roomCount * model.totalSlots;
    const roomCountTaken    = model.hasSharedCapacityRooms ? new Uint16Array(sc * roomStride) : null;
    const roomStudentsTaken = model.hasSharedCapacityRooms ? new Uint32Array(sc * roomStride) : null;
    const kept = {lessonAssigned:globalBest.state.bestLessonAssigned,
      lessonAssignedSlot:globalBest.state.bestLessonAssignedSlot,
      lessonAssignedRoom:globalBest.state.bestLessonAssignedRoom};
    for (let i = 0; i < model.lessonCount; i++) {
      if (!globalBest.state.bestLessonAssigned[i]) continue;
      const slot = globalBest.state.bestLessonAssignedSlot[i];
      if (slot < 0) continue;
      const roomIdx = globalBest.state.bestLessonAssignedRoom[i];
      const sliceMask = model.multiSlice ? model.lessonSliceMask[i] : 1;
      const classStart = model.lessonClassStart[i];
      const classCount = model.lessonClassCount[i];
      const teacherStart = model.lessonTeacherStart[i];
      const teacherCount = model.lessonTeacherCount[i];

      // Span-aware (audit finding #2): colliding ONLY on the lab-double start
      // slot was the pre-fix bug. A double occupying (P,P+1) must detect + claim
      // both, so a second period collision surfaces as a scrub drop.
      const span = model.lessonSpan ? model.lessonSpan[i] : (model.lessonLabDouble[i] === 1 ? 2 : 1);
      const d0 = model.slotDay[slot];
      const p0 = model.slotPeriod[slot];
      // Reject span crossing a day boundary (start-of-day tail).
      if (p0 + span > ppd) {
        globalBest.state.bestLessonAssigned[i] = 0;
        globalBest.state.bestLessonAssignedSlot[i] = -1;
        globalBest.state.bestLessonAssignedRoom[i] = -1;
        scrubbedConflicts += 1;
        continue;
      }

      // Detect collision with already-kept placements (any axis). Class
      // axis uses the packed (divIdx | mask<<16) comparison — mirrors
      // canPlace exactly, so the scrubber respects multi-division
      // student-sharing (Boys vs GroupA from different divisions both
      // share students → must conflict).
      let conflict = false;
      for (let s = 0; s < span && !conflict; s++) {
        const cur = slot + s;
        const d = model.slotDay[cur];
        const p = model.slotPeriod[cur];
        for (let k = 0; k < classCount && !conflict; k++) {
          const c = model.lessonClassFlat[classStart + k];
          const lessonPacked = model.lessonClassGroupMask[classStart + k];
          const baseIdx = (c * days + d) * ppd + p;
          const lessonDiv = lessonPacked & 0xFFFF;
          for (let sl = 0; sl < sc && !conflict; sl++) {
            if (((sliceMask >>> sl) & 1) === 0) continue;
            const occPacked = classMask[sl * classStride + baseIdx];
            if (occPacked !== 0) {
              const occDiv = occPacked & 0xFFFF;
              if (lessonDiv === 0xFFFF || occDiv === 0xFFFF || lessonDiv !== occDiv) conflict = true;
              else if (((lessonPacked >>> 16) & (occPacked >>> 16)) !== 0) conflict = true;
            }
          }
        }
        if (model.clockSlots) {
          conflict = conflict || clockConflict(model,kept,i,cur,roomIdx,i) !== null;
          continue;
        }
        for (let k = 0; k < teacherCount && !conflict; k++) {
          const t = model.lessonTeacherFlat[teacherStart + k];
          if ((teacherTaken[t * model.totalSlots + cur] & sliceMask) !== 0) conflict = true;
        }
        if (!conflict && roomIdx >= 0) {
          const maxConc = model.roomMaxLessons ? model.roomMaxLessons[roomIdx] : 1;
          const capStudents = model.roomMaxStudents ? model.roomMaxStudents[roomIdx] : 0;
          if (maxConc <= 1 && capStudents === 0) {
            if ((roomTaken[roomIdx * model.totalSlots + cur] & sliceMask) !== 0) conflict = true;
          } else if (roomCountTaken) {
            const stud = model.lessonStudents ? model.lessonStudents[i] : 0;
            const rBase = roomIdx * model.totalSlots + cur;
            for (let sl = 0; sl < sc && !conflict; sl++) {
              if (((sliceMask >>> sl) & 1) === 0) continue;
              const rIdx = sl * roomStride + rBase;
              if (roomCountTaken[rIdx] + 1 > maxConc) conflict = true;
              else if (capStudents > 0 && roomStudentsTaken[rIdx] + stud > capStudents) conflict = true;
            }
          }
        }
      }

      if (conflict) {
        globalBest.state.bestLessonAssigned[i] = 0;
        globalBest.state.bestLessonAssignedSlot[i] = -1;
        globalBest.state.bestLessonAssignedRoom[i] = -1;
        scrubbedConflicts += 1;
        continue;
      }

      // Record this lesson's occupancy across all axes (packed format), per
      // occupied slot so a later card colliding on the second period sees us.
      for (let s = 0; s < span; s++) {
        const cur = slot + s;
        const d = model.slotDay[cur];
        const p = model.slotPeriod[cur];
        for (let k = 0; k < classCount; k++) {
          const c = model.lessonClassFlat[classStart + k];
          const lessonPacked = model.lessonClassGroupMask[classStart + k];
          const baseIdx = (c * days + d) * ppd + p;
          for (let sl = 0; sl < sc; sl++) {
            if (((sliceMask >>> sl) & 1) === 0) continue;
            const idx = sl * classStride + baseIdx;
            const occPacked = classMask[idx];
            if (occPacked === 0) {
              classMask[idx] = lessonPacked;
            } else if ((occPacked & 0xFFFF) !== 0xFFFF) {
              classMask[idx] = (occPacked | (lessonPacked & 0xFFFF0000)) >>> 0;
            }
          }
        }
        for (let k = 0; k < teacherCount; k++) {
          const t = model.lessonTeacherFlat[teacherStart + k];
          teacherTaken[t * model.totalSlots + cur] = (teacherTaken[t * model.totalSlots + cur] | sliceMask) >>> 0;
        }
        if (roomIdx >= 0) {
          const rBase = roomIdx * model.totalSlots + cur;
          roomTaken[rBase] = (roomTaken[rBase] | sliceMask) >>> 0;
          if (roomCountTaken) {
            const stud = model.lessonStudents ? model.lessonStudents[i] : 0;
            for (let sl = 0; sl < sc; sl++) {
              if (((sliceMask >>> sl) & 1) === 0) continue;
              const rIdx = sl * roomStride + rBase;
              roomCountTaken[rIdx] += 1;
              roomStudentsTaken[rIdx] += stud;
            }
          }
        }
      }
    }
  }

  // The search can end with a rolled-back live state. Period preference
  // totals are rebuilt only at snapshot boundaries. Score the actual
  // post-scrub timetable once, using the same basis as a warm start.
  materializeBestIntoState(model, globalBest.state);
  globalBest.state._scoreDirty = true;
  globalBest.softScore = -softScore(model, globalBest.state);

  const assignment = [];
  const violations = [];
  const placedSrcIds = new Map();
  for (let i = 0; i < model.lessonCount; i++) {
    if (globalBest.state.bestLessonAssigned[i]) {
      const slot = globalBest.state.bestLessonAssignedSlot[i];
      const roomIdx = globalBest.state.bestLessonAssignedRoom[i];
      const d = model.slotDay[slot];
      const p = model.slotPeriod[slot];
      const l = model.lessons[i];
      assignment.push({
        lessonId: l.srcId,
        day: d,
        period: p + 1, // periodIdx is 1-based per DATA_SHAPES
        classroomId: roomIdx >= 0 ? model.roomIds[roomIdx] : null,
        ...(l.explicitSpan ? { span: model.lessonSpan[i] } : {}),
        ...(l.weeksBits ? { weeks: l.weeksBits } : {}),
        ...(l.termsBits ? { terms: l.termsBits } : {}),
        teacherId: l.teacherIds[0],
        classIds: l.classIds,
      });
      placedSrcIds.set(l.id, true);
    }
  }

  // Build violation list for unplaced and infeasible lessons. Descriptions
  // are human-readable ("Sports Meet Practice · III A/IV B · Mr. X — weekly
  // session 2 of 3 …"), NOT raw lesson ids — the verification panel shows
  // them verbatim. Structured fields (lessonId = source id, sessionIndex)
  // ride along for deep-linking and tooltip matching.
  let hardConflicts = 0;
  const srcSessionTotals = Object.create(null);
  for (let i = 0; i < model.lessonCount; i++) {
    const sid = model.lessons[i].srcId;
    srcSessionTotals[sid] = (srcSessionTotals[sid] || 0) + 1;
  }
  function unplacedViolation(idx, detail) {
    const l = model.lessons[idx];
    const total = srcSessionTotals[l.srcId] || 1;
    const m = /#(\d+)$/.exec(l.id);
    const session = m ? (m[1] | 0) : 1;
    const sessionPart = total > 1 ? `weekly session ${session} of ${total} ` : "";
    return {
      lessonId: l.srcId,
      sessionIndex: session,
      sessionsTotal: total,
      description: `${lessonLabels[idx]} — ${sessionPart}${detail}`,
    };
  }
  for (const idx of initiallyInfeasible) {
    const l = model.lessons[idx];
    const reasonHuman = l.requiredRoomType
      ? `needs a "${l.requiredRoomType}" room but the school has none`
      : "has no possible slot at all (check teacher availability and locks)";
    violations.push({
      ruleId: l.requiredRoomType ? "HARD_required_room_type" : "HARD_unplaced_lesson",
      ...unplacedViolation(idx, `could not be placed: ${reasonHuman}`),
    });
    hardConflicts += 1;
  }
  for (let i = 0; i < model.lessonCount; i++) {
    if (!globalBest.state.bestLessonAssigned[i] && !initiallyInfeasibleSet.has(i)) {
      violations.push({
        ruleId: "HARD_unplaced_lesson",
        ...unplacedViolation(i, "could not be fitted — every slot it can use is taken"),
      });
      hardConflicts += 1;
    }
  }

  const placed = assignment.length;
  const unplaced = model.lessonCount - placed;

  let status;
  if (unplaced && profile.issues.length) status = "INFEASIBLE";
  else if (anyTimedOut && placed === 0) status = "TIMEOUT";
  else if (anyTimedOut && unplaced > 0) status = "TIMEOUT";
  else if (unplaced === 0 && hardConflicts === 0) status = "FEASIBLE";
  else if (placed === 0 && initiallyInfeasible.length === model.lessonCount) status = "INFEASIBLE";
  else if (unplaced > 0) status = "PARTIAL";
  else status = "FEASIBLE";

  // Soft card-relation typs — n_4 (distribution), n_11 (divided-same-day),
  // n_14 (same-period-each-day), n_17 (afternoon). These don't drive
  // placement choice in the solver (that's the soft-scorer's job and
  // requires a deeper refactor), but post-solve we surface every relation
  // that ended up violated so the user can see it in the Verification
  // panel. This satisfies "all 15 typs are at least observed by the
  // solver" and lays the groundwork for a future soft-score hookup.
  if (Array.isArray(school.relations) && school.relations.length) {
    const cardsByLesson = {};
    for (const a of assignment) {
      (cardsByLesson[a.lessonId.replace(/#\d+$/, "")] = cardsByLesson[a.lessonId.replace(/#\d+$/, "")] || [])
        .push({ day: a.day, period: a.period });
    }
    const periodsPerDay = model.periodsPerDay;
    const halfPoint = Math.floor(periodsPerDay / 2);
    for (const rel of school.relations) {
      if (!rel || rel.disabled) continue;
      const subjSet = new Set(rel.subjectids || []);
      const classSet = new Set(rel.classids || []);
      const matched = (school.lessons || []).filter(l =>
        (!subjSet.size || subjSet.has(l.subjectId)) &&
        (!classSet.size || (l.classIds || []).some(cid => classSet.has(cid))));
      if (rel.typ === "n_4") {
        // Distribution: days used should be >= ceil(periodsPerWeek / 2).
        for (const l of matched) {
          const cards = cardsByLesson[l.id] || [];
          if (!cards.length) continue;
          const daysUsed = new Set(cards.map(c => c.day)).size;
          const target = Math.max(1, Math.ceil((l.periodsPerWeek || cards.length) / 2));
          if (daysUsed < target) {
            violations.push({ ruleId: "SOFT_n_4_distribution", description:
              `Lesson ${l.id} concentrated on ${daysUsed} day(s); want at least ${target}.` });
          }
        }
      } else if (rel.typ === "n_11") {
        // Divided-cards-must-be-same-day: all placements for one lesson on one day.
        for (const l of matched) {
          const cards = cardsByLesson[l.id] || [];
          const daysUsed = new Set(cards.map(c => c.day)).size;
          if (cards.length > 1 && daysUsed > 1) {
            violations.push({ ruleId: "SOFT_n_11_divided_same_day", description:
              `Lesson ${l.id} is split across ${daysUsed} days; n_11 wants one day.` });
          }
        }
      } else if (rel.typ === "n_14") {
        // Same-period-each-day for matched lessons.
        for (const l of matched) {
          const cards = cardsByLesson[l.id] || [];
          const periodsUsed = new Set(cards.map(c => c.period));
          if (periodsUsed.size > 1) {
            violations.push({ ruleId: "SOFT_n_14_same_period_each_day", description:
              `Lesson ${l.id} uses ${periodsUsed.size} different periods; n_14 wants one.` });
          }
        }
      } else if (rel.typ === "n_17") {
        // Afternoon: matched lessons should be in bottom half of periods.
        for (const l of matched) {
          const cards = cardsByLesson[l.id] || [];
          for (const c of cards) {
            if (c.period - 1 < halfPoint) {
              violations.push({ ruleId: "SOFT_n_17_afternoon", description:
                `Lesson ${l.id} placed in morning period ${c.period}; n_17 prefers afternoon.` });
              break;
            }
          }
        }
      }
      else if (rel.typ === "n_2") {
        // Hard check: no two matched lessons at same (day, period)
        for (let a = 0; a < matched.length; a++) {
          for (let b = a + 1; b < matched.length; b++) {
            const ca = cardsByLesson[matched[a].id] || [];
            const cb = cardsByLesson[matched[b].id] || [];
            for (const ac of ca) {
              for (const bc of cb) {
                if (ac.day === bc.day && ac.period === bc.period) {
                  violations.push({ ruleId: "HARD_n_2_same_period_forbidden",
                    description: `n_2: ${matched[a].id} and ${matched[b].id} at same period ${ac.period} on day ${ac.day + 1}.` });
                }
              }
            }
          }
        }
      } else if (rel.typ === "n_3") {
        for (const l of matched) {
          const cards = cardsByLesson[l.id] || [];
          if (!cards.length) continue;
          const daysUsed = new Set(cards.map(c => c.day)).size;
          if (cards.length > 1 && daysUsed < cards.length) {
            violations.push({ ruleId: "SOFT_n_3_alternate_days",
              description: `n_3: Lesson ${l.id} has ${cards.length} cards on ${daysUsed} day(s); prefer alternate days.` });
          }
        }
      } else if (rel.typ === "n_15") {
        for (const l of matched) {
          const cards = cardsByLesson[l.id] || [];
          const sorted = cards.map(c => c.day).sort((a, b) => a - b);
          for (let d = 1; d < sorted.length; d++) {
            if (sorted[d] - sorted[d - 1] <= 1) {
              violations.push({ ruleId: "SOFT_n_15_even_spacing",
                description: `n_15: Lesson ${l.id} has cards on adjacent days ${sorted[d-1]+1} and ${sorted[d]+1}.` });
              break;
            }
          }
        }
      }
    }
  }

  // Audit §6.2 — Generator final result enriched with chyby[] (Slovak for
  // "errors"). Group violations by ruleId so the UI can render
  // "12 × teacher_conflict · 4 × class_max_per_day" instead of a flat list
  // that the user has to bucket manually. Each chyba entry carries
  // { code, count, examples[] } where examples are up to 3 description
  // strings for the user to drill into.
  const chybyMap = Object.create(null);
  for (const v of violations) {
    const code = (v && v.ruleId) || "unknown";
    if (!chybyMap[code]) chybyMap[code] = { code, count: 0, examples: [] };
    chybyMap[code].count++;
    if (chybyMap[code].examples.length < 3 && v && v.description) {
      chybyMap[code].examples.push(v.description);
    }
  }
  const chyby = Object.values(chybyMap).sort((a, b) => b.count - a.count);

  // ML: persist learned patterns for future solves
  if (learning && placed > 0) {
    try {
      // Record successes from the global best assignment for all placed lessons
      for (let i = 0; i < model.lessonCount; i++) {
        if (globalBest.state.bestLessonAssigned[i]) {
          learning.onSuccess(model, i,
            globalBest.state.bestLessonAssignedSlot[i],
            globalBest.state.bestLessonAssignedRoom[i]);
        }
      }
      learning.save();
    } catch (e) {
      // ML is best-effort — never block the solver result
    }
  }

  // Phase 4: diagnose unplaceable lessons (only when there are any)
  let diagnostics = null;
  if (unplaced > 0) {
    const unplaceableIndices = [];
    for (let i = 0; i < model.lessonCount; i++) {
      if (!globalBest.state.bestLessonAssigned[i] && !initiallyInfeasibleSet.has(i)) {
        unplaceableIndices.push(i);
      }
    }
    if (unplaceableIndices.length > 0) {
      try {
        diagnostics = diagnoseUnplaceabled(model, globalBest.state, unplaceableIndices);
        // Attach the human-readable "<Subject> <Classes> · <Teachers>" label
        // (precomputed in lessonLabels) so the UI shows names, not hex IDs.
        for (const d of diagnostics) {
          if (d.lessonIdx != null && lessonLabels[d.lessonIdx]) d.label = lessonLabels[d.lessonIdx];
        }
      } catch (_e) { /* diagnostic is optional — don't break solve() */ }
    }
  }

  // Phase 5: soft score auto-calibration suggestion (only when something was placed)
  let weightSuggestions = null;
  if (placed > 0) {
    try {
      const breakdown = calibrateWeights(model, globalBest.state, model.weights);
      // Only surface categories that have non-zero violations
      const nonZero = {};
      let any = false;
      for (const [k, v] of Object.entries(breakdown)) {
        if (v > 0) { nonZero[k] = v; any = true; }
      }
      if (any) weightSuggestions = nonZero;
    } catch (_e) { /* calibration is optional — don't break solve() */ }
  }

  const result = {
    status,
    assignment,
    ...(unplaced && profile.issues.length ? { capacityIssues: profile.issues } : {}),
    stats: {
      placed,
      unplaced,
      hardConflicts,
      strategy: recurring ? "recurring" : (options.strategy || "general"),
      tightLessons: profile.tight,
      localRepairs: model.localRepairs || 0, qualityMoves,
      softScore: globalBest ? globalBest.softScore : (baselineSoftScore || 0),
      baselineSoftScore,
      durationMs: Math.round(performance.now() - t0),
      scrubbedConflicts,
    },
    violations,
    chyby,
    validationIssues,
    warnings: model.warnings || [],
    diagnostics,
    weightSuggestions,
  };

  // Enforcement of guarantees for "Add unplaced only":
  // Every card that was placed before the solve MUST retain its exact day and period.
  if (isAddUnplaced && addUnplacedInitialCards && addUnplacedInitialCards.length) {
    const origMap = new Map();
    for (const c of addUnplacedInitialCards) {
      const baseId = String(c.lessonId).replace(/#\d+$/, "");
      origMap.set(`${baseId}|${c.day}|${c.period}`, c);
    }
    const finalAssignment = [];
    const matchedOrigKeys = new Set();
    for (const a of assignment) {
      const baseId = String(a.lessonId).replace(/#\d+$/, "");
      const aKey = `${baseId}|${a.day}|${a.period}`;
      if (origMap.has(aKey)) {
        matchedOrigKeys.add(aKey);
      }
      finalAssignment.push(a);
    }
    for (const [key, c] of origMap.entries()) {
      if (!matchedOrigKeys.has(key)) {
        finalAssignment.push({
          lessonId: c.lessonId,
          day: c.day,
          period: c.period,
          classroomId: c.classroomId || null,
          ...(c.span ? { span: c.span } : {}),
          ...(c.span && c.weeks ? { weeks: c.weeks } : {}),
          ...(c.span && c.terms ? { terms: c.terms } : {}),
        });
      }
    }
    result.assignment = finalAssignment;
    result.stats.placed = finalAssignment.length;
    result.stats.unplaced = Math.max(0, model.lessonCount - finalAssignment.length);
    result.stats.hardConflicts = result.stats.unplaced;
  }

  // Enforcement of guarantees for "Improve only":
  // Keep every placed card on the timetable (no card becomes unplaced); only reduce soft penalties.
  // Reject/rollback any result that unplaces a card or makes soft score worse.
  if (isImproveOnly && improveOnlyInitialCards && improveOnlyInitialCards.length) {
    const initialCount = improveOnlyInitialCards.length;

    // Testing hook: allow tests to force a worse result during search to prove the rollback guarantee
    if (options._forceWorsePlacement && globalBest) {
      globalBest.softScore = (baselineSoftScore != null ? baselineSoftScore : 0) - 100000;
      result.stats.softScore = globalBest.softScore;
    }
    if (options._forceUnplacedPlacement) {
      result.assignment = result.assignment.slice(0, Math.max(0, result.assignment.length - 10));
      result.stats.placed = result.assignment.length;
    }

    const currentPlaced = result.assignment.length;
    const currentSoft = result.stats.softScore != null ? result.stats.softScore : 0;
    const baseSoft = baselineSoftScore != null ? baselineSoftScore : currentSoft;

    // Direction check: In csp_solver, softScore(model, state) computes the non-negative penalty sum (line 2470).
    // The solver reports stats.softScore as -softScore(model, state) (lines 3404, 5220, 5849), which is <= 0.
    // Higher is better (closer to 0); lower is worse (higher penalty).
    // A score is worse if currentSoft < baseSoft.
    const unplacedOccurred = currentPlaced < initialCount;
    const scoreGotWorse = currentSoft < baseSoft;

    if (unplacedOccurred || scoreGotWorse) {
      result.assignment = improveOnlyInitialCards.map((c) => ({
        lessonId: c.lessonId,
        day: c.day,
        period: c.period,
        classroomId: c.classroomId || null,
        ...(c.span ? { span: c.span } : {}),
        ...(c.span && c.weeks ? { weeks: c.weeks } : {}),
        ...(c.span && c.terms ? { terms: c.terms } : {}),
        ...(c.locked ? { locked: true } : {}),
      }));
      result.stats.placed = initialCount;
      result.stats.unplaced = Math.max(0, model.lessonCount - initialCount);
      result.stats.hardConflicts = result.stats.unplaced;
      result.stats.softScore = baseSoft;
      result.status = "NO_IMPROVEMENT";
    }

    // Try improve_mode swap pass if available on window/globalThis, but never
    // after a rollback: that promises the user's exact timetable back.
    const improveModeObj = (typeof window !== "undefined" && window.ImproveMode) ||
                           (typeof globalThis !== "undefined" && globalThis.ImproveMode);
    if (improveModeObj && typeof improveModeObj.run === "function" && !unplacedOccurred && !scoreGotWorse && !school.lessons.some(l => l.cardPatterns?.length)) {
      try {
        const tempSchool = {
          ...school,
          cards: result.assignment.map((a) => ({
            lessonId: a.lessonId,
            day: a.day,
            period: a.period,
            classroomId: a.classroomId || null,
          })),
        };
        const impRes = improveModeObj.run(tempSchool, { timeLimitSec: Math.min(5, timeLimitSec) });
        if (impRes && impRes.status === "IMPROVED" && tempSchool.cards.length >= initialCount) {
          result.assignment = tempSchool.cards.map((c) => ({
            lessonId: c.lessonId,
            day: c.day,
            period: c.period,
            classroomId: c.classroomId || null,
          }));
          result.stats.placed = tempSchool.cards.length;
          result.stats.softScore = impRes.after;
          result.status = "IMPROVED";
        }
      } catch (_) {}
    }
  }

  // Ensure temporary locks (e.g. from Add unplaced or MPP) NEVER leak into result.assignment:
  // A card in result.assignment retains locked: true IF AND ONLY IF it was locked in input school.cards.
  for (const a of result.assignment) {
    const aKey = `${a.lessonId}|${a.day}|${a.period}`;
    const baseKey = `${String(a.lessonId).replace(/#\d+$/, "")}|${a.day}|${a.period}`;
    if (inputLockedKeys.has(aKey) || inputLockedKeys.has(baseKey)) {
      a.locked = true;
    } else {
      delete a.locked;
    }
  }

  // Supervision duties (Group D): generate break-duty rows for supervised
  // rooms from the final placement; attached as result.supervisions for the
  // apply step to merge into school.classroomsupervisions (print source).
  try {
    const sup = assignSupervisions(school, result.assignment || []);
    if (sup.rows.length || sup.unfilled.length) {
      result.supervisions = sup.rows;
      if (result.stats) {
        result.stats.supervisionAssigned = sup.rows.length;
        result.stats.supervisionUnfilled = sup.unfilled.length;
      }
    }
  } catch (_) { /* duties are best-effort post-processing */ }
  if (mppContext) attachMppStatsAndWarnings(result, school, mppContext);
  return result;
}

function scorePlacement(model, school) {
  const roomIdxById = new Map(model.roomIds.map((id, r) => [id, r]));
  const cardsBySrc = Object.create(null);
  for (const c of school.cards || []) {
    if (!c || !c.lessonId || c.day == null || c.period == null) continue;
    (cardsBySrc[c.lessonId] = cardsBySrc[c.lessonId] || []).push(c);
  }
  for (const sid in cardsBySrc) {
    cardsBySrc[sid].sort((a, b) => (a.day - b.day) || (a.period - b.period));
  }
  const cursor = Object.create(null);
  const state = makeState(model);
  let placedCount = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    const l = model.lessons[i];
    const cards = cardsBySrc[l.srcId];
    if (!cards) continue;
    const ci = (cursor[l.srcId] || 0);
    if (ci >= cards.length) continue;
    const card = cards[ci];
    cursor[l.srcId] = ci + 1;
    const day = card.day | 0;
    const period = ((card.period | 0) - 1);
    if (day < 0 || day >= model.days || period < 0 || period >= model.periodsPerDay) continue;
    const slot = day * model.periodsPerDay + period;
    let roomIdx = -1;
    if (card.classroomId) {
      const rx = roomIdxById.get(card.classroomId);
      if (rx != null) roomIdx = rx;
    }
    if (canPlace(model, state, i, slot, roomIdx) === null) {
      applyPlacement(model, state, i, slot, roomIdx, null);
      placedCount++;
    }
  }
  refreshPeriodLoad(model, state);
  return {
    placedCount,
    penalty: softScore(model, state),
    score: -softScore(model, state),
  };
}

function maxCandidatesPerLesson(model) {
  let m = 0;
  for (let i = 0; i < model.lessonCount; i++) {
    if (model.lessonCandidateCount[i] > m) m = model.lessonCandidateCount[i];
  }
  return Math.max(1, m);
}

// Internals exposed for direct unit testing — never imported by
// production code. Keeps `tools/test_*.mjs` from having to vm-load the
// whole module to reach private functions.
export const __test_internals = {
  repairNeighborhood, improveComplete, searchProfile, buildModel, makeState, applySingle, removeSingle, canPlace, wasmSyncState, softScore, applyPlacement, scorePlacement, gaplessCandidatePref, fillFeasibleCandidates,
  subjectParallelPenalty, classMinPerDayPenalty, advancedRelationPenalty,
};

// In Web Worker context, setInterval is global; in unusual hosts it might not
// be. Provide a no-op shim so tests in headless environments don't crash.
function setIntervalShim(fn, ms) {
  if (typeof setInterval === "function") return setInterval(fn, ms);
  return null;
}
function clearIntervalShim(id) {
  if (id != null && typeof clearInterval === "function") clearInterval(id);
}
