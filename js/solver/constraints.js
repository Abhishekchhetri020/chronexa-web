import { resourceClock } from "./resource_clock.js";
import { weekdayClosed, resolveSolverBells, parseClassTeacherGrid, classTeacherIdOf } from "./weekday_bells.js";
// Constraint catalog — mirrors the SmartCspSolver weights and failure
// reason names. Lives separately so other modules (UI, violations list,
// XML writer) can import the same identifiers.
//
// The hard constraints are checked inline inside `csp_solver.js#canPlace`
// because they all run in the inner placement loop and need access to the
// solver's flat IntArray model — pulling them out would defeat the
// optimization. What we export here is the catalog: names, IDs, weights,
// and human-readable descriptions.

import { besideClassTeacher, classTeacherLoad } from "./class_teacher_rule.js";
import { cardPeriods, cardRooms, occurrenceSpan, remainingCardSpans, formatCardPatterns } from "./card_patterns.js";
import { lessonBells } from './relation_enforcer.js';
import { holidayBlockedCells, lessonSliceIndexes, timeOffState, UNAVAILABLE, CONDITIONAL } from './time_off.js';

/** Penalty weights (matches Kotlin ConstraintWeight). */
export const Weight = Object.freeze({
  HARD: Number.MAX_SAFE_INTEGER,
  NEAR_HARD: 50,
  HIGH_SOFT: 25,
  MED_SOFT: 20,
  LOW_SOFT: 10,
  HINT: 5,
});

/** Failure-reason → numeric ID. Used inside the search loop. */
export const FAIL = Object.freeze({
  NO_FEASIBLE_SLOT: 0,
  TEACHER_CONFLICT: 1,
  TEACHER_UNAVAILABLE: 2,
  TEACHER_MAX_PER_DAY: 3,
  CLASS_CONFLICT: 4,
  CLASS_UNAVAILABLE: 5,
  CLASS_MAX_PER_DAY: 6,
  SUBJECT_DAILY_LIMIT: 7,
  ROOM_CONFLICT: 8,
  ROOM_UNAVAILABLE: 9,
  LAB_DOUBLE_OOB: 10,
  LAB_DOUBLE_TEACHER_CONFLICT: 11,
  LAB_DOUBLE_TEACHER_UNAVAILABLE: 12,
  LAB_DOUBLE_TEACHER_MAX_PER_DAY: 13,
  LAB_DOUBLE_CLASS_CONFLICT: 14,
  LAB_DOUBLE_CLASS_UNAVAILABLE: 15,
  LAB_DOUBLE_CLASS_MAX_PER_DAY: 16,
  LAB_DOUBLE_SUBJECT_DAILY_LIMIT: 17,
  LAB_DOUBLE_ROOM_CONFLICT: 18,
  LAB_DOUBLE_ROOM_UNAVAILABLE: 19,
  REQUIRED_ROOM_TYPE: 20,
  FIXED_SLOT_MISMATCH: 21,
  RELATION_SAME_DAY_FORBIDDEN: 22,
  RELATION_CANNOT_FOLLOW: 23,
  RELATION_MUST_SAME_DAY: 24,
  RELATION_FIRST_OR_LAST: 25,
  RELATION_MUST_FOLLOW: 26,
  RELATION_SIMULTANEOUS: 27,
  RELATION_BREAK_BETWEEN: 28,
  CLASS_BELL_PERIOD_INVALID: 29,
  SUBJECT_DAILY_MIN_VIOLATION: 30,
  RELATION_SAME_PERIOD_FORBIDDEN: 31,
  RELATION_ORDER: 32,
  DAY_LOCKED: 33,
  SUBJECT_PARALLEL_CAP: 34,
  POSITION_BANNED: 35,
  DAY_PATTERN_BANNED: 36,
  SUBJECT_UNAVAILABLE: 37,
  CLASS_BUILDING_CHANGE: 38,
  ROOM_CAPACITY_EXCEEDED: 39,
  RELATION_RESERVE_SPACE: 40,
  RELATION_EMERGENCY_ROOM_BANNED: 41,
  HOLIDAY_BLOCKED: 42,
  STUDENT_CONFLICT: 43,
});

/** Numeric ID → name string. */
export const FAIL_NAME = Object.freeze({
  0: "no_feasible_slot",
  1: "teacher_conflict",
  2: "teacher_unavailable",
  3: "teacher_max_periods_per_day",
  4: "class_conflict",
  5: "class_unavailable",
  6: "class_max_periods_per_day",
  7: "subject_daily_limit",
  8: "room_conflict",
  9: "room_unavailable",
  10: "lab_double_out_of_bounds",
  11: "lab_double_teacher_conflict",
  12: "lab_double_teacher_unavailable",
  13: "lab_double_teacher_max_per_day",
  14: "lab_double_class_conflict",
  15: "lab_double_class_unavailable",
  16: "lab_double_class_max_per_day",
  17: "lab_double_subject_daily_limit",
  18: "lab_double_room_conflict",
  19: "lab_double_room_unavailable",
  20: "required_room_type_unmet",
  21: "fixed_slot_mismatch",
  22: "relation_same_day_forbidden",
  23: "relation_cannot_follow",
  24: "relation_must_same_day",
  25: "relation_first_or_last",
  26: "relation_must_follow",
  27: "relation_simultaneous",
  28: "relation_break_between",
  29: "class_bell_period_invalid",
  30: "subject_daily_min_violation",
  31: "relation_same_period_forbidden",
  32: "relation_order",
  33: "day_locked",
  34: "subject_parallel_cap",
  35: "position_banned",
  36: "day_pattern_banned",
  37: "subject_unavailable",
  38: "class_building_change",
  39: "room_capacity_exceeded",
  40: "relation_reserve_space",
  41: "relation_emergency_room_banned",
  42: "holiday_blocked",
  43: "student_conflict",
});

/** Catalog rows (UI uses these for the violations list). */
export const HARD_CONSTRAINTS = Object.freeze([
  {
    id: "HARD_no_two_lessons_same_teacher_same_slot",
    description: "A teacher can teach at most one lesson per (day, period).",
    weight: Weight.HARD,
  },
  {
    id: "HARD_no_two_lessons_same_class_same_slot",
    description: "A class can attend at most one lesson per (day, period).",
    weight: Weight.HARD,
  },
  {
    id: "HARD_no_two_lessons_same_room_same_slot",
    description: "A room can host at most one lesson per (day, period).",
    weight: Weight.HARD,
  },
  {
    id: "HARD_required_room_type",
    description: "Lesson must be placed in a room matching `requiredRoomType`.",
    weight: Weight.HARD,
  },
  {
    id: "HARD_teacher_availability_mask",
    description: "Lesson cannot be placed in a slot marked unavailable for one of its teachers.",
    weight: Weight.HARD,
  },
  {
    id: "HARD_fixed_day_period",
    description: "Lesson with `fixedDay`/`fixedPeriod` must occupy that slot.",
    weight: Weight.HARD,
  },
  {
    id: "HARD_lab_double_period_consecutive",
    description: "Lab-double lessons span two consecutive periods on the same day in the same room.",
    weight: Weight.HARD,
  },
]);

/** Gapless class days ("classes have no gaps", aSc default behaviour).
 * School setting `settings.classesNoGaps`: explicit true/false always
 * wins; when unset it defaults ON for asc-xml imports and for new schools
 * stamped by the wizard, and OFF for everything else (notably the builtin
 * sample school, whose legacy behaviour/score must not drift). */
export function classesNoGapsOn(school) {
  const s = school && school.settings;
  if (s && s.classesNoGaps === false) return false;
  if (s && s.classesNoGaps === true) return true;
  return !!(school && school.importProvenance === "asc-xml");
}

/** Default soft weights — same keys as Kotlin ConstraintConfig.defaultSoftWeights. */
export const DEFAULT_SOFT_WEIGHTS = Object.freeze({
  // CKritOkno equivalent — teacher gaps in the middle of the day are a
  // strong soft pull (was LOW_SOFT; bumped to NEAR_HARD to match the legacy
  // C/Kotlin scorer's "-200,000 hard veto" intent without making it a
  // true hard rule).
  teacher_gaps: Weight.NEAR_HARD,
  class_gaps: Weight.LOW_SOFT,
  subject_distribution: Weight.MED_SOFT,
  teacher_room_stability: Weight.HINT,
  teacher_consecutive_overload: Weight.NEAR_HARD,
  class_consecutive_overload: Weight.NEAR_HARD,
  teacher_last_period_overflow: Weight.HIGH_SOFT,
  period_load_balance: Weight.MED_SOFT,
  soft_relation_violation: Weight.LOW_SOFT,
  teacher_consec_heavy_days: Weight.LOW_SOFT,
  // CSIntegerCDNeededCards (sibling-subject deficit) — strong pull to
  // place behind-quota subjects ahead of already-saturated ones.
  sibling_subject_deficit: Weight.HIGH_SOFT,
  // Conditional time off — placement allowed with a penalty.
  // Keep the existing weight key for saved Solver Settings.
  teacher_conditional_placement: Weight.MED_SOFT,
  // classTeacherPos enforcement — at marked slots, the class's homeroom
  // teacher should be the one teaching. Anyone else → soft penalty.
  class_teacher_pos_violation: Weight.MED_SOFT,
});

/** Soft constraint catalog — for the violations panel. */
export const SOFT_CONSTRAINTS = Object.freeze([
  { id: "teacher_gaps", description: "Minimize idle gaps in each teacher's daily timetable." },
  { id: "class_gaps", description: "Minimize idle gaps in each class's daily timetable." },
  { id: "subject_distribution", description: "Avoid more than 2 periods of the same subject in one day." },
  { id: "teacher_room_stability", description: "Prefer keeping a teacher in the same room when possible." },
  { id: "teacher_consecutive_overload", description: "Respect maxConsecutivePeriods per teacher." },
  { id: "class_consecutive_overload", description: "Respect maxConsecutivePeriods per class." },
  { id: "teacher_last_period_overflow", description: "Avoid stacking last-period duties on one teacher." },
  { id: "period_load_balance", description: "Spread load across preferred periods of the day." },
]);

// ---------------------------------------------------------------------------
// CKrit* constraint family — JS ports of the CLASSIC Tabu Search criterion classes.
//
// Each function takes (assignment, lessonsById, schoolData) and returns
// `{violations: int, weight: int}` — `violations` is a non-negative count of
// rule breaks, `weight` is the per-violation penalty (matches the original
// CLASSIC penalty table; see docs/SOLVER_V2.md and Chronexa-AUDIT-Master.md).
//
// Shapes:
//   assignment   — Array<{lessonId, day, period, classroomId?, teacherId, classIds[]}>
//                  (a SolveResponse.assignment[] entry)
//   lessonsById  — Map<string, Lesson> or plain object keyed by lesson.id
//   schoolData   — full SchoolData; we only touch: classroomsupervisions[],
//                  coursegroups[], classes[], teachers[], subjects[],
//                  bell.periods[]
//
// Conventions: `day` is 0-based; `period` is 1-based (matches AssignmentEntry).
// Functions never mutate inputs.
// ---------------------------------------------------------------------------

/** Weight table for the CKrit* family. Source: Chronexa-AUDIT-Master.md table. */
export const CKRIT_WEIGHTS = Object.freeze({
  ckrit_sluzba: 50000,
  ckrit_course_group: 150,
  ckrit_triedny: 10,
  ckrit_resty: 10,
  ckrit_vhodne_na_spojenie: 150,
});

function lessonsByIdMap(lessonsById) {
  // Accept Map<string,Lesson> | Record<string,Lesson> | undefined.
  if (!lessonsById) return null;
  if (typeof lessonsById.get === "function") return lessonsById;
  const m = new Map();
  for (const k of Object.keys(lessonsById)) m.set(k, lessonsById[k]);
  return m;
}

/**
 * CKritSluzba — hall-duty supervision conflict.
 * A teacher pre-occupied via `classroomsupervisions[]` for some (day,period)
 * must not simultaneously have a teaching assignment in that slot.
 * Returns one violation per double-booked (teacher, day, period) supervision.
 */
export function CKritSluzba(assignment, lessonsById, schoolData) {
  const w = CKRIT_WEIGHTS.ckrit_sluzba;
  const sups = (schoolData && schoolData.classroomsupervisions) || [];
  if (!sups.length || !assignment || !assignment.length) {
    return { violations: 0, weight: w };
  }
  // Index assignment by (teacherId, day, period) for O(1) lookup. Resolve the
  // lesson's full teacher list so co-teachers are checked too — the assignment
  // only carries the singular teacherId (= teacherIds[0]) per the output schema.
  const lookup = lessonsByIdMap(lessonsById);
  const taught = new Set();
  for (const a of assignment) {
    const l = lookup && lookup.get(a.lessonId);
    const tids = (l && l.teacherIds && l.teacherIds.length)
      ? l.teacherIds
      : (a.teacherId != null ? [a.teacherId] : []);
    // A multi-period card (lab double) occupies period..period+len-1; mark
    // every occupied period, not just the start, so a supervision on the
    // second half is still caught.
    const len = occurrenceSpan(l, a);
    for (const tid of tids) {
      for (let ep = 0; ep < len; ep++) {
        taught.add(`${tid}|${a.day | 0}|${(a.period | 0) + ep}`);
      }
    }
  }
  let violations = 0;
  for (const s of sups) {
    if (!s || s.teacherid == null || s.day == null || s.period == null) continue;
    const key = `${s.teacherid}|${s.day | 0}|${s.period | 0}`;
    if (taught.has(key)) violations++;
  }
  return { violations, weight: w };
}

/**
 * CKritCourseGroup — students in a course-group must attend the same elective
 * lesson at the same time. v1 check: for each coursegroup, all lessons whose
 * subjectId is in its `subjectids[]` should coincide on (day,period). Each
 * pair that does not coincide is one violation.
 */
export function CKritCourseGroup(assignment, lessonsById, schoolData) {
  const w = CKRIT_WEIGHTS.ckrit_course_group;
  const groups = (schoolData && schoolData.coursegroups) || [];
  if (!groups.length || !assignment || !assignment.length) {
    return { violations: 0, weight: w };
  }
  const lookup = lessonsByIdMap(lessonsById);
  // Build subjectId → list of (day, period) it appears at, via the assignment.
  const subjectSlots = new Map();
  for (const a of assignment) {
    const l = lookup && lookup.get(a.lessonId);
    const subjectId = (l && l.subjectId) || a.subjectId;
    if (!subjectId) continue;
    if (!subjectSlots.has(subjectId)) subjectSlots.set(subjectId, []);
    // Span-aware (audit #14): a lab-double occupies the next period too, so
    // a course-group sibling at the tail sees the lesson as occupying it.
    const len = occurrenceSpan(l, a);
    for (let s = 0; s < len; s++) {
      subjectSlots.get(subjectId).push(`${a.day | 0}|${(a.period | 0) + s}`);
    }
  }
  let violations = 0;
  for (const g of groups) {
    const sids = (g && g.subjectids) || [];
    if (sids.length < 2) continue;
    // Gather the DISTINCT group-subjects present at each slot. Counting raw
    // occurrences would let the same subject taught to two classes at one slot
    // mask a genuinely missing sibling subject.
    const slotSubjects = new Map(); // slotKey -> Set<subjectId>
    for (const sid of sids) {
      const slots = subjectSlots.get(sid) || [];
      for (const k of slots) {
        let set = slotSubjects.get(k);
        if (!set) { set = new Set(); slotSubjects.set(k, set); }
        set.add(sid);
      }
    }
    // For a group of S subjects, each (day,period) should host all S
    // coinciding lessons; anything less means at least one subject is missing
    // from that synchronisation point — count the gap.
    for (const [, set] of slotSubjects) {
      if (set.size > 0 && set.size < sids.length) violations += (sids.length - set.size);
    }
  }
  return { violations, weight: w };
}

/**
 * CKritTriedny — class-teacher last-period preference. The class-teacher of a
 * class should ideally teach the last period of their class's day. Mild
 * penalty for each class whose class-teacher does not appear in the last
 * teaching period of any day. `schoolData.classes[i].classTeacherId` (or
 * `teacherid`) names the class-teacher; we tolerate either spelling.
 */
export function CKritTriedny(assignment, lessonsById, schoolData) {
  const w = CKRIT_WEIGHTS.ckrit_triedny;
  const classes = (schoolData && schoolData.classes) || [];
  if (!classes.length || !assignment || !assignment.length) {
    return { violations: 0, weight: w };
  }
  const periods = (schoolData.bell && schoolData.bell.periods) || [];
  const teaching = periods.filter(p => p.isTeaching !== false);
  const lastPeriod = teaching.length ? (teaching[teaching.length - 1].index | 0) : 8;
  // For each class, days on which the class-teacher does NOT occupy lastPeriod.
  // Group assignments by class. A class can have more than one lesson at the
  // same last period (e.g. a group split), so collect every teacher there —
  // a single-value map would let the last write hide the class-teacher.
  const lookup = lessonsByIdMap(lessonsById);
  const classDayLast = new Map(); // key=`${classId}|${day}` -> Set<teacherId> at last
  for (const a of assignment) {
    const l = lookup && lookup.get(a.lessonId);
    // A multi-period card counts if ANY occupied period is the last one —
    // keying on the start period alone missed a double ending at lastPeriod.
    const len = occurrenceSpan(l, a);
    const start = a.period | 0;
    if (lastPeriod < start || lastPeriod >= start + len) continue;
    const tids = (l && l.teacherIds && l.teacherIds.length)
      ? l.teacherIds
      : (a.teacherId != null ? [a.teacherId] : []);
    for (const cid of (a.classIds || [])) {
      const key = `${cid}|${a.day | 0}`;
      let set = classDayLast.get(key);
      if (!set) { set = new Set(); classDayLast.set(key, set); }
      for (const tid of tids) set.add(tid);
    }
  }
  // Days the class actually has assignments (so empty days don't count).
  const classDays = new Map(); // classId -> Set<day>
  for (const a of assignment) {
    for (const cid of (a.classIds || [])) {
      if (!classDays.has(cid)) classDays.set(cid, new Set());
      classDays.get(cid).add(a.day | 0);
    }
  }
  let violations = 0;
  for (const c of classes) {
    const ct = c.classTeacherId || c.teacherid || c.classteacher;
    if (!ct) continue;
    const days = classDays.get(c.id);
    if (!days) continue;
    for (const d of days) {
      const occupants = classDayLast.get(`${c.id}|${d}`);
      if (!occupants || !occupants.has(ct)) violations++;
    }
  }
  return { violations, weight: w };
}

/**
 * CKritResty — residue / leftover accounting. v1 counts unplaced lessons that
 * would have required a substitute (i.e. lessons present in `lessonsById` but
 * not in the `assignment`). One violation per unplaced lesson.
 */
export function CKritResty(assignment, lessonsById, schoolData) {
  const w = CKRIT_WEIGHTS.ckrit_resty;
  // Resolve full lesson list from lessonsById, falling back to schoolData.lessons.
  let allLessons = [];
  const lookup = lessonsByIdMap(lessonsById);
  if (lookup) {
    for (const [, l] of lookup) allLessons.push(l);
  } else if (schoolData && Array.isArray(schoolData.lessons)) {
    allLessons = schoolData.lessons;
  }
  if (!allLessons.length) return { violations: 0, weight: w };
  const placed = new Set((assignment || []).map(a => a.lessonId));
  let unplaced = 0;
  for (const l of allLessons) {
    if (!placed.has(l.id)) unplaced++;
  }
  return { violations: unplaced, weight: w };
}

/**
 * CKritVhodneNaSpojenie — parallel-lesson merge opportunity. When two
 * different classes are taught the same subject at the same (day,period),
 * prefer placing them in the same room (so the classes could be joined).
 * Each cross-class pair with the same (day, period, subjectId) but different
 * `classroomId` is one violation.
 */
export function CKritVhodneNaSpojenie(assignment, lessonsById, schoolData) {
  const w = CKRIT_WEIGHTS.ckrit_vhodne_na_spojenie;
  if (!assignment || assignment.length < 2) {
    return { violations: 0, weight: w };
  }
  const lookup = lessonsByIdMap(lessonsById);
  // Bucket by (day, period, subjectId) → list of {classIds, roomId}.
  const buckets = new Map();
  for (const a of assignment) {
    const l = lookup && lookup.get(a.lessonId);
    const subjectId = (l && l.subjectId) || a.subjectId;
    if (!subjectId) continue;
    // Span-aware (audit #14): a lab double at (day, period) occupies the
    // next period as well; both must register in the same-subject bucket.
    const len = occurrenceSpan(l, a);
    for (let s = 0; s < len; s++) {
      const key = `${a.day | 0}|${(a.period | 0) + s}|${subjectId}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push({ classIds: a.classIds || [], roomId: a.classroomId });
    }
  }
  let violations = 0;
  for (const [, rows] of buckets) {
    if (rows.length < 2) continue;
    for (let i = 0; i < rows.length; i++) {
      for (let j = i + 1; j < rows.length; j++) {
        // Only different classes are a "merge candidate" pair.
        const sameClass = rows[i].classIds.some(c => rows[j].classIds.indexOf(c) !== -1);
        if (sameClass) continue;
        if (rows[i].roomId !== rows[j].roomId) violations++;
      }
    }
  }
  return { violations, weight: w };
}

/** Map of CKrit* function id → function. Used by the violations panel. */
export const CKRIT_FUNCTIONS = Object.freeze({
  ckrit_sluzba: CKritSluzba,
  ckrit_course_group: CKritCourseGroup,
  ckrit_triedny: CKritTriedny,
  ckrit_resty: CKritResty,
  ckrit_vhodne_na_spojenie: CKritVhodneNaSpojenie,
});

// Group bitmask for a (lesson, class) pair — division-aware, matching the
// solver's packed representation (csp_solver.buildModel lines ~250-360).
// Returns { divIdx, mask } so checkPlacement can detect conflicts per the
// solver rule: conflict iff either side is whole-class (divIdx === 0xFFFF),
// OR divisions differ (cross-division share students), OR masks intersect
// within the same division.
//
// Pre-fix this returned ONLY a flat bit-mask over the class's group LIST
// (not grouped by divisionTag). It treated a Boys-only lesson and an
// Art-A-only lesson at the same slot as non-conflicting even when they sit
// in different divisions and so share real students. Audit #18.
const WHOLE_CLASS_DIV = 0xFFFF;
export function classGroupMask(school, lesson, classId) {
  const allGroups = Array.isArray(school && school.groups) ? school.groups : [];
  // Bucket this class's groups by divisionTag, preserving order so each
  // group gets a stable bit within its own division (mirrors solver).
  const divBuckets = new Map();
  const groupBitByGroupId = Object.create(null);
  for (const g of allGroups) {
    if (!g || g.classId !== classId) continue;
    const divIdx = (g.divisionTag | 0);
    let bucket = divBuckets.get(divIdx);
    if (!bucket) { bucket = []; divBuckets.set(divIdx, bucket); }
    if (bucket.length >= 16) continue; // 16 bits per division (solver cap)
    const bit = bucket.length;
    bucket.push({ id: g.id, isEntire: !!g.entireClass });
    groupBitByGroupId[g.id] = { divIdx, bit, isEntire: !!g.entireClass };
  }
  const lgIds = (lesson && lesson.groupIds) || [];
  let chosenDiv = -1;
  let mask = 0;
  let sawEntire = false;
  for (const gid of lgIds) {
    const bb = groupBitByGroupId[gid];
    if (!bb) continue;
    if (bb.isEntire) { sawEntire = true; break; }
    if (chosenDiv === -1) chosenDiv = bb.divIdx;
    else if (bb.divIdx !== chosenDiv) { sawEntire = true; break; }
    mask = (mask | (1 << bb.bit)) >>> 0;
  }
  if (sawEntire || chosenDiv === -1 || mask === 0) {
    return { divIdx: WHOLE_CLASS_DIV, mask: 1 };  // sentinel: conflicts with anything
  }
  return { divIdx: chosenDiv, mask };
}

// Same-division conflict test mirroring csp_solver.canPlace lines 1766-1775:
// both whole-class → conflict; otherwise divisions must match AND masks intersect.
export function classGroupConflict(a, b) {
  if (a.divIdx === WHOLE_CLASS_DIV || b.divIdx === WHOLE_CLASS_DIV) return true;
  if (a.divIdx !== b.divIdx) return true;                      // cross-division share students
  return (a.mask & b.mask) !== 0;
}

// ─── Tier-1 shared helpers (buildings + room capacity) ─────────────────────
// Used by checkPlacement below, relaxed_report.js, and imported by
// csp_solver.js buildModel so scorer and verifier cannot drift apart.

const _num = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
};

/** Student headcount for a lesson: explicit > groups > classes > 0. */
export function lessonStudentCount(school, lesson) {
  if (!lesson) return 0;
  const direct = _num(lesson.studentCount) ?? _num(lesson.maxstudents) ?? _num(lesson.maxStudents);
  if (direct != null) return direct;
  const groupById = new Map((school.groups || []).map(g => [g.id, g]));
  let sum = 0, any = false;
  for (const gid of (lesson.groupIds || [])) {
    const n = _num(groupById.get(gid)?.studentCount);
    if (n != null) { sum += n; any = true; }
  }
  if (any && sum > 0) return sum;
  const classById = new Map((school.classes || []).map(c => [c.id, c]));
  sum = 0; any = false;
  for (const cid of (lesson.classIds || [])) {
    const n = _num(classById.get(cid)?.studentCount);
    if (n != null) { sum += n; any = true; }
  }
  return any ? sum : 0;
}

/** Simultaneous lessons allowed in a room (default 1; shared rooms 99). */
export function roomMaxConcurrentLessons(room) {
  if (!room) return 1;
  const explicit = _num(room.maxConcurrentLessons) ?? _num(room.constraints?.maxCardsPos);
  if (explicit != null) return Math.max(1, explicit);
  return room.isShared ? 99 : 1;
}

/** Student cap for concurrent lessons in a room (0 = unlimited). */
export function roomMaxStudents(room) {
  if (!room) return 0;
  return _num(room.capacity) ?? _num(room.constraints?.maxStudentsPos) ?? 0;
}

/** A room with no type is not refused; one with a different type is. */
export function roomFitsType(room, requiredType) {
  return !requiredType || !room?.roomType || room.roomType === requiredType;
}

/**
 * Rooms a lesson may use: pinned list, chosen list, imported list, then the
 * preferred room, then any room of the required type. `listed` is the explicit
 * list before the type filter; `required` means "no room" is not allowed.
 */
export function lessonRoomDomain(school, lesson) {
  const type = lesson.requiredRoomType;
  const rooms = school.classrooms || [];
  const listed = [lesson.requiredRoomIds, lesson.classroomIdsExpanded, lesson._lessonRoomIds]
    .find(list => Array.isArray(list) && list.length) || [];
  let ids = listed;
  if (!ids.length && rooms.some(r => r.id === lesson.preferredRoomId)) ids = [lesson.preferredRoomId];
  if (type) {
    ids = ids.length
      ? ids.filter(id => roomFitsType(rooms.find(r => r.id === id), type))
      : rooms.filter(r => r.roomType === type).map(r => r.id);
  }
  return { rooms: ids, listed, required: !!type };
}

/**
 * "Per-card classrooms": the rooms of each session, or null when the lesson has
 * none. A locked card keeps the entry that names its room; the others follow in order.
 */
export function roomsPerCard(lesson, sessions, lockedCards = []) {
  const lists = lesson.classroomIdsByCard;
  if (!Array.isArray(lists) || !lists.some(list => list?.length)) return null;
  const left = lists.map(list => (list || []).filter(Boolean));
  const out = new Array(sessions).fill(null);
  lockedCards.slice(0, sessions).forEach((card, i) => {
    if (!card?.classroomId) return;
    const at = left.findIndex(list => list.includes(card.classroomId));
    out[i] = at >= 0 ? left.splice(at, 1)[0] : [card.classroomId];
  });
  return out.map(list => list || left.shift() || []);
}

/** Positive whole-number limit, or null when blank, "*", "i" or invalid. */
function _limit(...values) {
  for (const value of values) {
    const n = _num(value);
    if (n > 0) return n;
  }
  return null;
}

/**
 * Hard daily limit in PERIODS for one subject of one class, or null when the
 * school states none. A per-pair number is exact; the school-wide default
 * still lets one whole block of `span` periods fit.
 */
export function statedSubjectDailyCap(school, classId, subjectId, span = 1) {
  const pair = school.subjectDailyLimit?.[classId]?.[subjectId];
  if (pair === "i" || pair === "*" || pair === -1) return null;
  if (typeof pair === "number" && Number.isFinite(pair)) return Math.max(0, pair | 0);
  const subj = school._idx?.subjectById?.[subjectId] || (school.subjects || []).find(s => s && s.id === subjectId);
  const rawSubj = subj?.constraints?.maxPerDay ?? subj?.maxPerDay;
  if (rawSubj !== undefined && rawSubj !== null && rawSubj !== "" && rawSubj !== "*" && rawSubj !== "i") {
    const n = Number(rawSubj);
    if (Number.isFinite(n) && n > 0) return Math.max(n | 0, span);
  }
  const rawGlobal = school.globals?.constraints?.subjectDailyLimit ?? school.constraints?.subjectDailyLimit;
  if (rawGlobal !== undefined && rawGlobal !== null && rawGlobal !== "" && rawGlobal !== "*" && rawGlobal !== "i") {
    const g = Number(rawGlobal);
    if (Number.isFinite(g) && g > 0) return Math.max(g | 0, span);
  }
  return null;
}

/** Weekday bitmask from the lesson's aSc day pattern; 0 = every day. */
export function lessonDayMask(school, lesson) {
  const def = lesson?.daysDefId &&
    (school.daysDefs || school.days || []).find(d => d && d.id === lesson.daysDefId);
  if (!def) return 0;
  let mask = 0;
  for (const group of String(def.bits ?? def.days ?? "").split(",")) {
    [...group.trim()].forEach((bit, day) => { if (bit === "1") mask |= 1 << day; });
  }
  return mask >>> 0;
}

// Week/term slices a card runs in. A placed card may carry its own week or
// term bits, which are narrower than an "either week" lesson pattern.
function _cardSlices(school, lesson, card) {
  const own = (bits, count) => bits && count > 1 && String(bits).length === count && /1/.test(bits);
  const count = (list, defs, key) => Math.max(1, list?.length || 0,
    ...(defs || []).map(d => Math.max(0, ...String(d?.bits ?? d?.[key] ?? "").split(",").map(g => g.trim().length))));
  let scoped = lesson;
  if (own(card?.weeks, count(school.weeks, school.weeksDefs, "weeks"))) {
    scoped = { ...scoped, weeksDefId: undefined, weekMask: undefined, weeks: card.weeks };
  }
  if (own(card?.terms, count(school.terms, school.termsDefs, "terms"))) {
    scoped = { ...scoped, termsDefId: undefined, termMask: undefined, terms: card.terms };
  }
  return lessonSliceIndexes(school, scoped);
}

const _hasSlices = (school) => lessonSliceIndexes(school, {}).length > 1;

export function buildingsAffectSolver(school) {
  return !(school.settings && school.settings.buildingsAffectSolver === false);
}

export function distinctBuildingIds(school) {
  const set = new Set();
  for (const r of (school.classrooms || [])) {
    const b = r.buildingId || r.buildingid;
    if (b) set.add(b);
  }
  return set;
}

/** Required free periods when a teacher changes buildings (0 = none). */
export function transferRequiredPeriods(school) {
  if (!buildingsAffectSolver(school)) return 0;
  const s = school.settings || {};
  return Math.max(parseInt(s.minGapsBetweenBuildingChanges, 10) || 0,
    parseInt(s.transferTimePeriods, 10) || 0);
}

function _toMin(t) {
  if (typeof t === "number") return t;
  const m = String(t || "").match(/^(\d{1,2}):(\d{2})$/);
  return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
}

/**
 * Grid positions (0-based slots in bell order) whose break is sufficient
 * for a building transfer. Sources: bell period entries marked
 * sufficientForBuildingTransfer, and school.breaks[] entries mapped by
 * their "a/b" index or start/end times onto the bell grid.
 */
export function transferBreakPositions(school, bellPeriods) {
  const periods = (bellPeriods || (school.bell && school.bell.periods) || [])
    .slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const posByIndex = new Map(periods.map((p, i) => [p.index, i]));
  const set = new Set();
  for (const p of periods) {
    if (p.isTeaching === false && p.sufficientForBuildingTransfer) set.add(posByIndex.get(p.index));
  }
  for (const b of (school.breaks || [])) {
    if (!b.sufficientForBuildingTransfer) continue;
    let g = null;
    const m = String(b.index || "").match(/(\d+)\s*\/\s*(\d+)/);
    if (m) {
      const after = posByIndex.get(parseInt(m[2], 10));
      if (after != null) g = after;
    }
    if (g == null) {
      const n = parseInt(b.index, 10);
      if (Number.isFinite(n) && posByIndex.has(n + 1)) g = posByIndex.get(n + 1);
    }
    if (g == null) {
      const bs = _toMin(b.starttime), be = _toMin(b.endtime);
      if (bs != null) {
        for (let i = 1; i < periods.length; i++) {
          const prevEnd = periods[i - 1].endMin ?? _toMin(periods[i - 1].endtime);
          const curStart = periods[i].startMin ?? _toMin(periods[i].starttime);
          if (prevEnd != null && curStart != null && bs >= prevEnd && (be == null || be <= curStart)) { g = i; break; }
        }
      }
    }
    if (g != null) set.add(g);
  }
  return set;
}

/** Prefix counts: prefix[x] = number of transfer breaks at grid positions < x. */
export function transferBreakPrefixFor(school, ppd) {
  const set = transferBreakPositions(school);
  const prefix = new Uint8Array(ppd + 1);
  for (let p = 0; p <= ppd; p++) {
    let n = 0;
    for (const g of set) if (g < p) n++;
    prefix[p] = n;
  }
  return prefix;
}

/** Transfer breaks strictly between grid positions prevPos and curPos (prev/cur occupied). */
export function transferBreaksBetween(prefix, prevPos, curPos) {
  if (!prefix) return 0;
  return prefix[curPos + 1] - prefix[prevPos + 1];
}

/** Prefix counts of teaching slots: prefix[x] = teaching slots at positions < x. */
export function teachingPrefixFor(periods) {
  const sorted = (periods || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const prefix = new Uint8Array(sorted.length + 1);
  for (let i = 0; i < sorted.length; i++) {
    prefix[i + 1] = prefix[i] + (sorted[i].isTeaching === false ? 0 : 1);
  }
  return prefix;
}

function _roomBuildingId(school, roomId) {
  const rm = (school.classrooms || []).find(r => r.id === roomId);
  return rm ? (rm.buildingId || rm.buildingid || null) : null;
}
function _buildingName(school, bid) {
  return (school.buildings || []).find(b => b.id === bid)?.name || bid;
}

/** Classes using >1 building on one day while the rule is on. */
export function classBuildingViolations(school) {
  const out = [];
  if (!school || !buildingsAffectSolver(school)) return out;
  if (!(school.settings && school.settings.classInOneBuildingPerDay)) return out;
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const perClassDay = new Map();
  for (const c of (school.cards || [])) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson) continue;
    const bid = _roomBuildingId(school, c.classroomId);
    if (!bid) continue;
    for (const cid of (lesson.classIds || [])) {
      const key = `${cid}|${c.day}`;
      if (!perClassDay.has(key)) perClassDay.set(key, { buildings: new Set(), lessons: new Set() });
      const rec = perClassDay.get(key);
      rec.buildings.add(bid);
      rec.lessons.add(lesson.id);
    }
  }
  for (const [key, rec] of perClassDay) {
    if (rec.buildings.size <= 1) continue;
    const [cid, d] = key.split("|");
    const cls = (school.classes || []).find(x => x.id === cid);
    out.push({
      kind: "building", rule: "Class in one building per day", entity: "class",
      id: cid, name: cls?.name || cid, classId: cid, day: Number(d),
      buildings: [...rec.buildings], lessonIds: [...rec.lessons], importance: "strict",
    });
  }
  return out;
}

/** Teacher building transfers with insufficient effective gap. */
export function buildingTransferViolations(school) {
  const out = [];
  const req = transferRequiredPeriods(school);
  if (!req) return out;
  const periods = ((school.bell && school.bell.periods) || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const posOf = new Map(periods.map((p, i) => [p.index, i]));
  const ppd = Math.max(periods.length, ...periods.map(p => p.index || 0), 0);
  const prefix = transferBreakPrefixFor(school, Math.max(ppd, 32));
  const teachPrefix = teachingPrefixFor(periods);
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const perTeacherDay = new Map();
  for (const c of (school.cards || [])) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson) continue;
    const bid = _roomBuildingId(school, c.classroomId);
    if (!bid) continue;
    const startPos = posOf.get(c.period);
    if (startPos == null) continue;
    const span = occurrenceSpan(lesson, c);
    for (const tid of (lesson.teacherIds || [])) {
      const key = `${tid}|${c.day}`;
      if (!perTeacherDay.has(key)) perTeacherDay.set(key, []);
      perTeacherDay.get(key).push({ pos: startPos, endPos: startPos + span - 1, building: bid, lessonId: lesson.id });
    }
  }
  for (const [key, occs] of perTeacherDay) {
    occs.sort((a, b) => a.pos - b.pos);
    const [tid, d] = key.split("|");
    const tName = (school.teachers || []).find(t => t.id === tid)?.name || tid;
    for (let i = 1; i < occs.length; i++) {
      const prev = occs[i - 1], cur = occs[i];
      if (cur.building === prev.building) continue;
      const free = teachPrefix[cur.pos] - teachPrefix[prev.endPos + 1];
      const breaks = transferBreaksBetween(prefix, prev.endPos, cur.pos);
      const effective = free + breaks;
      if (effective < req) {
        out.push({
          kind: "building", rule: "Building transfer", entity: "teacher", id: tid, name: tName,
          limit: req, actual: effective, where: Number(d), importance: "normal",
          fromBuilding: prev.building, toBuilding: cur.building, lessonIds: [prev.lessonId, cur.lessonId],
        });
      }
    }
  }
  return out;
}

/** Rooms over their concurrent-lesson or student capacity at some slot (physical-clock aware). */
export function roomCapacityViolations(school) {
  const out = [];
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const periods = ((school.bell && school.bell.periods) || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const posOf = new Map(periods.map((p, i) => [p.index, i]));
  const clock = resourceClock(school);
  const perSlot = new Map();
  const sliced = _hasSlices(school);
  const expanded = cardPeriods(school.cards, c => lessonById.get(c.lessonId));
  for (const { card: c, lesson } of expanded) {
    if (!lesson || c.day == null || c.period == null) continue;
    const roomIds = cardRooms(c);
    if (!roomIds.length) continue;
    const slices = sliced ? _cardSlices(school, lesson, c) : [0];
    const pPos = posOf.has(c.period) ? posOf.get(c.period) : (c.period - 1);
    const ticks = clock ? clock(lesson.classIds, c.day, c.period).keys : [pPos];
    for (const rid of roomIds) {
      for (const tick of ticks) for (const slice of slices) {
        const key = `${rid}|${c.day}|${tick}|${slice}`;
        if (!perSlot.has(key)) perSlot.set(key, { count: 0, students: 0, period: pPos, lessons: new Set() });
        const rec = perSlot.get(key);
        rec.count++;
        rec.students += lessonStudentCount(school, lesson);
        rec.lessons.add(lesson.id);
      }
    }
  }
  const roomById = new Map((school.classrooms || []).map(r => [r.id, r]));
  // One row per room and slot, however many weeks or terms repeat it.
  const reported = new Set();
  const report = (row) => {
    const key = [row.rule, row.id, row.where, row.period].join("|");
    if (!reported.has(key)) { reported.add(key); out.push(row); }
  };
  for (const [key, rec] of perSlot) {
    const [roomId, d] = key.split("|");
    const room = roomById.get(roomId);
    if (!room) continue;
    const maxConc = roomMaxConcurrentLessons(room);
    const cap = roomMaxStudents(room);
    if (rec.count > maxConc) {
      report({
        kind: "room", rule: "Max concurrent lessons", entity: "room", id: roomId,
        name: room.name || roomId, limit: maxConc, actual: rec.count,
        where: Number(d), period: rec.period, importance: "normal", lessonIds: [...rec.lessons],
      });
    }
    if (cap > 0 && rec.students > cap) {
      report({
        kind: "room", rule: "Room capacity", entity: "room", id: roomId,
        name: room.name || roomId, limit: cap, actual: rec.students,
        where: Number(d), period: rec.period, importance: "normal", lessonIds: [...rec.lessons],
      });
    }
  }
  return out;
}

// ─── Classroom preference tiers (Optimal/Normal/Bad/Emergency) ────────────

export const ROOM_TIER = Object.freeze({ optimal: 0, normal: 1, bad: 2, emergency: 3 });
const _TIER_NAMES = ["optimal", "normal", "bad", "emergency"];

function _tierValue(v) {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(3, v | 0));
  const i = _TIER_NAMES.indexOf(String(v || "").toLowerCase());
  return i >= 0 ? i : undefined;
}

/**
 * Resolved roomId → tier index for a lesson (lesson.roomTiers, else
 * subject.roomTiers, macros @home/@teacher/@shared/@subject expanded).
 * Rooms not named default to normal at resolve time.
 */
export function expandRoomTiers(school, lesson) {
  const out = new Map();
  if (!school || !lesson) return out;
  const subject = (school.subjects || []).find(s => s.id === lesson.subjectId);
  const declared = (lesson.roomTiers && Object.keys(lesson.roomTiers).length)
    ? lesson.roomTiers : (subject && subject.roomTiers) || {};
  const classById = new Map((school.classes || []).map(c => [c.id, c]));
  const teacherById = new Map((school.teachers || []).map(t => [t.id, t]));
  const allRooms = school.classrooms || [];
  const add = (roomId, tier) => { if (roomId && tier != null) out.set(roomId, tier); };
  for (const [key, raw] of Object.entries(declared)) {
    const tier = _tierValue(raw);
    if (tier == null) continue;
    if (key === "@home") {
      for (const cid of (lesson.classIds || [])) {
        const c = classById.get(cid);
        (c && (c.classroomIds || c._classroomIds) || []).forEach(id => add(id, tier));
      }
    } else if (key === "@teacher") {
      for (const tid of (lesson.teacherIds || [])) {
        const t = teacherById.get(tid);
        (t && t.classroomIds || []).forEach(id => add(id, tier));
      }
    } else if (key === "@shared") {
      allRooms.filter(rm => rm.isShared).forEach(rm => add(rm.id, tier));
    } else if (key === "@subject") {
      allRooms.filter(rm => (rm.allowedSubjectIds || []).includes(lesson.subjectId)).forEach(rm => add(rm.id, tier));
    } else {
      add(key, tier);
    }
  }
  return out;
}

/** Tier name ("optimal"|"normal"|"bad"|"emergency") for a lesson in a room. */
export function resolveRoomTier(school, lesson, roomId) {
  if (!roomId || !lesson) return "normal";
  const expanded = expandRoomTiers(school, lesson);
  if (expanded.has(roomId)) return _TIER_NAMES[expanded.get(roomId)];
  // Legacy: a lone preferred room among several candidates reads as the
  // lesson's optimal room (only when tiers are not declared at all).
  const declared = (lesson.roomTiers && Object.keys(lesson.roomTiers).length)
    || (school.subjects || []).find(s => s.id === lesson.subjectId)?.roomTiers;
  if (!declared && roomId === lesson.preferredRoomId
      && (((lesson._lessonRoomIds || []).length > 1) || ((lesson.classroomIdsExpanded || []).length > 1))) {
    return "optimal";
  }
  return "normal";
}

/** Emergency-tier placements, for the relaxed report / verification. */
export function emergencyRoomViolations(school) {
  const out = [];
  if (!school) return out;
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  for (const c of (school.cards || [])) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson || !c.classroomId) continue;
    if (resolveRoomTier(school, lesson, c.classroomId) !== "emergency") continue;
    out.push({
      kind: "roomTier", tier: "emergency", rule: "Placed in Emergency classroom",
      lessonId: lesson.id, classroomId: c.classroomId, day: c.day, period: c.period,
      importance: "normal",
      message: `${(school.subjects || []).find(s => s.id === lesson.subjectId)?.name || lesson.subjectId} placed in emergency classroom ${(school.classrooms || []).find(r => r.id === c.classroomId)?.name || c.classroomId}`,
    });
  }
  return out;
}

/**
 * a_71/a_72 evaluation over placed cards (per-class buckets, the
 * self-contained form until the meta-controls scopes land): emergency
 * periods over param1, optimal periods under param1.
 */
export function roomTierRelationViolations(school) {
  const out = [];
  if (!school) return out;
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const periods = ((school.bell && school.bell.periods) || []).slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const posOf = new Map(periods.map((p, i) => [p.index, i]));
  for (const rel of (school.relations || [])) {
    if (!rel || rel.disabled || (rel.typ !== "a_71" && rel.typ !== "a_72")) continue;
    const p1 = parseInt(rel.param1, 10);
    if (!Number.isFinite(p1) || p1 < 0) continue;
    const subjSet = new Set(rel.subjectids || []);
    const classSet = new Set(rel.classids || []);
    const matched = (school.lessons || []).filter(l =>
      (!subjSet.size || subjSet.has(l.subjectId)) &&
      (!classSet.size || (l.classIds || []).some(c => classSet.has(c))));
    if (!matched.length) continue;
    const perClass = new Map();
    for (const l of matched) for (const cid of (l.classIds || [])) {
      if (!perClass.has(cid)) perClass.set(cid, { emergency: 0, optimal: 0, lessons: new Set() });
    }
    for (const c of (school.cards || [])) {
      const lesson = lessonById.get(c.lessonId);
      if (!lesson || !matched.includes(lesson) || !c.classroomId) continue;
      const tier = resolveRoomTier(school, lesson, c.classroomId);
      if (tier !== "emergency" && tier !== "optimal") continue;
      const span = occurrenceSpan(lesson, c);
      const sameDayRows = (school.cards || []).filter(x => x.lessonId === c.lessonId && x.day === c.day).length;
      const positions = (span > 1 && (c.span || sameDayRows === 1)) ? span : 1;
      for (const cid of (lesson.classIds || [])) {
        const rec = perClass.get(cid);
        if (!rec) continue;
        rec.lessons.add(lesson.id);
        if (tier === "emergency") rec.emergency += positions;
        else rec.optimal += positions;
      }
    }
    for (const [cid, rec] of perClass) {
      const cls = (school.classes || []).find(x => x.id === cid);
      if (rel.typ === "a_71" && rec.emergency > p1) {
        out.push({
          kind: "relation", typ: "a_71", label: "Max periods per week in emergency classrooms",
          importance: rel.importance || "normal", count: rec.emergency - p1,
          examples: [`Class ${cls?.name || cid}: ${rec.emergency} emergency periods (max ${p1})`],
          classId: cid, lessonIds: [...rec.lessons],
        });
      }
      if (rel.typ === "a_72" && rec.optimal < p1) {
        out.push({
          kind: "relation", typ: "a_72", label: "Min periods per week in optimal classrooms",
          importance: rel.importance || "normal", count: p1 - rec.optimal,
          examples: [`Class ${cls?.name || cid}: ${rec.optimal} optimal periods (min ${p1})`],
          classId: cid, lessonIds: [...rec.lessons],
        });
      }
    }
  }
  return out;
}

let pass = null; // what the checks of one checkTogether() share

/**
 * Run many checkPlacement calls on one unchanged school. They share the lists
 * that each would otherwise build from every card. `run` must not wait for
 * anything or change the school; the lists are gone when it returns.
 */
export function checkTogether(school, run) {
  const outer = pass;
  pass = school ? { school } : null;
  try { return run(); } finally { pass = outer; }
}

function sharedLists(school) {
  if (!pass || (school !== pass.school && school !== pass.view)) return null;
  if (!pass.view) {
    pass.view = resolveSolverBells(school);
    pass.byDay = new Map();
    for (const c of pass.view.cards || []) {
      if (!pass.byDay.has(c.day)) pass.byDay.set(c.day, []);
      pass.byDay.get(c.day).push(c);
    }
  }
  return pass;
}

// ---------------------------------------------------------------------------
// checkPlacement — per-cell hard/soft violation checker for the editor.
//
// Used by js/ui/editor/constraint_explainer.js to produce the hover tooltip.
// Pure function: takes the canonical SchoolData + a candidate (lessonId, day,
// period, roomId) and returns { hard: string[], soft: string[] } — short
// human-readable messages, one per broken rule.
//
// Mirrors the hard checks inside canPlace() (csp_solver.js) but operates on
// the current S.cards array (the live editor state) instead of the internal
// occupancy bitmasks. This is fine for editor sizes (≤ 2000 cards); avoids
// the cost of maintaining a live solver state in the UI.
// ---------------------------------------------------------------------------
export function checkPlacement(school, lessonId, day, period, roomId, candidate) {
  const result = { hard: [], soft: [] };
  if (!school) return result;
  const shared = sharedLists(school);
  school = shared ? shared.view : resolveSolverBells(school);
  // Loops over these still test the day: without a shared pass it is every card.
  const dayCards = shared ? shared.byDay.get(day) || [] : school.cards || [];
  // Imported SchoolData and solver results do not necessarily carry the UI's
  // cached indexes. Build read-only fallbacks instead of reporting them clean.
  const index = rows => Object.fromEntries((rows || []).map(row => [row.id, row]));
  const idx = school._idx || {
    lessonById: index(school.lessons), teacherById: index(school.teachers),
    classById: index(school.classes), classroomById: index(school.classrooms),
    subjectById: index(school.subjects),
  };
  const lesson = idx.lessonById[lessonId];
  if (!lesson) {
    result.hard.push("Unknown lesson");
    return result;
  }

  const dayLabel = dayLabelOf;

  // Lookups for labels.
  const subj = idx.subjectById[lesson.subjectId];
  const subjName = subj ? (subj.name || subj.abbr || lesson.subjectId) : lesson.subjectId;
  const myClasses = new Set(lesson.classIds || []);
  for (const id of myClasses) {
    const cls = idx.classById?.[id];
    if (cls?.constraints?.teacherPositionMode !== "mandatory") continue;
    const grid = parseClassTeacherGrid(cls.constraints.classTeacherPos);
    const row = grid?.[day];
    const ctId = classTeacherIdOf(cls);
    const span = candidate?.span || lesson.lessonLength || lesson.periodsPerCard || 1;
    if (ctId && row?.slice(period - 1, period - 1 + span).includes("1") &&
        !lesson.teacherIds?.includes(ctId)) {
      const covers = c => c.day === day && c.lessonId !== lessonId
        && period < c.period + (c.span || 1) && c.period < period + span;
      const lessons = idx.lessonById;
      const teacherHere = (school.cards || []).some(c => covers(c)
        && lessons[c.lessonId]?.classIds?.includes(id) && lessons[c.lessonId]?.teacherIds?.includes(ctId));
      // Fine beside the class teacher's own lesson; only advice where the class
      // teacher has too few lessons to fill every marked period.
      if (!teacherHere && !besideClassTeacher(school, cls).has(lessonId)) {
        const load = classTeacherLoad(school, cls);
        const list = load.fillable < load.marked.length ? result.soft : result.hard;
        const text = (cls.name || id) + " requires its class teacher in this period.";
        list.push(text);
        (result.classTeacher ||= []).push({ classId: id, text });
      }
    }
  }
  const myTeachers = new Set(lesson.teacherIds || []);
  const rid = roomId || lesson.preferredRoomId;
  const room = rid ? idx.classroomById[rid] : null;
  const existingCard = candidate || (school.cards || []).find(c =>
    c.lessonId === lessonId && c.day === day && c.period === period);
  const span = occurrenceSpan(lesson, existingCard);
  const explicit = !!(existingCard?.span || lesson.cardPatterns?.length);
  if (lesson.cardPatterns?.length && existingCard && (school.cards || []).includes(existingCard)) {
    const cards = school.cards.filter(c => c.lessonId === lessonId);
    if (!lesson.cardPatterns.some(pattern => remainingCardSpans(pattern, cards) !== null)) {
      result.hard.push(`${subjName} card lengths do not match ${formatCardPatterns(lesson.cardPatterns)}`);
    }
  }
  // A double is stored as one card PER PERIOD (aSc XML and solver output
  // alike). When the card being checked already sits here and its partner
  // card is next to it, it covers only its own period — spanning it again
  // reported "no period 9" for every second half and counted real clashes twice.
  let _byLessonDay = shared?.byLessonDay || null;
  const sameDayPeriods = (lid, d) => {
    if (!_byLessonDay) {
      _byLessonDay = new Map();
      for (const c of school.cards || []) {
        const k = c.lessonId + "|" + c.day;
        if (!_byLessonDay.has(k)) _byLessonDay.set(k, new Set());
        _byLessonDay.get(k).add(c.period);
      }
      if (shared) shared.byLessonDay = _byLessonDay;
    }
    return _byLessonDay.get(lid + "|" + d) || new Set();
  };
  const mine = span > 1 ? sameDayPeriods(lessonId, day) : null;
  const storedHalf = !explicit && mine && mine.has(period) && (mine.has(period + 1) || mine.has(period - 1));
  const _periodsToCheck = storedHalf ? [period]
    : Array.from({ length: span }, (_, offset) => period + offset);

  // 1. Fixed-day / fixed-period mismatch (hard).
  const fixedOccurrence = !lesson.cardPatterns?.length || !(school.cards || []).some(c =>
    c !== existingCard && c.lessonId === lessonId &&
    (lesson.fixedDay == null || c.day === lesson.fixedDay) &&
    (lesson.fixedPeriod == null || c.period === lesson.fixedPeriod));
  if (fixedOccurrence && lesson.fixedDay != null && lesson.fixedDay !== day) {
    result.hard.push(`${subjName} is fixed to ${dayLabel(lesson.fixedDay)} (not ${dayLabel(day)})`);
  }
  if (fixedOccurrence && lesson.fixedPeriod != null && lesson.fixedPeriod !== period) {
    result.hard.push(`${subjName} is fixed to period ${lesson.fixedPeriod} (not P${period})`);
  }

  for (const p of _periodsToCheck) {
    if (weekdayClosed(school, day, p)) result.hard.push(`${dayLabel(day)} bell has no teaching period ${p}`);
  }
  // 2. Every occupied period must exist and be teaching in each class bell.
  const periods = (school.bell && school.bell.periods) || [];
  for (const { classId, periods: bellPeriods } of lessonBells(school, lesson)) {
    const label = idx.classById[classId]?.name || classId || 'School';
    for (const p of _periodsToCheck) {
      const definition = bellPeriods.find(bp => bp.index === p);
      if (definition?.isTeaching === false) {
        result.hard.push(`${label} P${p} is a non-teaching slot (${definition.label || 'break'})`);
      } else if ((bellPeriods.length && !definition) || p < 1 || (!bellPeriods.length && p > 8)) {
        result.hard.push(`${label} bell schedule has no period ${p}`);
      }
    }
  }

// Span-aware view (audit finding #3): lab-double lessons occupy TWO
// periods. Pre-fix checkPlacement only matched a card on its start slot,
// so placing a lesson into a lab double's second period passed all hard
// checks and produced an invalid timetable. We must consider any card
// whose occupied span overlaps our placement period — and if the candidate
// itself is a lab double, check BOTH its slots.
// NOTE: uses idx.lessonById because checkPlacement is an editor-time helper
// driven off school._idx, NOT off school.lessonsById.
function _cardOccupies(idx, card, period) {
  if (card.period === period) return true;
  const other = idx && idx.lessonById && idx.lessonById[card.lessonId];
  const span = occurrenceSpan(other, card);
  if (span < 2) return false;
  // Per-period storage: the partner card speaks for its own period.
  const partner = sameDayPeriods(card.lessonId, card.day);
  if (!card.span && (partner.has(card.period + 1) || partner.has(card.period - 1))) return false;
  if (period >= card.period && period < card.period + span) return true;
  return false;
}
// Week A and Week B (or Term 1 and Term 2) lessons never meet, so they may
// share a teacher, class or room in the same period.
const mySlices = _hasSlices(school) ? new Set(_cardSlices(school, lesson, existingCard)) : null;
const runsWithMe = (c) => {
  if (!mySlices) return true;
  const other = idx.lessonById[c.lessonId];
  return !!other && _cardSlices(school, other, c).some(slice => mySlices.has(slice));
};
// Every period one stored row fills (a row with a partner fills only its own).
function _cardPeriods(card) {
  const length = occurrenceSpan(idx.lessonById[card.lessonId], card);
  return Array.from({ length }, (_, offset) => card.period + offset)
    .filter(p => _cardOccupies(idx, card, p));
}
const overlapping = dayCards.filter(c => {
  if (c.day !== day || c === existingCard || (!explicit && c.lessonId === lessonId)) return false;
  if (!runsWithMe(c)) return false;
  // A single card occupies [c.period, c.period + (lab?1:0)).
  // Accept if ANY of our periods intersects it.
  for (const p of _periodsToCheck) {
    if (_cardOccupies(idx, c, p)) return true;
  }
  return false;
});

  const clock = resourceClock(school);
  const physical = new Map(), when = new Map();
  if (clock) {
    for (const p of _periodsToCheck) {
      const mine = clock(lesson.classIds,day,p);
      for (const t of mine.keys) physical.set(t,{mine,rows:new Set()});
    }
    for (const c of dayCards) {
      if (c.day !== day || c === existingCard || (!explicit && c.lessonId === lessonId) || !runsWithMe(c)) continue;
      const other = idx.lessonById[c.lessonId];
      if (!other || (!other.teacherIds?.some(t=>myTeachers.has(t)) &&
        (!rid || (c.classroomId || other.preferredRoomId || other.requiredRoomIds?.[0]) !== rid))) continue;
      for (const q of _cardPeriods(c)) {
        const theirs=clock(other.classIds,day,q);
        for (const t of theirs.keys) {
          const bucket=physical.get(t);
          if (!bucket) continue;
          bucket.rows.add(c);
          when.set(c," · "+bucket.mine.label+" overlaps "+theirs.label);
        }
      }
    }
  }
  const resourceOverlap = clock ? [...when.keys()] : overlapping;
  // 3. Teacher conflict + availability (hard) + preferred-off (soft).
  for (const tid of (lesson.teacherIds || [])) {
    const teacher = idx.teacherById[tid];
    const tName = teacher ? (teacher.name || teacher.abbr) : tid;
    for (const c of resourceOverlap) {
      const other = idx.lessonById[c.lessonId];
      if (!other) continue;
      if ((other.teacherIds || []).includes(tid)) {
        const otherSubj = idx.subjectById[other.subjectId];
        const otherClasses = (other.classIds || [])
          .map(cid => (idx.classById[cid] || {}).name).filter(Boolean).join(", ");
        const otherSubjName = otherSubj ? (otherSubj.name || otherSubj.abbr) : other.subjectId;
        result.hard.push(
          `${tName} already teaches ${otherClasses || "another class"} → ${otherSubjName} in this period${when.get(c)||""}`
        );
      }
    }
    if (teacher && teacher.timeOff) {
      for (const p of _periodsToCheck) {
        const mark = timeOffState(teacher.timeOff, day, p);
        if (mark === UNAVAILABLE) {
          result.hard.push(`${tName} is marked unavailable ${dayLabel(day)} P${p}`);
        } else if (mark === CONDITIONAL) {
          result.soft.push(`${tName} prefers not to teach ${dayLabel(day)} P${p}`);
        }
      }
    }
  }

  // 3a. The other hard rules both solvers apply: class, subject and room
  // time off, the lesson's day pattern, and daily limits.
  const timeOffOwners = [subj, room, ...[...myClasses].map(cid => idx.classById[cid])];
  for (const owner of timeOffOwners) {
    if (!owner?.timeOff) continue;
    for (const p of _periodsToCheck) {
      if (timeOffState(owner.timeOff, day, p) === UNAVAILABLE) {
        result.hard.push(`${owner.name || owner.abbr || owner.id} is marked unavailable ${dayLabel(day)} P${p}`);
      }
    }
  }
  const dayMask = lessonDayMask(school, lesson);
  if (dayMask && !((dayMask >>> day) & 1)) {
    result.hard.push(`${subjName} may not run on ${dayLabel(day)} (day pattern)`);
  }
  {
    const onGrid = !!existingCard && (school.cards || []).includes(existingCard);
    // A fully placed lesson that is checked elsewhere is being moved, so one
    // of its own blocks on this day makes room for the new one.
    const isMove = () => {
      const placed = (school.cards || []).reduce((sum, c) =>
        sum + (c.lessonId === lessonId ? _cardPeriods(c).length : 0), 0);
      return !onGrid && placed >= (Number(lesson.periodsPerWeek) || 0);
    };
    // Periods are counted once each, so split groups sharing a period are not
    // counted twice. On the grid only the periods past the limit are reported.
    const overLimit = (cap, counts) => {
      const used = new Set();
      let own = 0;
      for (const c of dayCards) {
        const other = c.day === day && c !== existingCard && idx.lessonById[c.lessonId];
        if (!other || !counts(other) || !runsWithMe(c)) continue;
        const periodsOfCard = _cardPeriods(c);
        if (c.lessonId === lessonId) own += periodsOfCard.length;
        for (const p of periodsOfCard) used.add(p);
      }
      if (own && isMove()) return null;
      for (const p of _periodsToCheck) used.add(p);
      if (used.size <= cap) return null;
      if (onGrid) {
        const allowed = new Set([...used].sort((a, b) => a - b).slice(0, cap));
        if (_periodsToCheck.every(p => allowed.has(p))) return null;
      }
      return used.size;
    };
    const fallback = school.globals?.constraints || {};
    for (const tid of myTeachers) {
      const teacher = idx.teacherById[tid];
      const cap = _limit(teacher?.maxPerDay, teacher?.constraints?.lessonsPerDayMax, fallback.teacherMaxPerDay);
      const load = cap && overLimit(cap, other => (other.teacherIds || []).includes(tid));
      if (load) result.hard.push(`${teacher?.name || tid} has ${load} periods on ${dayLabel(day)} (limit ${cap})`);
    }
    for (const cid of myClasses) {
      const cls = idx.classById[cid];
      const inClass = other => (other.classIds || []).includes(cid);
      const cap = _limit(cls?.maxPerDay, cls?.constraints?.maxperiodsday, fallback.classMaxPerDay);
      const load = cap && overLimit(cap, inClass);
      if (load) result.hard.push(`${cls?.name || cid} has ${load} periods on ${dayLabel(day)} (limit ${cap})`);
      // A day pattern squeezes the week, where the solvers lift the default.
      const subjectCap = dayMask && school.subjectDailyLimit?.[cid]?.[lesson.subjectId] == null
        ? null : statedSubjectDailyCap(school, cid, lesson.subjectId, span);
      const subjectLoad = subjectCap != null &&
        overLimit(subjectCap, other => inClass(other) && other.subjectId === lesson.subjectId);
      if (subjectLoad) {
        result.hard.push(`${cls?.name || cid} has ${subjectLoad} ${subjName} periods on ${dayLabel(day)} (limit ${subjectCap})`);
      }
    }
  }

  // 2b. Holiday cells (hard; gap #5): lesson slices x weekday blocked by
  // school.holidays[] may not run that day.
  {
    const cells = holidayBlockedCells(school);
    if (cells.size) {
      const termCount = Math.max(1, (school.terms || []).length,
        ...((school.termsDefs || []).map(d => Math.max(...String(d?.bits ?? d?.terms ?? "").split(",").map(g => g.trim().length), 0))));
      const slices = lessonSliceIndexes(school, lesson);
      const hit = slices.some(sl => cells.has(`${Math.floor(sl / termCount)}|${sl % termCount}|${day}`));
      if (hit) result.hard.push(`${subjName} runs on a holiday (${dayLabel(day)})`);
    }
  }

  // 3b. Class education windows (soft; mirrors CSP scorers): lunch window,
  // teaching window, second-hours arrival.
  for (const cid of myClasses) {
    const cls = idx.classById[cid];
    const cons = (cls && cls.constraints) || {};
    const inWin = (lo, hi, p) => {
      if (lo == null || hi == null || lo === "*" || hi === "*" || lo === "d" || hi === "d") return null;
      const a = parseInt(lo, 10), b = parseInt(hi, 10);
      if (Number.isNaN(a) || Number.isNaN(b)) return null;
      return p >= Math.min(a, b) && p <= Math.max(a, b);
    };
    for (const p of _periodsToCheck) {
      const cname = (cls && (cls.name || cls.abbr)) || cid;
      if (inWin(cons.lunch_periodfrom, cons.lunch_periodto, p) === true) {
        result.soft.push(`${cname} teaches in the lunch window ${dayLabel(day)} P${p}`);
      }
      if (inWin(cons.m_nMaxVyucOd, cons.m_nMaxVyucDo, p) === false) {
        result.soft.push(`${cname} teaches outside its teaching window ${dayLabel(day)} P${p}`);
      }
    }
    if (cons.m_bDruheHodiny) {
      const firstP = (periods.find(bp => bp.isTeaching !== false) || {}).index;
      if (firstP != null && _periodsToCheck.includes(firstP)) {
        result.soft.push(`${(cls && (cls.name || cls.abbr)) || cid} starts at P${firstP} (second-hours preferred)`);
      }
    }
  }

  // 4. Class conflict (hard). Group-aware: two lessons sharing a class at the
  // same slot conflict only when their group bitmasks intersect (matches
  // canPlace in csp_solver.js — lines 1075-1077). Without this guard, every
  // legitimate group-split (e.g. Group-Boys-PE + Group-Girls-Music in the
  // same class+slot) was flagged as a false-positive class-conflict.
  for (const c of overlapping) {
    const other = idx.lessonById[c.lessonId];
    if (!other) continue;
    let flagged = false;
    for (const cid of (other.classIds || [])) {
      if (!myClasses.has(cid)) continue;
      const myGM     = classGroupMask(school, lesson, cid);
      const otherGM  = classGroupMask(school, other,  cid);
      if (!classGroupConflict(myGM, otherGM)) continue;
      const cls = idx.classById[cid];
      const otherSubj = idx.subjectById[other.subjectId];
      const otherSubjName = otherSubj ? (otherSubj.name || otherSubj.abbr) : other.subjectId;
      result.hard.push(
        `Class ${cls ? cls.name : cid} already has ${otherSubjName} in this period`
      );
      flagged = true;
      break;
    }
    if (flagged) continue;
  }

  // 5. Room conflict + required-room-type (hard). Shared/capacity rooms
  // (maxConcurrentLessons > 1) allow concurrent lessons up to the count
  // cap and the summed-students cap instead of a blanket 1-per-slot lock.
  if (rid) {
    const roomRow = room || (idx.classroomById ? idx.classroomById[rid] : null);
    const maxConc = roomMaxConcurrentLessons(roomRow);
    const batches = clock ? Array.from(physical.values(),b=>[...b.rows]) : [overlapping];
    for (const batch of batches) {
      const concurrent = batch.filter(c =>
        (c.classroomId || (idx.lessonById[c.lessonId] || {}).preferredRoomId
          || ((idx.lessonById[c.lessonId] || {}).requiredRoomIds || [])[0]) === rid);
      if (concurrent.length >= maxConc) {
        const other = idx.lessonById[concurrent[0].lessonId];
        const otherSubj = other ? idx.subjectById[other.subjectId] : null;
        const otherSubjName = otherSubj ? (otherSubj.name || otherSubj.abbr) : (other ? other.subjectId : "another lesson");
        result.hard.push(
          `Room ${room ? room.name : rid} is full — already hosts ${otherSubjName} (max ${maxConc} lesson${maxConc === 1 ? "" : "s"} per slot)${when.get(concurrent[0])||""}`
        );
        break;
      } else {
        const cap = roomMaxStudents(roomRow);
        if (cap > 0) {
          const students = concurrent.reduce((s, c) => s + lessonStudentCount(school, idx.lessonById[c.lessonId]), 0)
            + lessonStudentCount(school, lesson);
          if (students > cap) {
            result.hard.push(`Room ${room ? room.name : rid} over capacity (${students}/${cap} students)`);
            break;
          }
        }
      }
    }
    const tierName = resolveRoomTier(school, lesson, rid);
    if (tierName === "emergency") {
      result.soft.push(`Classroom ${(room && room.name) || rid} is marked Emergency (relaxation)`);
    } else if (tierName === "bad") {
      result.soft.push(`Classroom ${(room && room.name) || rid} is marked Bad for this lesson`);
    }
    if (room && !roomFitsType(room, lesson.requiredRoomType)) {
      result.hard.push(
        `${subjName} needs a "${lesson.requiredRoomType}" room (this one is "${room.roomType}")`
      );
    }
  } else if (lesson.requiredRoomType) {
    result.hard.push(`${subjName} needs a "${lesson.requiredRoomType}" room (none assigned)`);
  }

  // 5b. Class in one building per day (hard, when the rule is on): the
  // candidate room's building must match every other building this class
  // already uses today.
  if (rid && buildingsAffectSolver(school) && school.settings && school.settings.classInOneBuildingPerDay) {
    const candBuilding = (room && (room.buildingId || room.buildingid)) || null;
    if (candBuilding) {
      for (const c of dayCards) {
        if (c.day !== day || c.lessonId === lessonId || !runsWithMe(c)) continue;
        const other = idx.lessonById[c.lessonId];
        if (!other || !(other.classIds || []).some(x => myClasses.has(x))) continue;
        const otherRid = c.classroomId || other.preferredRoomId || (other.requiredRoomIds || [])[0];
        const otherRoom = otherRid && idx.classroomById ? idx.classroomById[otherRid] : null;
        const otherBuilding = otherRoom ? (otherRoom.buildingId || otherRoom.buildingid || null) : null;
        if (otherBuilding && otherBuilding !== candBuilding) {
          const clsId = (other.classIds || []).find(x => myClasses.has(x));
          const cls = idx.classById[clsId];
          result.hard.push(
            `Class ${cls ? cls.name : clsId} already uses ${_buildingName(school, otherBuilding)} on ${dayLabel(day)} (class must stay in one building all day)`
          );
          break;
        }
      }
    }
  }

  // 6. Class-teacher last-period soft preference (CKritTriedny).
  // If this class has a class-teacher and the slot is the last period, prefer
  // the class-teacher in it. Inverse: if THIS lesson's teacher is not the
  // class-teacher and we're placing them in last period, mention the
  // preference. Cheaper to just flag absence when the slot IS last.
  const teaching = periods.filter(p => p.isTeaching !== false);
  const lastPeriod = teaching.length ? teaching[teaching.length - 1].index : null;
  if (lastPeriod != null && period === lastPeriod) {
    for (const cid of (lesson.classIds || [])) {
      const cls = idx.classById[cid];
      const ct = cls && (cls.classTeacherId || cls.teacherid || cls.classteacher);
      if (!ct) continue;
      if (!myTeachers.has(ct)) {
        const ctObj = idx.teacherById[ct];
        const ctName = ctObj ? (ctObj.name || ctObj.abbr) : ct;
        result.soft.push(
          `Class teacher of ${cls.name} (${ctName}) prefers last period`
        );
      }
    }
  }

  // 7. Split double (hard). Imported doubles are stored one card per
  // period; a single-row edit elsewhere can remove/move one half and
  // leave the other orphaned. When this lesson is stored per-period
  // (more placed rows than occurrences), every placed row must sit in a
  // consecutive block of exactly `span` on its day. Solver-applied
  // singles (one row per occurrence) never enter per-period mode, so
  // they are not flagged. Only fires for an already-placed candidate row
  // — a pending drag candidate has no rows yet and is handled by the
  // editor's block placement logic.
  if (span > 1 && !explicit) {
    const dayRows = sameDayPeriods(lessonId, day);
    if (dayRows.has(period)) {
      let totalRows = 0;
      for (const [k, set] of _byLessonDay) {
        if (k.startsWith(lessonId + "|")) totalRows += set.size;
      }
      const ppw = Number(lesson.periodsPerWeek) || 0;
      const occurrences = ppw > 0 ? Math.max(1, Math.round(ppw / span)) : 0;
      if (occurrences > 0 && totalRows > occurrences) {
        // Chunk the day's rows into span-sized blocks: a run whose length
        // is a multiple of span is span-consecutive doubles side by side
        // (per-period emitters like the Python CP-SAT legitimately place
        // two doubles adjacently) — only a run that does not divide into
        // span blocks is a real split.
        let lo = period, hi = period;
        while (dayRows.has(lo - 1)) lo--;
        while (dayRows.has(hi + 1)) hi++;
        if ((hi - lo + 1) % span !== 0) {
          result.hard.push(
            `${subjName} double is split on ${dayLabel(day)} — periods ${lo}–${hi} placed, need a consecutive block of ${span}`
          );
        }
      }
    }
  }

  return result;
}

/** Holiday violations (gap #5): cards placed on a (week, term, weekday)
 * cell blocked by school.holidays[]. Mirrors time_off.holidayBlockedCells. */
export function holidayViolations(school) {
  const out = [];
  if (!school) return out;
  const cells = holidayBlockedCells(school);
  if (!cells.size) return out;
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const termCount = (() => {
    let n = Array.isArray(school.terms) ? school.terms.length : 0;
    for (const d of school.termsDefs || []) {
      const raw = String(d?.bits ?? d?.terms ?? "");
      for (const g of raw.split(",")) n = Math.max(n, g.trim().length);
    }
    return Math.max(1, n);
  })();
  const sliceCache = new Map();
  const slicesOf = (lesson) => {
    if (!sliceCache.has(lesson.id)) sliceCache.set(lesson.id, lessonSliceIndexes(school, lesson));
    return sliceCache.get(lesson.id);
  };
  for (const c of (school.cards || [])) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson) continue;
    const hit = slicesOf(lesson).some(sl => cells.has(`${Math.floor(sl / termCount)}|${sl % termCount}|${c.day}`));
    if (hit) {
      out.push({
        kind: "holiday", id: lesson.id, typ: "holiday", label: "Holiday",
        importance: "strict", count: 1,
        examples: [{ lessonId: lesson.id, day: c.day, period: c.period,
          message: `${lesson.id} runs on a holiday (${dayLabelOf(c.day)})` }],
        lessonId: lesson.id, classIds: lesson.classIds || [], day: c.day, period: c.period,
      });
    }
  }
  return out;
}

/** Class education-block / lunch / window verification (Group D row 60).
 * Mirrors the JS CSP scorers (classLunchWindowPenalty,
 * classTeachingWindowPenalty, classBlockPreferencePenalty): lunch window,
 * teaching window, required block window, second-hours (arrival P2),
 * gapless education block (manual mode), stranded-after-lunch, and
 * finish-together (koncitNaraz). Returns relaxed-report-shaped items. */
export function classEducationViolations(school) {
  const out = [];
  if (!school) return out;
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const subjectCanBeOverLunch = new Set(
    (school.subjects || []).filter(s => s && (s.canBeOverLunch || (s.constraints && s.constraints.canBeOverLunch))).map(s => s.id)
  );
  const bellPeriods = (school.bell && school.bell.periods) || [];
  const firstTeaching = (bellPeriods.find(p => p.isTeaching !== false) || {}).index ?? 1;
  const parseWin = (lo, hi) => {
    if (lo == null || hi == null || lo === "*" || hi === "*" || lo === "d" || hi === "d") return null;
    const a = parseInt(lo, 10), b = parseInt(hi, 10);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    const s = new Set();
    for (let p = Math.min(a, b); p <= Math.max(a, b); p++) s.add(p);
    return s;
  };
  // occupancy per (class, day): period -> lessonIds
  const occ = new Map();
  const sameDayCount = new Map();
  for (const c of (school.cards || [])) {
    const k = `${c.lessonId}|${c.day}`;
    sameDayCount.set(k, (sameDayCount.get(k) || 0) + 1);
  }
  for (const c of (school.cards || [])) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson) continue;
    const span = occurrenceSpan(lesson, c);
    const rows = (span > 1 && (c.span || sameDayCount.get(`${c.lessonId}|${c.day}`) === 1))
      ? Array.from({ length: span }, (_, i) => c.period + i)
      : [c.period];
    for (const cid of (lesson.classIds || [])) {
      const key = `${cid}|${c.day}`;
      if (!occ.has(key)) occ.set(key, new Map());
      const dayMap = occ.get(key);
      for (const p of rows) {
        if (!dayMap.has(p)) dayMap.set(p, new Set());
        dayMap.get(p).add(lesson.id);
      }
    }
  }
  const emit = (cid, typ, label, count, message, day, period, lessonIds) => {
    const cls = (school.classes || []).find(x => x.id === cid);
    out.push({
      kind: "class-education", id: cid, typ, label, importance: "normal", count,
      examples: [{ message, day, period, lessonIds: lessonIds || [] }],
      classId: cid, name: cls?.name || cid, day,
    });
  };
  for (const cls of (school.classes || [])) {
    const cons = cls.constraints || {};
    const cid = cls.id;
    const lunch = parseWin(cons.lunch_periodfrom, cons.lunch_periodto);
    const teachWin = parseWin(cons.m_nMaxVyucOd, cons.m_nMaxVyucDo);
    const blockWin = parseWin(cons.m_nMinBlokOd, cons.m_nMinBlokDo);
    // Effective gapless mode, mirroring buildModel: an explicit per-class
    // value (present, incl. "0") wins; otherwise the school-wide
    // classesNoGaps default (on unless === false) applies.
    const _manualRaw = cons.m_nManualnyBlok;
    const manual = (_manualRaw != null && _manualRaw !== "")
      ? (parseInt(_manualRaw, 10) || 0)
      : (classesNoGapsOn(school) ? 2 : 0);
    const druhe = !!cons.m_bDruheHodiny;
    const koncit = !!cons.m_bKoncitNaraz;
    if (!lunch && !teachWin && !blockWin && !manual && !druhe && !koncit) continue;
    const lasts = new Set();
    const days = [...new Set([...occ.keys()].filter(k => k.startsWith(cid + "|")).map(k => Number(k.split("|")[1])))];
    for (const d of days) {
      const dayMap = occ.get(`${cid}|${d}`) || new Map();
      const periods = [...dayMap.keys()].sort((a, b) => a - b);
      if (!periods.length) continue;
      const first = periods[0], last = periods[periods.length - 1];
      lasts.add(last);
      const idsAt = (p) => [...(dayMap.get(p) || [])];
      if (lunch) {
        const bad = periods.filter(p => lunch.has(p) && idsAt(p).some(lid => {
          const l = lessonById.get(lid);
          return !l || !subjectCanBeOverLunch.has(l.subjectId);
        }));
        if (bad.length) emit(cid, "lunch", "Lunch window", bad.length,
          `${cls.name || cid} ${dayLabelOf(d)} has lessons in the lunch window (${bad.map(p => "P" + p).join(", ")})`, d, bad[0], bad.flatMap(idsAt));
        const lunchEnd = Math.max(...lunch);
        const post = periods.filter(p => p > lunchEnd);
        if (post.length === 1 && post[0] - lunchEnd > 1) {
          emit(cid, "after-lunch", "Stranded lesson after lunch", 1,
            `${cls.name || cid} ${dayLabelOf(d)} has a single stranded lesson at P${post[0]} after lunch`, d, post[0], idsAt(post[0]));
        }
      }
      if (teachWin) {
        const bad = periods.filter(p => !teachWin.has(p));
        if (bad.length) emit(cid, "teaching-window", "Teaching window", bad.length,
          `${cls.name || cid} ${dayLabelOf(d)} teaches outside its window (${bad.map(p => "P" + p).join(", ")})`, d, bad[0], bad.flatMap(idsAt));
      }
      if (blockWin && manual > 0) {
        if (!periods.some(p => blockWin.has(p))) {
          emit(cid, "block-window", "Required block window", 1,
            `${cls.name || cid} ${dayLabelOf(d)} has no lesson inside its required block window`, d, first, idsAt(first));
        }
      }
      if (druhe && periods.includes(firstTeaching)) {
        emit(cid, "second-hours", "Arrival on second period preferred", 1,
          `${cls.name || cid} ${dayLabelOf(d)} starts at P${firstTeaching} (second-hours preferred)`, d, firstTeaching, idsAt(firstTeaching));
      }
      if (manual > 0) {
        const gaps = (last - first + 1) - periods.length;
        if (gaps > 0) emit(cid, "education-block", "Education block (gapless)", gaps,
          `${cls.name || cid} ${dayLabelOf(d)} has ${gaps} gap period(s) inside its education block`, d, first, idsAt(first));
      }
    }
    if (koncit && lasts.size > 1) {
      emit(cid, "finish-together", "Finish at the same time", lasts.size - 1,
        `${cls.name || cid} finishes at different periods across days (${[...lasts].map(p => "P" + p).join(", ")})`, null, null, []);
    }
  }
  return out;
}

function dayLabelOf(d) {
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d] || `D${d}`;
}

// Audit §12.2 — supervision-criteria validator. Checks current
// classroomsupervisions[] against school.settings.supervisionCriteria and
// returns a violation list. Surfaces in the verification panel so the
// admin sees which supervisions break their own rules. Solver doesn't
// yet attempt to optimise against these — first-pass enforcement is
// "tell the user what's broken", second pass (future) is "have the
// solver prefer assignments that don't violate".
export function validateSupervisionCriteria(school) {
  const out = [];
  if (!school) return out;
  const crit = (school.settings && school.settings.supervisionCriteria) || {};
  const sups = Array.isArray(school.classroomsupervisions) ? school.classroomsupervisions : [];
  if (!sups.length) return out;
  const idx = school._idx || {};
  const tBy = idx.teacherById || Object.fromEntries((school.teachers || []).map(t => [t.id, t]));
  const periods = (school.bell && school.bell.periods) || [];
  const lastPeriod = periods.length ? periods[periods.length - 1].index : -1;
  const firstPeriod = periods.length ? periods[0].index : -1;
  const byTeacherDay = {};
  const byTeacherWeek = {};
  for (const s of sups) {
    if (!s.teacherid) continue;
    // Rows with no day yet (drafts) count toward the weekly total but can't
    // belong to any per-day bucket — lumping them under a "?" pseudo-day
    // produced false daily-limit violations.
    if (s.day != null) {
      const tk = s.teacherid + "_" + s.day;
      byTeacherDay[tk] = (byTeacherDay[tk] || 0) + 1;
    }
    byTeacherWeek[s.teacherid] = (byTeacherWeek[s.teacherid] || 0) + 1;
    const teacher = tBy[s.teacherid];
    const tName = (teacher && (teacher.abbr || teacher.name)) || s.teacherid;
    const desc = (msg) => ({ ruleId: "supervision_criteria",
      severity: "soft", supervisionId: s.id,
      description: tName + " supervision " + msg });
    if (crit.avoidLastPeriod && lastPeriod >= 0 && s.period === lastPeriod) {
      out.push(desc("on last period (avoidLastPeriod=on)"));
    }
    if (crit.avoidFirstPeriod && firstPeriod >= 0 && s.period === firstPeriod) {
      out.push(desc("on first period (avoidFirstPeriod=on)"));
    }
    if (teacher && teacher.timeOff && crit.noSupervisionOnTimeOff &&
        s.day != null && s.period != null) {
      const key = s.day + "_" + s.period;
      const mark = teacher.timeOff[key];
      if (mark === "unavailable") out.push(desc("on teacher's time-off slot"));
    }
  }
  if (crit.maxPerTeacherPerDay > 0) {
    for (const k of Object.keys(byTeacherDay)) {
      if (byTeacherDay[k] > crit.maxPerTeacherPerDay) {
        const [tid, d] = k.split("_");
        const teacher = tBy[tid];
        const tName = (teacher && (teacher.abbr || teacher.name)) || tid;
        out.push({ ruleId: "supervision_criteria",
          severity: "hard",
          description: tName + " has " + byTeacherDay[k] + " supervisions on day " + d
            + " (max " + crit.maxPerTeacherPerDay + ")" });
      }
    }
  }
  if (crit.maxPerTeacherPerWeek > 0) {
    for (const tid of Object.keys(byTeacherWeek)) {
      if (byTeacherWeek[tid] > crit.maxPerTeacherPerWeek) {
        const teacher = tBy[tid];
        const tName = (teacher && (teacher.abbr || teacher.name)) || tid;
        out.push({ ruleId: "supervision_criteria",
          severity: "hard",
          description: tName + " has " + byTeacherWeek[tid] + " supervisions / week (max "
            + crit.maxPerTeacherPerWeek + ")" });
      }
    }
  }
  return out;
}

// Audit §15.2 — student-elective conflict detector. Walks
// school.studentSubjects, computes the per-student card-set (class
// lessons + electives), and flags any (student, day, period) where
// the student would be in two cards at once. Pure read function;
// returns an array of { ruleId, severity, description, studentId,
// day, period }. Verification UI can render these alongside the
// solver-level violations.
export function studentScheduleConflicts(school) {
  const out = [];
  if (!school || !Array.isArray(school.students) || !school.students.length) return out;
  const cardsByClass = (school._idx && school._idx.cardsByClass) || {};
  const lessonById = (school._idx && school._idx.lessonById) ||
    Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
  const subjectById = (school._idx && school._idx.subjectById) || {};
  // Group membership: group.id → Set(studentIds). pre-built per school once.
  const groupStudents = Object.create(null);
  for (const g of (school.groups || [])) {
    groupStudents[g.id] = new Set(g.studentIds || []);
  }
  // Audit #15: a student is in a card iff either the lesson is whole-class
  // (no groupIds) or one of its groups contains this student.
  function inCardStudentGroup(lesson, studentId) {
    const gids = (lesson && lesson.groupIds) || [];
    if (!gids.length) return true;  // whole class
    for (const gid of gids) {
      const set = groupStudents[gid];
      if (set && set.has(studentId)) return true;
    }
    return false;
  }
  const enrollByStudent = {};
  for (const e of (school.studentSubjects || [])) {
    if (!enrollByStudent[e.studentId]) enrollByStudent[e.studentId] = [];
    enrollByStudent[e.studentId].push(e);
  }
  for (const st of school.students) {
    const buckets = {}; // "d_p" → [card]
    const seen = new Set(); // dedupe the SAME card reached via >1 enrollment
    const note = (c) => {
      // Filter cards whose lesson is group-scoped and this student isn't in it —
      // silences the phantom double-booking case split classes caused (audit #15).
      const lesson = lessonById[c.lessonId];
      if (lesson?.seminarGroup ? !lesson.seminarStudentIds?.includes(st.id) : !inCardStudentGroup(lesson, st.id)) return;
      const id = c.lessonId + "|" + c.day + "|" + c.period;
      if (seen.has(id)) return;
      seen.add(id);
      const k = c.day + "_" + c.period;
      (buckets[k] = buckets[k] || []).push(c);
    };
    if (st.classId) {
      for (const c of (cardsByClass[st.classId] || [])) note(c);
    }
    for (const e of (enrollByStudent[st.id] || [])) {
      // Find electives that match this enrollment but aren't already in class
      for (const c of (school.cards || [])) {
        const lesson = lessonById[c.lessonId];
        if (!lesson || lesson.subjectId !== e.subjectId) continue;
        if (st.classId && (lesson.classIds || []).includes(st.classId)) continue;
        note(c);
      }
    }
    for (const key of Object.keys(buckets)) {
      const arr = buckets[key];
      if (arr.length < 2) continue;
      const [dStr, pStr] = key.split("_");
      const labels = arr.map(c => {
        const l = lessonById[c.lessonId];
        const s = l && subjectById[l.subjectId];
        return (s && (s.abbr || s.name)) || (l && l.subjectId) || c.lessonId;
      }).join(" + ");
      const fullName = ((st.firstName || "") + " " + (st.lastName || "")).trim() || st.id;
      out.push({
        ruleId: "student_schedule_conflict",
        severity: "hard",
        studentId: st.id,
        day: parseInt(dStr, 10),
        period: parseInt(pStr, 10),
        description: `${fullName} double-booked at D${dStr} P${pStr}: ${labels}`,
      });
    }
  }
  return out;
}
