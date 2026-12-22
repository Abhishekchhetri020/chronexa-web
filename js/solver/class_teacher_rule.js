// "Class teacher in these periods": what the rule can ask for, shared by the
// solver, the checker and the warning before solving, so they cannot disagree.
import { classTeacherIdOf, parseClassTeacherGrid, weekdayClosed } from "./weekday_bells.js";
import { lessonSpans } from "./card_patterns.js";
import { parallelMembers } from "./parallel_subgroups.js";
import { timeOffState, UNAVAILABLE } from "./time_off.js";

/** Lessons that run beside the class teacher's own lesson in this class (Urdu
 * beside the class teacher's Hindi). They belong in a marked period. */
export function besideClassTeacher(school, cls) {
  const teacher = classTeacherIdOf(cls);
  const out = new Set();
  if (!teacher) return out;
  let byId = null;
  for (const relation of school.relations || []) {
    if (!relation || relation.disabled || relation.typ !== "n_18") continue;
    byId ||= new Map((school.lessons || []).map(l => [l.id, l]));
    const members = parallelMembers(relation, byId).filter(l => l.classIds?.includes(cls.id));
    if (!members.some(l => l.teacherIds?.includes(teacher))) continue;
    for (const l of members) if (!l.teacherIds?.includes(teacher)) out.add(l.id);
  }
  return out;
}

/**
 * How many marked periods the class teacher's own lessons can fill.
 * marked   [{ day, period }] periods ticked for this class
 * dead     the marked periods none of those lessons may use (time off)
 * able     ids of the lessons that may use at least one marked period
 * lessons  how many cards those lessons have
 * fillable the most marked periods that can be filled at the same time
 */
export function classTeacherLoad(school, cls) {
  const teacher = classTeacherIdOf(cls);
  const grid = parseClassTeacherGrid(cls?.constraints?.classTeacherPos);
  const days = school.daysPerWeek || 6;
  const periods = school.periodsPerDay || school.bell?.periods?.length || 0;
  const marked = [];
  (Array.isArray(grid) ? grid : []).slice(0, days).forEach((row, day) => {
    for (let i = 0; i < Math.min(String(row || "").length, periods || Infinity); i++)
      if (row[i] === "1") marked.push({ day, period: i + 1 });
  });
  const load = { teacher, marked, dead: [], able: new Set(), lessons: 0, fillable: 0 };
  if (!teacher || !marked.length) return load;

  const slotOf = new Map(marked.map((s, i) => [s.day + "|" + s.period, i]));
  const byId = rows => id => (rows || []).find(row => row.id === id);
  const teacherOf = byId(school.teachers), classOf = byId(school.classes), subjectOf = byId(school.subjects);
  const cards = []; // each: the marked periods this card could fill
  for (const lesson of school.lessons || []) {
    if (!lesson.classIds?.includes(cls.id) || !lesson.teacherIds?.includes(teacher)) continue;
    const owners = [...lesson.teacherIds.map(teacherOf), ...lesson.classIds.map(classOf), subjectOf(lesson.subjectId)]
      .filter(owner => owner?.timeOff);
    const open = (day, period) => !weekdayClosed(school, day, period)
      && !owners.some(owner => timeOffState(owner.timeOff, day, period) === UNAVAILABLE);
    const bySpan = new Map();
    for (const span of lessonSpans(lesson)) {
      if (!bySpan.has(span)) {
        const reach = new Set();
        let most = 0;
        for (const { day, period } of marked) for (let start = Math.max(1, period - span + 1); start <= period; start++) {
          if (periods && start + span - 1 > periods) continue;
          const cells = Array.from({ length: span }, (_, k) => start + k);
          if (!cells.every(p => open(day, p))) continue;
          const hits = cells.map(p => slotOf.get(day + "|" + p)).filter(i => i !== undefined);
          hits.forEach(i => reach.add(i));
          most = Math.max(most, hits.length);
        }
        bySpan.set(span, { reach: [...reach], most });
      }
      const { reach, most } = bySpan.get(span);
      if (!reach.length) continue;
      load.able.add(lesson.id);
      load.lessons++;
      for (let k = 0; k < most; k++) cards.push(reach);
    }
  }

  // Match cards to marked periods (augmenting paths; a class has few of either).
  const cardAt = new Array(marked.length).fill(-1);
  const place = (card, seen) => cards[card].some(slot => {
    if (seen.has(slot)) return false;
    seen.add(slot);
    if (cardAt[slot] >= 0 && !place(cardAt[slot], seen)) return false;
    cardAt[slot] = card;
    return true;
  });
  cards.forEach((_, card) => { if (place(card, new Set())) load.fillable++; });
  const reachable = new Set(cards.flat());
  load.dead = marked.filter((_, i) => !reachable.has(i));
  return load;
}

/** "Mr. Nikhil has 5 lessons for 6 marked periods" — null when all can be filled. */
export function classTeacherShortfall(school, cls, load = classTeacherLoad(school, cls)) {
  if (!load.teacher || load.fillable >= load.marked.length) return null;
  const name = (school.teachers || []).find(t => t.id === load.teacher)?.name || "The class teacher";
  const s = n => (n === 1 ? "" : "s");
  return `${name} has ${load.lessons} lesson${s(load.lessons)} that can use the ${load.marked.length} marked period${s(load.marked.length)}`
    + (load.lessons >= load.marked.length ? `, but time off leaves only ${load.fillable} open` : "");
}
