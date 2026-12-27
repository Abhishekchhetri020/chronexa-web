// "No free period in the middle of a day" does not stop a class day from
// starting at period 3. After a run, pull such days up to the first period:
// a move is kept only when nothing it touches clashes or breaks a rule more.
import { classesNoGapsOn } from "../../solver/constraints.js";
import { legacyCardSpan } from "../../solver/card_patterns.js";

export function startDaysOnTime(school, assignment, verifier, budgetMs = 1500) {
  const periods = (school.bell?.periods || []).filter(p => p.isTeaching !== false).map(p => p.index);
  if (!Array.isArray(assignment) || !periods.length || !verifier?.collectViolations) return assignment;
  const lessons = new Map((school.lessons || []).map(l => [l.id, l]));
  // A class may ask to start late ("second period"), or switch the rule off.
  const lead = new Map();
  for (const c of school.classes || []) {
    const own = c.constraints?.m_nManualnyBlok;
    const gapless = own != null && own !== "" ? Number(own) > 0 : classesNoGapsOn(school);
    if (gapless) lead.set(c.id, c.constraints?.m_bDruheHodiny ? 1 : 0);
  }
  const span = c => Number(c.span) || (lessons.get(c.lessonId)?.cardPatterns?.length ? 1 : legacyCardSpan(lessons.get(c.lessonId)));
  const spots = c => Array.from({ length: span(c) }, (_, i) => periods.indexOf(c.period + i));
  const locked = (school.cards || []).filter(c => c.locked);
  const fixed = c => c.weeks || c.terms || locked.some(l => l.lessonId === c.lessonId && l.day === c.day && l.period === c.period);
  const uses = c => {
    const l = lessons.get(c.lessonId) || {};
    return [...(l.classIds || []), ...(l.teacherIds || []), l.teacherId, c.classroomId].filter(Boolean);
  };
  const broken = cards => {
    let hard = 0, all = 0;
    for (const v of verifier.collectViolations({ ...school, cards })) {
      all++;
      if (v.severity === "hard") hard++;
    }
    return { hard, all };
  };

  // Each row of cards back to back from its position: any lesson still to place, one row after another.
  const arrange = (rows, others) => {
    const next = new Map(), taken = [...others];
    let tries = 0;
    const place = (r, i, left) => {
      if (!left.length) return ++r === rows.length || place(r, rows[r].from, rows[r].cards);
      for (const c of left) {
        const n = span(c);
        if (++tries > 20000 || i + n > periods.length) return false;
        if (periods[i] + n - 1 !== periods[i + n - 1]) continue; // no double across a break
        const at = Array.from({ length: n }, (_, k) => i + k), used = uses(c);
        if (taken.some(o => o.at.some(p => at.includes(p)) && o.used.some(u => used.includes(u)))) continue;
        next.set(c, { ...c, period: periods[i] });
        taken.push({ at, used });
        if (place(r, i + n, left.filter(x => x !== c))) return true;
        taken.pop();
        next.delete(c);
      }
      return false;
    };
    return place(0, rows[0].from, rows[0].cards) ? next : null;
  };
  // Refill the day of these classes; keep it only if nothing is broken more.
  const classesOf = c => lessons.get(c.lessonId)?.classIds || [];
  const refill = (cards, day, ids) => {
    const rows = ids.map(id => ({ from: lead.get(id), cards: cards.filter(c => c.day === day && classesOf(c).includes(id)) }))
      // A day with a locked or shared lesson stays as it is.
      .filter(r => r.cards.length && r.cards.every(c => !fixed(c) && (ids.length === 1 || classesOf(c).length === 1)));
    if (!rows.length) return null;
    const moving = new Set(rows.flatMap(r => r.cards));
    const next = arrange(rows, cards.filter(c => c.day === day && !moving.has(c)).map(c => ({ at: spots(c), used: uses(c) })));
    if (!next) return null;
    const trial = cards.map(c => next.get(c) || c);
    before ||= broken(cards);
    const after = broken(trial);
    if (after.hard > before.hard || after.all > before.all) return null;
    before = after;
    return trial;
  };

  let cards = assignment, before = null, moved = true;
  const until = performance.now() + budgetMs;
  while (moved) {
    moved = false;
    for (const [classId, allowed] of lead) {
      for (let day = 0; day < (school.daysPerWeek || 6); day++) {
        if (performance.now() > until) return cards;
        const starts = cards.filter(c => c.day === day && classesOf(c).includes(classId)).map(c => periods.indexOf(c.period));
        if (!starts.length || Math.min(...starts) <= allowed) continue;
        // This class alone, or, when its teachers are busy, the whole day together.
        const trial = refill(cards, day, [classId]) ||
          refill(cards, day, [classId, ...[...lead.keys()].filter(id => id !== classId)]);
        if (trial) { cards = trial; moved = true; }
      }
    }
  }
  return cards;
}
