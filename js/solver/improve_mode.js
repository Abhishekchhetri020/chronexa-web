/* Improve mode — warm-start soft-constraint quality optimizer.
 *
 * "Test" validates constraints without moving cards.
 * "Generate" runs the solver from scratch.
 * "Improve" takes the CURRENT timetable and lowers hard/soft penalties,
 *   teacher idle windows (gaps), and same-day subject stacking via
 *   single-card relocations + 2-card local-search swaps. Does NOT unplace cards.
 *
 * Exposed as window.ImproveMode.run(school, opts).
 */
(function (global) {
  "use strict";

  const DEFAULTS = {
    timeLimitSec: 15,
    maxSwapsTried: 5000,
    maxRounds: 3,
    targetImprovement: 0.05,
  };

  function getLessonMap(school) {
    if (school._idx && school._idx.lessonById) return school._idx.lessonById;
    return Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
  }

  function resolveLesson(lessonById, card) {
    if (!card) return null;
    const baseId = String(card.lessonId || "").replace(/#\d+$/, "");
    return lessonById[card.lessonId] || lessonById[baseId] || null;
  }

  function cardScore(school, card) {
    if (!window.SolverConstraints?.checkPlacement) return 0;
    const r = window.SolverConstraints.checkPlacement(
      school, card.lessonId, card.day, card.period, card.classroomId || null, card);
    let s = (r.hard || []).length * 100;
    s += (r.soft || []).length * 5;
    if (window.RelationEnforcer?.check) {
      const r2 = window.RelationEnforcer.check(school, card.lessonId, card.day, card.period, card);
      s += (r2.hard || []).length * 100;
      s += (r2.soft || []).length * 5;
    }
    return s;
  }

  function cardHardCount(school, card) {
    let h = 0;
    if (window.SolverConstraints?.checkPlacement) {
      const r = window.SolverConstraints.checkPlacement(
        school, card.lessonId, card.day, card.period, card.classroomId || null, card);
      h += (r.hard || []).length;
    }
    if (window.RelationEnforcer?.check) {
      const r2 = window.RelationEnforcer.check(school, card.lessonId, card.day, card.period, card);
      h += (r2.hard || []).length;
    }
    return h;
  }

  /** Count total idle windows (gaps between first & last period per teacher per day). */
  function countTeacherGaps(school) {
    const lessonById = getLessonMap(school);
    const busy = new Map();
    for (const c of (school.cards || [])) {
      if (c.day == null || c.period == null) continue;
      const lesson = resolveLesson(lessonById, c);
      if (!lesson) continue;
      const span = Math.max(1, c.span || 1);
      for (const tid of (lesson.teacherIds || [])) {
        const key = tid + "|" + c.day;
        let arr = busy.get(key);
        if (!arr) { arr = []; busy.set(key, arr); }
        for (let k = 0; k < span; k++) arr.push((c.period | 0) + k);
      }
    }
    let gaps = 0;
    for (const arr of busy.values()) {
      if (arr.length < 2) continue;
      let minP = Infinity, maxP = -Infinity;
      const uniq = new Set();
      for (const p of arr) {
        uniq.add(p);
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
      const spanLen = (maxP - minP + 1) - uniq.size;
      if (spanLen > 0) gaps += spanLen;
    }
    return gaps;
  }

  /** Count duplicate same-class, same-subject cards placed on the same day. */
  function countSubjectStacking(school) {
    const lessonById = getLessonMap(school);
    const seen = new Map();
    let stacks = 0;
    for (const c of (school.cards || [])) {
      if (c.day == null || c.period == null) continue;
      const lesson = resolveLesson(lessonById, c);
      if (!lesson || !lesson.subjectId) continue;
      for (const cid of (lesson.classIds || [])) {
        const key = cid + "|" + lesson.subjectId + "|" + c.day;
        const prev = seen.get(key) || 0;
        if (prev >= 1) stacks++;
        seen.set(key, prev + 1);
      }
    }
    return stacks;
  }

  function totalScore(school) {
    let s = 0;
    for (const c of (school.cards || [])) s += cardScore(school, c);
    s += countTeacherGaps(school) * 8;
    s += countSubjectStacking(school) * 6;
    return s;
  }

  function isMovable(school, card, lessonById) {
    if (!card || card.locked) return false;
    if ((card.span || 1) > 1) return false;
    const l = resolveLesson(lessonById, card);
    if (!l) return false;
    if (l.fixedDay != null || l.fixedPeriod != null) return false;
    if (l.isLabDouble || Math.max(l.lessonLength || 1, l.periodsPerCard || 1) > 1) return false;
    return true;
  }

  function hasSlotConflict(school, card, lesson, day, period, lessonById) {
    const cIds = new Set(lesson.classIds || []);
    const tIds = new Set(lesson.teacherIds || []);
    for (const other of (school.cards || [])) {
      if (other === card || other.day !== day) continue;
      const oSpan = Math.max(1, other.span || 1);
      if (period < other.period || period >= other.period + oSpan) continue;
      const ol = resolveLesson(lessonById, other);
      if (!ol) continue;
      if ((ol.teacherIds || []).some(t => tIds.has(t))) return true;
      if ((ol.classIds || []).some(c => cIds.has(c))) return true;
    }
    return false;
  }

  function tryRelocate(school, card, days, periods, lessonById, currentGlobal) {
    if (!isMovable(school, card, lessonById)) return null;
    const lesson = resolveLesson(lessonById, card);
    if (!lesson) return null;
    const origD = card.day, origP = card.period;
    const origHard = cardHardCount(school, card);
    let bestD = null, bestP = null, bestGlobal = currentGlobal;

    for (let d = 0; d < days; d++) {
      for (const p of periods) {
        if (d === origD && p === origP) continue;
        if (hasSlotConflict(school, card, lesson, d, p, lessonById)) continue;
        card.day = d;
        card.period = p;
        const newHard = cardHardCount(school, card);
        if (newHard <= origHard) {
          const g = totalScore(school);
          if (g < bestGlobal) {
            bestGlobal = g;
            bestD = d;
            bestP = p;
          }
        }
      }
    }

    if (bestD != null) {
      card.day = bestD;
      card.period = bestP;
      return bestGlobal;
    }
    card.day = origD;
    card.period = origP;
    return null;
  }

  function trySwap(school, a, b) {
    const beforeHard = cardHardCount(school, a) + cardHardCount(school, b);
    const before = cardScore(school, a) + cardScore(school, b);

    const tA = a.day, pA = a.period;
    const tB = b.day, pB = b.period;
    a.day = tB; a.period = pB;
    b.day = tA; b.period = pA;

    const afterHard = cardHardCount(school, a) + cardHardCount(school, b);
    const after = cardScore(school, a) + cardScore(school, b);

    if (afterHard <= beforeHard && after < before) return true;
    a.day = tA; a.period = pA;
    b.day = tB; b.period = pB;
    return false;
  }

  function compatibleForSwap(school, a, b, lessonById) {
    if (a === b || !a || !b) return false;
    if (!isMovable(school, a, lessonById) || !isMovable(school, b, lessonById)) return false;
    const la = resolveLesson(lessonById, a), lb = resolveLesson(lessonById, b);
    if (!la || !lb) return false;
    const sharedClass = (la.classIds || []).some(c => (lb.classIds || []).includes(c));
    const sharedTeacher = (la.teacherIds || []).some(t => (lb.teacherIds || []).includes(t));
    return sharedClass || sharedTeacher;
  }

  function run(school, opts) {
    school = school || (window.APP && window.APP.school);
    opts = Object.assign({}, DEFAULTS, opts || {});
    if (!school || !school.cards || school.cards.length < 2) {
      return { status: "NOTHING_TO_IMPROVE", before: 0, after: 0, improved: 0, swaps: 0, relocations: 0 };
    }
    const t0 = performance.now();
    const deadline = t0 + opts.timeLimitSec * 1000;
    const lessonById = getLessonMap(school);
    const days = school.daysPerWeek || 6;
    const teachingPeriods = (school.bell?.periods || [])
      .filter(p => p.isTeaching !== false && p.index > 0)
      .map(p => p.index);
    const periods = teachingPeriods;

    const startScore = totalScore(school);
    const gapsBefore = countTeacherGaps(school);
    let currentGlobal = startScore;
    let swapsMade = 0, relocationsMade = 0, attempts = 0;
    const cards = school.cards.slice();
    const snapshot = cards.map(c => ({ c, day: c.day, period: c.period }));

    const applySearch = () => {
      for (let round = 0; round < opts.maxRounds && performance.now() < deadline; round++) {
        let roundImproved = 0;
        cards.sort((a, b) => cardScore(school, b) - cardScore(school, a));

        // Pass A: single-card relocations to close teacher gaps & unstack subjects (only when bell periods are defined)
        const relocateLimit = periods.length ? Math.min(cards.length, 60) : 0;
        for (let i = 0; i < relocateLimit && performance.now() < deadline; i++) {
          if (attempts >= opts.maxSwapsTried) break;
          attempts++;
          const nextG = tryRelocate(school, cards[i], days, periods, lessonById, currentGlobal);
          if (nextG != null && nextG < currentGlobal) {
            currentGlobal = nextG;
            relocationsMade++;
            roundImproved++;
          }
        }

        // Pass B: 2-card swaps across the penalty spectrum
        for (let i = 0; i < cards.length && performance.now() < deadline; i++) {
          if (attempts >= opts.maxSwapsTried) break;
          const a = cards[i];
          const rest = cards.length - i - 1;
          const step = Math.max(1, Math.floor(rest / 20));
          const candidates = [];
          for (let j = i + 1; j < cards.length && candidates.length < 20; j += step) {
            candidates.push(cards[j]);
          }
          for (const b of candidates) {
            attempts++;
            if (!compatibleForSwap(school, a, b, lessonById)) continue;
            if (trySwap(school, a, b)) {
              swapsMade++;
              roundImproved++;
              if (opts.onSwap) try { opts.onSwap({ a, b, swapsMade }); } catch {}
              break;
            }
          }
        }
        currentGlobal = totalScore(school);
        if (roundImproved === 0) break;
      }
    };

    let endScore = startScore;
    const improve = () => {
      applySearch();
      endScore = totalScore(school);
      if (endScore > startScore) {
        for (const s of snapshot) { s.c.day = s.day; s.c.period = s.period; }
        endScore = startScore;
        swapsMade = 0;
        relocationsMade = 0;
      }
    };
    if (window.APP?.mutate && school === window.APP.school) window.APP.mutate("Improve timetable", improve);
    else improve();

    const improved = startScore - endScore;
    const gapsAfter = countTeacherGaps(school);
    if (window.APP?.audit?.append) {
      window.APP.audit.append({
        entity: "cards", op: "improve",
        before: startScore, after: endScore, improved,
        swaps: swapsMade, relocations: relocationsMade,
      });
    }
    return {
      status: improved > 0 ? "IMPROVED" : "NO_IMPROVEMENT",
      before: startScore,
      after: endScore,
      improved,
      swaps: swapsMade,
      relocations: relocationsMade,
      gapsBefore,
      gapsAfter,
      durationMs: Math.round(performance.now() - t0),
    };
  }

  window.addEventListener("app:improve", () => {
    const r = run();
    const msg = r.status === "IMPROVED"
      ? `✓ Improved by ${r.improved} (${r.swaps} swaps, ${r.relocations} relocations, gaps ${r.gapsBefore}→${r.gapsAfter} in ${Math.round(r.durationMs / 100) / 10}s).`
      : `No improvement found after ${r.swaps + r.relocations} moves (gaps: ${r.gapsAfter}).`;
    (window._chrxNotify || console.log)(msg);
  });

  global.ImproveMode = { run, countTeacherGaps, countSubjectStacking };
})(window);

export const ImproveMode = window.ImproveMode;
