import { resourceClock, resourceSlots } from "../resource_clock.js";
import { parseClassTeacherGrid, classTeacherIdOf } from "../weekday_bells.js";
// Chronexa OR-Tools CP-SAT solver — TypeScript port of backend/solver_cpsat.py
// for use via the or-tools-wasm WASM build (Axelwickm/or-tools-wasm@0.9.1).
//
// Same model as the Python backend: lesson cards, hard (no-overlap, lab-double,
// subject per-day cap = ideal), and 2-phase (max placement -> lock + min
// spread+back-to-back). Mirrors the Python to keep the two backends equivalent.
//
// Usage:
//   import { buildAndSolve } from './cp_sat_solver.mjs';
//   const r = await buildAndSolve(school, { timeLimitSec: 90 });

// Browser build, committed in ./dist (so it works as a served Web Worker with
// no bundler/import-map). For Node CLI testing use the standalone scripts
// (logcheck.mjs etc.) which import the bare 'or-tools-wasm/cp-sat' specifier.
import { CpModel, CpSolver, CpSolverSolutionCallback, LinearExpr } from './dist/browser/cp-sat.js';
// The JS solver's model builder is the single source of truth for all
// school-data parsing (time-off masks, windows, tags, caps, homerooms…).
// The extended soft-constraint section reuses it so the two backends can
// never drift on data interpretation.
import { resolveSolverBells, fitsTeachingPeriods, __test_internals as __jsInternals, lessonConditionalPeriods, nonTeacherTimeOffFailure } from '../csp_solver.js';
import { conditionalPeriods, unavailableInBlock, holidayBlockedCells } from '../time_off.js';
import { followSideMatchers, relationLessonMatcher, orderedSubjects, relationSideMatchers, compileTimeMap, normalizeApplyTo } from '../relation_enforcer.js';
import { lessonRoomDomain, roomsPerCard, statedSubjectDailyCap } from '../constraints.js';
import { crossesParallelBreak, mixedParallelMismatch, parallelMembers, subgroupDivision, validParallelShape } from '../parallel_subgroups.js';
import { assignSupervisions } from '../supervision_assign.js';
import { studentIndexesForLesson } from '../student_blocks.js';
import { betterPatternResult, cardPatternSearch, incompatiblePatternResult, generatorCardModes, lessonSpans, matchCardSpans, blockSchool } from '../card_patterns.js';
const jsBuildModel = __jsInternals.buildModel;

function teachingPeriods(school) {
  let bell = school && school.bell;
  if (!bell || !Array.isArray(bell.periods)) {
    if (Array.isArray(school && school.bells) && school.bells.length) {
      if (typeof school.bell === "string") {
        bell = school.bells.find((b) => b && b.id === school.bell) || school.bells[0];
      } else {
        bell = school.bells[0];
      }
    }
  }
  if (!bell || !Array.isArray(bell.periods)) {
    const periodsPerDay = (school && school.periodsPerDay) || 8;
    return Array.from({ length: periodsPerDay }, (_, i) => i + 1);
  }
  return bell.periods
    .filter((p) => p && p.isTeaching !== false)
    .map((p) => p.index);
}

// The WASM CP-SAT API does NOT support JS native +/- on IntVars. All
// arithmetic on LinearExprs must go through LinearExpr.sum / weightedSum /
// .plus / .term, and addEquality/addLinearConstraint accept LinearExprLike
// (raw numbers are fine as one side of bounds).
const sum = (vars) => {
  if (!vars || vars.length === 0) return 0;
  return LinearExpr.sum(vars);
};
const sumEq = (vars, _m) => {
  if (!vars || vars.length === 0) return 0;
  return LinearExpr.sum(vars);
};
const term = (v, c) => LinearExpr.term(v, c);
// Constraint shortcuts. addLinearConstraint(expression, lb, ub) requires both
// bounds to be JS numbers; the expression side can be a LinearExpr. Native
// comparison operators on IntVars/LinearExprs throw NotImplementedError, so
// we rewrite each shape to expression form.
const atMost = (m, expr, ub) => m.addLinearConstraint(expr, -1e18, ub);
const atLeast = (m, expr, lb) => m.addLinearConstraint(expr.minus(lb), 0, 1e18);
const lt = (m, a, b) => m.addLinearConstraint(a.minus(b), -1e18, -1);

export async function buildAndSolve(school, options = {}) {
  school = blockSchool(resolveSolverBells(school));
  if (!(school.lessons || []).some(lesson => lesson.cardPatterns?.length)) return solveFixedPatterns(school, options);
  const { addUnplaced, improveOnly } = generatorCardModes(options);
  const preserve = addUnplaced || improveOnly || (options.mode !== "generate" && (options.improve || options.mode === "improve"));
  const search = cardPatternSearch(school, preserve);
  if (!search.count) return incompatiblePatternResult(school);
  const budget = options.timeLimitSec ?? 90;
  const started = performance.now();
  let best;
  let tried = 0;
  for (const candidate of search.combinations()) {
    const remaining = budget - (performance.now() - started) / 1000;
    if (tried && (remaining <= 0 || options.cancelCheck?.())) break;
    const timeLimitSec = search.count === 1 ? budget : Math.max(0.01, remaining / Math.min(8, search.count - tried));
    tried++;
    if (mixedParallelMismatch(candidate)) continue;
    const result = await solveFixedPatterns(candidate, { ...options, timeLimitSec }, search.count > 1);
    if (betterPatternResult(result, best, school)) best = result;
  }
  if (!best) return incompatiblePatternResult(school, "Parallel lessons need the same card length pattern.");
  best.stats.wallSec = (performance.now() - started) / 1000;
  return best;
}

async function solveFixedPatterns(school, options, shareBudget = false) {
  const started = performance.now();
  const timeLimitSec = options.timeLimitSec ?? 90;
  const numWorkers = options.numWorkers ?? 8;
  const seed = options.seed ?? 1;
  const soft = options.soft !== false;
  // Symmetry-breaking (slotidx IntVars + strict ordering between a lesson's
  // cards) helps native OR-Tools but makes first-solution finding much harder
  // for the slower asyncify WASM build — callers can disable it.
  const symBreak = options.symBreak !== false;
  // Improve mode: trust the existing timetable (school.cards) as a warm-start.
  // Soft hints alone don't make CP-SAT keep them — we also lock a placement
  // floor so the solver starts from the given solution and only improves it.
  const { addUnplaced, improveOnly } = generatorCardModes(options);
  const improve = improveOnly || options.improve === true || options.mode === "improve";
  const progressFn = options.progressFn ?? null;
  const cancelCheck = options.cancelCheck ?? null;
  const jm = jsBuildModel(school);
  // Source lesson id -> first expanded lesson index. Declared here, before the
  // card loop: per-lesson masks built by buildModel (a_60's allowed-start
  // window) are indexed by expanded lesson, and a later `const` would be in the
  // temporal dead zone when the cards are built.
  const lessonIdxOf = new Map();
  (jm.lessons || []).forEach((Lx, i) => {
    if (Lx && Lx.srcId != null && !lessonIdxOf.has(Lx.srcId)) lessonIdxOf.set(Lx.srcId, i);
  });

  const days = [...Array(jm.days).keys()];
  const ndays = days.length;
  const periods = teachingPeriods(school);
  const pidx = new Map(periods.map((p, i) => [p, i]));
  const slots = days.flatMap((d) => periods.map((p) => [d, p]));
  const slotIndex = new Map(slots.map((s, i) => [s.join(','), i]));

  const groupsById = new Map((school.groups || []).map((g) => [g.id, g]));

  const lockedCardsByLesson = Object.create(null);
  if (Array.isArray(school.cards)) {
    for (const c of school.cards) {
      if (!c?.lessonId || c.day == null || c.period == null || !(c.locked || addUnplaced)) continue;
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

  const cards = [];
  for (const L of school.lessons) {
    const spans = lessonSpans(L);
    const explicitSpan = !!L.cardPatterns?.length;
    const teachers = L.teacherIds || [];
    const classes = L.classIds || [];
    const subject = L.subjectId;
    const clsOcc = new Map();
    for (const c of classes) {
      clsOcc.set(c, subgroupDivision(L, c, groupsById));
    }
    const { rooms, listed, required: needsRoom } = lessonRoomDomain(school, L);
    const lIdx = lessonIdxOf.get(L.id);
    const jmLesson = lIdx != null ? jm.lessons[lIdx] : null;
    const slices = [];
    if (jm.multiSlice && lIdx != null && jm.lessonSliceMask) {
      const sm = jm.lessonSliceMask[lIdx] || 1;
      for (let sl = 0; sl < jm.sliceCount; sl++) {
        if ((sm >>> sl) & 1) slices.push(sl);
      }
    }
    if (!slices.length) slices.push(0);
    const weeks = jmLesson && jmLesson.weeksBits ? jmLesson.weeksBits : null;
    const terms = jmLesson && jmLesson.termsBits ? jmLesson.termsBits : null;
    const locks = lockedCardsByLesson[L.id] || [];
    const lockedList = explicitSpan ? matchCardSpans(spans, locks) : locks;
    const ownRooms = roomsPerCard(L, spans.length, lockedList);
    for (let k = 0; k < spans.length; k++) {
      const length = spans[k];
      let fixed_day = (k === 0 && L.fixedDay != null) ? (L.fixedDay | 0) : null;
      let fixed_period = (k === 0 && L.fixedPeriod != null) ? (L.fixedPeriod | 0) : null;
      let is_locked = false;
      let fixed_room = null;
      if (lockedList[k]) {
        fixed_day = lockedList[k].day | 0;
        fixed_period = lockedList[k].period | 0;
        is_locked = true;
        if (lockedList[k].classroomId) fixed_room = lockedList[k].classroomId;
      }
      let cardRooms = rooms, mustHaveRoom = needsRoom;
      if (fixed_room && (!listed.length || ((explicitSpan || addUnplaced) && listed.includes(fixed_room)))) {
        cardRooms = [fixed_room];                 // the lock's own room wins
      } else if (is_locked && !fixed_room && needsRoom && !listed.length) {
        cardRooms = []; mustHaveRoom = false;     // locked without a room: keep it so
      }
      if (ownRooms) { cardRooms = ownRooms[k]; mustHaveRoom = false; }
      cards.push({
        ownRooms: !!ownRooms,
        lesson_id: L.id, lesson_idx: explicitSpan ? lIdx + k : lIdx, subject, length, explicitSpan,
        teachers, classes, clsOcc,
        rooms: cardRooms, needsRoom: mustHaveRoom,
        slices, weeks, terms,
        fixed_day, fixed_period, is_locked, fixed_room,
      });
    }
  }

  const m = new CpModel();
  const tIdxOf = new Map((jm.teacherIds || []).map((id, i) => [id, i]));
  const subjIdx = new Map((jm.subjectIds || []).map((id, i) => [id, i]));
  const rIdxOf = new Map(jm.roomIds.map((id, i) => [id, i]));
  const lockedDaysSet = new Set(school.lockedDays || school.blockedDays || []);
  const holidayCells = holidayBlockedCells(school);
  const holidayBlockedFor = (card, d) => {
    if (!holidayCells.size) return false;
    const tc = jm.termCount || 1;
    return card.slices.some((sl) => holidayCells.has(`${Math.floor(sl / tc)}|${sl % tc}|${d}`));
  };

  // Placements this run must be able to keep: locks, and in the modes that
  // build on the current timetable every card already on it. A limit they
  // already break stays as loose as they need, so it cannot empty the run.
  const keptRooms = new Map();
  for (const c of school.cards || []) {
    if (!(c.locked || improve || addUnplaced) || c.day == null || c.period == null) continue;
    const key = `${String(c.lessonId).replace(/#\d+$/, "")}|${c.day},${c.period}`;
    if (!keptRooms.has(key)) keptRooms.set(key, new Set());
    keptRooms.get(key).add(c.classroomId || null);
  }
  const keepsStart = (card, skey) => keptRooms.has(`${card.lesson_id}|${skey}`);
  const keepsRoom = (card, skey, room) => {
    const kept = keptRooms.get(`${card.lesson_id}|${skey}`);
    return !!kept && (kept.has(room) || (kept.has(null) && card.rooms.length === 1));
  };
  // entries: { w: weight, v: variable, kept: key of a placement to keep or null }
  const addLimit = (entries, cap) => {
    const kept = new Map();
    let total = 0;
    for (const { w, kept: key } of entries) { total += w; if (key) kept.set(key, w); }
    const limit = Math.max(cap, [...kept.values()].reduce((a, b) => a + b, 0));
    if (total > limit) atMost(m, LinearExpr.sum(entries.map(({ w, v }) => LinearExpr.term(v, w))), limit);
  };
  const studentsOf = (card) => (card.lesson_idx == null ? 0 : jm.lessonStudents[card.lesson_idx]);

  const validStarts = (card) => {
    const out = [];
    if (card.needsRoom && !card.rooms.length) return out;
    if (card.is_locked && (card.explicitSpan || addUnplaced) && card.fixed_room &&
        !card.rooms.includes(card.fixed_room)) return out;
    for (const [d, p] of slots) {
      if (card.fixed_day != null && d !== card.fixed_day) continue;
      if (card.fixed_period != null && p !== card.fixed_period) continue;
      if (card.length > 1 && jm.parallelBreaks.length) {
        const sj = card.lesson_idx != null ? jm.lessonSubject[card.lesson_idx] : -1;
        const spanBreakMode = (sj >= 0 && jm.subjectDoubleLessonsSpanBreaks) ? jm.subjectDoubleLessonsSpanBreaks[sj] : 0;
        const forbidBreak = spanBreakMode === 2 || (spanBreakMode === 0 && jm.parallelMember[card.lesson_idx]);
        if (forbidBreak && crossesParallelBreak(jm.parallelBreaks, p, card.length)) continue;
      }
      if (card.fixed_day == null && lockedDaysSet.has(d)) continue;
      if (holidayBlockedFor(card, d)) continue;
      if (!fitsTeachingPeriods(jm.weekdayMasks[d], p - 1, card.length, jm.periodsPerDay)) continue;
      // A class with its own bell may only use that bell's teaching periods.
      if (card.lesson_idx != null && !keepsStart(card, `${d},${p}`) &&
          !fitsTeachingPeriods(jm.lessonTeachingMask[card.lesson_idx], p - 1, card.length, jm.periodsPerDay)) continue;
      // aSc a_32 / a_33 — subject may not start or end on a banned period.
      // a_60 — this lesson may only start inside the relation's window.
      if (jm.lessonAllowedDays && card.lesson_idx != null) {
        const dayMask = jm.lessonAllowedDays[card.lesson_idx];
        if (dayMask && !((dayMask >>> d) & 1)) continue;
      }
      // a_60 2D time map (R2): every occupied slot inside the compiled map.
      // Bell position (0-based in the bell list) indexes the map bits.
      const bellPos = (() => { const bp = (school.bell && school.bell.periods) || []; const i = bp.findIndex((x) => x && x.index === p); return i >= 0 ? i : p - 1; })();
      if (jm.lessonAllowedDayMasks && card.lesson_idx != null) {
        const adm = jm.lessonAllowedDayMasks[card.lesson_idx];
        if (adm && !(((adm[d] >>> 0) & (1 << bellPos)) !== 0)) continue;
      } else if (jm.lessonAllowedStart && card.lesson_idx != null) {
        const allowed = jm.lessonAllowedStart[card.lesson_idx];
        if (allowed && !(allowed & ((1 << bellPos) >>> 0))) continue;
      }
      // Strict a_32/a_33 (param1 = 0 exceptions) promoted to hard bans by
      // buildModel: start / end on a banned cell is not a valid start.
      if (jm.lessonStrictStartBanDays && card.lesson_idx != null) {
        const sb = jm.lessonStrictStartBanDays[card.lesson_idx];
        if (sb && ((sb[d] >>> 0) & (1 << bellPos)) !== 0) continue;
      }
      if (jm.lessonStrictEndBanDays && card.lesson_idx != null) {
        const eb = jm.lessonStrictEndBanDays[card.lesson_idx];
        const endPos = bellPos + card.length - 1;
        if (eb && endPos >= 0 && ((eb[d] >>> 0) & (1 << endPos)) !== 0) continue;
      }
      if (jm.subjectStartBan || jm.subjectEndBan) {
        const si = subjIdx.get(card.subject);
        if (si != null) {
          const banS = jm.subjectStartBan ? jm.subjectStartBan[si] : 0;
          const banE = jm.subjectEndBan ? jm.subjectEndBan[si] : 0;
          if (banS & ((1 << p) >>> 0)) continue;
          if (banE & ((1 << (p + card.length - 1)) >>> 0)) continue;
        }
      }
      // Multi-period: every consecutive period must exist in teaching periods without break
      let validBlock = true;
      for (let off = 1; off < card.length; off++) {
        if (!pidx.has(p + off)) {
          validBlock = false;
          break;
        }
      }
      if (!validBlock) continue;

      if (card.teachers.some(id => unavailableInBlock(
        jm.teacherAvailabilityMask[tIdxOf.get(id) * ndays + d], p - 1, card.length))) continue;
      if (jm.hasNonTeacherTimeOff && card.lesson_idx != null &&
          nonTeacherTimeOffFailure(jm, card.lesson_idx, -1, d, p - 1, card.length) !== null) continue;

      out.push([d, p]);
    }
    return out;
  };
  const cover = (card, start) => {
    const [d, p] = start;
    const res = [];
    for (let off = 0; off < card.length; off++) {
      res.push([d, p + off]);
    }
    return res;
  };

  const assign = [];
  const placed = [];
  // Pattern locks constrain the start whenever placed. Give them priority
  // in placement so impossible or mutually conflicting locks can be omitted.
  const patternLocks = [];
  const yroom = new Map();
  for (let ci = 0; ci < cards.length; ci++) {
    const card = cards[ci];
    const vs = validStarts(card);
    const avars = new Map();
    if (card.rooms.length) {
      for (const s of vs) {
        const rs = [];
        for (const r of card.rooms) {
          const v = m.newBoolVar(`y_${ci}_${slotIndex.get(s.join(','))}_${r}`);
          const roomIdx = rIdxOf.get(r);
          if (roomIdx != null && unavailableInBlock(
            jm.roomTimeOff.available[roomIdx * ndays + s[0]], s[1] - 1, card.length)) m.addEquality(v, 0);
          const seats = roomIdx != null ? jm.roomMaxStudents[roomIdx] : 0;
          if (seats > 0 && studentsOf(card) > seats && !keepsRoom(card, s.join(','), r)) m.addEquality(v, 0);
          yroom.set(`${ci}|${s.join(',')}|${r}`, v);
          rs.push(v);
        }
        const a = m.newBoolVar(`a_${ci}_${slotIndex.get(s.join(','))}`);
        m.addEquality(a, sumEq(rs, m));
        avars.set(s.join(','), a);
      }
    } else {
      for (const s of vs) {
        avars.set(s.join(','), m.newBoolVar(`a_${ci}_${slotIndex.get(s.join(','))}`));
      }
    }
    assign.push(avars);
    const pl = m.newBoolVar(`p_${ci}`);
    m.addEquality(sumEq(avars.values(), m), pl);
    if (card.is_locked && (addUnplaced || (improveOnly && card.explicitSpan))) m.addEquality(pl, 1);
    else if (card.explicitSpan && card.is_locked) patternLocks.push(pl);
    placed.push(pl);
  }

  const clock = resourceClock(school);
  const tOcc = new Map();
  const clockOcc = clock ? new Map() : tOcc;
  const roomOcc = new Map();
  const clsAt = new Map();
  for (let ci = 0; ci < cards.length; ci++) {
    const card = cards[ci];
    for (const [skey, avar] of assign[ci]) {
      const s = skey.split(',').map(Number);
      const covered = cover(card, s);
      const physical = resourceSlots(clock,card.classes,covered);
      for (const sl of card.slices) {
        for (const ps of covered) {
          for (const t of card.teachers) {
            const k = `t|${t}|${ps.join(',')}|s${sl}`;
            if (!tOcc.has(k)) tOcc.set(k, []);
            tOcc.get(k).push(avar);
          }
          for (const [c, occ] of card.clsOcc) {
            const k = `c|${c}|${ps.join(',')}|s${sl}`;
            if (!clsAt.has(k)) clsAt.set(k, []);
            clsAt.get(k).push([occ, avar]);
          }
        }
        if (clock) for (const ps of physical) for (const t of card.teachers) {
          const key = t+"|"+ps.join(",")+"|"+sl;
          if (!clockOcc.has(key)) clockOcc.set(key,[]);
          clockOcc.get(key).push(avar);
        }
        if (card.rooms.length) {
          for (const r of card.rooms) {
            const yv = yroom.get(`${ci}|${skey}|${r}`);
            for (const ps of physical) {
              const k = `r|${r}|${ps.join(',')}|s${sl}`;
              if (!roomOcc.has(k)) roomOcc.set(k, []);
              const kept = keepsRoom(card, skey, r) ? `${card.lesson_id}|${skey}` : null;
              roomOcc.get(k).push({ w: studentsOf(card), v: yv, kept });
            }
          }
        }
      }
    }
  }

  // Require an actual class-teacher assignment, including on an otherwise empty day.
  // p405: If the class teacher has fewer eligible cards than marked slots (e.g. 5 lessons
  // for 6 mornings in X A), enforce coverage on the mathematical maximum (E slots) instead
  // of making the entire CP-SAT model infeasible.
  const _ctBellPeriods = (school.bell && school.bell.periods) || [];
  const _ctBellPos = new Map(_ctBellPeriods.map((bp, i) => [bp && bp.index, i]));
  for (const cls of school.classes || []) {
    if (cls.constraints?.teacherPositionMode !== "mandatory") continue;
    const teacher = classTeacherIdOf(cls);
    const grid = parseClassTeacherGrid(cls.constraints?.classTeacherPos);
    if (!teacher || !Array.isArray(grid)) continue;
    const markedEntries = [];
    const distinctEligibleCards = new Set();
    for (const [d, p] of slots) {
      const pos = _ctBellPos.has(p) ? _ctBellPos.get(p) : (p - 1);
      if (grid[d]?.[pos] !== "1") continue;
      const eligible = [];
      cards.forEach((card, i) => {
        if (!card.classes.includes(cls.id) || !card.teachers.includes(teacher)) return;
        let cardHits = false;
        for (const [key, v] of assign[i]) {
          if (cover(card, key.split(",").map(Number)).some(([day, period]) => day === d && period === p)) {
            eligible.push(v);
            cardHits = true;
          }
        }
        if (cardHits) distinctEligibleCards.add(i);
      });
      markedEntries.push({ d, p, eligible });
    }
    const feasibleSlots = markedEntries.filter(e => e.eligible.length > 0);
    if (!markedEntries.length) continue;
    if (!feasibleSlots.length) {
      // Time off closes every marked period: the launch dialog and the result
      // name them, and one class must not stop the whole school. A class teacher
      // who teaches this class nothing is a setup mistake, so say so.
      if (cards.some(card => card.classes.includes(cls.id) && card.teachers.includes(teacher))) continue;
      const { d, p } = markedEntries[0];
      throw new Error(cls.name + " needs its class teacher on day " + (d + 1) + ", P" + p + ". Check teaching load and time off.");
    }
    const maxCoverable = Math.min(feasibleSlots.length, distinctEligibleCards.size);
    if (maxCoverable >= markedEntries.length) {
      for (const { eligible } of markedEntries) {
        m.addLinearConstraint(sum(eligible), 1, eligible.length);
      }
    } else if (maxCoverable > 0) {
      const covVars = [];
      for (const { d, p, eligible } of feasibleSlots) {
        const cov = m.newBoolVar(`ct_cov_${cls.id}_${d}_${p}`);
        // cov <= sum(eligible)  <=>  sum(eligible) - cov >= 0
        m.addLinearConstraint(LinearExpr.sum([sum(eligible), term(cov, -1)]), 0, eligible.length);
        covVars.push(cov);
      }
      m.addLinearConstraint(sum(covVars), maxCoverable, covVars.length);
    }
  }

  for (const vs of clockOcc.values()) if (vs.length > 1) atMost(m, sum(vs), 1);
  for (const [key, entries] of roomOcc) {
    const r = rIdxOf.get(key.split("|")[1]);
    const maxLessons = r == null ? 1 : jm.roomMaxLessons[r];
    const maxStudents = r == null ? 0 : jm.roomMaxStudents[r];
    addLimit(entries.map(e => ({ ...e, w: 1 })), maxLessons);
    if (maxStudents > 0 && maxLessons > 1) addLimit(entries, maxStudents);
  }

  // Daily limits count periods, and a class may have to stay in one building.
  const perDay = new Map();          // "t|id|day" / "c|id|day" -> entries
  const classBuildings = new Map();  // "class|day" -> building -> entries
  for (let ci = 0; ci < cards.length; ci++) {
    const card = cards[ci];
    for (const [skey, avar] of assign[ci]) {
      const d = skey.split(',')[0];
      const entry = { w: card.length, v: avar, kept: keepsStart(card, skey) ? `${card.lesson_id}|${skey}` : null };
      for (const key of [...card.teachers.map(t => `t|${t}|${d}`), ...card.classes.map(c => `c|${c}|${d}`)]) {
        if (!perDay.has(key)) perDay.set(key, []);
        perDay.get(key).push(entry);
      }
      if (!jm.classOneBuildingPerDay) continue;
      for (const r of card.rooms) {
        const building = rIdxOf.has(r) ? jm.classroomBuilding[rIdxOf.get(r)] : -1;
        if (building < 0) continue;
        for (const c of card.classes) {
          const key = `${c}|${d}`;
          if (!classBuildings.has(key)) classBuildings.set(key, new Map());
          if (!classBuildings.get(key).has(building)) classBuildings.get(key).set(building, []);
          classBuildings.get(key).get(building).push({ v: yroom.get(`${ci}|${skey}|${r}`), kept: keepsRoom(card, skey, r) });
        }
      }
    }
  }
  const classIdxOf = new Map((jm.classIds || []).map((id, i) => [id, i]));
  for (const [key, entries] of perDay) {
    const [kind, id] = key.split("|");
    const cap = kind === "t" ? jm.teacherMaxPerDay[tIdxOf.get(id)] : jm.classMaxPerDay[classIdxOf.get(id)];
    if (cap > 0) addLimit(entries, cap);
  }
  for (const [key, buildings] of classBuildings) {
    if (buildings.size < 2) continue;
    addLimit([...buildings].map(([building, entries]) => {
      const used = m.newBoolVar(`bld_${key}_${building}`);
      for (const { v } of entries) m.addImplication(v, used);
      return { w: 1, v: used, kept: entries.some(e => e.kept) ? String(building) : null };
    }), 1);
  }

  // Option-block hard student ban (gap #16): with option blocks configured,
  // no student may be double-booked (proper class-matched tagging, slice-aware).
  if (Array.isArray(school.optionBlocks) && school.optionBlocks.length && (school.students || []).length) {
    const srcById = new Map((school.lessons || []).map((l) => [l.id, l]));
    const perStudent = new Map();
    for (let ci = 0; ci < cards.length; ci++) {
      const card = cards[ci];
      const sis = studentIndexesForLesson(school, srcById.get(card.lesson_id));
      if (!sis.length) continue;
      for (const [skey, avar] of assign[ci]) {
        const covered = cover(card, skey.split(',').map(Number));
        for (const sl of card.slices) for (const ps of covered) for (const si of sis) {
          const k = `${si}|${ps.join(',')}|s${sl}`;
          if (!perStudent.has(k)) perStudent.set(k, []);
          perStudent.get(k).push(avar);
        }
      }
    }
    for (const vs of perStudent.values()) if (vs.length > 1) atMost(m, sum(vs), 1);
  }

  // aSc "Max cards on one period" per subject (subject.maxParallel): at most
  // N cards of that subject in any one period school-wide, e.g. how many
  // sections the Games ground holds.
  const subjCap = new Map((school.subjects || [])
    .map((sj) => [sj.id, (sj.maxParallel ?? (sj.constraints && sj.constraints.maxParallel)) | 0])
    .filter(([, cap]) => cap > 0));
  if (subjCap.size) {
    const sOcc = new Map();
    for (let ci = 0; ci < cards.length; ci++) {
      const card = cards[ci];
      if (!subjCap.has(card.subject)) continue;
      for (const [skey, avar] of assign[ci]) {
        for (const sl of card.slices) {
          for (const ps of cover(card, skey.split(',').map(Number))) {
            const k = `${card.subject}|${ps.join(',')}|s${sl}`;
            if (!sOcc.has(k)) sOcc.set(k, []);
            sOcc.get(k).push(avar);
          }
        }
      }
    }
    for (const [k, vs] of sOcc) {
      const cap = subjCap.get(k.slice(0, k.indexOf('|')));
      if (vs.length > cap) atMost(m, sum(vs), cap);
    }
  }

  for (const [k, entries] of clsAt) {
    const byDiv = new Map();
    const byGroup = new Map();
    for (const [occ, v] of entries) {
      const dk = occ?.division ?? null;
      if (!byDiv.has(dk)) byDiv.set(dk, []);
      byDiv.get(dk).push(v);
      for (const groupId of occ?.groupIds ?? [null]) {
        if (!byGroup.has(groupId)) byGroup.set(groupId, []);
        byGroup.get(groupId).push(v);
      }
    }
    for (const vs of byGroup.values()) if (vs.length > 1) atMost(m, sum(vs), 1);
    if (byDiv.size > 1 && options.divisionForm === "maxeq") {
      // Python-reference formulation (backend/solver_cpsat.py): one aux bool
      // per division key (including W), addMaxEquality, then sum(active) <= 1.
      // Stronger than the pairwise form below — it also forbids two DIFFERENT
      // division schemes from co-occurring in the same class-slot. Behind an
      // option while we re-validate it against the WASM build (the 2026-06-19
      // bisect blamed addMaxEquality+sum<=1 for "0 solutions" here).
      const divActive = [];
      for (const [dk, vs] of byDiv) {
        const da = m.newBoolVar(`divact_${String(k).replace(/[^A-Za-z0-9]/g, "_")}_${String(dk).replace(/[^A-Za-z0-9]/g, "_")}`);
        m.addMaxEquality(da, vs);
        divActive.push(da);
      }
      atMost(m, sum(divActive), 1);
    } else if (byDiv.size > 1) {
      // PAIRWISE formulation: at most one of any two entries from DIFFERENT
      // buckets (W vs each division scheme, and scheme vs scheme). Same
      // semantics as Python's addMaxEquality+sum<=1, but encoded as plain
      // 2-literal at-most-ones, which CP-SAT's presolve folds into its
      // dedicated at_most_one structures.
      //
      // History: the 2026-06-19 bisect blamed "addMaxEquality+sum<=1 finds 0
      // solutions" and this was believed to be a WASM presolve bug. The
      // 2026-07-02 re-validation (toy + 500-slot synthetic + full-school A/B
      // on the JSPI build) shows linMax is CORRECT on this build — the maxeq
      // form is just slower to search (880 vs 913 placed in the same 60s
      // budget), so pairwise stays the default. maxeq remains available via
      // options.divisionForm = "maxeq" for A/B runs.
      const buckets = [...byDiv.values()];
      for (let a = 0; a < buckets.length; a++) {
        for (let b = a + 1; b < buckets.length; b++) {
          for (const va of buckets[a]) for (const vb of buckets[b]) atMost(m, sum([va, vb]), 1);
        }
      }
    }
  }

  const ncardsCs = new Map();
  for (const card of cards) {
    for (const c of card.classes) {
      const k = `${c}|${card.subject}`;
      ncardsCs.set(k, (ncardsCs.get(k) || 0) + 1);
    }
  }
  const capCs = new Map();
  const minCs = new Map();
  for (const [k, v] of ncardsCs) {
    capCs.set(k, Math.max(1, Math.ceil(v / ndays)));
    minCs.set(k, Math.floor(v / ndays));
  }
  const csd = new Map();
  const csdPeriods = new Map();      // same keys -> entries weighted in periods
  for (let ci = 0; ci < cards.length; ci++) {
    const card = cards[ci];
    for (const sl of card.slices) {
      for (const c of card.classes) {
        for (const skey of assign[ci].keys()) {
          const d = Number(skey.split(',')[0]);
          const k = `${c}|${card.subject}|${d}|s${sl}`;
          if (!csd.has(k)) { csd.set(k, []); csdPeriods.set(k, []); }
          csd.get(k).push(assign[ci].get(skey));
          csdPeriods.get(k).push({ w: card.length, v: assign[ci].get(skey),
            kept: keepsStart(card, skey) ? `${card.lesson_id}|${skey}` : null });
        }
      }
    }
  }
  const underDailySubjectVars = [];
  const overDailySubjectVars = [];
  let spreadUpperBound = 0;
  // A subject daily cap is hard only when the school states one
  // (school-wide constraints.subjectDailyLimit or a per-pair override).
  // Unstated ⇒ the ideal spread stays a soft penalty, never an invented
  // hard cap (M4 parity with the JS CSP genesis gate).
  for (const [k, vs] of csd) {
    const c = k.split('|')[0];
    const subj = k.split('|')[1];
    const pair = school.subjectDailyLimit?.[c]?.[subj];
    const blocks = csdPeriods.get(k);
    const stated = statedSubjectDailyCap(school, c, subj, Math.max(...blocks.map(b => b.w)));
    if (stated != null) {
      addLimit(blocks, stated);
    } else if (pair !== "i" && pair !== "*" && pair !== -1) {
      const hard = capCs.get(`${c}|${subj}`);
      if (vs.length > hard) {
        const over = m.newIntVar(0, vs.length - hard, `over_${k}`);
        atMost(m, LinearExpr.sum([...vs, LinearExpr.term(over, -1)]), hard);
        overDailySubjectVars.push(over);
        spreadUpperBound += vs.length - hard;
      }
    }

    const idealMin = minCs.get(`${c}|${subj}`) || 0;
    if (idealMin > 0) {
      const under = m.newIntVar(0, idealMin, `under_${k}`);
      atLeast(m, LinearExpr.sum([...vs, under]), idealMin);
      underDailySubjectVars.push(under);
      spreadUpperBound += idealMin;
    }
  }

  const lessonCards = new Map();
  for (let ci = 0; ci < cards.length; ci++) {
    const lid = cards[ci].lesson_id;
    if (!lessonCards.has(lid)) lessonCards.set(lid, []);
    lessonCards.get(lid).push(ci);
  }
  if (symBreak) {
    const NOSLOT = slots.length + 1;
    const slotidxVar = [];
    for (let ci = 0; ci < cards.length; ci++) {
      const sv = m.newIntVar(0, NOSLOT, `si_${ci}`);
      const terms = [];
      for (const [skey, v] of assign[ci]) terms.push(LinearExpr.term(v, slotIndex.get(skey)));
      const leftExpr = terms.length
        ? LinearExpr.sum(terms).plus(LinearExpr.term(placed[ci], -NOSLOT)).plus(NOSLOT)
        : NOSLOT * (1 - 0); // unreachable: every card has >= 1 start
      m.addEquality(sv, leftExpr);
      slotidxVar.push(sv);
    }
    for (const cis of lessonCards.values()) {
      for (let i = 0; i < cis.length - 1; i++) {
        const a = cis[i], b = cis[i + 1];
        // Cards with rooms of their own are not interchangeable.
        if (cards[a].ownRooms && cards[a].rooms.join() !== cards[b].rooms.join()) continue;
        if (cards[a].explicitSpan && (cards[a].length !== cards[b].length
          || cards[a].fixed_day != null || cards[b].fixed_day != null
          || cards[a].fixed_period != null || cards[b].fixed_period != null)) continue;
        const order = lt(m, slotidxVar[a], slotidxVar[b]);
        if (cards[a].explicitSpan || jm.parallelMember[cards[a].lesson_idx]) order.onlyEnforceIf([placed[a], placed[b]]);
      }
    }
  }

  const saved = new Map();
  for (const c of school.cards || []) {
    if (c.day != null && c.period != null) {
      const baseId = String(c.lessonId).replace(/#\d+$/, "");
      if (!saved.has(baseId)) saved.set(baseId, []);
      saved.get(baseId).push(c);
      if (baseId !== c.lessonId) {
        if (!saved.has(c.lessonId)) saved.set(c.lessonId, []);
        saved.get(c.lessonId).push(c);
      }
    }
  }
  // --- Hard card-relations -------------------------------------------------
  // CP-SAT MODELS every hard n_* relation directly (n_0,n_1,n_2,n_5,n_6,n_7,
  // n_8,n_9,n_10,n_12,n_13,n_16,n_18), so it can optimise within them instead of
  // just preserving them. Matching + pairing mirror the JS solver (gatherMatched
  // / pairCrossSubject). Only relations whose encoding would exceed the
  // constraint budget fall back to LOCKING the bound cards to their warm-start
  // slot (Improve mode only). Soft types (n_3/n_4/n_11/n_14/n_15/n_17) are not
  // hard-enforced here (the JS draft biases toward them).
  const sourceLessons = new Map(school.lessons.map(lesson => [lesson.id, lesson]));
  const matchRel = (rel) => {
    if (rel.typ === 'n_5' || rel.typ === 'n_6') return school.lessons.filter(relationLessonMatcher(rel,school));
    if (rel.typ === 'n_18') return parallelMembers(rel, sourceLessons);
    const subjSet = new Set([...(rel.subjectids || []), ...(rel.subject2ids || [])]);
    const classSet = new Set(rel.classids || []);
    if (!subjSet.size && !classSet.size) return [];
    return school.lessons.filter((L) =>
      (!subjSet.size || subjSet.has(L.subjectId)) &&
      (!classSet.size || (L.classIds || []).some((c) => classSet.has(c))));
  };
  // Per-lesson occupancy: occ(lid,d,p) = assign vars of lid covering (d,p), or null.
  const lessonAt = new Map();
  for (let ci = 0; ci < cards.length; ci++) {
    const card = cards[ci];
    for (const [skey, avar] of assign[ci]) {
      const s = skey.split(',').map(Number);
      for (const ps of cover(card, s)) {
        const k = `${card.lesson_id}|${ps.join(',')}`;
        if (!lessonAt.has(k)) lessonAt.set(k, []);
        lessonAt.get(k).push(avar);
      }
    }
  }
  // Whole blocks per lesson and day, for the "next to" rules: a double's
  // neighbour is the period after its last one, not after its first.
  const blocksAt = new Map();        // "lesson|day" -> [{ first, last, v }]
  for (let ci = 0; ci < cards.length; ci++) {
    for (const [skey, v] of assign[ci]) {
      const [d, first] = skey.split(',').map(Number);
      const k = `${cards[ci].lesson_id}|${d}`;
      if (!blocksAt.has(k)) blocksAt.set(k, []);
      blocksAt.get(k).push({ first, last: first + cards[ci].length - 1, v });
    }
  }
  const startingAt = (lid, d, p) => (blocksAt.get(`${lid}|${d}`) || []).filter(b => b.first === p).map(b => b.v);
  const endingAt = (lid, d, p) => (blocksAt.get(`${lid}|${d}`) || []).filter(b => b.last === p).map(b => b.v);
  const occ = (lid, d, p) => { const v = lessonAt.get(`${lid}|${d},${p}`); return (v && v.length) ? v : null; };
  // dayBool(lid,d) = 1 iff lid has any card on day d (lazy, reified).
  const dayBoolCache = new Map();
  const dayBool = (lid, d) => {
    const k = `${lid}|${d}`;
    if (dayBoolCache.has(k)) return dayBoolCache.get(k);
    const vars = [];
    for (const p of periods) { const v = occ(lid, d, p); if (v) vars.push(...v); }
    const b = vars.length ? m.newBoolVar(`dl_${lid}_${d}`) : null;
    if (b) m.addMaxEquality(b, vars);
    dayBoolCache.set(k, b);
    return b;
  };
  const nextP = new Map(periods.map((p, i) => [p, periods[i + 1] ?? null]));
  const prevP = new Map(periods.map((p, i) => [p, periods[i - 1] ?? null]));
  const breakVals = (school.bell?.periods || []).filter((p) => p.isTeaching === false).map((p) => p.index);
  // negated occupancy term helper (for "A <= B"-shaped constraints)
  const neg = (vars) => (vars || []).map((v) => LinearExpr.term(v, -1));

  const ENCODE_TYPS = new Set(['n_0','n_1','n_2','n_5','n_6','n_7','n_8','n_9','n_10','n_12','n_13','n_16','n_18']);
  const REL_BUDGET = 60000;
  let relCons = 0;
  const relationLockedLessons = new Set();
  const lockMatched = (matched) => { if (improve) for (const L of matched) relationLockedLessons.add(L.id); };
  // Optional cards have zero timing when unplaced. Reify comparisons on BOTH
  // placed flags so a partial timetable may still keep either lesson alone.
  const cardTiming = new Map();
  const timing = ci => {
    if (!cardTiming.has(ci)) {
      const day = [], period = [], negativePeriod = [], startSlot = [];
      for (const [skey, variable] of assign[ci]) {
        const [d, p] = skey.split(',').map(Number);
        day.push(term(variable, d));
        period.push(term(variable, p));
        negativePeriod.push(term(variable, -p));
        startSlot.push(term(variable, slotIndex.get(skey) + 1));
      }
      cardTiming.set(ci, { day, period, negativePeriod, startSlot });
    }
    return cardTiming.get(ci);
  };

  function encodeParallel(relation, members) {
    const shape = validParallelShape(relation, members);
    const occurrences = members.map(lesson => lessonCards.get(lesson.id) || []);
    const slicesOverlap = (a, b) => cards[a].slices.some(slice => cards[b].slices.includes(slice));
    for (let i = 0; i < occurrences.length; i++) for (let j = i + 1; j < occurrences.length; j++) {
      const left = occurrences[i], right = occurrences[j];
      if (shape) {
        for (let k = 0; k < shape.count; k++) {
          const a = left[k], b = right[k];
          if (!slicesOverlap(a, b)) continue;
          if (relation.perClass) m.addEquality(placed[a], placed[b]);
          // Each side has at most one start. Equality of their slot indices
          // is equivalent to equality of all one-hot start variables.
          m.addEquality(sumEq(timing(a).startSlot, m), sumEq(timing(b).startSlot, m))
            .onlyEnforceIf([placed[a], placed[b]]);
          relCons++;
        }
      } else {
        // Unequal shapes: still sync occurrence k starts pairwise for
        // k < min(counts) — alignment is per occurrence, not all-or-nothing.
        const nPair = Math.min(left.length, right.length);
        for (let k = 0; k < nPair; k++) {
          const a = left[k], b = right[k];
          if (!slicesOverlap(a, b)) continue;
          m.addEquality(sumEq(timing(a).startSlot, m), sumEq(timing(b).startSlot, m))
            .onlyEnforceIf([placed[a], placed[b]]);
          relCons++;
        }
        for (const a of left) for (const b of right) {
          if (!slicesOverlap(a, b)) continue;
          for (const [slotA, x] of assign[a]) for (const [slotB, y] of assign[b]) {
            if (slotA !== slotB && slotA.split(',')[0] === slotB.split(',')[0]) {
              atMost(m, sum([x, y]), 1);
              relCons++;
            }
          }
        }
      }
    }
  }

  for (const rel of school.relations || []) {
    if (!rel || rel.disabled) continue;
    const matched = matchRel(rel);
    if (matched.length < (rel.typ === 'n_16' ? 1 : 2)) continue;
    const typ = rel.typ;
    if (!ENCODE_TYPS.has(typ)) continue;  // soft or unknown
    if (typ === 'n_18') {
      encodeParallel(rel, matched);
      continue;
    }
    const pairs = matched.length * (matched.length - 1) / 2;
    // Rough upper-bound estimate; lock instead of encoding if it would blow up.
    const est = (typ === 'n_16') ? matched.length * periods.length
      : pairs * days.length * periods.length * periods.length;
    if (typ !== 'n_9' && relCons + est > REL_BUDGET) { lockMatched(matched); continue; }   // n_9 uses two constraints per card pair
    const A = matched, n = matched.length;
    if (typ === 'n_2') {                         // no two matched at same (d,p)
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++)
        for (const d of days) for (const p of periods) {
          const x = occ(A[a].id, d, p), y = occ(A[b].id, d, p);
          if (x && y) { atMost(m, sum([...x, ...y]), 1); relCons++; }
        }
    } else if (typ === 'n_12' || typ === 'n_13') { // simultaneous: same day => same period
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++)
        for (const d of days) for (const pA of periods) {
          const x = occ(A[a].id, d, pA); if (!x) continue;
          for (const pB of periods) { if (pB === pA) continue; const y = occ(A[b].id, d, pB);
            if (y) { atMost(m, sum([...x, ...y]), 1); relCons++; } }
        }
    } else if (typ === 'n_1') {                  // cross-subject, not same day
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
        if (rel.subjectids?.length !== 1 && A[a].subjectId === A[b].subjectId) continue;
        for (const d of days) { const bA = dayBool(A[a].id, d), bB = dayBool(A[b].id, d);
          if (bA && bB) { atMost(m, LinearExpr.sum([bA, bB]), 1); relCons++; } }
      }
    } else if (typ === 'n_9') {                  // same day, leader finishes before follower starts
      const [leaders, followers] = orderedSubjects(rel);
      for (const leader of matched.filter(l => leaders.includes(l.subjectId))) {
        for (const follower of matched.filter(l => followers.includes(l.subjectId))) {
          if (leader.id === follower.id) continue;
          for (const a of lessonCards.get(leader.id) || []) for (const b of lessonCards.get(follower.id) || []) {
            const ta = timing(a), tb = timing(b);
            m.addEquality(sum(ta.day), sum(tb.day)).onlyEnforceIf([placed[a], placed[b]]);
            m.addLinearConstraint(sum([...tb.period, ...ta.negativePeriod]), cards[a].length, 1e18)
              .onlyEnforceIf([placed[a], placed[b]]);
            relCons += 2;
          }
        }
      }
    } else if (typ === 'n_8' || typ === 'n_10') { // cross-subject, must same day
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
        if (A[a].subjectId === A[b].subjectId) continue;
        for (const d1 of days) for (const d2 of days) { if (d1 === d2) continue;
          const bA = dayBool(A[a].id, d1), bB = dayBool(A[b].id, d2);
          if (bA && bB) { atMost(m, LinearExpr.sum([bA, bB]), 1); relCons++; } }
      }
    } else if (typ === 'n_5') {                  // must-follow in either order (same day, adjacent)
      const { isA, isB, hasBFilters } = followSideMatchers(rel, school);
      const sided = hasBFilters || (rel.subject2ids || []).length > 0;
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
        if (sided ? !(isA(A[a]) && isB(A[b])) && !(isA(A[b]) && isB(A[a]))
          : A[a].subjectId === A[b].subjectId) continue;
        for (const [one, other] of [[A[a].id, A[b].id], [A[b].id, A[a].id]]) for (const d of days) {
          const shapes = new Map();               // each block needs the other right beside it
          for (const { first, last, v } of blocksAt.get(`${one}|${d}`) || []) {
            const k = `${first}|${last}`;
            if (!shapes.has(k)) shapes.set(k, { first, last, vs: [] });
            shapes.get(k).vs.push(v);
          }
          for (const { first, last, vs } of shapes.values()) {
            const beside = [...endingAt(other, d, prevP.get(first)), ...startingAt(other, d, nextP.get(last))];
            atMost(m, LinearExpr.sum([...vs, ...neg(beside)]), 0); relCons++;
          }
        }
      }
    } else if (typ === 'n_6') {                  // ordered must-follow: a B starts right after each A block
      if ((rel.subjectids || []).length && ((rel.subject2ids || []).length || rel.subjectids.length > 1)) {
        const { isA, isB } = followSideMatchers(rel, school);
        const As = matched.filter(isA), Bs = matched.filter(isB);
        for (const AL of As) for (const d of days) {
          for (const last of new Set((blocksAt.get(`${AL.id}|${d}`) || []).map(b => b.last))) {
            const after = Bs.filter((BL) => BL !== AL).flatMap((BL) => startingAt(BL.id, d, nextP.get(last)));
            atMost(m, LinearExpr.sum([...endingAt(AL.id, d, last), ...neg(after)]), 0); relCons++;
          }
        }
      }
    } else if (typ === 'n_7') {                  // cross-subject: no break strictly between, same day
      if (breakVals.length) {
        for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
          if (A[a].subjectId === A[b].subjectId) continue;
          for (const d of days) for (const pA of periods) for (const pB of periods) {
            if (pA >= pB || !breakVals.some((bp) => bp > pA && bp < pB)) continue;
            const x1 = occ(A[a].id, d, pA), y1 = occ(A[b].id, d, pB);
            if (x1 && y1) { atMost(m, sum([...x1, ...y1]), 1); relCons++; }
            const x2 = occ(A[a].id, d, pB), y2 = occ(A[b].id, d, pA);
            if (x2 && y2) { atMost(m, sum([...x2, ...y2]), 1); relCons++; }
          }
        }
      }
    } else if (typ === 'n_0') {                  // cross-subject, not adjacent same day
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
        if (A[a].subjectId === A[b].subjectId) continue;
        for (const [one, other] of [[A[a].id, A[b].id], [A[b].id, A[a].id]]) {
          for (const d of days) for (const p of periods) {
            const ending = endingAt(one, d, p), starting = startingAt(other, d, nextP.get(p));
            if (ending.length && starting.length) { atMost(m, sum([...ending, ...starting]), 1); relCons++; }
          }
        }
      }
    } else if (typ === 'n_16') {                 // first or last period only
      const mset = new Set(matched.map((L) => L.id));
      for (let ci = 0; ci < cards.length; ci++) { if (!mset.has(cards[ci].lesson_id)) continue;
        const allowed = jm.lessonPositionMask[cards[ci].lesson_idx];
        for (const [skey, avar] of assign[ci]) { const p = Number(skey.split(',')[1]);
          if (!(allowed & (1 << (p - 1)))) { m.addEquality(avar, 0); relCons++; } } }
    }
  }
  console.debug('RELATIONS: encoded constraints=', relCons, 'locked lessons=', relationLockedLessons.size);

  // --- Advanced (a_*) relations + n_19 reserve (R3) --------------------------
  // Encoded: a_0, a_7, a_10, a_22, a_32/a_33 (non-strict weighted; strict bans
  // already applied in validStarts), a_36, a_71, a_72, a_81, a_84, a_85, n_19.
  // Semantics mirror advancedRelationPenaltyForRel in csp_solver.js: side
  // matchers (relationSideMatchers + legacy pair fallback), applyto buckets,
  // and time-map gating. Importance: strict caps become hard constraints;
  // strict floors (a_36/a_72) and every non-strict violation carry a weight
  // scaled by the R2 relative factors. Anything else is reported back in
  // stats.unenforcedRelations instead of being silently ignored.
  const advSoftTerms = [];
  const enforcedTyps = new Set([...ENCODE_TYPS, 'n_3', 'n_4', 'n_11', 'n_14', 'n_15', 'n_17', 'n_19', 'a_32', 'a_33', 'a_60']);
  const ADV_ENCODE_TYPS = new Set(['a_0', 'a_7', 'a_10', 'a_22', 'a_28', 'a_32', 'a_33', 'a_36', 'a_61', 'a_63', 'a_64', 'a_71', 'a_72', 'a_81', 'a_84', 'a_85', 'a_86',
    // R3b: every remaining scored a_* type
    'a_1', 'a_3', 'a_4', 'a_5', 'a_6', 'a_8', 'a_9', 'a_11', 'a_12', 'a_13', 'a_14', 'a_15', 'a_16',
    'a_17', 'a_18', 'a_19', 'a_20', 'a_21', 'a_23', 'a_24', 'a_25', 'a_26', 'a_27', 'a_29', 'a_30',
    'a_31', 'a_34', 'a_37', 'a_38', 'a_39', 'a_40', 'a_41', 'a_42', 'a_43', 'a_48', 'a_49', 'a_50',
    'a_51', 'a_54', 'a_55', 'a_56', 'a_57', 'a_58', 'a_59', 'a_67', 'a_68', 'a_69', 'a_70', 'a_73',
    'a_74', 'a_75', 'a_76', 'a_77', 'a_78', 'a_79', 'a_80', 'a_82', 'a_83']);
  const ADV_GLOBAL_DEFAULT_TYPS_R3 = new Set(['a_15', 'a_16', 'a_36', 'a_39', 'a_43', 'a_50', 'a_51', 'a_24', 'a_25', 'a_58', 'a_79']);
  const ADV_PAIR_TYPS_R3 = new Set(['a_1', 'a_11', 'a_14', 'a_21', 'a_22', 'a_30', 'a_34', 'a_40', 'a_41', 'a_42', 'a_49', 'a_76', 'a_82', 'a_83']);
  const bellObjR3 = (() => {
    let b = school.bell;
    if ((!b || !Array.isArray(b.periods)) && school.bells && school.bells.length) {
      b = typeof school.bell === 'string' ? (school.bells.find((x) => x && x.id === school.bell) || school.bells[0]) : school.bells[0];
    }
    return b;
  })();
  const bellAllR3 = (bellObjR3 && bellObjR3.periods) || [];
  const bellPosOfP = new Map(bellAllR3.map((bp, i) => [bp && bp.index, i]));
  const posOfP = (p) => (bellPosOfP.has(p) ? bellPosOfP.get(p) : p - 1);
  const ppdBellR3 = bellAllR3.length || periods.length;
  const classByIdR3 = new Map((school.classes || []).map((c) => [c.id, c]));
  const groupByIdR3 = new Map((school.groups || []).map((g) => [g.id, g]));
  const impFactorR3 = (rel) => ({ strict: 400, high: 4, normal: 1, low: 0.25, optimize: 0.05 })[rel.importance || 'normal'] ?? 1;
  const advWeight = (rel) => Math.max(1, Math.round(250 * impFactorR3(rel)));
  const boolOrCache = new Map();
  const varIdMap = new WeakMap();
  let varIdSeq = 0;
  const varId = (v) => { if (!varIdMap.has(v)) varIdMap.set(v, varIdSeq++); return varIdMap.get(v); };
  const boolOrR3 = (vars, tag) => {
    const vs = (vars || []).filter(Boolean);
    if (!vs.length) return null;
    if (vs.length === 1) return vs[0];
    // Cache key includes the actual var set: tags alone collide across days
    // (e.g. distinctBools reuses one tag per room for every day).
    const key = `${tag}|${vs.map(varId).join(',')}`;
    if (boolOrCache.has(key)) return boolOrCache.get(key);
    const b = m.newBoolVar(tag);
    m.addMaxEquality(b, vs);
    boolOrCache.set(key, b);
    return b;
  };
  // Apply-to bucket keys for one lesson (mirror of advanced_violations'
  // _bucketsForOccurrence, keys only). roomId only matters for 'classrooms'.
  function bucketKeysForLesson(rel, lesson, roomId) {
    const scope = normalizeApplyTo(rel.applyto)
      || (ADV_GLOBAL_DEFAULT_TYPS_R3.has(rel.typ) ? 'global' : rel.typ === 'a_84' ? 'teachers' : 'classes');
    const classIdsOf = lesson.classIds || [];
    const teachersOf = (lesson.teacherIds || []).filter((t) => !(rel.teacherids || []).length || rel.teacherids.includes(t));
    const subj = lesson.subjectId;
    const gradeOf = (cid) => { const c = classByIdR3.get(cid); return String((c && (c.grade ?? c._grade)) ?? ''); };
    switch (scope) {
      case 'global': return ['G'];
      case 'teachers': return teachersOf.map((t) => `t:${t}`);
      case 'subjects': return [`s:${subj}`];
      case 'subjects_classes': return classIdsOf.map((cid) => `${cid}:${subj}`);
      case 'teachers_classes': return teachersOf.flatMap((t) => classIdsOf.map((cid) => `${t}:${cid}`));
      case 'teachers_grades': {
        const seen = new Set(), out = [];
        for (const t of teachersOf) for (const cid of classIdsOf) { const k = `${t}:${gradeOf(cid)}`; if (!seen.has(k)) { seen.add(k); out.push(k); } }
        return out;
      }
      case 'grades': {
        const seen = new Set(), out = [];
        for (const cid of classIdsOf) { const g = gradeOf(cid); if (!seen.has(g)) { seen.add(g); out.push(`g:${g}`); } }
        return out;
      }
      case 'groups': {
        const out = [];
        for (const cid of classIdsOf) {
          const gids = (lesson.groupIds || []).filter((gid) => groupByIdR3.get(gid) && groupByIdR3.get(gid).classId === cid);
          if (gids.length) for (const gid of gids) out.push(`${cid}:${gid}`);
          else out.push(`${cid}:__entire__`);
        }
        return out;
      }
      case 'classrooms': return roomId ? [`r:${roomId}`] : [];
      case 'students': return (lesson.studentIds || []).map((sid) => `st:${sid}`);
      case 'section_numbers': return [`sec:${lesson.sectionNumber ?? 0}`];
      case 'subjects_section_numbers': return [`${subj}:${lesson.sectionNumber ?? 0}`];
      case 'lessons': return [lesson.id];
      default: return classIdsOf.slice();
    }
  }
  const advCards = (lesson) => lesson.relationCardIndexes || lessonCards.get(lesson.id) || [];
  function advSideLessons(rel) {
    const { isA, isB } = relationSideMatchers(school, rel);
    const hasBSpec = (rel.subject2ids || []).filter(Boolean).length
      || (rel.class2ids || []).length || (rel.teacher2ids || []).length
      || (rel.classroom2ids || []).length
      || (rel.optionsB && Object.keys(rel.optionsB).length);
    const legacySubjects = (rel.subjectids || []).filter(Boolean);
    const legacyB = (!hasBSpec && legacySubjects.length > 1) ? legacySubjects[1] : null;
    const RA = [], RB = [];
    for (const L of school.lessons || []) {
      if (L.cardPatterns?.length) {
        const indexes = lessonCards.get(L.id) || [];
        const a = [], b = [];
        for (const ci of indexes) {
          const perCard = { ...L, periodsPerCard: cards[ci].length };
          const sideA = isA(perCard);
          if (sideA) a.push(ci);
          if (hasBSpec ? isB(perCard) : legacyB ? L.subjectId === legacyB : ADV_PAIR_TYPS_R3.has(rel.typ) && sideA) b.push(ci);
        }
        if (a.length) RA.push({ ...L, relationCardIndexes: a });
        if (b.length) RB.push({ ...L, relationCardIndexes: b });
        continue;
      }
      const sideA = isA(L);
      let sideB = false;
      if (hasBSpec) sideB = isB(L);
      else if (legacyB) sideB = L.subjectId === legacyB;
      else if (ADV_PAIR_TYPS_R3.has(rel.typ)) sideB = sideA;
      if (sideA) RA.push(L);
      if (sideB) RB.push(L);
    }
    return { RA, RB };
  }
  // Banned-cell day masks for a_32/a_33 (bitstring = checked cells; list or
  // range = banned 1-based bell periods on every day), mirroring csp_solver.
  function bannedDayMasksR3(pos) {
    if (typeof pos === 'string' && /^[01]+$/.test(pos.trim()) && pos.trim().length >= ppdBellR3) {
      return compileTimeMap(pos, ndays, ppdBellR3);
    }
    const out = new Uint32Array(Math.max(1, ndays));
    const addPeriod = (n) => {
      if (Number.isFinite(n) && n >= 1 && n <= ppdBellR3) {
        const b = (1 << (n - 1)) >>> 0;
        for (let d = 0; d < ndays; d++) out[d] |= b;
      }
    };
    if (Array.isArray(pos)) pos.forEach((v) => addPeriod(parseInt(v, 10)));
    else if (typeof pos === 'string') {
      for (const tokRaw of pos.split(',')) {
        const tok = tokRaw.trim();
        if (!tok) continue;
        const range = tok.match(/^(\d+)\s*-\s*(\d+)$/);
        if (range) for (let p = parseInt(range[1], 10); p <= parseInt(range[2], 10); p++) addPeriod(p);
        else addPeriod(parseInt(tok, 10));
      }
    } else if (pos && typeof pos === 'object') {
      const from = parseInt(pos.from, 10), to = parseInt(pos.to, 10);
      if (Number.isFinite(from) && Number.isFinite(to)) for (let p = from; p <= to; p++) addPeriod(p);
    }
    return out;
  }
  // Penalise max(0, sum(bools) - cap); strict caps become hard constraints.
  let advVarSeq = 0;
  function penalizeOverR3(bools, cap, weight, strictHard, tag) {
    const bs = (bools || []).filter(Boolean);
    if (bs.length <= cap) return;
    if (strictHard) { atMost(m, sum(bs), cap); return; }
    const over = m.newIntVar(0, bs.length, `adv_${tag}_${advVarSeq++}`);
    atMost(m, LinearExpr.sum([...bs, LinearExpr.term(over, -1)]), cap);
    advSoftTerms.push([weight, over]);
  }
  function encodeAdvancedRel(rel) {
    const typ = rel.typ;
    const p1 = rel.param1 == null || rel.param1 === '' ? 0 : (parseInt(rel.param1, 10) || 0);
    const p2raw = rel.param2 == null || rel.param2 === '' ? null : parseInt(rel.param2, 10);
    const p2 = Number.isNaN(p2raw) ? null : p2raw;
    const weight = advWeight(rel);
    const strict = (rel.importance || 'normal') === 'strict';
    const tmA = compileTimeMap(rel.positions, ndays, ppdBellR3);
    const tmB = compileTimeMap(rel.positions2, ndays, ppdBellR3);
    const gateA = (d, p) => (tmA[d] & (1 << posOfP(p))) !== 0;
    const gateB = (d, p) => (tmB[d] & (1 << posOfP(p))) !== 0;
    const { RA, RB } = advSideLessons(rel);
    const sideAll = typ === 'a_22' ? null : RA;
    if (typ === 'a_32' || typ === 'a_33') {
      // Non-strict weighted form; strict p1=0 bans live in validStarts.
      const banned = bannedDayMasksR3(rel.positions);
      if (![...banned].some((x) => x)) { enforcedTyps.add(typ); return; }
      const bad = [];
      for (const L of RA) for (const ci of advCards(L)) {
        const card = cards[ci];
        for (const [skey, avar] of assign[ci]) {
          const [d, p] = skey.split(',').map(Number);
          const probe = typ === 'a_32' ? posOfP(p) : posOfP(p) + card.length - 1;
          if ((banned[d] & (1 << probe)) !== 0) bad.push(avar);
        }
      }
      if (bad.length > p1) {
        const over = m.newIntVar(0, bad.length, `adv_${typ}_over_${advVarSeq++}`);
        atMost(m, LinearExpr.sum([...bad, LinearExpr.term(over, -1)]), p1);
        advSoftTerms.push([weight, over]);
      }
      enforcedTyps.add(typ);
      return;
    }
    // Per-bucket gated period-occupancy cells for one side's lessons.
    const buildCells = (lessons, gate) => {
      const cells = new Map(); // bk -> Map(d -> Map(p -> vars[]))
      for (const L of lessons) {
        const bks = bucketKeysForLesson(rel, L, null);
        if (!bks.length) continue;
        for (const ci of advCards(L)) {
          const card = cards[ci];
          for (const [skey, avar] of assign[ci]) {
            const start = skey.split(',').map(Number);
            for (const [d, p] of cover(card, start)) {
              if (!gate(d, p)) continue;
              for (const bk of bks) {
                const key = `${bk}|${d}|${p}`;
                if (!cells.has(key)) cells.set(key, []);
                cells.get(key).push(avar);
              }
            }
          }
        }
      }
      return cells;
    };
    const cellBool = (cells, bk, d, p, tag) => boolOrR3(cells.get(`${bk}|${d}|${p}`), `advb_${tag}_${advVarSeq}`.slice(0, 60) + `_${bk}_${d}_${p}`);
    const bucketsOf = (cells) => {
      const s = new Set();
      for (const key of cells.keys()) s.add(key.split('|')[0]);
      return [...s];
    };
    const tag = `${typ}_${(rel.id || advVarSeq++)}`;
    // ── R3b shared mask helpers (per-bucket period bools over bell positions)
    const expectedBksAll = () => {
      const s = new Set();
      for (const L of RA) for (const bk of bucketKeysForLesson(rel, L, null)) s.add(bk);
      return [...s];
    };
    const pBoolsOf = (cells, bk, d, side) => {
      const mm = new Map();
      for (const p of periods) {
        const b = cellBool(cells, bk, d, p, `${tag}_${side}`);
        if (b) mm.set(posOfP(p), b);
      }
      return mm;
    };
    const dayAnyBool = (cells, bk, d, side) => {
      const vs = [];
      for (const p of periods) { const v = cells.get(`${bk}|${d}|${p}`); if (v) vs.push(...v); }
      return boolOrR3(vs, `advb_${tag}_${side}_day_${bk}_${d}`);
    };
    const cellsAllFor = () => buildCells(sideAll, gateA);
    // Internal-gap bools for one bucket-day (occupied before AND after, empty here).
    const internalGapBools = (pbools) => {
      const out = [];
      const poss = [...pbools.keys()].sort((a, b) => a - b);
      for (let pos = 0; pos < ppdBellR3; pos++) {
        if (pbools.has(pos)) continue;
        const before = poss.filter((q) => q < pos), after = poss.filter((q) => q > pos);
        if (!before.length || !after.length) continue;
        const gb = m.newBoolVar(`adv_${tag}_igap_${advVarSeq++}`);
        const bB = boolOrR3(before.map((q) => pbools.get(q)), `advb_${tag}_igb_${advVarSeq}`);
        const aB = boolOrR3(after.map((q) => pbools.get(q)), `advb_${tag}_iga_${advVarSeq}`);
        atLeast(m, gb, LinearExpr.sum([bB, aB]).minus(1));
        out.push(gb);
      }
      return out;
    };
    // All-occupied window bool over consecutive integer positions (nulls break it).
    const windowAllBool = (boolsArr, tag2) => {
      if (!boolsArr.length || boolsArr.some((b) => !b)) return null;
      const wb = m.newBoolVar(`adv_${tag}_${tag2}_${advVarSeq++}`);
      atLeast(m, wb, LinearExpr.sum(boolsArr).minus(boolsArr.length - 1));
      return wb;
    };
    const notBool = (b, tag2) => {
      if (!b) return null;
      const nb = m.newBoolVar(`adv_${tag}_${tag2}_${advVarSeq++}`);
      m.addEquality(sum([nb, b]), 1);
      return nb;
    };
    // Penalise (or hard-forbid) a weighted var per violation bool.
    const penalizeEach = (bools) => {
      for (const b of bools) { if (b) advSoftTerms.push([weight, b]); }
    };
    if (typ === 'a_0' || typ === 'a_7' || typ === 'a_10') {
      const cells = buildCells(sideAll, gateA);
      const bks = bucketsOf(cells);
      if (typ === 'a_10') {
        for (const bk of bks) for (const d of days) {
          const bs = [];
          for (const p of periods) { const b = cellBool(cells, bk, d, p, tag); if (b) bs.push(b); }
          penalizeOverR3(bs, p1, weight, strict, `${tag}_a10`);
        }
      } else if (typ === 'a_0') {
        for (const bk of bks) {
          const bs = [];
          for (const d of days) {
            const vs = [];
            for (const p of periods) { const v = cells.get(`${bk}|${d}|${p}`); if (v) vs.push(...v); }
            const b = boolOrR3(vs, `advb_${tag}_${bk}_${d}`);
            if (b) bs.push(b);
          }
          penalizeOverR3(bs, p1, weight, strict, `${tag}_a0`);
        }
      } else { // a_7: per (bucket, period) distinct days
        for (const bk of bks) for (const p of periods) {
          const bs = [];
          for (const d of days) { const b = cellBool(cells, bk, d, p, tag); if (b) bs.push(b); }
          penalizeOverR3(bs, p1, weight, strict, `${tag}_a7`);
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_22') {
      const cellsA = buildCells(RA, gateA);
      const cellsB = buildCells(RB, gateB);
      const bks = [...new Set([...bucketsOf(cellsA), ...bucketsOf(cellsB)])];
      for (const bk of bks) for (const d of days) {
        for (const pA of periods) {
          const bA = cellBool(cellsA, bk, d, pA, `${tag}_A`);
          if (!bA) continue;
          for (const pB of periods) {
            const diff = posOfP(pB) - posOfP(pA);
            if (diff < 1 || diff > p1 + 1) continue;
            const bB = cellBool(cellsB, bk, d, pB, `${tag}_B`);
            if (!bB) continue;
            if (strict) { atMost(m, sum([bA, bB]), 1); }
            else {
              const pb = m.newBoolVar(`adv_${tag}_pair_${advVarSeq++}`);
              atLeast(m, pb, LinearExpr.sum([bA, bB]).minus(1));
              advSoftTerms.push([weight, pb]);
            }
          }
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_36') {
      const cells = buildCells(sideAll, gateA);
      const expected = new Set();
      for (const L of RA) for (const bk of bucketKeysForLesson(rel, L, null)) expected.add(bk);
      for (const bk of expected) {
        let maxSlot = 0;
        const slotSums = [];
        for (const d of days) for (const p of periods) {
          const vs = cells.get(`${bk}|${d}|${p}`) || [];
          if (vs.length > maxSlot) maxSlot = vs.length;
          slotSums.push(sum(vs));
        }
        const top = m.newIntVar(0, Math.max(p1, maxSlot, 1), `adv_${tag}_top_${bk}`);
        for (const ss of slotSums) atLeast(m, top, ss);
        const deficit = m.newIntVar(0, p1, `adv_${tag}_def_${bk}`);
        atLeast(m, LinearExpr.sum([deficit, top]), p1);
        advSoftTerms.push([weight * 3, deficit]);
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_84') {
      const cells = buildCells(sideAll, gateA);
      const bks = bucketsOf(cells);
      const win = Math.max(1, p1 + 1);
      for (const bk of bks) for (const d of days) {
        const pbools = new Map();
        for (const p of periods) { const b = cellBool(cells, bk, d, p, tag); if (b) pbools.set(p, b); }
        if (!pbools.size) continue;
        let dayEnough = null;
        if (p2 != null && p2 > 1) {
          dayEnough = m.newBoolVar(`adv_${tag}_enough_${bk}_${d}`);
          const cnt = sum([...pbools.values()]);
          atLeast(m, cnt.minus(term(dayEnough, p2)), 0);                    // enough=1 => cnt>=p2
          atMost(m, cnt.minus(term(dayEnough, periods.length)), p2 - 1);   // enough=0 => cnt<=p2-1
        }
        for (let wi = 0; wi + win <= ppdBellR3; wi++) {
          const wvars = [];
          let ok = true;
          for (let k = 0; k < win; k++) {
            const p = bellAllR3[wi + k] && bellAllR3[wi + k].index;
            const b = pbools.get(p);
            if (!b) { ok = false; break; }
            wvars.push(b);
          }
          if (!ok || wvars.length < win) continue;
          if (strict) {
            // sum(window) <= p1 + win*(1-dayEnough)  (dayEnough=1 when p2 unset)
            if (dayEnough) atMost(m, LinearExpr.sum([...wvars, term(dayEnough, win)]), p1 + win);
            else atMost(m, sum(wvars), p1);
          } else {
            const wb = m.newBoolVar(`adv_${tag}_win_${bk}_${d}_${wi}`);
            atLeast(m, wb, LinearExpr.sum(wvars).minus(win - 1));
            if (dayEnough) atMost(m, LinearExpr.sum([wb, ...neg([dayEnough])]), 0);
            advSoftTerms.push([weight, wb]);
          }
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_81' || typ === 'a_85') {
      if (typ === 'a_85' && !(jm.classroomBuilding && jm.buildingCount > 1)) { enforcedTyps.add(typ); return; }
      // value cells: bk|d|p|value -> yroom vars (gated covered cells)
      const vcells = new Map();
      for (const L of RA) {
        for (const ci of advCards(L)) {
          const card = cards[ci];
          for (const [skey, yv0] of assign[ci]) {
            const start = skey.split(',').map(Number);
            for (const r of card.rooms) {
              const yv = yroom.get(`${ci}|${skey}|${r}`);
              if (!yv) continue;
              const rIdx = rIdxOf.get(r);
              const value = typ === 'a_81' ? r : (rIdx != null ? jm.classroomBuilding[rIdx] : -1);
              if (value == null || value < 0) continue;
              for (const [d, p] of cover(card, start)) {
                if (!gateA(d, p)) continue;
                for (const bk of bucketKeysForLesson(rel, L, r)) {
                  const key = `${bk}|${d}|${p}|${value}`;
                  if (!vcells.has(key)) vcells.set(key, []);
                  vcells.get(key).push(yv);
                }
              }
            }
          }
        }
      }
      const bks = new Set();
      for (const key of vcells.keys()) bks.add(key.split('|')[0]);
      for (const bk of bks) for (const d of days) {
        const changes = [];
        for (let wi = 0; wi + 1 < ppdBellR3; wi++) {
          const pA = bellAllR3[wi] && bellAllR3[wi].index;
          const pB = bellAllR3[wi + 1] && bellAllR3[wi + 1].index;
          if (pA == null || pB == null || !pidx.has(pA) || !pidx.has(pB)) continue;
          const valsA = new Map(), valsB = new Map();
          for (const key of vcells.keys()) {
            const parts = key.split('|');
            if (parts[0] !== bk || Number(parts[1]) !== d) continue;
            if (Number(parts[2]) === pA) valsA.set(parts[3], vcells.get(key));
            if (Number(parts[2]) === pB) valsB.set(parts[3], vcells.get(key));
          }
          if (!valsA.size || !valsB.size) continue;
          const ch = m.newBoolVar(`adv_${tag}_ch_${bk}_${d}_${wi}`);
          for (const [v, vsA] of valsA) {
            const bA = boolOrR3(vsA, `advv_${tag}_${bk}_${d}_${pA}_${v}`);
            const notB = [];
            for (const [v2, vsB] of valsB) if (String(v2) !== String(v)) { const bb = boolOrR3(vsB, `advv_${tag}_${bk}_${d}_${pB}_${v2}`); if (bb) notB.push(bb); }
            if (bA && notB.length) atLeast(m, ch, LinearExpr.sum([bA, ...notB]).minus(1));
          }
          changes.push(ch);
        }
        penalizeOverR3(changes, p1, weight, strict, `${tag}_chg`);
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_28') {
      // Weekly internal gaps per bucket (Israel variant of a_5): a gated
      // period with something before and after it in the day but nothing
      // occupied is one gap period.
      const cells = buildCells(sideAll, gateA);
      const bks = bucketsOf(cells);
      for (const bk of bks) {
        const gapBools = [];
        for (const d of days) {
          const pbools = new Map();
          for (const p of periods) { const b = cellBool(cells, bk, d, p, tag); if (b) pbools.set(p, b); }
          for (const p of periods) {
            const beforeVars = [], afterVars = [];
            for (const cp of periods) {
              if (cp === p) continue;
              const v = cells.get(`${bk}|${d}|${cp}`);
              if (!v) continue;
              (cp < p ? beforeVars : afterVars).push(...v);
            }
            if (!beforeVars.length || !afterVars.length) continue;
            const occB = pbools.get(p);
            const gb = m.newBoolVar(`adv_${tag}_gap_${bk}_${d}_${p}`);
            const bB = boolOrR3(beforeVars, `advb_${tag}_bef_${bk}_${d}_${p}`);
            const aB = boolOrR3(afterVars, `advb_${tag}_aft_${bk}_${d}_${p}`);
            atLeast(m, gb, LinearExpr.sum([bB, aB, ...(occB ? neg([occB]) : [])]).minus(occB ? 1 : 1));
            gapBools.push(gb);
          }
        }
        penalizeOverR3(gapBools, p1, weight, strict, `${tag}_gaps`);
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_61') {
      const bySubject = new Map(); // subj -> Map(classId -> vars[])
      for (const L of RA) {
        for (const ci of advCards(L)) {
          const card = cards[ci];
          for (const [skey, avar] of assign[ci]) {
            const start = skey.split(',').map(Number);
            let gated = false;
            for (const [d, p] of cover(card, start)) if (gateA(d, p)) { gated = true; break; }
            if (!gated) continue;
            let perClass = bySubject.get(L.subjectId);
            if (!perClass) bySubject.set(L.subjectId, perClass = new Map());
            for (const cid of card.classes) {
              if (!perClass.has(cid)) perClass.set(cid, []);
              perClass.get(cid).push(avar);
            }
          }
        }
      }
      for (const [subj, perClass] of bySubject) {
        const bs = [];
        for (const [cid, vs] of perClass) {
          const b = boolOrR3(vs, `advb_${tag}_${subj}_${cid}`);
          if (b) bs.push(b);
        }
        penalizeOverR3(bs, p1, weight, strict, `${tag}_sec`);
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_86') {
      // Min free days per all weeks: any two used days closer than p1+1
      // on the unrolled (week, day) timeline are a violation pair.
      const wk86 = jm.weekCount || 1;
      const usedByBucket = new Map(); // bk -> Map(t -> vars[])
      for (const L of RA) {
        const bks = bucketKeysForLesson(rel, L, null);
        if (!bks.length) continue;
        for (const ci of advCards(L)) {
          const card = cards[ci];
          const weekBits = card.weeks || '1';
          for (const [skey, avar] of assign[ci]) {
            const start = skey.split(',').map(Number);
            for (const [d, p] of cover(card, start)) {
              if (!gateA(d, p)) continue;
              for (let w = 0; w < wk86; w++) {
                if (weekBits[w] !== '1') continue;
                const t = w * ndays + d;
                for (const bk of bks) {
                  if (!usedByBucket.has(bk)) usedByBucket.set(bk, new Map());
                  const mm = usedByBucket.get(bk);
                  if (!mm.has(t)) mm.set(t, []);
                  mm.get(t).push(avar);
                }
              }
            }
          }
        }
      }
      for (const [bk, mm] of usedByBucket) {
        const tbools = new Map();
        for (const [t, vs] of mm) { const b = boolOrR3(vs, `advb_${tag}_${bk}_${t}`); if (b) tbools.set(t, b); }
        for (const [t, b1] of tbools) {
          for (let delta = 1; delta <= p1; delta++) {
            const b2 = tbools.get(t + delta);
            if (!b2) continue;
            if (strict) atMost(m, sum([b1, b2]), 1);
            else {
              const pb = m.newBoolVar(`adv_${tag}_pair_${bk}_${t}_${delta}`);
              atLeast(m, pb, LinearExpr.sum([b1, b2]).minus(1));
              advSoftTerms.push([weight, pb]);
            }
          }
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    if (typ === 'a_63' || typ === 'a_64') {
      // Curriculum pacing locks: cumulative placed periods per
      // (subject, class) may diverge by at most param1 at each checkpoint
      // (week ends for a_63, every day end for a_64). Strict uses pairwise
      // hard bounds; weighted uses one excess var per checkpoint.
      const wkP = jm.weekCount || 1;
      const classesBySubject = new Map(); // subj -> Set(classId)
      for (const L of RA) {
        let set = classesBySubject.get(L.subjectId);
        if (!set) classesBySubject.set(L.subjectId, set = new Set());
        for (const cid of (L.classIds || [])) set.add(cid);
      }
      const checkpoints = typ === 'a_64'
        ? Array.from({ length: wkP * ndays }, (_, t) => t)
        : Array.from({ length: wkP }, (_, w) => (w + 1) * ndays - 1);
      let work = 0;
      for (const set of classesBySubject.values()) work += set.size * checkpoints.length;
      if (work > 20000) return; // stays unenforced (reported), by design
      // contributions: subj -> class -> Map(t -> vars[]) (one entry per week-bit occurrence)
      const contrib = new Map();
      for (const L of RA) {
        for (const ci of advCards(L)) {
          const card = cards[ci];
          const weekBits = card.weeks || '1';
          for (const [skey, avar] of assign[ci]) {
            const start = skey.split(',').map(Number);
            for (const [d, p] of cover(card, start)) {
              if (!gateA(d, p)) continue;
              for (let w = 0; w < wkP; w++) {
                if (weekBits[w] !== '1') continue;
                const t = w * ndays + d;
                for (const cid of card.classes) {
                  const key = `${L.subjectId}|${cid}`;
                  if (!contrib.has(key)) contrib.set(key, new Map());
                  const mm = contrib.get(key);
                  if (!mm.has(t)) mm.set(t, []);
                  mm.get(t).push(avar);
                }
              }
            }
          }
        }
      }
      for (const [subj, classSet] of classesBySubject) {
        const classList = [...classSet];
        if (classList.length < 2) continue;
        // cumulative count expressions per class per checkpoint (prefix sums)
        const cumVars = classList.map((cid) => {
          const mm = contrib.get(`${subj}|${cid}`) || new Map();
          const byT = checkpoints.map((cp) => {
            const vs = [];
            for (const [t, vars] of mm) if (t <= cp) vs.push(...vars);
            return vs;
          });
          return byT;
        });
        for (let cpi = 0; cpi < checkpoints.length; cpi++) {
          const counts = cumVars.map((byT) => sum(byT[cpi]));
          if (strict) {
            const negCounts = cumVars.map((byT) => byT[cpi].map((v) => term(v, -1)));
            for (let a = 0; a < counts.length; a++) for (let b = a + 1; b < counts.length; b++) {
              atMost(m, LinearExpr.sum([...cumVars[a][cpi], ...negCounts[b]]), p1);
              atMost(m, LinearExpr.sum([...cumVars[b][cpi], ...negCounts[a]]), p1);
            }
          } else {
            const maxV = m.newIntVar(0, 10000, `adv_${tag}_max_${subj}_${cpi}`);
            const minV = m.newIntVar(0, 10000, `adv_${tag}_min_${subj}_${cpi}`);
            // Linear constraint bounds must be integers, even when a
            // checkpoint has no candidates and sum() returns numeric zero.
            for (const e of counts) {
              atLeast(m, maxV.minus(e), 0);
              atMost(m, minV.minus(e), 0);
            }
            const excess = m.newIntVar(0, 10000, `adv_${tag}_exc_${subj}_${cpi}`);
            atLeast(m, LinearExpr.sum([excess, minV, term(maxV, -1)]), -p1);
            advSoftTerms.push([weight, excess]);
          }
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    // ── R3b frequency / gaps / span family (single-side mask counting) ──────
    if (['a_3', 'a_4', 'a_5', 'a_6', 'a_9', 'a_12', 'a_13', 'a_17', 'a_18', 'a_19',
         'a_26', 'a_27', 'a_29', 'a_31', 'a_37', 'a_38', 'a_67', 'a_68', 'a_69', 'a_70', 'a_75'].includes(typ)) {
      const cells = buildCells(sideAll, gateA);
      const bks = typ === 'a_29' ? expectedBksAll() : [...new Set([...bucketsOf(cells), ...expectedBksAll()])];
      const deficitOn = (exprVars, cap, tag2, gateAny) => {
        // deficit >= cap - sum(exprVars) [- ppd*(1-gateAny)]
        const deficit = m.newIntVar(0, Math.max(1, cap), `adv_${tag}_${tag2}_${advVarSeq++}`);
        const terms = [term(deficit, 1), ...exprVars.map((v) => (typeof v === 'number' ? term(v, 1) : v))];
        if (gateAny) terms.push(term(gateAny, -ppdBellR3));
        atLeast(m, LinearExpr.sum(terms), cap - (gateAny ? ppdBellR3 : 0));
        advSoftTerms.push([weight, deficit]);
      };
      for (const bk of bks) {
        const dayMaps = days.map((d) => pBoolsOf(cells, bk, d, 'S'));
        const counts = dayMaps.map((mm) => [...mm.values()]);
        const totalVars = counts.flat();
        if (typ === 'a_3' || typ === 'a_29') {
          for (let di = 0; di < days.length; di++) {
            const anyB = counts[di].length ? boolOrR3(counts[di], `advb_${tag}_any_${bk}_${di}`) : null;
            if (typ === 'a_3' && !anyB) continue;
            deficitOn(counts[di], p1, `d${bk}_${di}`, typ === 'a_3' ? anyB : null);
          }
        } else if (typ === 'a_9') {
          const dbs = days.map((d, di) => counts[di].length ? boolOrR3(counts[di], `advb_${tag}_day_${bk}_${di}`) : null).filter(Boolean);
          deficitOn(dbs, p1, `days_${bk}`, null);
        } else if (typ === 'a_12' || typ === 'a_38' || typ === 'a_31') {
          if (typ === 'a_31') penalizeOverR3(totalVars, p1, weight, strict, `${tag}_tot`);
          else deficitOn(totalVars, p1, `tot_${bk}`, null);
        } else if (typ === 'a_13') {
          penalizeOverR3(totalVars, p1, weight, strict, `${tag}_tot`);
        } else if (typ === 'a_17') {
          const perPos = new Map();
          for (const mm of dayMaps) for (const [pos, b] of mm) {
            if (!perPos.has(pos)) perPos.set(pos, []);
            perPos.get(pos).push(b);
          }
          const bs = [...perPos.entries()].map(([pos, vs]) => boolOrR3(vs, `advb_${tag}_pos_${bk}_${pos}`)).filter(Boolean);
          penalizeOverR3(bs, p1, weight, strict, `${tag}_pos`);
        } else if (typ === 'a_4') {
          for (let di = 0; di < days.length; di++) penalizeOverR3(internalGapBools(dayMaps[di]), p1, weight, strict, `${tag}_g4`);
        } else if (typ === 'a_5') {
          const allGaps = dayMaps.flatMap((mm) => internalGapBools(mm));
          penalizeOverR3(allGaps, p1, weight, strict, `${tag}_g5`);
        } else if (typ === 'a_26' || typ === 'a_27') {
          for (let di = 0; di < days.length; di++) {
            const mm = dayMaps[di];
            const poss = [...mm.keys()].sort((a, b) => a - b);
            for (let i = 1; i < poss.length; i++) {
              const len = poss[i] - poss[i - 1] - 1;
              if (len <= 0) continue;
              const gb = m.newBoolVar(`adv_${tag}_grun_${bk}_${di}_${poss[i]}`);
              atLeast(m, gb, LinearExpr.sum([mm.get(poss[i - 1]), mm.get(poss[i])]).minus(1));
              // penalised by run-length weight below via a scaled term
              advSoftTerms.push([weight * (typ === 'a_26' ? Math.max(0, p1 - len) : Math.max(0, len - p1)), gb]);
            }
          }
        } else if (typ === 'a_6' || typ === 'a_37') {
          for (let di = 0; di < days.length; di++) {
            const mm = dayMaps[di];
            const R = m.newIntVar(0, ppdBellR3, `adv_${tag}_run_${bk}_${di}`);
            for (let s = 0; s < ppdBellR3; s++) {
              const win = [];
              for (let e = s; e < ppdBellR3; e++) {
                const b = mm.get(e);
                if (!b) break;
                win.push(b);
                atLeast(m, R, sum(win));
              }
            }
            const over = m.newIntVar(0, ppdBellR3, `adv_${tag}_runover_${bk}_${di}`);
            atLeast(m, LinearExpr.sum([term(over, 1), term(R, -1)]), -p1);
            if (strict) m.addEquality(over, 0);
            else advSoftTerms.push([weight, over]);
          }
        } else if (typ === 'a_18' || typ === 'a_19') {
          for (let di = 0; di < days.length; di++) {
            const mm = dayMaps[di];
            if (!mm.size) continue;
            const poss = [...mm.keys()].sort((a, b) => a - b);
            const firstV = m.newIntVar(0, ppdBellR3, `adv_${tag}_first_${bk}_${di}`);
            const lastV = m.newIntVar(0, ppdBellR3, `adv_${tag}_last_${bk}_${di}`);
            // span = lastPos - firstPos + 1 over occupied extremes (exact
            // first/last-occupied reification below).
            const fbTerms = [], lbTerms = [];
            for (const pos of poss) {
              const prevs = poss.filter((q) => q < pos).map((q) => mm.get(q));
              const nexts = poss.filter((q) => q > pos).map((q) => mm.get(q));
              const fb = m.newBoolVar(`adv_${tag}_fb_${bk}_${di}_${pos}`);
              const lb = m.newBoolVar(`adv_${tag}_lb_${bk}_${di}_${pos}`);
              const prevAny = prevs.length ? boolOrR3(prevs, `advb_${tag}_prev_${bk}_${di}_${pos}`) : null;
              const nextAny = nexts.length ? boolOrR3(nexts, `advb_${tag}_next_${bk}_${di}_${pos}`) : null;
              atLeast(m, fb, LinearExpr.sum([mm.get(pos), ...(prevAny ? neg([prevAny]) : [])]).minus(0));
              atMost(m, LinearExpr.sum([fb, ...(prevAny ? [prevAny] : [])]), 1);
              atMost(m, LinearExpr.sum([fb, ...neg([mm.get(pos)])]), 0);
              atLeast(m, lb, LinearExpr.sum([mm.get(pos), ...(nextAny ? neg([nextAny]) : [])]).minus(0));
              atMost(m, LinearExpr.sum([lb, ...(nextAny ? [nextAny] : [])]), 1);
              atMost(m, LinearExpr.sum([lb, ...neg([mm.get(pos)])]), 0);
              fbTerms.push(term(fb, pos)); lbTerms.push(term(lb, pos));
            }
            m.addEquality(firstV, LinearExpr.sum(fbTerms.length ? fbTerms : [term(firstV, 0)]));
            m.addEquality(lastV, LinearExpr.sum(lbTerms.length ? lbTerms : [term(lastV, 0)]));
            const anyB = boolOrR3(poss.map((q) => mm.get(q)), `advb_${tag}_spanany_${bk}_${di}`);
            if (typ === 'a_19') {
              const over = m.newIntVar(0, ppdBellR3, `adv_${tag}_spanover_${bk}_${di}`);
              atLeast(m, LinearExpr.sum([term(over, 1), firstV, term(lastV, -1), term(anyB, -ppdBellR3)]), 1 - p1 - ppdBellR3);
              if (strict) m.addEquality(over, 0);
              else advSoftTerms.push([weight, over]);
            } else {
              const deficit = m.newIntVar(0, Math.max(1, p1), `adv_${tag}_spandef_${bk}_${di}`);
              atLeast(m, LinearExpr.sum([term(deficit, 1), lastV, term(firstV, -1), term(anyB, -ppdBellR3)]), p1 - 1 - ppdBellR3);
              advSoftTerms.push([weight, deficit]);
            }
          }
        } else if (typ === 'a_75') {
          for (let di = 0; di < days.length; di++) {
            const mm = dayMaps[di];
            const poss = [...mm.keys()].sort((a, b) => a - b);
            for (let i = 0; i < poss.length; i++) for (let j = i + 1; j < poss.length; j++) {
              if (poss[j] - poss[i] >= p1) break;
              const between = poss.slice(i + 1, j).map((q) => mm.get(q));
              const vb = m.newBoolVar(`adv_${tag}_near_${bk}_${di}_${poss[i]}_${poss[j]}`);
              atLeast(m, vb, LinearExpr.sum([mm.get(poss[i]), mm.get(poss[j]), ...neg(between)]).minus(1));
              if (strict) m.addEquality(vb, 0);
              else advSoftTerms.push([weight, vb]);
            }
          }
        } else if (typ === 'a_67' || typ === 'a_68' || typ === 'a_69' || typ === 'a_70') {
          const byDay = typ === 'a_69' || typ === 'a_70';
          const countLead = typ === 'a_69' || typ === 'a_67';
          const gapVarsByBucket = [];
          for (let di = 0; di < days.length; di++) {
            const mm = dayMaps[di];
            if (!mm.size) continue;
            const poss = [...mm.keys()].sort((a, b) => a - b);
            const edgeBools = [];
            if (countLead) {
              for (let pos = 0; pos < poss[0]; pos++) {
                const eb = m.newBoolVar(`adv_${tag}_lead_${bk}_${di}_${pos}`);
                const afterAny = boolOrR3(poss.map((q) => mm.get(q)), `advb_${tag}_la_${bk}_${di}`);
                atLeast(m, eb, afterAny);
                edgeBools.push(eb);
              }
            } else {
              for (let pos = poss[poss.length - 1] + 1; pos < ppdBellR3; pos++) {
                const eb = m.newBoolVar(`adv_${tag}_trail_${bk}_${di}_${pos}`);
                const beforeAny = boolOrR3(poss.map((q) => mm.get(q)), `advb_${tag}_ta_${bk}_${di}`);
                atLeast(m, eb, beforeAny);
                edgeBools.push(eb);
              }
            }
            if (byDay) penalizeOverR3(edgeBools, p1, weight, strict, `${tag}_edge`);
            else gapVarsByBucket.push(...edgeBools);
          }
          if (!byDay) penalizeOverR3(gapVarsByBucket, p1, weight, strict, `${tag}_edge`);
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    // ── R3b pair family (A/B same-day and ordering) ─────────────────────────
    if (['a_1', 'a_11', 'a_14', 'a_21', 'a_30', 'a_34', 'a_40', 'a_41', 'a_42', 'a_49', 'a_76', 'a_82', 'a_83'].includes(typ)) {
      const cellsA = buildCells(RA, gateA);
      const cellsB = buildCells(RB, gateB);
      const bks = [...new Set([...bucketsOf(cellsA), ...bucketsOf(cellsB), ...expectedBksAll()])];
      const pairProhibit = (x, y, tag2) => {
        if (strict) { atMost(m, sum([x, y]), 1); return; }
        const pb = m.newBoolVar(`adv_${tag}_${tag2}_${advVarSeq++}`);
        atLeast(m, pb, LinearExpr.sum([x, y]).minus(1));
        advSoftTerms.push([weight, pb]);
      };
      for (const bk of bks) {
        const diffDaysBk = [];
        const dayA = days.map((d) => dayAnyBool(cellsA, bk, d, 'A'));
        const dayB = days.map((d) => dayAnyBool(cellsB, bk, d, 'B'));
        if (typ === 'a_1') {
          const both = [];
          for (let di = 0; di < days.length; di++) {
            if (!dayA[di] || !dayB[di]) continue;
            const bb = m.newBoolVar(`adv_${tag}_both_${bk}_${di}`);
            atLeast(m, bb, LinearExpr.sum([dayA[di], dayB[di]]).minus(1));
            both.push(bb);
          }
          penalizeOverR3(both, p1, weight, strict, `${tag}_both`);
        } else if (typ === 'a_11') {
          for (let di = 0; di + 1 < days.length; di++) {
            if (dayA[di] && dayB[di + 1]) pairProhibit(dayA[di], dayB[di + 1], `nxt_${bk}_${di}`);
          }
        } else if (typ === 'a_42') {
          const viol = m.newBoolVar(`adv_${tag}_viol_${bk}`);
          for (let d1 = 0; d1 < days.length; d1++) for (let d2 = d1 + 1; d2 < days.length; d2++) {
            if (dayB[d1] && dayA[d2]) atLeast(m, viol, LinearExpr.sum([dayB[d1], dayA[d2]]).minus(1));
          }
          if (strict) m.addEquality(viol, 0); else advSoftTerms.push([weight, viol]);
        } else if (typ === 'a_41') {
          // slots in week order (day, bellPos)
          const viol = m.newBoolVar(`adv_${tag}_viol_${bk}`);
          const slotB = [];
          for (let di = 0; di < days.length; di++) {
            const mmB = pBoolsOf(cellsB, bk, days[di], 'B');
            const mmA = pBoolsOf(cellsA, bk, days[di], 'A');
            for (const pos of [...mmA.keys()].sort((a, b) => a - b)) {
              const beforeB = boolOrR3(slotB, `advb_${tag}_pb_${bk}_${di}_${pos}`);
              if (mmA.get(pos) && beforeB) atLeast(m, viol, LinearExpr.sum([mmA.get(pos), beforeB]).minus(1));
              void pos;
            }
            for (const b of mmB.values()) slotB.push(b);
            // also A after B within same day: handled by next-day prefix; same-day pairs:
            const possB = [...mmB.keys()].sort((a, b) => a - b);
            for (const pos of [...mmA.keys()].sort((a, b) => a - b)) {
              const beforeSame = possB.filter((q) => q < pos).map((q) => mmB.get(q));
              const bb = beforeSame.length ? boolOrR3(beforeSame, `advb_${tag}_ps_${bk}_${di}_${pos}`) : null;
              if (bb && mmA.get(pos)) atLeast(m, viol, LinearExpr.sum([mmA.get(pos), bb]).minus(1));
            }
          }
          if (strict) m.addEquality(viol, 0); else advSoftTerms.push([weight, viol]);
        }
        // per-day pair types
        for (let di = 0; di < days.length; di++) {
          const d = days[di];
          const mmA = pBoolsOf(cellsA, bk, d, 'A');
          const mmB = pBoolsOf(cellsB, bk, d, 'B');
          const poss = [...new Set([...mmA.keys(), ...mmB.keys()])].sort((a, b) => a - b);
          if (typ === 'a_14') {
            const diff = m.newBoolVar(`adv_${tag}_diff_${bk}_${di}`);
            for (const pos of poss) {
              const ba = mmA.get(pos), bb2 = mmB.get(pos);
              if (ba && bb2) {
                atLeast(m, diff, LinearExpr.sum([ba, term(bb2, -1)]));
                atLeast(m, diff, LinearExpr.sum([bb2, term(ba, -1)]));
              } else if (ba) atLeast(m, diff, ba);
              else if (bb2) atLeast(m, diff, bb2);
            }
            diffDaysBk.push(diff);
          } else if (typ === 'a_21') {
            for (const pos of poss) {
              const ba = mmA.get(pos), bb2 = mmB.get(pos);
              if (ba && bb2) pairProhibit(ba, bb2, `same_${bk}_${di}_${pos}`);
            }
          } else if (typ === 'a_30') {
            for (const pos of poss) {
              const ba = mmA.get(pos);
              if (!ba) continue;
              const laterB = poss.filter((q) => q > pos && mmB.get(q)).map((q) => mmB.get(q));
              if (strict) atMost(m, LinearExpr.sum([ba, ...neg(laterB)]), 0);
              else {
                const vb = m.newBoolVar(`adv_${tag}_nob_${bk}_${di}_${pos}`);
                atLeast(m, vb, LinearExpr.sum([ba, ...neg(laterB)]).minus(0));
                advSoftTerms.push([weight, vb]);
              }
            }
          } else if (typ === 'a_34' || typ === 'a_40') {
            const viol = m.newBoolVar(`adv_${tag}_viol_${bk}_${di}`);
            for (let i = 0; i < poss.length; i++) for (let j = i + 1; j < poss.length; j++) {
              const p = poss[i], q = poss[j];
              if (typ === 'a_40') {
                if (mmB.get(p) && mmA.get(q)) atLeast(m, viol, LinearExpr.sum([mmB.get(p), mmA.get(q)]).minus(1));
              } else {
                const terms4 = [mmA.get(p), mmB.get(q), mmB.get(p), mmA.get(q)].filter(Boolean);
                if (terms4.length === 4) atLeast(m, viol, LinearExpr.sum(terms4).minus(3));
              }
            }
            if (strict) m.addEquality(viol, 0); else advSoftTerms.push([weight, viol]);
          } else if (typ === 'a_49') {
            const gaps = internalGapBools(mmA);
            const gapPoss = [];
            {
              const allPoss = [...mmA.keys()].sort((a, b) => a - b);
              for (let pos = 0; pos < ppdBellR3; pos++) {
                if (mmA.has(pos)) continue;
                if (allPoss.some((q) => q < pos) && allPoss.some((q) => q > pos)) gapPoss.push(pos);
              }
            }
            for (let gi = 0; gi < gaps.length; gi++) {
              const pos = gapPoss[gi];
              const bb2 = mmB.get(pos);
              if (strict) { if (bb2) atMost(m, LinearExpr.sum([gaps[gi], ...neg([bb2])]), 0); else m.addEquality(gaps[gi], 0); }
              else {
                const vb = m.newBoolVar(`adv_${tag}_unfill_${bk}_${di}_${pos}`);
                atLeast(m, vb, LinearExpr.sum([gaps[gi], ...(bb2 ? neg([bb2]) : [])]).minus(0));
                advSoftTerms.push([weight, vb]);
              }
            }
          } else if (typ === 'a_76') {
            for (let pos = 0; pos + 1 < ppdBellR3; pos++) {
              const a1 = mmA.get(pos), b1 = mmB.get(pos), a2 = mmA.get(pos + 1), b2 = mmB.get(pos + 1);
              if (a1 && b2) pairProhibit(a1, b2, `adj1_${bk}_${di}_${pos}`);
              if (b1 && a2) pairProhibit(b1, a2, `adj2_${bk}_${di}_${pos}`);
            }
          } else if (typ === 'a_82' || typ === 'a_83') {
            const ba = dayA[di], bb2 = dayB[di];
            if (!ba || !bb2) continue;
            const pairBools = [];
            for (let i = 0; i < poss.length; i++) for (let j = i + 1; j < poss.length; j++) {
              const A1 = mmA.get(poss[i]), B2 = mmB.get(poss[j]);
              if (!A1 || !B2) continue;
              const pb = m.newBoolVar(`adv_${tag}_ord_${bk}_${di}_${poss[i]}_${poss[j]}`);
              atLeast(m, pb, LinearExpr.sum([A1, B2]).minus(1));
              atMost(m, LinearExpr.sum([pb, ...neg([A1])]), 0);
              atMost(m, LinearExpr.sum([pb, ...neg([B2])]), 0);
              pairBools.push(pb);
            }
            if (strict) atLeast(m, LinearExpr.sum([...pairBools.map((v) => term(v, 1)), term(ba, -1), term(bb2, -1)]), -1);
            else {
              const vb = m.newBoolVar(`adv_${tag}_noord_${bk}_${di}`);
              atLeast(m, vb, LinearExpr.sum([term(ba, 1), term(bb2, 1), ...pairBools.map((v) => term(v, -1))]).minus(1));
              advSoftTerms.push([weight, vb]);
            }
          }
        }
        if (typ === 'a_14') penalizeOverR3(diffDaysBk, p1, weight, strict, `${tag}_diff`);
      }
      enforcedTyps.add(typ);
      return;
    }
    // ── R3b rooms / buildings family ─────────────────────────────────────────
    if (['a_15', 'a_16', 'a_24', 'a_25', 'a_39', 'a_43', 'a_50', 'a_51', 'a_58', 'a_79', 'a_80'].includes(typ)) {
      const cells = buildCells(sideAll, gateA);
      const bks = [...new Set([...bucketsOf(cells), ...expectedBksAll()])];
      const roomSet50 = new Set((rel.classroomids || []).filter(Boolean));
      const buildRoomCells = () => {
        const roomCells = new Map(), bldCells = new Map(), teachCells = new Map();
        for (const L of RA) {
          for (const ci of advCards(L)) {
            const card = cards[ci];
            for (const [skey, avar] of assign[ci]) {
              const start = skey.split(',').map(Number);
              const covered = cover(card, start).filter(([d, p]) => gateA(d, p));
              if (!covered.length) continue;
              for (const r of card.rooms) {
                const yv = yroom.get(`${ci}|${skey}|${r}`);
                if (!yv) continue;
                const rIdx = rIdxOf.get(r);
                const bld = rIdx != null && jm.classroomBuilding ? jm.classroomBuilding[rIdx] : -1;
                for (const [d, p] of covered) {
                  for (const bk of bucketKeysForLesson(rel, L, r)) {
                    const rk = `${bk}|${d}|${p}|${r}`;
                    if (!roomCells.has(rk)) roomCells.set(rk, []);
                    roomCells.get(rk).push(yv);
                    if (bld != null && bld >= 0) {
                      const bkk = `${bk}|${d}|${p}|${bld}`;
                      if (!bldCells.has(bkk)) bldCells.set(bkk, []);
                      bldCells.get(bkk).push(yv);
                    }
                  }
                }
              }
              for (const [d, p] of covered) {
                for (const bk of bucketKeysForLesson(rel, L, null)) {
                  for (const t of card.teachers) {
                    const tk = `${bk}|${d}|${p}|${t}`;
                    if (!teachCells.has(tk)) teachCells.set(tk, []);
                    teachCells.get(tk).push(avar);
                  }
                }
              }
            }
          }
        }
        return { roomCells, bldCells, teachCells };
      };
      const distinctBools = (mapCells, bk, keyFn) => {
        const byKey = new Map();
        for (const key of mapCells.keys()) {
          const parts = key.split('|');
          if (parts[0] !== bk) continue;
          const kk = keyFn(parts);
          if (kk == null) continue;
          if (!byKey.has(kk)) byKey.set(kk, []);
          byKey.get(kk).push(...mapCells.get(key));
        }
        return [...byKey.entries()].map(([kk, vs]) => boolOrR3(vs, `advb_${tag}_${bk}_${kk.replace(/[^A-Za-z0-9_-]/g, '_')}`)).filter(Boolean);
      };
      if (typ === 'a_15' || typ === 'a_16') {
        for (const bk of bks) {
          if (typ === 'a_15') {
            for (const d of days) for (const p of periods) {
              const vs = cells.get(`${bk}|${d}|${p}`) || [];
              if (vs.length > p1) penalizeOverR3(vs, p1, weight, strict, `${tag}_cap`);
            }
          } else {
            let maxSlot = 0;
            const slotSums = [];
            for (const d of days) for (const p of periods) {
              const vs = cells.get(`${bk}|${d}|${p}`) || [];
              maxSlot = Math.max(maxSlot, vs.length);
              slotSums.push(sum(vs));
            }
            const top = m.newIntVar(0, Math.max(p1, maxSlot, 1), `adv_${tag}_top_${bk}`);
            for (const ss of slotSums) atLeast(m, top, ss);
            const deficit = m.newIntVar(0, Math.max(0, p1), `adv_${tag}_def_${bk}`);
            atLeast(m, LinearExpr.sum([deficit, top]), p1);
            advSoftTerms.push([weight * 3, deficit]);
          }
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_50' || typ === 'a_51') {
        const perBucket = new Map();
        const expected50 = new Map();
        for (const L of RA) for (const bk of bucketKeysForLesson(rel, L, null)) if (!expected50.has(bk)) expected50.set(bk, bk);
        for (const L of RA) {
          for (const ci of advCards(L)) {
            const card = cards[ci];
            for (const [skey, avar] of assign[ci]) {
              const start = skey.split(',').map(Number);
              let gatedCover = 0;
              for (const [d, p] of cover(card, start)) if (gateA(d, p)) gatedCover++;
              if (!gatedCover) continue;
              for (const r of card.rooms) {
                if (!roomSet50.has(r)) continue;
                const yv = yroom.get(`${ci}|${skey}|${r}`);
                if (!yv) continue;
                for (const bk of bucketKeysForLesson(rel, L, r)) {
                  if (!expected50.has(bk)) expected50.set(bk, bk);
                  if (!perBucket.has(bk)) perBucket.set(bk, []);
                  perBucket.get(bk).push(term(yv, gatedCover));
                }
              }
            }
          }
        }
        for (const bk of expected50.keys()) {
          const termsArr = perBucket.get(bk) || [];
          const expr = termsArr.length ? LinearExpr.sum(termsArr) : 0;
          if (typ === 'a_50') {
            if (strict) atMost(m, expr, p1);
            else if (termsArr.length) {
              const over = m.newIntVar(0, 10000, `adv_${tag}_over_${bk}`);
              atMost(m, expr.minus(over), p1);
              advSoftTerms.push([weight, over]);
            }
          } else {
            const deficit = m.newIntVar(0, Math.max(1, p1), `adv_${tag}_def_${bk}`);
            if (termsArr.length) atLeast(m, LinearExpr.sum([deficit, expr]), p1);
            else m.addEquality(deficit, p1);
            advSoftTerms.push([weight, deficit]);
          }
        }
        enforcedTyps.add(typ);
        return;
      }
      const { roomCells, bldCells, teachCells } = buildRoomCells();
      const hasBld = jm.classroomBuilding && jm.buildingCount > 1;
      if ((typ === 'a_58' || typ === 'a_79') && !hasBld) { enforcedTyps.add(typ); return; }
      for (const bk of bks) {
        if (typ === 'a_24') {
          for (const d of days) {
            const bs = distinctBools(roomCells, bk, (parts) => (Number(parts[1]) === d ? parts[3] : null));
            penalizeOverR3(bs, p1, weight, strict, `${tag}_r24`);
          }
        } else if (typ === 'a_25' || typ === 'a_80') {
          const bs = distinctBools(roomCells, bk, (parts) => parts[3]);
          penalizeOverR3(bs, p1, weight, strict, `${tag}_r25`);
        } else if (typ === 'a_58') {
          for (const d of days) {
            const bs = distinctBools(bldCells, bk, (parts) => (Number(parts[1]) === d ? parts[3] : null));
            penalizeOverR3(bs, p1, weight, strict, `${tag}_b58`);
          }
        } else if (typ === 'a_79') {
          const bs = distinctBools(bldCells, bk, (parts) => parts[3]);
          penalizeOverR3(bs, p1, weight, strict, `${tag}_b79`);
        } else if (typ === 'a_39') {
          for (const d of days) for (const p of periods) {
            const bs = distinctBools(roomCells, bk, (parts) => (Number(parts[1]) === d && Number(parts[2]) === p ? parts[3] : null));
            penalizeOverR3(bs, p1, weight, strict, `${tag}_r39`);
          }
        } else if (typ === 'a_43') {
          // distinct teachers at the slot (csp counts per-card teacher load;
          // distinct-teacher count is the aSc reading and matches violations)
          for (const d of days) for (const p of periods) {
            const bs = distinctBools(teachCells, bk, (parts) => (Number(parts[1]) === d && Number(parts[2]) === p ? parts[3] : null));
            penalizeOverR3(bs, p1, weight, strict, `${tag}_t43`);
          }
        }
      }
      enforcedTyps.add(typ);
      return;
    }
    // ── R3b multi-week / misc family ─────────────────────────────────────────
    if (['a_8', 'a_20', 'a_23', 'a_48', 'a_54', 'a_55', 'a_56', 'a_57', 'a_59', 'a_73', 'a_74', 'a_77', 'a_78'].includes(typ)) {
      const cells = buildCells(sideAll, gateA);
      const bks = [...new Set([...bucketsOf(cells), ...expectedBksAll()])];
      const wkC = jm.weekCount || 1;
      const weekBitsOf = (card) => {
        const bits = card.weeks || '1';
        const out = [];
        for (let w = 0; w < wkC; w++) if (bits[w] === '1' || wkC === 1) out.push(w);
        return out.length ? out : [0];
      };
      // usedWD[bk] : Map(t -> vars[]) over unrolled t = w*ndays+d (gated slots)
      const buildUsedWD = () => {
        const used = new Map();
        for (const L of RA) {
          const lbks = bucketKeysForLesson(rel, L, null);
          if (!lbks.length) continue;
          for (const ci of advCards(L)) {
            const card = cards[ci];
            const wbs = weekBitsOf(card);
            for (const [skey, avar] of assign[ci]) {
              const start = skey.split(',').map(Number);
              for (const [d, p] of cover(card, start)) {
                if (!gateA(d, p)) continue;
                for (const w of wbs) {
                  const t = w * ndays + d;
                  for (const bk of lbks) {
                    if (!used.has(bk)) used.set(bk, new Map());
                    const mm = used.get(bk);
                    if (!mm.has(t)) mm.set(t, []);
                    mm.get(t).push(avar);
                  }
                }
              }
            }
          }
        }
        return used;
      };
      const unusedWindowBools = (boolsByT, totalT, tag2) => {
        // windows of p1+1 consecutive unused t strictly between used ones
        const out = [];
        if (p1 < 0) return out;
        const L = p1 + 1;
        const usedArr = [];
        for (let t = 0; t < totalT; t++) usedArr.push(boolsByT.get(t) || null);
        const unused = usedArr.map((b, t) => (b ? notBool(b, `${tag2}_u${t}`) : null));
        for (let s = 0; s + L <= totalT; s++) {
          const win = [];
          let ok = true;
          for (let k = 0; k < L; k++) {
            const u = usedArr[s + k] === null ? null : unused[s + k];
            if (usedArr[s + k]) { ok = false; break; }
            win.push(u);
          }
          if (!ok) continue;
          const beforeAny = boolOrR3(usedArr.slice(0, s).filter(Boolean), `advb_${tag}_${tag2}b_${s}`);
          const afterAny = boolOrR3(usedArr.slice(s + L).filter(Boolean), `advb_${tag}_${tag2}a_${s}`);
          if (!beforeAny || !afterAny) continue;
          const wb = m.newBoolVar(`adv_${tag}_${tag2}_${s}`);
          const winVars = win.filter(Boolean);
          atLeast(m, wb, LinearExpr.sum([...winVars, beforeAny, afterAny]).minus(winVars.length + 1));
          out.push(wb);
        }
        return out;
      };
      if (typ === 'a_54') {
        const subjects = [...new Set(RA.map((L) => L.subjectId))];
        for (const bk of bks) for (const d of days) {
          const bs = [];
          for (const subj of subjects) {
            const vs = [];
            for (const L of RA) {
              if (L.subjectId !== subj) continue;
              for (const p of periods) { const v = cells.get(`${bk}|${d}|${p}`); if (v) vs.push(...v); }
            }
            const b = boolOrR3(vs, `advb_${tag}_${bk}_${d}_${subj}`);
            if (b) bs.push(b);
          }
          penalizeOverR3(bs, p1, weight, strict, `${tag}_subj`);
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_55') {
        // windows of 4 consecutive occupied periods are violations unless the
        // run is exactly two doubles (span>=2 starting at pos and pos+2);
        // any 5 consecutive occupied is always a violation.
        const start2Of = (bk, d, pos) => {
          const p = bellAllR3[pos] && bellAllR3[pos].index;
          if (p == null) return null;
          const vs = [];
          for (const L of RA) {
            if (!bucketKeysForLesson(rel, L, null).includes(bk)) continue;
            for (const ci of advCards(L)) {
              const card = cards[ci];
              if (card.length < 2) continue;
              const avar = assign[ci].get(`${d},${p}`);
              if (avar) vs.push(avar);
            }
          }
          return boolOrR3(vs, `advb_${tag}_s2_${bk}_${d}_${pos}`);
        };
        for (const bk of bks) for (const d of days) {
          const mm = pBoolsOf(cells, bk, d, 'S');
          for (let s = 0; s + 4 <= ppdBellR3; s++) {
            const occ4 = [mm.get(s), mm.get(s + 1), mm.get(s + 2), mm.get(s + 3)];
            if (occ4.some((b) => !b)) continue;
            const s0 = start2Of(bk, d, s), s2 = start2Of(bk, d, s + 2);
            const vb = m.newBoolVar(`adv_${tag}_run4_${bk}_${d}_${s}`);
            atLeast(m, vb, LinearExpr.sum([...occ4, ...(s0 ? neg([s0]) : []), ...(s2 ? neg([s2]) : [])]).minus(3));
            if (strict) m.addEquality(vb, 0); else advSoftTerms.push([weight, vb]);
          }
          for (let s = 0; s + 5 <= ppdBellR3; s++) {
            const occ5 = [mm.get(s), mm.get(s + 1), mm.get(s + 2), mm.get(s + 3), mm.get(s + 4)];
            if (occ5.some((b) => !b)) continue;
            const vb = m.newBoolVar(`adv_${tag}_run5_${bk}_${d}_${s}`);
            atLeast(m, vb, LinearExpr.sum(occ5).minus(4));
            if (strict) m.addEquality(vb, 0); else advSoftTerms.push([weight, vb]);
          }
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_56') {
        const subjects = [...new Set(RA.map((L) => L.subjectId))];
        const Lwin = Math.max(2, p1 + 1);
        let work = 0;
        for (const bk of bks) work += days.length * Math.max(0, ppdBellR3 - Lwin + 1) * (Lwin * (Lwin - 1) / 2) * subjects.length * subjects.length;
        if (subjects.length <= 12 && work <= 40000) {
          const occSubj = (bk, d, pos, subj) => {
            const p = bellAllR3[pos] && bellAllR3[pos].index;
            if (p == null) return null;
            const vs = [];
            for (const L of RA) {
              if (L.subjectId !== subj) continue;
              if (!bucketKeysForLesson(rel, L, null).includes(bk)) continue;
              const v = cells.get(`${bk}|${d}|${p}`);
              if (v) vs.push(...v);
            }
            return boolOrR3(vs, `advb_${tag}_os_${bk}_${d}_${pos}_${subj}`);
          };
          for (const bk of bks) for (const d of days) {
            for (let s = 0; s + Lwin <= ppdBellR3; s++) {
              const occs = [];
              let ok = true;
              for (let k = 0; k < Lwin; k++) {
                const anyB = boolOrR3(subjects.map((sj) => occSubj(bk, d, s + k, sj)).filter(Boolean), `advb_${tag}_any_${bk}_${d}_${s + k}`);
                if (!anyB) { ok = false; break; }
                occs.push(anyB);
              }
              if (!ok) continue;
              const diffTerms = [];
              for (let i = 0; i < Lwin; i++) for (let j = i + 1; j < Lwin; j++) {
                for (const s1 of subjects) for (const s2 of subjects) {
                  if (s1 === s2) continue;
                  const b1 = occSubj(bk, d, s + i, s1), b2 = occSubj(bk, d, s + j, s2);
                  if (!b1 || !b2) continue;
                  const db = m.newBoolVar(`adv_${tag}_diff_${bk}_${d}_${s}_${i}_${j}`);
                  atLeast(m, db, LinearExpr.sum([b1, b2]).minus(1));
                  atMost(m, LinearExpr.sum([db, ...neg([b1])]), 0);
                  atMost(m, LinearExpr.sum([db, ...neg([b2])]), 0);
                  diffTerms.push(db);
                }
              }
              const pairs = Lwin * (Lwin - 1) / 2;
              const vb = m.newBoolVar(`adv_${tag}_run_${bk}_${d}_${s}`);
              atLeast(m, vb, LinearExpr.sum([...occs, ...diffTerms]).minus(Lwin + pairs - 1));
              if (strict) m.addEquality(vb, 0); else advSoftTerms.push([weight, vb]);
            }
          }
          enforcedTyps.add(typ);
        }
        return;
      }
      if (typ === 'a_59') {
        const scoped = expectedBksAll();
        if (scoped.length) {
          const together = [];
          for (const d of days) for (const p of periods) {
            const bs = [];
            for (const bk of scoped) {
              const b = cellBool(cells, bk, d, p, `${tag}_S`);
              if (b) bs.push(b);
            }
            if (bs.length < scoped.length) continue;
            const tb = m.newBoolVar(`adv_${tag}_tog_${d}_${p}`);
            atLeast(m, tb, LinearExpr.sum(bs).minus(scoped.length - 1));
            together.push(tb);
          }
          const deficit = m.newIntVar(0, Math.max(1, p1), `adv_${tag}_def`);
          atLeast(m, LinearExpr.sum([deficit, ...together.map((v) => term(v, 1))]), p1);
          advSoftTerms.push([weight * 3, deficit]);
        }
        enforcedTyps.add(typ);
        return;
      }
      const usedWD = buildUsedWD();
      const tBoolsOf = (bk) => {
        const mm = usedWD.get(bk) || new Map();
        const out = new Map();
        for (const [t, vs] of mm) { const b = boolOrR3(vs, `advb_${tag}_${bk}_t${t}`); if (b) out.set(t, b); }
        return out;
      };
      if (typ === 'a_8') {
        // per (bucket, period): distinct (week, day) count
        const byPos = new Map(); // bk|pos -> Map(t -> vars[])
        for (const L of RA) {
          const lbks = bucketKeysForLesson(rel, L, null);
          const wbs = weekBitsOf({ weeks: (jm.lessons[lessonIdxOf.get(L.id)] || {}).weeksBits });
          for (const ci of advCards(L)) {
            const card = cards[ci];
            for (const [skey, avar] of assign[ci]) {
              const start = skey.split(',').map(Number);
              for (const [d, p] of cover(card, start)) {
                if (!gateA(d, p)) continue;
                for (const bk of lbks) {
                  const key = `${bk}|${posOfP(p)}`;
                  if (!byPos.has(key)) byPos.set(key, new Map());
                  const mm = byPos.get(key);
                  for (const w of wbs) {
                    const t = w * ndays + d;
                    if (!mm.has(t)) mm.set(t, []);
                    mm.get(t).push(avar);
                  }
                }
              }
            }
          }
        }
        for (const [key, mm] of byPos) {
          const bs = [...mm.entries()].map(([t, vs]) => boolOrR3(vs, `advb_${tag}_${key.replace(/[^A-Za-z0-9_-]/g, '_')}_t${t}`)).filter(Boolean);
          penalizeOverR3(bs, p1, weight, strict, `${tag}_a8`);
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_74' || typ === 'a_78') {
        for (const bk of bks) {
          const tb = tBoolsOf(bk);
          let bs;
          if (typ === 'a_74') bs = [...tb.values()];
          else {
            const byDay = new Map();
            for (const [t, b] of tb) {
              const dd = t % ndays;
              if (!byDay.has(dd)) byDay.set(dd, []);
              byDay.get(dd).push(b);
            }
            bs = [...byDay.entries()].map(([dd, vs]) => boolOrR3(vs, `advb_${tag}_${bk}_wd${dd}`)).filter(Boolean);
          }
          penalizeOverR3(bs, p1, weight, strict, `${tag}_wd`);
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_77') {
        for (const bk of bks) {
          const tb = tBoolsOf(bk);
          for (let w = 0; w < wkC; w++) {
            for (let d = 0; d < ndays; d++) {
              const b1 = tb.get(w * ndays + d);
              if (!b1) continue;
              for (let delta = 1; delta <= p1; delta++) {
                if (d + delta >= ndays) break;
                const b2 = tb.get(w * ndays + d + delta);
                if (!b2) continue;
                if (strict) atMost(m, sum([b1, b2]), 1);
                else {
                  const pb = m.newBoolVar(`adv_${tag}_pair_${bk}_${w}_${d}_${delta}`);
                  atLeast(m, pb, LinearExpr.sum([b1, b2]).minus(1));
                  advSoftTerms.push([weight, pb]);
                }
              }
            }
          }
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_20') {
        for (const bk of bks) {
          // single-week timeline: slice t<d/wkC out by using per-week used bools
          for (let w = 0; w < wkC; w++) {
            const tb = tBoolsOf(bk);
            const weekMap = new Map();
            for (const [t, b] of tb) if (Math.floor(t / ndays) === w) weekMap.set(t % ndays, b);
            const wins = unusedWindowBools(weekMap, ndays, `w${bk}_${w}`);
            if (strict && wins.length) for (const wb of wins) m.addEquality(wb, 0);
            else penalizeEach(wins);
          }
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_73') {
        for (const bk of bks) {
          const wins = unusedWindowBools(tBoolsOf(bk), wkC * ndays, `all_${bk}`);
          if (strict) { for (const wb of wins) m.addEquality(wb, 0); }
          else penalizeEach(wins);
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_23') {
        for (const bk of bks) {
          const tb = tBoolsOf(bk);
          for (let w = 0; w < wkC; w++) {
            for (let s = 0; s + p1 < ndays; s++) {
              const win = [];
              let ok = true;
              for (let k = 0; k <= p1; k++) {
                const b = tb.get(w * ndays + s + k);
                if (!b) { ok = false; break; }
                win.push(b);
              }
              if (!ok) continue;
              const wb = m.newBoolVar(`adv_${tag}_run_${bk}_${w}_${s}`);
              atLeast(m, wb, LinearExpr.sum(win).minus(p1));
              if (strict) m.addEquality(wb, 0); else advSoftTerms.push([weight, wb]);
            }
          }
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_48') {
        for (const bk of bks) {
          const tb = tBoolsOf(bk);
          const weekMap = new Map();
          for (let w = 0; w < wkC; w++) {
            const vs = [];
            for (let d = 0; d < ndays; d++) { const b = tb.get(w * ndays + d); if (b) vs.push(b); }
            const b = vs.length ? boolOrR3(vs, `advb_${tag}_wk_${bk}_${w}`) : null;
            if (b) weekMap.set(w, b);
          }
          const wins = unusedWindowBools(weekMap, wkC, `wk_${bk}`);
          if (strict) { for (const wb of wins) m.addEquality(wb, 0); }
          else penalizeEach(wins);
        }
        enforcedTyps.add(typ);
        return;
      }
      if (typ === 'a_57') {
        const bySlot = new Map(); // bk|d|p -> Map(slice -> vars[])
        for (const L of RA) {
          const lbks = bucketKeysForLesson(rel, L, null);
          for (const ci of advCards(L)) {
            const card = cards[ci];
            for (const [skey, avar] of assign[ci]) {
              const start = skey.split(',').map(Number);
              for (const [d, p] of cover(card, start)) {
                if (!gateA(d, p)) continue;
                for (const bk of lbks) {
                  const key = `${bk}|${d}|${p}`;
                  if (!bySlot.has(key)) bySlot.set(key, new Map());
                  const mm = bySlot.get(key);
                  for (const sl of card.slices) {
                    if (!mm.has(sl)) mm.set(sl, []);
                    mm.get(sl).push(avar);
                  }
                }
              }
            }
          }
        }
        for (const [key, mm] of bySlot) {
          const bs = [...mm.entries()].map(([sl, vs]) => boolOrR3(vs, `advb_${tag}_${key.replace(/[^A-Za-z0-9_-]/g, '_')}_s${sl}`)).filter(Boolean);
          penalizeOverR3(bs, p1, weight, strict, `${tag}_slice`);
        }
        enforcedTyps.add(typ);
        return;
      }
    }
    if (typ === 'a_71' || typ === 'a_72') {
      const wantTier = typ === 'a_71' ? 3 : 0;
      const perBucket = new Map(); // bk -> terms [var] with coeff via cover count
      const expected = new Set();
      for (const L of RA) for (const bk of bucketKeysForLesson(rel, L, null)) expected.add(bk);
      for (const L of RA) {
        const lIdx = lessonIdxOf.get(L.id);
        for (const ci of advCards(L)) {
          const card = cards[ci];
          for (const [skey, avar] of assign[ci]) {
            const start = skey.split(',').map(Number);
            let gatedCover = 0;
            for (const [d, p] of cover(card, start)) if (gateA(d, p)) gatedCover++;
            if (!gatedCover) continue;
            for (const r of card.rooms) {
              const rIdx = rIdxOf.get(r);
              if (rIdx == null || lIdx == null || !jm.lessonRoomTierMap) continue;
              if (jm.lessonRoomTierMap[lIdx * (jm.roomIds || []).length + rIdx] !== wantTier) continue;
              const yv = yroom.get(`${ci}|${skey}|${r}`);
              if (!yv) continue;
              for (const bk of bucketKeysForLesson(rel, L, r)) {
                if (!perBucket.has(bk)) perBucket.set(bk, []);
                perBucket.get(bk).push(term(yv, gatedCover));
                expected.add(bk);
              }
            }
          }
        }
      }
      for (const bk of expected) {
        const termsArr = perBucket.get(bk) || [];
        const expr = termsArr.length ? LinearExpr.sum(termsArr) : 0;
        if (typ === 'a_71') {
          if (strict) { if (termsArr.length) atMost(m, expr, p1); }
          else if (termsArr.length) {
            const over = m.newIntVar(0, 10000, `adv_${tag}_over_${bk}`);
            atMost(m, expr.minus(over), p1);
            advSoftTerms.push([weight, over]);
          }
        } else {
          const deficit = m.newIntVar(0, Math.max(1, p1), `adv_${tag}_def_${bk}`);
          if (termsArr.length) atLeast(m, LinearExpr.sum([deficit, expr]), p1);
          else m.addEquality(deficit, p1);
          advSoftTerms.push([weight, deficit]);
        }
      }
      enforcedTyps.add(typ);
      return;
    }
  }
  for (const rel of school.relations || []) {
    if (!rel || rel.disabled || !ADV_ENCODE_TYPS.has(rel.typ)) continue;
    const approxLessons = (rel.subjectids || []).length + (rel.subject2ids || []).length + (school.lessons || []).length;
    if (approxLessons > 4000) continue; // absurd-scope guard; reported unenforced below
    try { encodeAdvancedRel(rel); } catch (e) { console.error('ADV REL encode failed', rel.typ, String(e && e.message || e)); }
  }
  // --- n_19 reserve space (soft deficit over buildModel's reserveRules) -----
  if (jm.reserveRules && jm.reserveRules.length) {
    for (let ri = 0; ri < jm.reserveRules.length; ri++) {
      const rule = jm.reserveRules[ri];
      if (rule.importance === 'optimize') continue;
      const wR = rule.importance === 'strict' ? 5000 : rule.importance === 'high' ? 1000 : 250;
      for (const cIdx of rule.classIdxs || []) {
        const cid = (jm.classIds || [])[cIdx];
        const demand = rule.demandByClass ? rule.demandByClass[cIdx] : 0;
        const usable = rule.usableByClass ? rule.usableByClass[cIdx] : 0;
        if (!demand) continue;
        const aTerms = [], cNegTerms = [];
        for (let ci = 0; ci < cards.length; ci++) {
          const card = cards[ci];
          if (!card.classes.includes(cid)) continue;
          const isReserved = rule.reservedLessonIdx && rule.reservedLessonIdx.has(card.lesson_idx);
          for (const avar of assign[ci].values()) {
            cNegTerms.push(term(avar, -card.length));
            if (isReserved) aTerms.push(term(avar, card.length));
          }
        }
        const deficit = m.newIntVar(0, demand, `adv_n19_def_${ri}_${cIdx}`);
        // deficit >= (demand - reserved) - (usable - placedAll)
        atLeast(m, LinearExpr.sum([term(deficit, 1), ...aTerms, ...cNegTerms]), demand - usable);
        advSoftTerms.push([wR, deficit]);
      }
    }
    enforcedTyps.add('n_19');
  }
  const unenforcedRelations = [...new Set((school.relations || [])
    .filter((r) => r && !r.disabled && r.typ && !enforcedTyps.has(r.typ))
    .map((r) => r.typ))].sort();
  if (unenforcedRelations.length) {
    console.error('RELATIONS not enforced by Best mode:', unenforcedRelations.join(', '));
  }

  // CP-SAT invalidates the model if the solution hint repeats a variable
  // ("duplicate variables ... index #N"). Hints are added from two places
  // (warm-start cards below, phase-2 solution carry-over later), and a card
  // that phase 1 places at its warm-start slot would be hinted by both.
  const _hintedVars = new Set();
  const hintOnce = (v, val) => { if (!v || _hintedVars.has(v)) return; _hintedVars.add(v); m.addHint(v, val); };

  const draft = new Map();
  const useDraft = Array.isArray(school.solverDraft);
  if (useDraft) {
    for (const c of school.solverDraft) {
      if (!c || !lessonCards.has(c.lessonId) || !Number.isInteger(c.day) || !Number.isInteger(c.period)) continue;
      if (!draft.has(c.lessonId)) draft.set(c.lessonId, []);
      draft.get(c.lessonId).push(c);
    }
    for (const rows of draft.values()) rows.sort((a, b) => a.day - b.day || a.period - b.period);
  }

  let draftHints = 0;
  let hintedCards = 0, lockedCards = 0;
  for (const [lid, cis] of lessonCards) {
    const sc = (saved.get(lid) || []).sort((a, b) => a.day - b.day || a.period - b.period);
    const starts = cards[cis[0]].explicitSpan
      ? matchCardSpans(cis.map(ci => cards[ci].length), sc)
      : sc;
    const lock = relationLockedLessons.has(lid);
    if (improveOnly && cards[cis[0]].explicitSpan) {
      const required = new Map();
      for (let i = 0; i < starts.length; i++) {
        if (starts[i] && !starts[i].locked) {
          const span = cards[cis[i]].length;
          required.set(span, (required.get(span) || 0) + 1);
        }
      }
      for (const [span, count] of required) {
        const movable = cis.filter(ci => cards[ci].length === span && !cards[ci].is_locked);
        atLeast(m, sum(movable.map(ci => placed[ci])), count);
      }
    }
    for (let i = 0; i < cis.length && i < starts.length; i++) {
      if (!starts[i]) continue;
      const s = `${starts[i].day},${starts[i].period}`;
      if (assign[cis[i]].has(s)) {
        if (!useDraft) hintOnce(assign[cis[i]].get(s), 1);
        hintedCards++;
        const card = cards[cis[i]];
        const shouldPin = lock || (!card.explicitSpan && !addUnplaced && (card.is_locked || starts[i].locked));
        if (shouldPin) {
          m.addEquality(assign[cis[i]].get(s), 1);
          lockedCards++;
          const rm = (card && card.fixed_room) || starts[i].classroomId;
          if (rm) {
            const yv = yroom.get(`${cis[i]}|${s}|${rm}`);
            if (yv) m.addEquality(yv, 1);
          }
        } else if (!useDraft) {
          const rm = starts[i].classroomId;
          if (rm) {
            const yv = yroom.get(`${cis[i]}|${s}|${rm}`);
            if (yv) hintOnce(yv, 1);
          }
        }
      }
    }
    // The JS builder emits one start per occurrence, including doubles.
    // Draft hints do not create user locks or an unverified placement floor.
    const draftRows = draft.get(lid) || [];
    const draftStarts = cards[cis[0]].explicitSpan
      ? matchCardSpans(cis.map(ci => cards[ci].length), draftRows) : draftRows;
    for (let i = 0; i < cis.length && i < draftStarts.length; i++) {
      const ci = cis[i];
      const c = draftStarts[i];
      if (!c) continue;
      const s = `${c.day},${c.period}`;
      const v = assign[ci].get(s);
      if (!v) continue;
      hintOnce(v, 1);
      hintOnce(yroom.get(`${ci}|${s}|${c.classroomId}`), 1);
      draftHints++;
    }
  }
  if (improve && lockedCards) console.debug('IMPROVE mode: relation-locked cards =', lockedCards);

  // Improve mode: lock placement at the warm-start level so the solver keeps
  // the given timetable and only improves it (places more / better soft),
  // instead of searching from scratch and possibly landing on fewer cards.
  // The placement floor protects a USER's real timetable in Improve mode.
  // For machine drafts (two-stage cold generate, mode "generate") the draft
  // may contain placements that are infeasible in THIS model (the JS solver
  // permits cross-scheme division overlaps this model forbids, and lab-double
  // cover rows can inflate the hint count) — a floor above the model optimum
  // makes the WHOLE model INFEASIBLE (placed=0). Drafts get a slack floor:
  // still anchors phase 1 near the draft, provably below the optimum.
  if (improve && !useDraft && hintedCards > 0) {
    const slack = options.mode === "generate" ? 10 : 0;
    const floorN = Math.min(hintedCards, cards.length) - slack;
    if (floorN > 0) atLeast(m, sum(placed), floorN);
    console.debug('IMPROVE mode: placement floor =', floorN, '(hinted:', hintedCards + ')');
  }

  const softTerms = [];
  // Deferred: called AFTER phase 1. Phase 1 solves the pure-hard model (soft
  // aux vars/constraints only add propagation load without pruning placement);
  // phase 2 mutates the same model with the floor + soft objective.
  let phase2Note = null;
  const buildSoftModel = () => {
    if (!soft) return;
    // Count a marked card once per assigned teacher, including doubles.
    // The weekly scope remains the default for pre-existing limits.
    const marked = new Set(school.lessons.filter(l=>l.conditional).map(l=>l.id));
    const tCondMask = jm.teacherConditionalMask;
    for (let ti=0;ti<jm.teacherIds.length;ti++) {
      const cap=jm.teacherMaxOnConditional[ti];
      if (cap<0) continue;
      const tid = jm.teacherIds[ti];
      const bins=new Map();
      cards.forEach((card,i)=>{
        if (!card.teachers.includes(tid)) return;
        const isMarked = marked.has(card.lesson_id);
        for (const [key,v] of assign[i]) {
          const parts = key.split(",");
          const dayNum = Number(parts[0]);
          const perNum = Number(parts[1]);
          const inTentative = !!(tCondMask && conditionalPeriods(tCondMask[ti * jm.days + dayNum], perNum - 1, card.length) > 0);
          if (!isMarked && !inTentative) continue;
          const day=jm.teacherConditionalDaily[ti]?parts[0]:"week";
          if (!bins.has(day)) bins.set(day,[]);
          bins.get(day).push(v);
        }
      });
      for (const [day,vars] of bins) {
        if (vars.length <= cap) continue;
        const excess=m.newIntVar(0,vars.length,"marked_"+ti+"_"+day);
        atMost(m,LinearExpr.sum([...vars,LinearExpr.term(excess,-1)]),cap);
        softTerms.push([Math.max((jm.weights[0]||1)*100, 2000),excess]);
      }
    }
    const W_SPREAD = 1000, W_B2B = 200;
    const _CD_SCALE = { none: 0, low: 0.35, medium: 0.7, ideal: 1.0, 'ideal+': 2.0 };
    const subjDistScale = new Map();
    for (const s of (school.subjects || [])) {
      const raw = s && s.constraints && s.constraints.cardDistribution;
      const key = typeof raw === 'string' ? raw.trim().toLowerCase() : 'ideal';
      subjDistScale.set(s.id, Object.prototype.hasOwnProperty.call(_CD_SCALE, key) ? _CD_SCALE[key] : 1.0);
    }
    const cardDistScale = (subjId) => subjDistScale.has(subjId) ? subjDistScale.get(subjId) : 1.0;
    const idealPlusCsDays = new Map(); // `${c}|${subj}` -> Map(d -> vs)
    for (const [k, vs] of csd) {
      const [c, subj, d] = k.split('|');
      const scale = cardDistScale(subj);
      if (scale === 0) continue;
      const cap = capCs.get(`${c}|${subj}`);
      if (vs.length > cap) {
        const over = m.newIntVar(0, periods.length, `sp_${c}_${subj}_${d}`);
        // over >= sum(vs) - cap  ==>  over + cap >= sum(vs)  ==>  -sum(vs) + over >= -cap
        atMost(m, LinearExpr.sum(vs).plus(LinearExpr.term(over, -1)), cap);
        softTerms.push([Math.round(W_SPREAD * scale), over]);
      }
      if (scale >= 2.0) {
        const csKey = `${c}|${subj}`;
        if (!idealPlusCsDays.has(csKey)) idealPlusCsDays.set(csKey, new Map());
        idealPlusCsDays.get(csKey).set(Number(d), vs);
      }
    }
    // ideal+: discourage consecutive days when weekly sessions <= floor(days/2)
    const halfDays = Math.floor(days.length / 2);
    for (const [csKey, dayMap] of idealPlusCsDays) {
      const totalCards = (ncardsCs.get(csKey) || 0);
      if (totalCards < 2 || totalCards > halfDays) continue;
      const actByDay = new Map();
      for (const [d, vs] of dayMap) {
        if (!vs.length) continue;
        const b = m.newBoolVar(`idp_${csKey}_${d}`);
        atMost(m, LinearExpr.sum([...vs, LinearExpr.term(b, -vs.length)]), 0);
        actByDay.set(d, b);
      }
      for (let di = 0; di < days.length - 1; di++) {
        const b1 = actByDay.get(days[di]);
        const b2 = actByDay.get(days[di + 1]);
        if (!b1 || !b2) continue;
        const adj = m.newBoolVar(`idpa_${csKey}_${days[di]}`);
        atLeast(m, adj, LinearExpr.sum([b1, b2]).minus(1));
        softTerms.push([Math.round(W_SPREAD * 0.5), adj]);
      }
    }
    const csAt = new Map();
    for (let ci = 0; ci < cards.length; ci++) {
      const card = cards[ci];
      if (card.length !== 1) continue;
      for (const c of card.classes) {
        for (const skey of assign[ci].keys()) {
          const [d, p] = skey.split(',').map(Number);
          const k = `${c}|${card.subject}|${d}|${p}`;
          if (!csAt.has(k)) csAt.set(k, []);
          csAt.get(k).push(assign[ci].get(skey));
        }
      }
    }
    for (const [k, vs] of csAt) {
      const [c, subj, d, p] = k.split('|');
      const scale = cardDistScale(subj);
      if (scale === 0) continue;
      if (cards.length <= 500 && (capCs.get(`${c}|${subj}`) || 1) <= 1) continue;
      const pNum = Number(p);
      if (pidx.get(pNum) + 1 >= periods.length) continue;
      const nxt = periods[pidx.get(pNum) + 1];
      const k2 = `${c}|${subj}|${d}|${nxt}`;
      if (!csAt.has(k2)) continue;
      const vs2 = csAt.get(k2);
      // b2b >= here + there - 1   (where here = sum(vs), there = sum(vs2))
      const hereAndThere = LinearExpr.sum([...vs, ...vs2]);
      const b2b = m.newBoolVar(`b2b_${c}_${subj}_${d}_${p}`);
      atLeast(m, b2b, hereAndThere.minus(1));
      softTerms.push([Math.round(W_B2B * scale), b2b]);
    }

    // --- Soft card-relations (mirror the JS softRelationPenalty) -----------
    // Each soft relation nudges the objective so the polish honours user
    // preferences instead of trading them away. Weight sits ABOVE the generic
    // back-to-back nicety (an explicit user preference should beat it) but well
    // below spread (1000) and placement. Per source lesson (group = its cards).
    const W_SOFTREL = 250;
    const periodsPerDay = (school.bell?.periods || []).length || periods.length;
    const halfPoint = Math.floor(periodsPerDay / 2);
    const SOFT_TYPS = new Set(['n_3', 'n_4', 'n_11', 'n_14', 'n_15', 'n_17']);
    // periodBool(lid,p) = 1 iff lid has a card at period p on any day.
    const periodBoolCache = new Map();
    const periodBool = (lid, p) => {
      const k = `${lid}|${p}`;
      if (periodBoolCache.has(k)) return periodBoolCache.get(k);
      const vars = []; for (const d of days) { const v = occ(lid, d, p); if (v) vars.push(...v); }
      const b = vars.length ? m.newBoolVar(`pl_${lid}_${p}`) : null;
      if (b) m.addMaxEquality(b, vars); periodBoolCache.set(k, b); return b;
    };
    let softRelCount = 0;
    for (const rel of school.relations || []) {
      if (!rel || rel.disabled || !SOFT_TYPS.has(rel.typ) || softRelCount > 4000) continue;
      const matched = matchRel(rel); if (!matched.length) continue;
      // Importance scaling (R2 relative factors; strict gets a near-hard weight).
      const wRel = (rel.importance || 'normal') === 'strict' ? 100000
        : Math.max(1, Math.round(W_SOFTREL * (({ high: 4, normal: 1, low: 0.25, optimize: 0.05 })[rel.importance || 'normal'] ?? 1)));
      if (rel.typ === 'n_17') {                    // afternoon: penalise morning placements
        for (const L of matched) for (const ci of (lessonCards.get(L.id) || [])) {
          for (const [skey, avar] of assign[ci]) {
            if (Number(skey.split(',')[1]) < halfPoint) { softTerms.push([wRel, avar]); softRelCount++; } }
        }
        continue;
      }
      for (const L of matched) {
        const cis = lessonCards.get(L.id) || []; const nc = cis.length; if (nc < 1) continue;
        const dayBools = []; for (const d of days) { const b = dayBool(L.id, d); if (b) dayBools.push(b); }
        if (rel.typ === 'n_14') {                  // same period each day: penalise extra distinct periods
          const pBools = []; for (const p of periods) { const b = periodBool(L.id, p); if (b) pBools.push(b); }
          if (pBools.length > 1) { const over = m.newIntVar(0, pBools.length, `n14_${L.id}`);
            atMost(m, LinearExpr.sum([...pBools, LinearExpr.term(over, -1)]), 1); softTerms.push([wRel, over]); softRelCount++; }
        } else if (rel.typ === 'n_11') {           // divided same day: penalise extra distinct days
          if (dayBools.length > 1) { const over = m.newIntVar(0, dayBools.length, `n11_${L.id}`);
            atMost(m, LinearExpr.sum([...dayBools, LinearExpr.term(over, -1)]), 1); softTerms.push([wRel, over]); softRelCount++; }
        } else if (rel.typ === 'n_4') {            // distribution: want >= ceil(nc/2) days
          const target = Math.max(1, Math.ceil(nc / 2));
          if (target > 1 && dayBools.length) { const under = m.newIntVar(0, target, `n4_${L.id}`);
            atLeast(m, LinearExpr.sum([...dayBools, under]), target); softTerms.push([wRel, under]); softRelCount++; }
        } else if (rel.typ === 'n_3') {            // alternate days: want each placed card on a distinct day
          const over = m.newIntVar(0, nc, `n3_${L.id}`);
          atLeast(m, LinearExpr.sum([over, ...dayBools, ...neg(cis.map((ci) => placed[ci]))]), 0);
          softTerms.push([wRel, over]); softRelCount++;
        } else if (rel.typ === 'n_15') {           // even spacing: penalise consecutive-day pairs
          for (let i = 0; i + 1 < days.length; i++) {
            const bA = dayBool(L.id, days[i]), bB = dayBool(L.id, days[i + 1]);
            if (bA && bB) { const adj = m.newBoolVar(`n15_${L.id}_${i}`);
              atLeast(m, adj, LinearExpr.sum([bA, bB]).minus(1)); softTerms.push([wRel, adj]); softRelCount++; }
          }
        }
      }
    }
    if (softRelCount) console.debug('SOFT RELATIONS: terms added=', softRelCount);
    for (const t of advSoftTerms) softTerms.push(t);
    if (advSoftTerms.length) console.debug('ADV RELATIONS (a_* / n_19): weighted terms added=', advSoftTerms.length);
    for (const u of underDailySubjectVars) {
      softTerms.push([1000, u]);
    }
    for (const o of overDailySubjectVars) {
      softTerms.push([1000, o]);
    }

    // ══════════════════════════════════════════════════════════════════════
    // Extended soft constraints — port of the JS solver's softScore() family
    // (csp_solver.js ~2303). All school-data parsing is delegated to the JS
    // solver's buildModel() (imported via __test_internals) so masks, caps
    // and tags stay byte-identical between the two backends; here we only
    // translate each penalty into linear terms over the existing booleans.
    //
    // Weights = JS DEFAULT_SOFT_WEIGHTS ratios × 20 (anchored so JS
    // NEAR_HARD=50 → 1000 = W_SPREAD). JS per-hit multipliers (e.g.
    // afternoon-heavy ×2) are folded into the weight.
    //
    // Deliberately NOT ported:
    //  - sibling_subject_deficit: a search-order bias for greedy/backtracking
    //    solvers; under CP-SAT's global phase-1 placement maximization it has
    //    no equivalent decision to bias.
    //  - koncitNaraz ("classes end together"): cross-class variance of last
    //    periods — quadratic shape, poor linear fit; revisit if user demand.
    // E-01 (Block F): On large schools (>1000 cards), the full extended-soft
    // family adds ~69k auxiliary terms/constraints that can exhaust Emscripten's
    // WASM heap during Phase 2 and throw Aborted() / WebAssembly.Exception.
    // Budgeted subset instead of a blanket skip: the teacher/class island-gap
    // terms (sections 1+2) and the education-block terms (11b) always run —
    // they are the day-shape quality aSc is measured on — while the remaining
    // extended sections are skipped unless explicitly forced.
    const skipExtSoftForMemory = cards.length > 1000 && options.extSoft !== true;
    if (skipExtSoftForMemory) {
      phase2Note = `Large school (${cards.length} cards): budgeted soft polish (gap + education-block terms kept; other extended-soft skipped for browser memory)`;
      console.debug('EXTENDED SOFT: budgeted subset on large model (cards=', cards.length, ')');
    }
    if (options.extSoft !== false) {
      const S = 20; // JS-weight → CP-SAT-weight scale
      const jw = jm.weights; // Int32Array, indexes match csp_solver softScore
      const W = {
        teacherGaps: (jw[0] || 50) * S,
        classGaps: (jw[1] || 10) * S,
        roomStab: (jw[3] || 5) * S,
        tConsec: (jw[4] || 50) * S,
        cConsec: (jw[5] || 50) * S,
        lastPeriod: (jw[6] || 25) * S,
        loadBal: (jw[7] || 20) * S,
        consecHeavy: (jw[9] || 10) * S,
        conditional: (jw[11] || 20) * S,
        teacherPos: (jw[12] || 20) * S,
        window: (jw[1] || 10) * S,     // lunch/teaching/block windows reuse w[1] in JS
        buildings: (jw[3] || 5) * S,
        tagCap: (jw[2] || 20) * S,
        resting: (jw[0] || 50) * S,
        roomTag: (jw[3] || 5) * S,
        afternoon: 2 * (jw[1] || 10) * S,
        blockPair: (jw[1] || 10) * S,
        interval: 3 * (jw[0] || 50) * S,
        supervision: (jw[0] || 50) * S,
        studentConf: (jw[1] || 10) * S,
      };
      const nExtBefore = softTerms.length;

      // ---- shared lookups ------------------------------------------------
      const ppdJS = jm.periodsPerDay;
      const bellPeriods = school.bell?.periods || [];
      const bellPosOf = new Map(bellPeriods.map((bp, i) => [bp.index, i]));
      const tIdxOf = new Map(jm.teacherIds.map((id, i) => [id, i]));
      const cIdxOf = new Map(jm.classIds.map((id, i) => [id, i]));
      const rIdxOf = new Map(jm.roomIds.map((id, i) => [id, i]));
      const teacherIdsInUse = [...new Set(cards.flatMap((c) => c.teachers))];
      const classIdsInUse = [...new Set(cards.flatMap((c) => c.classes))];
      // Merge slice-keyed tOcc ("t|id|d,p|s0") and clsAt ("c|id|d,p|s0")
      // by (entity, day, period), deduplicating assignment variables across slices.
      const tMerged = new Map();
      for (const [k, vs] of tOcc) {
        const base = k.replace(/\|s[^|]+$/, '');
        let set = tMerged.get(base);
        if (!set) { set = new Set(); tMerged.set(base, set); }
        for (const v of vs) set.add(v);
      }
      const clsMerged = new Map();
      for (const [k, entries] of clsAt) {
        const base = k.replace(/\|s[^|]+$/, '');
        let arr = clsMerged.get(base);
        if (!arr) { arr = []; clsMerged.set(base, arr); }
        for (const e of entries) arr.push(e);
      }
      // tVars(t,d,P): array of assignment BoolVars covering (t,d,P) across slices.
      // Week A and Week B lessons may share a slot, so with several slices the
      // variables can sum above 1: use one busy flag, or sharing looks like overload.
      const tBusyCache = new Map();
      const tVars = (t, d, P) => {
        const key = `t|${t}|${d},${P}`;
        const set = tMerged.get(key);
        if (!set || !set.size) return null;
        if (!jm.multiSlice || set.size === 1) return [...set];
        if (!tBusyCache.has(key)) {
          const b = m.newBoolVar(`tu_${t}_${d}_${P}`);
          m.addMaxEquality(b, [...set]);
          tBusyCache.set(key, b);
        }
        return [tBusyCache.get(key)];
      };
      // cBusy(c,d,P): BoolVar — 1 iff the class has ANY activity (group sums
      // can exceed 1, so a literal is required). b ≥ each v, b ≤ Σv.
      const cBusyCache = new Map();
      const cBusy = (c, d, P) => {
        const key = `${c}|${d},${P}`;
        if (cBusyCache.has(key)) return cBusyCache.get(key);
        const entries = clsMerged.get(`c|${c}|${d},${P}`);
        if (!entries || !entries.length) { cBusyCache.set(key, null); return null; }
        const vs = [...new Set(entries.map(([, v]) => v))];
        const b = m.newBoolVar(`cb_${c}_${d}_${P}`);
        for (const v of vs) atLeast(m, LinearExpr.sum([b, ...neg([v])]), 0); // b >= v
        atMost(m, LinearExpr.sum([b, ...neg(vs)]), 0);                       // b <= Σv
        cBusyCache.set(key, b);
        return b;
      };

      // Let Week A and Week B lessons share a slot: charge a little for every
      // slot a class or teacher uses in any week, far below the other goals.
      if (jm.multiSlice) {
        for (const d of days) for (const P of periods) {
          for (const c of classIdsInUse) { const b = cBusy(c, d, P); if (b) softTerms.push([30, b]); }
          for (const t of teacherIdsInUse) { const b = tVars(t, d, P); if (b) softTerms.push([10, b[0]]); }
        }
      }

      // ---- 1+2. teacher gaps / class gaps (island counting) --------------
      // gaps(day) = (#teaching islands) − (any teaching at all). starts_p is
      // forced up by starts_p ≥ busy_p − busy_{p−1}; `active` carries a
      // NEGATIVE weight and is capped by Σbusy, so the minimizer sets it to 1
      // exactly when the entity teaches that day.
      const addGapTerms = (busyExprAt, tag, weight) => {
        for (const d of days) {
          const seq = [];
          for (const P of periods) { seq.push(busyExprAt(d, P)); }
          if (!seq.some(Boolean)) continue;
          const active = m.newBoolVar(`gap_act_${tag}_${d}`);
          const allVars = [];
          let prev = null;
          for (let i = 0; i < seq.length; i++) {
            const cur = seq[i];
            if (!cur) { prev = cur; continue; }
            const curVars = Array.isArray(cur) ? cur : [cur];
            allVars.push(...curVars);
            const st = m.newBoolVar(`gap_st_${tag}_${d}_${i}`);
            const prevVars = prev ? (Array.isArray(prev) ? prev : [prev]) : [];
            // st >= Σcur − Σprev
            atLeast(m, LinearExpr.sum([st, ...prevVars, ...neg(curVars)]), 0);
            softTerms.push([weight, st]);
            prev = cur;
          }
          atMost(m, LinearExpr.sum([active, ...neg(allVars)]), 0); // active ≤ Σbusy
          softTerms.push([-weight, active]);
        }
      };
      {
        // Cloud-parity scale: well below class gaps (20000) and subject spread (1000),
        // strictly below consecutive-run overload (450/900).
        const wTeacherIdle = 180;
        const wMultiGap = 250;
        for (const t of teacherIdsInUse) {
          const ti=tIdxOf.get(t);
          const daily=jm.teacherMaxGapsPerDay[ti], weekly=jm.teacherMaxGapsPerWeek[ti];
          const weekIdles=[];
          if(cards.length>500) {
            addGapTerms((d,P)=>tVars(t,d,P), `t${t}`, W.teacherGaps);
            if(daily<0 && weekly<0) continue;
          }
          const penalizeExcess=(vars,cap,name)=>{
            if(cap<0 || cap>=vars.length) return;
            const excess=m.newIntVar(0,vars.length-cap,name);
            atMost(m,LinearExpr.sum([...vars,LinearExpr.term(excess,-1)]),cap);
            softTerms.push([wMultiGap,excess]);
          };
          for (const d of days) {
            const busy = periods.map((P) => {
              const vs = tVars(t, d, P);
              if (!vs || !vs.length) return null;
              if (vs.length === 1) return vs[0];
              const b = m.newBoolVar(`tb_${t}_${d}_${P}`);
              m.addMaxEquality(b, vs);
              return b;
            });
            const presentIdx = [];
            for (let i = 0; i < busy.length; i++) if (busy[i]) presentIdx.push(i);
            if (presentIdx.length < 2) continue;
            const dayIdles = [];
            for (let i = presentIdx[0] + 1; i < presentIdx[presentIdx.length - 1]; i++) {
              const leftVars = busy.slice(0, i).filter(Boolean);
              const rightVars = busy.slice(i + 1).filter(Boolean);
              if (!leftVars.length || !rightVars.length) continue;
              const left = m.newBoolVar(`tl_${t}_${d}_${i}`);
              const right = m.newBoolVar(`tr_${t}_${d}_${i}`);
              m.addMaxEquality(left, leftVars);
              m.addMaxEquality(right, rightVars);
              const idle = m.newBoolVar(`ti_${t}_${d}_${i}`);
              const terms = [idle, ...neg([left, right])];
              if (busy[i]) terms.push(busy[i]);
              // idle >= left + right - busy[i] - 1  ==>  idle - left - right + busy[i] >= -1
              atLeast(m, LinearExpr.sum(terms), -1);
              if(cards.length<=500) softTerms.push([wTeacherIdle, idle]);
              dayIdles.push(idle);
            }
            penalizeExcess(dayIdles,daily,`gap_day_${t}_${d}`);
            if(weekly>=0) weekIdles.push(...dayIdles);
            if (cards.length<=500 && dayIdles.length >= 2) {
              const extra = m.newIntVar(0, dayIdles.length - 1, `tmg_${t}_${d}`);
              atMost(m, LinearExpr.sum([...dayIdles, LinearExpr.term(extra, -1)]), 1);
              softTerms.push([wMultiGap, extra]);
            }
          }
          penalizeExcess(weekIdles,weekly,`gap_week_${t}`);
        }
      }
      const wClassGapEff = (cards.length <= 500 && jm.scorerFlags?.gaplessPref) ? Math.max(W.classGaps, 20000) : W.classGaps;
      for (const c of classIdsInUse) {
        const cx = cIdxOf.get(c);
        if (cx != null && jm.classManualnyBlok && jm.classManualnyBlok[cx]) continue;
        addGapTerms((d, P) => cBusy(c, d, P), `c${c}`, wClassGapEff);
      }

      if (!skipExtSoftForMemory) {
      // ---- 3. teacher room stability (distinct rooms per day − 1) --------
      // ---- 11. teacher building changes (distinct buildings per day − 1) -
      {
        const perTD = new Map(); // `${t}|${d}` -> Map(room -> yvars[])
        for (let ci = 0; ci < cards.length; ci++) {
          const card = cards[ci];
          if (!card.rooms.length) continue;
          for (const skey of assign[ci].keys()) {
            const d = Number(skey.split(',')[0]);
            for (const r of card.rooms) {
              const yv = yroom.get(`${ci}|${skey}|${r}`);
              if (!yv) continue;
              for (const t of card.teachers) {
                const k = `${t}|${d}`;
                if (!perTD.has(k)) perTD.set(k, new Map());
                const rm = perTD.get(k);
                if (!rm.has(r)) rm.set(r, []);
                rm.get(r).push(yv);
              }
            }
          }
        }
        const haveBuildings = jm.classroomBuilding && jm.buildingCount > 1;
        if (cards.length > 500 || haveBuildings) for (const [k, roomsMap] of perTD) {
          if (roomsMap.size < 2) continue;
          const used = [];
          const byBld = new Map();
          for (const [r, yvs] of roomsMap) {
            const u = m.newBoolVar(`ru_${k}_${r}`);
            for (const yv of yvs) atLeast(m, LinearExpr.sum([u, ...neg([yv])]), 0); // u ≥ yv
            used.push(u);
            if (haveBuildings) {
              const bi = jm.classroomBuilding[rIdxOf.get(r) ?? -1];
              if (bi >= 0) { if (!byBld.has(bi)) byBld.set(bi, []); byBld.get(bi).push(u); }
            }
          }
          const over = m.newIntVar(0, used.length, `ro_${k}`);
          atMost(m, LinearExpr.sum([...used, LinearExpr.term(over, -1)]), 1); // over ≥ Σused − 1
          softTerms.push([cards.length <= 500 ? Math.min(W.roomStab, 20) : W.roomStab, over]);
          if (haveBuildings && byBld.size > 1) {
            const bldUsed = [];
            for (const [bi, us] of byBld) {
              const bu = m.newBoolVar(`bu_${k}_${bi}`);
              for (const u of us) atLeast(m, LinearExpr.sum([bu, ...neg([u])]), 0);
              bldUsed.push(bu);
            }
            const bover = m.newIntVar(0, bldUsed.length, `bo_${k}`);
            atMost(m, LinearExpr.sum([...bldUsed, LinearExpr.term(bover, -1)]), 1);
            softTerms.push([W.buildings, bover]);
          }
        }
      }

      // ---- 4+5. consecutive overload (sliding window over bell positions) -
      // Respect non-teaching breaks: a break resets consecutive runs.
      const addConsecTerms = (busyExprAt, maxConsec, tag, weight) => {
        if (maxConsec == null || maxConsec <= 0) return;
        for (const d of days) {
          for (let i = 0; i + maxConsec < periods.length; i++) {
            let contiguous = true;
            for (let j = i; j < i + maxConsec; j++) {
              const pA = bellPosOf.has(periods[j]) ? bellPosOf.get(periods[j]) : periods[j];
              const pB = bellPosOf.has(periods[j + 1]) ? bellPosOf.get(periods[j + 1]) : periods[j + 1];
              if (pB !== pA + 1) { contiguous = false; break; }
            }
            if (!contiguous) continue;
            const windowVars = [];
            for (let j = i; j <= i + maxConsec; j++) {
              const b = busyExprAt(d, periods[j]);
              if (b) windowVars.push(...(Array.isArray(b) ? b : [b]));
            }
            if (windowVars.length <= maxConsec) continue;
            const over = m.newIntVar(0, periods.length, `cw_${tag}_${d}_${i}`);
            atMost(m, LinearExpr.sum([...windowVars, LinearExpr.term(over, -1)]), maxConsec);
            softTerms.push([weight, over]);
          }
        }
      };
      // Weight consecutive teaching overload strictly above teacher idle gaps
      // so the solver never trades 5-7 back-to-back periods to save 1 idle gap.
      const wConsecPrimary = cards.length <= 500 ? 450 : Math.max(W.tConsec, Math.round(W.teacherGaps * 2.5));
      const wConsecSevere = cards.length <= 500 ? 900 : Math.round(wConsecPrimary * 2);
      const wLoadBal = cards.length <= 500 ? 90 : Math.max(W.loadBal, Math.round(W.teacherGaps * 0.6));
      for (const t of teacherIdsInUse) {
        const ti = tIdxOf.get(t);
        const mc = ti != null && jm.teacherMaxConsec ? jm.teacherMaxConsec[ti] : -1;
        const limit = mc > 0 ? mc : 4;
        addConsecTerms((d, P) => tVars(t, d, P), limit, `t${t}`, wConsecPrimary);
        if (limit + 1 < periods.length) {
          addConsecTerms((d, P) => tVars(t, d, P), limit + 1, `t${t}_sev`, wConsecSevere);
        }
        const demand = cards.reduce((n, card) => n + (card.teachers.includes(t) ? card.length : 0), 0);
        let availDays = 0;
        for (const d of days) {
          if (periods.some((p) => (tVars(t, d, p) || []).length > 0)) availDays++;
        }
        const target = Math.ceil(demand / Math.max(1, availDays));
        for (const d of days) {
          const busy = periods.flatMap(p => tVars(t, d, p) || []);
          if (busy.length <= target) continue;
          const excess = m.newIntVar(0, periods.length, `load_${t}_${d}`);
          atMost(m, LinearExpr.sum([...busy, LinearExpr.term(excess, -1)]), target);
          softTerms.push([wLoadBal, excess]);
        }
      }
      for (const c of classIdsInUse) {
        const ci2 = cIdxOf.get(c);
        const mc = ci2 != null && jm.classMaxConsec ? jm.classMaxConsec[ci2] : -1;
        if (mc > 0) addConsecTerms((d, P) => cBusy(c, d, P), mc, `c${c}`, W.cConsec);
      }

      // ---- 6. teacher last-period overflow --------------------------------
      {
        const lastTeachingP = periods[periods.length - 1];
        if (bellPosOf.get(lastTeachingP) === ppdJS - 1) {
          for (const t of teacherIdsInUse) {
            const ti = tIdxOf.get(t);
            const cap = ti != null && jm.teacherLastPeriodCap ? jm.teacherLastPeriodCap[ti] : -1;
            if (cap == null || cap < 0) continue;
            const vs = [];
            for (const d of days) { const v = tVars(t, d, lastTeachingP); if (v) vs.push(...v); }
            if (vs.length <= cap) continue;
            const over = m.newIntVar(0, days.length, `lp_${t}`);
            atMost(m, LinearExpr.sum([...vs, LinearExpr.term(over, -1)]), cap);
            softTerms.push([W.lastPeriod, over]);
          }
        }
      }

      // ---- 7. period load balance (periodPref score per placement) --------
      // Skipped on <=500-card schools (mirrors lean Cloud CP-SAT) so the 6k+
      // per-slot terms do not bloat Phase 2 or dilute teacher workload goals.
      if (cards.length > 500) {
        const pref = jm.periodPref;
        for (let ci = 0; ci < cards.length; ci++) {
          for (const [skey, avar] of assign[ci]) {
            const s = skey.split(',').map(Number);
            let score = 0;
            for (const ps of cover(cards[ci], s)) {
              const pos = bellPosOf.get(ps[1]);
              if (pos != null) score += pref[pos] || 0;
            }
            if (score) softTerms.push([score * (jw[7] || 20), avar]);
          }
        }
      }

      // ---- 8. consecutive heavy days (CKritResty) --------------------------
      // heavy_d forced 1 when dayLoad > thr; pair penalty ≥ ex_d + ex_{d+1}
      // − M(2 − heavy_d − heavy_{d+1}) counts both days' excess only when
      // both are heavy (big-M relaxation, M = periods/day).
      for (const t of teacherIdsInUse) {
        const ti = tIdxOf.get(t);
        const cap = ti != null && jm.teacherMaxPerDay ? (jm.teacherMaxPerDay[ti] | 0) : 0;
        const thr = cap > 0 ? Math.max(2, Math.floor(cap / 2)) : 5;
        const M = periods.length;
        const exs = [], heavies = [];
        for (const d of days) {
          const vs = [];
          for (const P of periods) { const v = tVars(t, d, P); if (v) vs.push(...v); }
          if (!vs.length) { exs.push(null); heavies.push(null); continue; }
          const ex = m.newIntVar(0, M, `hx_${t}_${d}`);
          atMost(m, LinearExpr.sum([...vs, LinearExpr.term(ex, -1)]), thr); // ex ≥ Σ − thr
          const hv = m.newBoolVar(`hv_${t}_${d}`);
          atMost(m, LinearExpr.sum([...vs, LinearExpr.term(hv, -M)]), thr); // M·hv ≥ Σ − thr
          exs.push(ex); heavies.push(hv);
        }
        for (let d = 0; d + 1 < days.length; d++) {
          if (!exs[d] || !exs[d + 1]) continue;
          const pen = m.newIntVar(0, 2 * M, `hp_${t}_${d}`);
          // pen ≥ ex_d + ex_{d+1} − M(2 − hv_d − hv_{d+1})
          atMost(m, LinearExpr.sum([
            exs[d], exs[d + 1],
            LinearExpr.term(heavies[d], M), LinearExpr.term(heavies[d + 1], M),
            LinearExpr.term(pen, -1),
          ]), 2 * M);
          softTerms.push([W.consecHeavy, pen]);
        }
      }

      // Conditional periods for all participating entities and the chosen room.
      if (jm.scorerFlags.conditional) {
        for (let ci = 0; ci < cards.length; ci++) {
          const card = cards[ci];
          if (card.lesson_idx == null) continue;
          for (const [skey, avar] of assign[ci]) {
            const [day, period] = skey.split(',').map(Number);
            const count = lessonConditionalPeriods(jm, card.lesson_idx, -1, day, period - 1, card.length);
            if (count) softTerms.push([W.conditional * count, avar]);
            for (const room of card.rooms) {
              const roomIdx = rIdxOf.get(room);
              const yvar = yroom.get(`${ci}|${skey}|${room}`);
              if (roomIdx == null || !yvar) continue;
              const countInRoom = conditionalPeriods(jm.roomTimeOff.conditional[roomIdx * ndays + day], period - 1, card.length);
              if (countInRoom) softTerms.push([W.conditional * countInRoom, yvar]);
            }
          }
        }
      }

      // ---- 10. lunch window / teaching window / block prefs (per class) ---
      // JS scores the START period of each assigned lesson (not covers).
      for (let ci = 0; ci < cards.length; ci++) {
        const card = cards[ci];
        const cIdxs = card.classes.map((c) => cIdxOf.get(c)).filter((x) => x != null);
        if (!cIdxs.length) continue;
        const sjIdx = card.lesson_idx != null ? jm.lessonSubject[card.lesson_idx] : -1;
        const allowLunch = sjIdx >= 0 && jm.subjectCanBeOverLunch && jm.subjectCanBeOverLunch[sjIdx];
        for (const [skey, avar] of assign[ci]) {
          const P = Number(skey.split(',')[1]);
          const pos = bellPosOf.get(P);
          if (pos == null) continue;
          const bit = (1 << pos) >>> 0;
          let w = 0;
          for (const cx of cIdxs) {
            if (!allowLunch && jm.classLunchMask && (jm.classLunchMask[cx] & bit)) w += W.window;
            const tm = jm.classTeachingMask ? jm.classTeachingMask[cx] : 0;
            if (tm !== 0 && (tm & bit) === 0) w += W.window;
            if (jm.classDruheHodiny && jm.classDruheHodiny[cx] && pos === 0) w += W.window;
          }
          if (w) softTerms.push([w, avar]);
        }
      }
      // block window: penalise (class, day) that is active but has no
      // teaching inside the class's required block window.
      if (jm.classBlockMask) {
        for (const c of classIdsInUse) {
          const cx = cIdxOf.get(c);
          if (cx == null || !jm.classBlockMask[cx]) continue;
          const mask = jm.classBlockMask[cx];
          const wBlock = W.window * ((jm.classManualnyBlok && jm.classManualnyBlok[cx] === 2) ? 2 : 1);
          for (const d of days) {
            const inWin = [], allB = [];
            for (const P of periods) {
              const b = cBusy(c, d, P);
              if (!b) continue;
              allB.push(b);
              const pos = bellPosOf.get(P);
              if (pos != null && ((mask >>> pos) & 1)) inWin.push(b);
            }
            if (!allB.length) continue;
            // act is exact: ≥ every busy bool (forced up), ≤ their sum (0 when idle).
            const act = m.newBoolVar(`blk_act_${c}_${d}`);
            for (const b of allB) atLeast(m, LinearExpr.sum([act, ...neg([b])]), 0);
            atMost(m, LinearExpr.sum([act, ...neg(allB)]), 0);
            const hasWin = m.newBoolVar(`blk_win_${c}_${d}`);
            atMost(m, LinearExpr.sum([hasWin, ...neg(inWin)]), 0); // hasWin ≤ Σin-window
            const miss = m.newBoolVar(`blk_miss_${c}_${d}`);
            // miss ≥ act − hasWin
            atLeast(m, LinearExpr.sum([miss, hasWin, ...neg([act])]), 0);
            softTerms.push([wBlock, miss]);
          }
        }
      }

      } // end budgeted-skip guard for sections 3-10

      // ---- 11b. education block (manual gapless) + stranded-after-lunch + koncit
      if (jm.classManualnyBlok || jm.classKoncitNaraz) {
        for (const c of classIdsInUse) {
          const cx = cIdxOf.get(c);
          if (cx == null) continue;
          const manual = jm.classManualnyBlok ? jm.classManualnyBlok[cx] : 0;
          const koncit = jm.classKoncitNaraz ? jm.classKoncitNaraz[cx] : 0;
          const lunchMask = jm.classLunchMask ? jm.classLunchMask[cx] : 0;
          if (!manual && !koncit && !lunchMask) continue;
          const esc = manual === 2 ? 4 : 2;
          const lastVars = [];
          for (const d of days) {
            const pbools = new Map();
            for (const P of periods) {
              const b = cBusy(c, d, P);
              if (b) pbools.set(bellPosOf.get(P), b);
            }
            if (!pbools.size) { lastVars.push(null); continue; }
            if (manual) {
              const poss = [...pbools.keys()].sort((a, b) => a - b);
              for (let pos = poss[0] + 1; pos < poss[poss.length - 1]; pos++) {
                if (!periods.some(p => bellPosOf.get(p) === pos)) continue;
                const before = poss.filter((q) => q < pos).map((q) => pbools.get(q));
                const after = poss.filter((q) => q > pos).map((q) => pbools.get(q));
                const gb = m.newBoolVar(`blk_gap_${c}_${d}_${pos}`);
                const bB = boolOrR3(before, `advb_blk_b_${c}_${d}_${pos}`);
                const aB = boolOrR3(after, `advb_blk_a_${c}_${d}_${pos}`);
                // A candidate for a period does not imply actual occupancy.
                const here = pbools.get(pos);
                atLeast(m, LinearExpr.sum([gb, ...(here ? [here] : []), ...neg([bB, aB])]), -1);
                softTerms.push([Math.max(W.window, 5 * W_SPREAD) * esc, gb]);
              }
            }
            if (lunchMask) {
              let lunchEnd = -1;
              for (let pos = ppdJS - 1; pos >= 0; pos--) if ((lunchMask >>> pos) & 1) { lunchEnd = pos; break; }
              if (lunchEnd >= 0) {
                const post = [...pbools.keys()].filter((q) => q > lunchEnd);
                for (const pos of post) {
                  if (pos - lunchEnd <= 1) continue;
                  const others = post.filter((q) => q !== pos).map((q) => pbools.get(q));
                  const between = post.filter((q) => q > lunchEnd && q < pos).map((q) => pbools.get(q));
                  const sb = m.newBoolVar(`blk_strand_${c}_${d}_${pos}`);
                  atLeast(m, sb, LinearExpr.sum([pbools.get(pos), ...neg(others), ...neg(between)]).minus(0));
                  softTerms.push([W.window * 2, sb]);
                }
              }
            }
            if (koncit) {
              const poss = [...pbools.keys()].sort((a, b) => a - b);
              const lbTerms = [];
              for (const pos of poss) {
                const nexts = poss.filter((q) => q > pos).map((q) => pbools.get(q));
                const nextAny = nexts.length ? boolOrR3(nexts, `advb_blk_nx_${c}_${d}_${pos}`) : null;
                const lb = m.newBoolVar(`blk_lb_${c}_${d}_${pos}`);
                atLeast(m, lb, LinearExpr.sum([pbools.get(pos), ...(nextAny ? neg([nextAny]) : [])]).minus(0));
                atMost(m, LinearExpr.sum([lb, ...neg([pbools.get(pos)])]), 0);
                if (nextAny) atMost(m, LinearExpr.sum([lb, nextAny]), 1);
                lbTerms.push(term(lb, pos));
              }
              const lastV = m.newIntVar(0, ppdJS, `blk_last_${c}_${d}`);
              m.addEquality(lastV, LinearExpr.sum(lbTerms));
              lastVars.push(lastV);
            } else lastVars.push(null);
          }
          if (koncit) {
            const lvs = lastVars.filter((v) => v != null);
            for (let i = 0; i < lvs.length; i++) for (let j = i + 1; j < lvs.length; j++) {
              const dv = m.newIntVar(0, ppdJS, `blk_kdiff_${c}_${i}_${j}`);
              atLeast(m, dv, LinearExpr.sum([lvs[i], term(lvs[j], -1)]));
              atLeast(m, dv, LinearExpr.sum([lvs[j], term(lvs[i], -1)]));
              softTerms.push([W.window, dv]);
            }
          }
        }
      }

      // ---- 12. classTeacherPos (preferred homeroom teacher at marked slots)
      // Always active (never skipped by skipExtSoftForMemory) and uses a miss
      // BoolVar so both wrong-teacher and empty marked slots are penalized,
      // matching Cloud CP-SAT parity.
      if (jm.classTeacherPosMask && jm.classHomeroomTeacher) {
        const ctWeight = Math.max(W.teacherPos, 120 * S);
        for (const cls of school.classes || []) {
          if (cls.constraints?.teacherPositionMode === "mandatory" || cls.constraints?.teacherPositionMode === "disabled") continue;
          const cx = cIdxOf.get(cls.id);
          if (cx == null) continue;
          const hrT = jm.classHomeroomTeacher[cx];
          if (hrT < 0) continue;
          const hrId = jm.teacherIds[hrT];
          for (const [d, P] of slots) {
            const pos = bellPosOf.has(P) ? bellPosOf.get(P) : (P - 1);
            if (jm.classTeacherPosMask[(cx * days.length + d) * ppdJS + pos] !== 1) continue;
            const hrVars = [];
            for (let ci = 0; ci < cards.length; ci++) {
              const card = cards[ci];
              if (!card.classes.includes(cls.id) || !card.teachers.includes(hrId)) continue;
              for (const [skey, avar] of assign[ci]) {
                if (cover(card, skey.split(',').map(Number)).some(([day, period]) => day === d && period === P)) {
                  hrVars.push(avar);
                }
              }
            }
            if (!hrVars.length) continue;
            const miss = m.newBoolVar(`ctp_miss_${cx}_${d}_${P}`);
            atLeast(m, LinearExpr.sum([miss, ...hrVars]), 1);
            softTerms.push([ctWeight, miss]);
          }
        }
      }

      if (!skipExtSoftForMemory) {

      // ---- 13. min resting hours between days ------------------------------
      {
        const minRest = jm.minRestingPeriods | 0;
        if (minRest > 0) {
          for (const t of teacherIdsInUse) {
            for (let d = 0; d + 1 < days.length; d++) {
              for (const P1 of periods) {
                const pos1 = bellPosOf.get(P1);
                for (const P2 of periods) {
                  const pos2 = bellPosOf.get(P2);
                  const gap = (ppdJS - 1 - pos1) + pos2;
                  if (gap >= minRest) continue;
                  const v1 = tVars(t, days[d], P1), v2 = tVars(t, days[d + 1], P2);
                  if (!v1 || !v2) continue;
                  const viol = m.newBoolVar(`rest_${t}_${d}_${pos1}_${pos2}`);
                  // viol ≥ busy1 + busy2 − 1, weighted by shortfall
                  atLeast(m, LinearExpr.sum([viol, ...neg([...v1, ...v2])]), -1);
                  softTerms.push([W.resting * (minRest - gap), viol]);
                }
              }
            }
          }
        }
      }

      // ---- 14. supervision criteria (avoid first/last period) -------------
      {
        const crit = jm.supervisionCriteria;
        if (crit && (crit.avoidFirstPeriod || crit.avoidLastPeriod)) {
          for (let ci = 0; ci < cards.length; ci++) {
            for (const [skey, avar] of assign[ci]) {
              const pos = bellPosOf.get(Number(skey.split(',')[1]));
              if (pos == null) continue;
              if ((crit.avoidFirstPeriod && pos === 0) || (crit.avoidLastPeriod && pos === ppdJS - 1)) {
                softTerms.push([W.supervision, avar]);
              }
            }
          }
        }
      }

      // ---- 15. student subject conflicts -----------------------------------
      // jm.lessonStudentSets indexes jm.lessons (per-card expansion in the SAME
      // source order as our cards[] — both expand school.lessons sequentially);
      // map via source lesson id to stay order-independent.
      if (jm.studentElectiveSets && jm.studentElectiveSets.length && jm.lessonStudentSets) {
        const setsByLessonId = new Map();
        for (let i = 0; i < jm.lessons.length; i++) {
          const lid = jm.lessons[i].id;
          if (!setsByLessonId.has(lid) && jm.lessonStudentSets[i]) setsByLessonId.set(lid, jm.lessonStudentSets[i]);
        }
        const perStudentSlot = new Map(); // `${sidx}|${d},${P}` -> avars
        for (let ci = 0; ci < cards.length; ci++) {
          const tags = setsByLessonId.get(cards[ci].lesson_id);
          if (!tags || !tags.length) continue;
          for (const [skey, avar] of assign[ci]) {
            for (const sidx of tags) {
              const k = `${sidx}|${skey}`;
              if (!perStudentSlot.has(k)) perStudentSlot.set(k, []);
              perStudentSlot.get(k).push(avar);
            }
          }
        }
        for (const [k, vs] of perStudentSlot) {
          if (vs.length < 2) continue;
          const over = m.newIntVar(0, vs.length, `stc_${k.replace(/[^A-Za-z0-9]/g, '_')}`);
          atMost(m, LinearExpr.sum([...vs, LinearExpr.term(over, -1)]), 1);
          softTerms.push([W.studentConf, over]);
        }
      }

      // ---- 16+17. mode scorers (afternoon-heavy / block-pairing) ----------
      if (jm.schoolMode === 'morning-afternoon' || jm.schoolMode === 'block-planning') {
        const cutoff = jm.afternoonStartsAt | 0;
        const tagsByLessonId = new Map();
        for (let i = 0; i < jm.lessons.length; i++) {
          const lid = jm.lessons[i].id;
          if (!tagsByLessonId.has(lid) && jm.lessonTags && jm.lessonTags[i]) tagsByLessonId.set(lid, jm.lessonTags[i]);
        }
        for (let ci = 0; ci < cards.length; ci++) {
          const card = cards[ci];
          const t = tagsByLessonId.get(card.lesson_id);
          for (const [skey, avar] of assign[ci]) {
            const pos = bellPosOf.get(Number(skey.split(',')[1]));
            if (pos == null) continue;
            if (jm.schoolMode === 'morning-afternoon' && t && t.includes('HEAVY') && pos >= cutoff) {
              softTerms.push([W.afternoon, avar]);
            }
            if (jm.schoolMode === 'block-planning' && pos % 2 !== 0) {
              softTerms.push([W.blockPair * (card.length === 2 ? 2 : 1), avar]);
            }
          }
        }
      }

      // ---- 18. teacher interval-max-days -----------------------------------
      if (jm.teacherIntervalMaxDays) {
        for (const t of teacherIdsInUse) {
          const ti = tIdxOf.get(t);
          const iv = ti != null ? jm.teacherIntervalMaxDays[ti] : null;
          if (!iv) continue;
          const workedBools = [];
          const M = periods.length;
          for (const d of days) {
            const vs = [];
            for (const P of periods) {
              const pos = bellPosOf.get(P);
              if (pos == null || pos < iv.fromPeriod || pos > iv.toPeriod) continue;
              const v = tVars(t, d, P);
              if (v) vs.push(...v);
            }
            if (!vs.length) continue;
            const wk = m.newBoolVar(`ivw_${t}_${d}`);
            atMost(m, LinearExpr.sum([...vs, LinearExpr.term(wk, -M)]), 0); // M·wk ≥ Σ
            workedBools.push(wk);
          }
          if (workedBools.length > iv.maxDays) {
            const over = m.newIntVar(0, days.length, `ivo_${t}`);
            atMost(m, LinearExpr.sum([...workedBools, LinearExpr.term(over, -1)]), iv.maxDays);
            softTerms.push([W.interval, over]);
          }
        }
      }

      // ---- 18b. class max days per week (classMaxDaysWeek) -----------------
      if (jm.classMaxDaysWeek && jm.classMaxDaysWeek.some(x => x > 0)) {
        for (let ciIdx = 0; ciIdx < jm.classIds.length; ciIdx++) {
          const cap = jm.classMaxDaysWeek[ciIdx];
          if (!cap || cap <= 0 || cap >= days.length) continue;
          const cid = jm.classIds[ciIdx];
          const workedBools = [];
          for (const d of days) {
            const vs = [];
            for (let k = 0; k < cards.length; k++) {
              if (!cards[k].classes.includes(cid)) continue;
              for (const [skey, avar] of assign[k]) {
                if (Number(skey.split(',')[0]) === d) vs.push(avar);
              }
            }
            if (!vs.length) continue;
            const wk = m.newBoolVar(`cdw_${ciIdx}_${d}`);
            atMost(m, LinearExpr.sum([...vs, LinearExpr.term(wk, -vs.length)]), 0);
            workedBools.push(wk);
          }
          if (workedBools.length > cap) {
            const over = m.newIntVar(0, days.length, `cdo_${ciIdx}`);
            atMost(m, LinearExpr.sum([...workedBools, LinearExpr.term(over, -1)]), cap);
            softTerms.push([W.interval, over]);
          }
        }
      }

      // ---- 18c. class max lessons in tentative slots (classMaxQuestionMarked)
      if (jm.classMaxQuestionMarked && jm.classMaxQuestionMarked.some(x => x >= 0) && jm.classTimeOff && jm.classTimeOff.conditional) {
        const cCondMask = jm.classTimeOff.conditional;
        for (let ciIdx = 0; ciIdx < jm.classIds.length; ciIdx++) {
          const cap = jm.classMaxQuestionMarked[ciIdx];
          if (cap < 0) continue;
          const cid = jm.classIds[ciIdx];
          const vars = [];
          for (let k = 0; k < cards.length; k++) {
            if (!cards[k].classes.includes(cid)) continue;
            for (const [skey, avar] of assign[k]) {
              const parts = skey.split(',');
              const d = Number(parts[0]), p = Number(parts[1]);
              if (conditionalPeriods(cCondMask[ciIdx * jm.days + d], p - 1, cards[k].length) > 0) {
                vars.push(avar);
              }
            }
          }
          if (vars.length > cap) {
            const over = m.newIntVar(0, vars.length, `cqm_${ciIdx}`);
            atMost(m, LinearExpr.sum([...vars, LinearExpr.term(over, -1)]), cap);
            softTerms.push([W.interval, over]);
          }
        }
      }

      // ---- 19. lesson-tag daily caps ---------------------------------------
      if (jm.tagDailyCaps && jm.tagDailyCaps.length) {
        const tagsByLessonId = new Map();
        for (let i = 0; i < jm.lessons.length; i++) {
          const lid = jm.lessons[i].id;
          if (!tagsByLessonId.has(lid) && jm.lessonTags && jm.lessonTags[i]) tagsByLessonId.set(lid, jm.lessonTags[i]);
        }
        for (const cap of jm.tagDailyCaps) {
          const perKey = new Map(); // `${entity}|${d}` -> avars
          for (let ci = 0; ci < cards.length; ci++) {
            const card = cards[ci];
            const lt = tagsByLessonId.get(card.lesson_id);
            if (!lt || !lt.includes(cap.tag)) continue;
            const ents = cap.scope === 'teacher' ? card.teachers : card.classes;
            for (const [skey, avar] of assign[ci]) {
              const d = Number(skey.split(',')[0]);
              for (const e of ents) {
                const k = `${e}|${d}`;
                if (!perKey.has(k)) perKey.set(k, []);
                perKey.get(k).push(avar);
              }
            }
          }
          const w = W.tagCap * (cap.scope === 'teacher' ? 2 : 1);
          for (const [k, vs] of perKey) {
            if (vs.length <= cap.max) continue;
            const over = m.newIntVar(0, vs.length, `tgc_${cap.tag}_${k.replace(/[^A-Za-z0-9]/g, '_')}`);
            atMost(m, LinearExpr.sum([...vs, LinearExpr.term(over, -1)]), cap.max);
            softTerms.push([w, over]);
          }
        }
      }

      // ---- 20. subject-tag → room mismatch ---------------------------------
      if (jm.classroomAllowedTags && jm.lessonTags) {
        const tagsByLessonId = new Map();
        for (let i = 0; i < jm.lessons.length; i++) {
          const lid = jm.lessons[i].id;
          if (!tagsByLessonId.has(lid) && jm.lessonTags[i]) tagsByLessonId.set(lid, jm.lessonTags[i]);
        }
        for (let ci = 0; ci < cards.length; ci++) {
          const card = cards[ci];
          const lt = tagsByLessonId.get(card.lesson_id);
          if (!lt || !lt.length || !card.rooms.length) continue;
          for (const r of card.rooms) {
            const ri = rIdxOf.get(r);
            const ra = ri != null ? jm.classroomAllowedTags[ri] : null;
            if (!ra || !ra.length) continue;
            if (lt.some((tag) => ra.includes(tag))) continue;
            for (const skey of assign[ci].keys()) {
              const yv = yroom.get(`${ci}|${skey}|${r}`);
              if (yv) softTerms.push([W.roomTag, yv]);
            }
          }
        }
      }

      console.debug('EXTENDED SOFT: terms added=', softTerms.length - nExtBefore);
      } // end budgeted-skip guard for sections 12-20
    }
  };

  const totalCards = cards.length;
  console.debug('MODEL BUILD: cards=', cards.length, 'placed_vars=', placed.length, 'slot_vars=', assign.reduce((acc, m) => acc + m.size, 0), 'soft_terms=', softTerms.length);
  const doQuality = soft;
  let elapsed = 0;
  const remainingTime = () => timeLimitSec - (useDraft ? (performance.now() - started) / 1000 : elapsed);
  const cancelled = () => cancelCheck && cancelCheck();

  class ProgressCb extends CpSolverSolutionCallback {
    constructor(report) { super(); this._report = report; }
    onSolutionCallback() {
      if (progressFn) {
        try {
          let placedCount = 0;
          for (let i = 0; i < placed.length; i++) {
            if (this.booleanValue(placed[i])) placedCount++;
          }
          progressFn(this._report ?? placedCount, Math.round(this.wallTime * 1000), totalCards);
        } catch {}
      }
      if (cancelled()) this.stopSearch();
    }
  }

  // Placed×100 vs spread×-1 (pre-existing balance): a stricter
  // lexicographic weight (spreadUb+1) measurably slowed the phase-1
  // placement climb on the 1391-card benchmark, so the spread tie-break
  // guidance stays at this ratio.
  const p1Terms = placed.map((p) => LinearExpr.term(p, 100));
  for (const u of underDailySubjectVars) p1Terms.push(LinearExpr.term(u, -1));
  for (const o of overDailySubjectVars) p1Terms.push(LinearExpr.term(o, -1));
  // Adaptive phase split (was a fixed 60/40). Phase 1 (placement) gets a
  // share that grows with problem size — small models prove placement
  // optimality in seconds and the quality phase deserves the remainder;
  // huge models need most of the budget just to place. Phase 2 then gets
  // whatever phase 1 didn't actually use (solvers stop early on OPTIMAL),
  // so a fast phase 1 automatically funds a longer polish.
  //   share = clamp(0.35 + cards/4000, 0.40, 0.62)
  //   improve mode: the placement floor makes phase 1 trivial — cap at 0.40.
  // Improve mode: the hints make phase 1 cheap per-solution but it is also
  // the placement CLIMBER (floor -> 100%), and the early-exit callback stops
  // it the moment every card is placed — so a generous share is safe: unused
  // time rolls over to phase 2 automatically.
  const p1Share = improve
    ? 0.60
    : Math.min(0.62, Math.max(0.40, 0.35 + cards.length / 4000));
  const placementSolver = seconds => {
    const next = new CpSolver();
    next.parameters.maxTimeInSeconds = Math.max(shareBudget ? 0.01 : 1, seconds);
    next.parameters.numSearchWorkers = numWorkers;
    next.parameters.randomSeed = seed;
    return next;
  };
  class Phase1Cb extends ProgressCb {
    onSolutionCallback() {
      super.onSolutionCallback();
      try {
        let placedCount = 0;
        for (let i = 0; i < placed.length; i++) {
          if (this.booleanValue(placed[i])) placedCount++;
        }
        if (placedCount >= cards.length) {
          let allUnderZero = true;
          for (const u of underDailySubjectVars) {
            if (this.value(u) > 0) { allUnderZero = false; break; }
          }
          if (allUnderZero) {
            for (const o of overDailySubjectVars) {
              if (this.value(o) > 0) { allUnderZero = false; break; }
            }
          }
          if (allUnderZero) this.stopSearch();
        }
      } catch {}
    }
  }
  // Verify a full draft against the entire model before using it as the
  // incumbent. The probe fixes hints for this solve only. An incompatible
  // draft goes through the usual placement search with movable hints.
  let solver1, status1;
  if (draftHints === totalCards && totalCards > 0 && remainingTime() > 10 && !cancelled()) {
    solver1 = placementSolver(Math.min(8, remainingTime() * 0.15));
    solver1.parameters.fixVariablesToTheirHintedValue = true;
    status1 = await solver1.solve(m, new Phase1Cb(null));
    elapsed += solver1.wallTime;
  }
  for (const lock of patternLocks) p1Terms.push(term(lock, 100 * cards.length + spreadUpperBound + 1));
  if (status1 !== 'OPTIMAL' && status1 !== 'FEASIBLE') {
    m.maximize(LinearExpr.sum(p1Terms));
    solver1 = placementSolver(Math.max(shareBudget ? 0.01 : useDraft ? 1 : 5, remainingTime() * (doQuality ? p1Share : 1.0)));
    status1 = await solver1.solve(m, new Phase1Cb(null));
    elapsed += solver1.wallTime;
  }
  console.debug('PHASE 1 status:', status1);
  let pstar = 0;
  if (status1 === 'OPTIMAL' || status1 === 'FEASIBLE') {
    for (const p of placed) {
      if (solver1.value(p) > 0) pstar++;
    }
  }
  console.debug('PHASE 1 pstar:', pstar, 'wall:', solver1.wallTime);

  let solver = solver1, status = status1;
  if (status1 === "OPTIMAL" || status1 === "FEASIBLE") {
    for (const lock of patternLocks) if (solver1.value(lock) > 0) m.addEquality(lock, 1);
  }

  // Phase 1b: phase 1 stopped FEASIBLE (placement not proven maximal).
  // Spend part of the remaining budget climbing placement further from a
  // hinted, floored restart before locking the quality floor — the polish
  // phase can only protect placements phase 1 actually found.
  if (doQuality && status1 === 'FEASIBLE' && pstar > 0 && pstar < totalCards && !cancelled()) {
    const remaining1b = remainingTime();
    if (remaining1b > 30) {
      atLeast(m, sum(placed), pstar);
      try {
        delete m.proto().solutionHint;
        _hintedVars.clear();
        for (let ci = 0; ci < cards.length; ci++) {
          for (const avar of assign[ci].values()) {
            let v = 0;
            try { v = solver1.value(avar); } catch {}
            hintOnce(avar, v);
          }
        }
      } catch {}
      const solver1b = new CpSolver();
      solver1b.parameters.maxTimeInSeconds = Math.max(5, remaining1b * 0.3);
      solver1b.parameters.numSearchWorkers = numWorkers;
      solver1b.parameters.randomSeed = seed;
      let status1b = null;
      try { status1b = await solver1b.solve(m, new Phase1Cb(null)); } catch (e) {
        console.error('PHASE 1b threw:', (e && e.message) || String(e));
      }
      elapsed += solver1b.wallTime;
      if (status1b === 'OPTIMAL' || status1b === 'FEASIBLE') {
        let pstar1b = 0;
        for (const p of placed) { if (solver1b.value(p) > 0) pstar1b++; }
        console.debug('PHASE 1b pstar:', pstar1b, 'wall:', solver1b.wallTime);
        if (pstar1b > pstar) {
          pstar = pstar1b;
          solver = solver1b; status = status1b;
        }
      }
    }
  }

  // Phase 2 (soft polish) adds tens of thousands of terms and its model
  // BUILD time is not governed by maxTimeInSeconds — with little budget
  // left the build alone can overrun the caller's watchdog, which kills
  // the worker and loses phase 1's placements entirely (observed: 1441-
  // card school, phase 1 FEASIBLE 1323, watchdog fired mid-build → the
  // caller fell back to a 924-card draft). Only polish with real room.
  const remainingAfterP1 = remainingTime();
  const roomForPolish = remainingAfterP1 > (cards.length <= 500 ? 4 : (useDraft ? 30 : 20));
  if (doQuality && pstar > 0 && !cancelled() && roomForPolish) buildSoftModel();
  if (doQuality && pstar > 0 && !cancelled() && roomForPolish && softTerms.length && (!useDraft || remainingTime() > 7)) {
    atLeast(m, sum(placed), pstar);
    for (const lock of patternLocks) if (solver.value(lock) > 0) m.addEquality(lock, 1);
    // Seed phase 2 with phase 1's solution so it starts from an incumbent
    // instead of re-discovering placement from scratch. (Improve mode already
    // carries its own hints — don't double-hint.)
    if (options.phase2Hints !== false) {
      delete m.proto().solutionHint;
      _hintedVars.clear();
      const val1 = (x) => { try { return solver.value(x); } catch { return 0; } };
      let nh = 0, nhr = 0;
      for (let ci = 0; ci < cards.length; ci++) {
        for (const [skey, avar] of assign[ci]) {
          const v = val1(avar) === 1 ? 1 : 0;
          hintOnce(avar, v);
          if (v === 1) {
            nh++;
            for (const r of cards[ci].rooms) {
              const yv = yroom.get(`${ci}|${skey}|${r}`);
              if (yv && val1(yv) === 1) { hintOnce(yv, 1); nhr++; }
            }
          }
        }
      }
      console.debug('PHASE 2 hints:', nh, 'card vars +', nhr, 'room vars');
    }
    const weightedTerms = softTerms.map(([w, v]) => LinearExpr.term(v, w));
    const softSum = weightedTerms.length ? LinearExpr.sum(weightedTerms) : 0;
    m.minimize(softSum);
    const solver2 = new CpSolver();
    // Phase 2 spends the REMAINING wall budget (phase 1 stopping early on
    // OPTIMAL leaves more polish time). 0.6 (was 0.9) leaves headroom for
    // the un-metered soft-model build + extraction so the caller's 1.3×
    // watchdog never fires mid-polish.
    const p2Cap = cards.length > 1000 ? 35 : Infinity;
    // Budgeted large-model polish (gap+education terms only) builds a far
    // smaller model than full extended-soft, so it can spend more of the
    // remaining wall budget and more workers within WASM RAM.
    const budgetedLarge = cards.length > 1000 && options.extSoft !== true;
    const p2Factor = cards.length <= 500 ? 0.92 : (budgetedLarge ? 0.85 : 0.6);
    solver2.parameters.maxTimeInSeconds = Math.min(p2Cap, Math.max(shareBudget ? 0.01 : 5, remainingTime() * p2Factor));
    // Cap Phase 2 workers on large models so parallel model clones stay within WASM RAM
    solver2.parameters.numSearchWorkers = cards.length > 1000 ? Math.min(numWorkers, budgetedLarge ? 4 : 2) : numWorkers;
    solver2.parameters.randomSeed = seed;
    let st2 = null;
    try {
      st2 = await solver2.solve(m);
    } catch (e) {
      console.error('PHASE 2 solve threw:', (e && e.message) || String(e));
    }
    console.debug('PHASE 2 status:', st2, 'wall:', st2 ? solver2.wallTime : 'n/a', 'terms:', softTerms.length);
    if (st2) elapsed += solver2.wallTime;
    if (st2 === 'MODEL_INVALID') {
      try { console.debug('PHASE 2 validator:', solver2.solutionInfo()); } catch (e) { console.error('PHASE 2 validator read failed:', String(e).slice(0, 120)); }
    }
    if (st2 === 'OPTIMAL' || st2 === 'FEASIBLE') {
      solver = solver2; status = st2;
    } else if (useDraft) {
      phase2Note = [phase2Note, "Polish returned no solution. Keeping the CP-SAT placement."].filter(Boolean).join(" ");
    }
  }

  // The WASM CpSolver.value() throws "missing numeric solution value" if asked
  // for a variable that presolve fixed/dropped from the solution vector (the
  // Python API tolerates this). Guard every read, and only extract when the
  // solver actually has a solution.
  const val = (x) => { try { return solver.value(x); } catch { return 0; } };
  const hasSolution = status === 'OPTIMAL' || status === 'FEASIBLE';
  const assignment = [];
  let nPlaced = 0;
  if (hasSolution) for (let ci = 0; ci < cards.length; ci++) {
    const card = cards[ci];
    if (val(placed[ci]) !== 1) continue;
    let chosen = null;
    for (const [skey, v] of assign[ci]) {
      if (val(v) === 1) { chosen = skey; break; }
    }
    if (!chosen) continue;
    const [d, p] = chosen.split(',').map(Number);
    let room = null;
    if (card.rooms.length) {
      for (const r of card.rooms) {
        if (val(yroom.get(`${ci}|${chosen}|${r}`)) === 1) { room = r; break; }
      }
    }
    // SchoolData stores one card per session; isLabDouble supplies the span.
    // Emitting the tail as a second card makes the editor render two doubles
    // and warm-starts the next solve with an extra, overlapping session.
    assignment.push({
      lessonId: card.lesson_id, day: d, period: p, classroomId: room,
      ...(card.explicitSpan ? { span: card.length } : {}),
      ...(card.weeks ? { weeks: card.weeks } : {}),
      ...(card.terms ? { terms: card.terms } : {}),
    });
    nPlaced++;
  }

  let softPenalty = 0;
  if (softTerms.length && hasSolution) {
    softPenalty = softTerms.reduce((acc, [w, v]) => acc + w * val(v), 0);
  }

  // Supervision duties (Group D): assign break duties from the final placement.
  let supervisions = [];
  let supervisionUnfilled = 0;
  try {
    if (hasSolution) {
      const sup = assignSupervisions(school, assignment);
      supervisions = sup.rows;
      supervisionUnfilled = sup.unfilled.length;
    }
  } catch (_) { /* duties are best-effort post-processing */ }

  return {
    status: 'OK',
    assignment,
    supervisions,
    stats: {
      placed: nPlaced,
      unplaced: totalCards - nPlaced,
      hardConflicts: 0,
      softScore: -softPenalty,
      cpStatus: status,
      objective: nPlaced,
      wallSec: Math.round(elapsed * 100) / 100,
      ...(phase2Note ? { phase2Note } : {}),
      ...(supervisions.length || supervisionUnfilled ? {
        supervisionAssigned: supervisions.length,
        supervisionUnfilled,
      } : {}),
      ...(unenforcedRelations.length ? {
        unenforcedRelations,
        unenforcedNote: `Not enforced by Best mode: ${unenforcedRelations.join(', ')}`,
      } : {}),
    },
    violations: [],
  };
}

// CLI entry — Node only. Guarded so importing this module in a browser worker
// (where `process` is undefined) doesn't throw at load.
const isMain = typeof process !== "undefined" && process.argv
  && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const { readFileSync } = await import('node:fs');
  const school = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const tl = Number(process.argv[3] || 90);
  const t0 = Date.now();
  const r = await buildAndSolve(school, { timeLimitSec: tl });
  const totalMs = Date.now() - t0;
  console.log(JSON.stringify(r.stats, null, 2));
  console.log('---');
  console.log('total wall (incl. JIT+import):', totalMs, 'ms');
  console.log('assignment rows:', r.assignment.length);

  const allCards = school.lessons.reduce((acc, L) => {
    const length = L.isLabDouble ? 2 : 1;
    const ppw = Number(L.periodsPerWeek) || 0;
    return acc + (ppw > 0 ? Math.max(1, Math.round(ppw / length)) : 0);
  }, 0);
  let doublesOk = 0, doublesBad = 0;
  const teaching = new Set(teachingPeriods(school));
  for (const a of r.assignment) {
    if (!school.lessons.find(l => l.id === a.lessonId)?.isLabDouble) continue;
    if (teaching.has(a.period) && teaching.has(a.period + 1)) doublesOk++;
    else doublesBad++;
  }
  console.log('total cards (expanded):', allCards);
  console.log('doubles placed contiguously:', doublesOk, '/ non-contig:', doublesBad);

  const subjectsByDay = new Map();
  for (const a of r.assignment) {
    const lesson = school.lessons.find((L) => L.id === a.lessonId);
    if (!lesson) continue;
    for (const c of lesson.classIds || []) {
      const k = `${c}|${lesson.subjectId}|${a.day}`;
      subjectsByDay.set(k, (subjectsByDay.get(k) || 0) + 1);
    }
  }
  let overCap3 = 0;
  for (const count of subjectsByDay.values()) if (count >= 3) overCap3++;
  console.log('(class,subject,day) buckets with >=3 same subject:', overCap3);
}
