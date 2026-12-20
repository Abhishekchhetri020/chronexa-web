/* Improve mode — warm-start quality optimizer.
 *
 * "Test" validates constraints without moving cards.
 * "Generate" runs the solver from scratch.
 * "Improve" takes the CURRENT timetable and lowers conflicts, soft penalties,
 *   teacher idle windows (gaps) and same-day repeats of a subject, by moving
 *   single cards to free slots and swapping pairs. It never unplaces cards and
 *   never moves locked, fixed or multi-period ones. Special days stay special:
 *   Saturday-only lessons are not spread over the week. A gap is never closed
 *   by giving a class the same subject more often in one day, by opening a gap
 *   in the class's own day, or by taking a class teacher out of their period.
 *
 * Moves are ranked by the gaps and repeats they remove, which is cheap to
 * count; only the best few are then checked against every rule.
 *
 * Exposed as window.ImproveMode.run(school, opts).
 */
import { cardPeriodReader } from "./card_patterns.js";
import { classPeriodClosed, classTeacherIdOf, parseClassTeacherGrid, schedulingView } from "./weekday_bells.js";
import { lessonSliceIndexes } from "./time_off.js";
import { checkPlacement as directCheckPlacement } from "./constraints.js";
import { check as directCheckRelations } from "./relation_enforcer.js";

(function (global) {
  "use strict";

  const DEFAULTS = {
    timeLimitSec: 4,
    maxSwapsTried: 5000,
    maxRounds: 6,
  };
  // The search runs on the page itself, so a longer limit would freeze it.
  const MAX_SEC = 5;
  const GAP_WEIGHT = 8;
  const REPEAT_WEIGHT = 6;
  const CHECKS_PER_CARD = 6;

  function getLessonMap(school) {
    if (school._idx && school._idx.lessonById) return school._idx.lessonById;
    return Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
  }

  function resolveLesson(lessonById, card) {
    if (!card) return null;
    const baseId = String(card.lessonId || "").replace(/#\d+$/, "");
    return lessonById[card.lessonId] || lessonById[baseId] || null;
  }

  /** Rule violations of one placed card: { hard, score }. */
  function cardIssues(school, card) {
    let hard = 0, soft = 0;
    const add = (r) => { hard += (r.hard || []).length; soft += (r.soft || []).length; };
    const checkP = (typeof window !== "undefined" && window.SolverConstraints?.checkPlacement) || directCheckPlacement;
    if (checkP) {
      add(checkP(school, card.lessonId, card.day, card.period, card.classroomId || null, card));
    }
    const checkR = (typeof window !== "undefined" && window.RelationEnforcer?.check) || directCheckRelations;
    if (checkR) {
      add(checkR(school, card.lessonId, card.day, card.period, card));
    }
    return { hard, score: hard * 100 + soft * 5 };
  }

  /** Who is busy when, kept up to date while cards move. */
  function occupancy(school, lessonById) {
    const periodsOf = cardPeriodReader(school.cards);
    const days = new Map();     // "t|teacher|day" or "c|class|day" -> Map(period -> cards)
    const subjects = new Map(); // "class|subject|day" -> cards
    const dayMap = (key) => {
      if (!days.has(key)) days.set(key, new Map());
      return days.get(key);
    };
    const shift = (lesson, day, periods, by) => {
      const bump = (map, key) => {
        const n = (map.get(key) || 0) + by;
        if (n) map.set(key, n); else map.delete(key);
      };
      for (const t of lesson.teacherIds || []) for (const p of periods) bump(dayMap(`t|${t}|${day}`), p);
      for (const c of lesson.classIds || []) {
        for (const p of periods) bump(dayMap(`c|${c}|${day}`), p);
        if (lesson.subjectId) bump(subjects, `${c}|${lesson.subjectId}|${day}`);
      }
    };
    for (const card of school.cards || []) {
      if (card.day == null || card.period == null) continue;
      const lesson = resolveLesson(lessonById, card);
      if (lesson) shift(lesson, card.day, periodsOf(lesson, card), 1);
    }
    const gapsIn = (key) => {
      const used = days.get(key);
      if (!used || used.size < 2) return 0;
      const list = [...used.keys()];
      return Math.max(...list) - Math.min(...list) + 1 - list.length;
    };
    return {
      shift,
      isFree(lesson, day, period) {
        const free = (kind, ids) => (ids || []).every(id => !days.get(`${kind}|${id}|${day}`)?.has(period));
        return free("t", lesson.teacherIds) && free("c", lesson.classIds);
      },
      teacherClash: (lesson, day, period) =>
        (lesson.teacherIds || []).some(t => (days.get(`t|${t}|${day}`)?.get(period) || 0) > 1),
      /** Gaps and repeats on the days these lessons touch. */
      costOf(lessons, onDays) {
        const keys = new Set(), classKeys = new Set(), pairs = new Set();
        for (const lesson of lessons) for (const day of onDays) {
          for (const t of lesson.teacherIds || []) keys.add(`t|${t}|${day}`);
          for (const c of lesson.classIds || []) {
            classKeys.add(`c|${c}|${day}`);
            pairs.add(`${c}|${lesson.subjectId}|${day}`);
          }
        }
        let gaps = 0, repeats = 0, classGaps = 0;
        for (const key of keys) gaps += gapsIn(key);
        for (const key of classKeys) classGaps += gapsIn(key);
        for (const pair of pairs) repeats += Math.max(0, (subjects.get(pair) || 0) - 1);
        return { repeats, classGaps, total: gaps * GAP_WEIGHT + repeats * REPEAT_WEIGHT };
      },
      gaps: () => [...days.keys()].reduce((sum, key) => sum + (key[0] === "t" ? gapsIn(key) : 0), 0),
      repeats: () => [...subjects.values()].reduce((sum, n) => sum + Math.max(0, n - 1), 0),
    };
  }

  /**
   * Which days are interchangeable for each class. A school often keeps a day
   * special (Saturday activities, a short Friday) without writing a rule, and
   * the timetable itself is the only sign of it. Two days are alike when they
   * share at least a third of their subjects, directly or through other days.
   * A day on which the class has no lessons is like no other.
   */
  function similarDays(school, lessonOf, days) {
    const subjectsOn = new Map(); // class -> [Set of subjects per day]
    for (const card of school.cards) {
      const lesson = lessonOf.get(card);
      for (const id of lesson?.classIds || []) {
        if (!subjectsOn.has(id)) subjectsOn.set(id, Array.from({ length: days }, () => new Set()));
        subjectsOn.get(id)[card.day]?.add(lesson.subjectId);
      }
    }
    const groupOf = new Map(); // class -> group number per day
    for (const [id, sets] of subjectsOn) {
      const group = sets.map((_, day) => day);
      for (let a = 0; a < days; a++) for (let b = a + 1; b < days; b++) {
        const shared = [...sets[a]].filter(subject => sets[b].has(subject)).length;
        if (shared && shared * 3 >= Math.min(sets[a].size, sets[b].size)) {
          const from = group[b], to = group[a];
          group.forEach((g, day) => { if (g === from) group[day] = to; });
        }
      }
      groupOf.set(id, group);
    }
    return (lesson, from, to) => from === to ||
      (lesson.classIds || []).every(id => groupOf.get(id)?.[from] === groupOf.get(id)?.[to]);
  }

  /**
   * Periods a class teacher should teach their own class ("class teacher
   * position"). Verification checks this for the whole class, so no check on a
   * single lesson sees it: a move may not take the class teacher out of one.
   */
  function classTeacherSlots(school) {
    const view = schedulingView(school);
    const slots = new Map(); // class -> { teacher, mandatory, isSlot(day, period) }
    for (const cls of view.classes || []) {
      const teacher = classTeacherIdOf(cls);
      const grid = parseClassTeacherGrid(cls.constraints?.classTeacherPos);
      if (!teacher || !Array.isArray(grid) || cls.constraints?.teacherPositionMode === "disabled") continue;
      const mandatory = cls.constraints?.teacherPositionMode === "mandatory";
      slots.set(cls.id, { teacher, mandatory, isSlot: (day, period) => grid[day]?.[period - 1] === "1" });
    }
    const slicesOf = (card, lesson) => {
      const effective = (card?.weeks || card?.terms)
        ? {
            ...lesson,
            ...(card.weeks ? { weeksDefId: undefined, weekMask: undefined, weeks: card.weeks } : {}),
            ...(card.terms ? { termsDefId: undefined, termMask: undefined, terms: card.terms } : {}),
          }
        : lesson;
      return lessonSliceIndexes(view, effective);
    };
    return (moves, lessonOf) => moves.every(([card, toDay, toPeriod]) => {
      const lesson = lessonOf.get(card);
      return (lesson.classIds || []).every(id => {
        const own = slots.get(id);
        if (!own) return true;
        const hasOwnTeacher = (lesson.teacherIds || []).includes(own.teacher);
        // 1. Mandatory mode: never place a non-class-teacher into a marked slot.
        if (own.mandatory && own.isSlot(toDay, toPeriod) && !hasOwnTeacher) return false;
        // 2. Never pull the class teacher out of a marked slot unless another
        //    class-teacher card covering all the same week/term slices moves in.
        if (!own.isSlot(card.day, card.period) || !hasOwnTeacher) return true;
        const needed = slicesOf(card, lesson);
        const covered = new Set();
        for (const [other, day, period] of moves) {
          if (other === card || day !== card.day || period !== card.period) continue;
          const ol = lessonOf.get(other);
          if (!(ol?.classIds || []).includes(id) || !(ol?.teacherIds || []).includes(own.teacher)) continue;
          for (const sl of slicesOf(other, ol)) covered.add(sl);
        }
        return needed.every(sl => covered.has(sl));
      });
    });
  }

  const countTeacherGaps = (school) => occupancy(school, getLessonMap(school)).gaps();
  const countSubjectStacking = (school) => occupancy(school, getLessonMap(school)).repeats();

  function isMovable(card, lesson) {
    if (!card || !lesson || card.locked || (card.span || 1) > 1) return false;
    if (lesson.fixedDay != null || lesson.fixedPeriod != null) return false;
    return !lesson.isLabDouble && Math.max(lesson.lessonLength || 1, lesson.periodsPerCard || 1) === 1;
  }

  function createSession(school, opts) {
    const t0 = performance.now();
    const deadline = t0 + Math.min(MAX_SEC, opts.timeLimitSec) * 1000;
    const isCancelled = () => Boolean(opts.signal?.aborted || (typeof opts.shouldCancel === "function" && opts.shouldCancel()));
    const lessonById = getLessonMap(school);
    const lessonOf = new Map(school.cards.map(card => [card, resolveLesson(lessonById, card)]));
    const busy = occupancy(school, lessonById);
    const days = school.daysPerWeek || 6;
    const periods = (school.bell?.periods || [])
      .filter(p => p.isTeaching !== false && p.index > 0).map(p => p.index);

    const mayMove = similarDays(school, lessonOf, days);
    const keepsClassTeacher = classTeacherSlots(school);

    const issues = new Map();
    const measure = () => {
      let hard = 0, score = busy.gaps() * GAP_WEIGHT + busy.repeats() * REPEAT_WEIGHT;
      for (const card of school.cards) {
        const found = cardIssues(school, card);
        issues.set(card, found);
        hard += found.hard;
        score += found.score;
      }
      return { hard, score };
    };
    const start = measure();
    const gapsBefore = busy.gaps();
    const stackBefore = busy.repeats();
    const snapshot = school.cards.map(card => ({ card, day: card.day, period: card.period }));
    const movable = school.cards.filter(card => card.day != null && card.period != null && isMovable(card, lessonOf.get(card)));
    const byClass = new Map(), byTeacher = new Map();
    for (const card of movable) {
      const lesson = lessonOf.get(card);
      for (const [map, ids] of [[byClass, lesson.classIds], [byTeacher, lesson.teacherIds]]) {
        for (const id of ids || []) {
          if (!map.has(id)) map.set(id, []);
          map.get(id).push(card);
        }
      }
    }
    let swapsMade = 0, relocationsMade = 0, attempts = 0, cancelled = false;

    const place = (card, day, period) => {
      const lesson = lessonOf.get(card);
      busy.shift(lesson, card.day, [card.period], -1);
      card.day = day;
      card.period = period;
      busy.shift(lesson, day, [period], 1);
    };
    /** Change in gaps and repeats if these [card, day, period] moves happen. */
    const tryMoves = (moves) => {
      const lessons = moves.map(([card]) => lessonOf.get(card));
      const onDays = new Set(moves.flatMap(([card, day]) => [card.day, day]));
      const back = moves.map(([card]) => [card, card.day, card.period]);
      const before = busy.costOf(lessons, onDays);
      const apply = (list) => list.forEach(([card, day, period]) => place(card, day, period));
      apply(moves);
      const after = busy.costOf(lessons, onDays);
      const delta = after.total - before.total;
      const worse = after.repeats > before.repeats || after.classGaps > before.classGaps;
      const clash = moves.some(([card, day, period]) => busy.teacherClash(lessonOf.get(card), day, period));
      return { delta, clash, worse, undo: () => apply(back) };
    };

    const restoreSnapshot = () => {
      for (const row of snapshot) { row.card.day = row.day; row.card.period = row.period; }
    };

    const improveCard = (card) => {
      if (isCancelled()) { cancelled = true; return false; }
      const lesson = lessonOf.get(card);
      const options = [];
      const consider = (moves) => {
        if (!moves.every(([c, day, period]) =>
          mayMove(lessonOf.get(c), c.day, day) &&
          (lessonOf.get(c)?.classIds || []).every(cid => !classPeriodClosed(school, cid, day, period)))) return;
        if (!keepsClassTeacher(moves, lessonOf)) return;
        const { delta, clash, worse, undo } = tryMoves(moves);
        undo();
        const trouble = moves.reduce((sum, [c]) => sum + issues.get(c).score, 0);
        if (!clash && !worse && (delta < 0 || trouble > 0)) options.push({ moves, delta });
      };
      for (let day = 0; day < days; day++) {
        for (const period of periods) if (busy.isFree(lesson, day, period)) consider([[card, day, period]]);
      }
      const partners = new Set((lesson.classIds || []).flatMap(id => byClass.get(id) || []));
      if (issues.get(card).score > 0) {
        for (const id of lesson.teacherIds || []) for (const other of byTeacher.get(id) || []) partners.add(other);
      }
      for (const other of partners) {
        if (other === card || other.lessonId === card.lessonId ||
            (other.day === card.day && other.period === card.period)) continue;
        consider([[card, other.day, other.period], [other, card.day, card.period]]);
      }
      options.sort((a, b) => a.delta - b.delta);
      for (const { moves } of options.slice(0, CHECKS_PER_CARD)) {
        if (isCancelled()) { cancelled = true; return false; }
        if (attempts >= opts.maxSwapsTried || performance.now() > deadline) return false;
        attempts++;
        const cards = moves.map(([c]) => c);
        const sum = (list, field) => list.reduce((total, found) => total + found[field], 0);
        const old = cards.map(c => cardIssues(school, c));
        const { delta, undo } = tryMoves(moves);
        const now = cards.map(c => cardIssues(school, c));
        if (sum(now, "hard") <= sum(old, "hard") && sum(now, "score") + delta < sum(old, "score")) {
          cards.forEach((c, i) => issues.set(c, now[i]));
          if (moves.length === 2) {
            swapsMade++;
            if (opts.onSwap) try { opts.onSwap({ a: cards[0], b: cards[1], swapsMade }); } catch {}
          } else relocationsMade++;
          return true;
        }
        undo();
      }
      return false;
    };

    const finalize = () => {
      if (cancelled || isCancelled()) {
        restoreSnapshot();
        return {
          status: "CANCELLED",
          before: start.score,
          after: start.score,
          improved: 0,
          swaps: 0,
          relocations: 0,
          gapsBefore,
          gapsAfter: gapsBefore,
          stackBefore,
          stackAfter: stackBefore,
          durationMs: Math.round(performance.now() - t0),
        };
      }
      let end = start;
      if (swapsMade + relocationsMade) end = measure();
      if (end.score > start.score || end.hard > start.hard) {
        // A move can hurt a third card. Undo everything in the same user
        // transaction, so Improve is never two history steps.
        restoreSnapshot();
        end = start;
        swapsMade = 0;
        relocationsMade = 0;
      }
      const improved = start.score - end.score;
      const gapsAfter = countTeacherGaps(school);
      const stackAfter = countSubjectStacking(school);
      if (!opts.preview && window.APP?.audit?.append) {
        window.APP.audit.append({
          entity: "cards", op: "improve",
          before: start.score, after: end.score, improved,
          swaps: swapsMade, relocations: relocationsMade,
        });
      }
      return {
        status: improved > 0 ? "IMPROVED" : "NO_IMPROVEMENT",
        before: start.score,
        after: end.score,
        improved,
        swaps: swapsMade,
        relocations: relocationsMade,
        gapsBefore,
        gapsAfter,
        stackBefore,
        stackAfter,
        durationMs: Math.round(performance.now() - t0),
      };
    };

    return {
      t0, deadline, isCancelled, movable, issues, improveCard, finalize,
      markCancelled() { cancelled = true; },
      budgetExhausted: () => attempts >= opts.maxSwapsTried || performance.now() > deadline,
      getAttempts: () => attempts,
    };
  }

  function run(school, opts) {
    school = school || (window.APP && window.APP.school);
    opts = Object.assign({}, DEFAULTS, opts || {});
    if (!school || !school.cards || school.cards.length < 2) {
      return { status: "NOTHING_TO_IMPROVE", before: 0, after: 0, improved: 0, swaps: 0, relocations: 0, gapsBefore: 0, gapsAfter: 0, stackBefore: 0, stackAfter: 0 };
    }
    const session = createSession(school, opts);
    let result = null;
    const improve = () => {
      for (let round = 0; round < opts.maxRounds; round++) {
        if (session.isCancelled()) { session.markCancelled(); break; }
        session.movable.sort((a, b) => session.issues.get(b).score - session.issues.get(a).score);
        let improved = 0;
        for (const card of session.movable) {
          if (session.isCancelled()) { session.markCancelled(); break; }
          if (session.budgetExhausted()) break;
          if (session.improveCard(card)) improved++;
        }
        if (!improved || session.isCancelled()) break;
      }
      result = session.finalize();
    };
    if (window.APP?.mutate && school === window.APP.school && !opts.preview) window.APP.mutate("Improve timetable", improve);
    else improve();
    return result;
  }

  async function runAsync(school, opts) {
    school = school || (window.APP && window.APP.school);
    opts = Object.assign({}, DEFAULTS, opts || {});
    if (!school || !school.cards || school.cards.length < 2) {
      return { status: "NOTHING_TO_IMPROVE", before: 0, after: 0, improved: 0, swaps: 0, relocations: 0, gapsBefore: 0, gapsAfter: 0, stackBefore: 0, stackAfter: 0 };
    }
    const yieldEvery = Math.max(1, Number(opts.yieldEvery) || 20);
    const yieldTick = () => new Promise(resolve => setTimeout(resolve, 0));
    const session = createSession(school, opts);
    for (let round = 0; round < opts.maxRounds; round++) {
      if (session.isCancelled()) { session.markCancelled(); break; }
      session.movable.sort((a, b) => session.issues.get(b).score - session.issues.get(a).score);
      let improved = 0;
      let sinceYield = 0;
      for (const card of session.movable) {
        if (session.isCancelled()) { session.markCancelled(); break; }
        if (session.budgetExhausted()) break;
        if (session.improveCard(card)) improved++;
        sinceYield++;
        if (sinceYield >= yieldEvery) {
          sinceYield = 0;
          await yieldTick();
        }
      }
      if (!improved || session.isCancelled() || session.budgetExhausted()) break;
      await yieldTick();
    }
    return session.finalize();
  }

  window.addEventListener("app:improve", () => {
    const r = run();
    const msg = r.status === "IMPROVED"
      ? `✓ Improved by ${r.improved} (${r.swaps} swaps, ${r.relocations} relocations, gaps ${r.gapsBefore}→${r.gapsAfter} in ${Math.round(r.durationMs / 100) / 10}s).`
      : `No improvement found after ${r.swaps + r.relocations} moves (gaps: ${r.gapsAfter}).`;
    (window._chrxNotify || console.log)(msg);
  });

  global.ImproveMode = { run, runAsync, countTeacherGaps, countSubjectStacking };
})(window);

export const ImproveMode = window.ImproveMode;
