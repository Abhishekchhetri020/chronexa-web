/* One day as the board needs it: the plan, who is busy when, and how each lesson stands.
 * Nothing here writes. */
import { effectiveDayRows, teacherOffAt } from "../../ui/substitution/planner_model.js";
import { absentAt } from "../../ui/substitution/lifecycle_model.js";
import { teacher, teacherName, className, subject, teachingPeriods, clock, longDate, plural } from "../core/kit.js";

export const isDone = s => (s.status === "FILLED" || s.status === "SUPERVISED") && !!s.substituteTeacherId;
export const isOpen = s => !!s.absentTeacherId && (s.status === "PENDING" || s.status === "RESCHEDULE");
export const needsCover = s => !!s.absentTeacherId && s.status !== "CANCELLED" && s.status !== "SHIFTED";

export function readDay(ctx) {
  const school = ctx.school, date = ctx.date, P = window.SmartPlanner;
  const plan = window.Substitution.buildPlan(school, date, { skipProjection: true });
  const rows = P.timetableRows(school), periods = teachingPeriods(school);
  const d = { ctx, school, date, plan, rows, periods, slots: plan.slots, away: plan.absent };
  d.absentAt = (id, p) => absentAt(plan, id, p);
  d.name = id => teacherName(school, id);
  d.short = id => subject(school, id)?.abbr || subject(school, id)?.short || subject(school, id)?.name || "";
  /** A subject in seven letters or fewer, for one small cell: initials, or the first five. */
  const tiny = id => {
    const s = d.short(id);
    if (s.length <= 7) return s;
    const words = s.split(/[\s/&()-]+/).filter(Boolean);
    return words.length > 1 ? words.map(w => w.length <= 2 ? w : w[0]).join("").toUpperCase().slice(0, 6) : `${s.slice(0, 5)}.`;
  };
  const named = (kind, ids) => {
    const all = [...new Set(ids)], short = [...new Set(all.map(tiny))], joined = short.join("/");
    return { kind, label: joined.length <= 7 ? joined : `${short[0]} +${short.length - 1}`, full: [...new Set(all.map(id => subject(school, id)?.name || d.short(id)))].join(", ") };
  };
  d.classes = ids => ids.map(id => className(school, id)).filter(Boolean).join(", ");
  /** A combined lesson names many classes: two of them and how many more. */
  d.brief = (ids, keep = 2) => ids.length > keep + 1 ? `${d.classes(ids.slice(0, keep))} +${ids.length - keep}` : d.classes(ids);
  d.time = (classId, p) => clock(school, classId || school.classes?.[0]?.id, plan.day, p);
  d.open = d.slots.filter(isOpen);
  d.need = d.slots.filter(needsCover);

  // Lessons of the day as they stand (cancelled and moved applied), before any cover.
  let lessons = null, covers = null;
  const build = () => {
    lessons = new Map(); covers = new Map();
    const bare = { ...plan, slots: d.slots.map(s => ({ ...s, substituteTeacherId: null })) };
    for (const row of effectiveDayRows(school, bare, rows)) {
      for (const id of row.teacherIds) {
        const key = `${id}|${row.card.period}`;
        if (!lessons.has(key)) lessons.set(key, []);
        lessons.get(key).push(row);
      }
    }
    for (const s of d.slots) if (isDone(s)) {
      const key = `${s.substituteTeacherId}|${s.period}`;
      if (!covers.has(key)) covers.set(key, []);
      covers.get(key).push(s);
    }
  };
  const duty = new Set((school.classroomsupervisions || []).filter(x => +x.day === plan.day).map(x => `${x.teacherId || x.teacherid}|${+x.period}`));
  /** What a teacher is doing in a period: away, cover, lesson, duty, off or free. */
  d.cell = (id, p) => {
    if (!lessons) build();
    if (d.absentAt(id, p)) return { kind: "away", label: "" };
    const cover = covers.get(`${id}|${p}`);
    if (cover) return { kind: "cover", label: d.brief(cover.flatMap(s => s.classIds || [s.classId]), 1), slot: cover[0] };
    const own = lessons.get(`${id}|${p}`);
    if (own) return { kind: "lesson", label: d.brief([...new Set(own.flatMap(r => r.classIds))], 1), rows: own };
    if (duty.has(`${id}|${p}`)) return { kind: "duty", label: "Duty" };
    if (teacherOffAt(teacher(school, id), plan.day, p)) return { kind: "off", label: "" };
    return { kind: "free", label: "" };
  };
  /** The class's own day, one entry per period. */
  d.classCell = (classId, p) => {
    const here = rows.filter(r => r.card.day === plan.day && r.classIds.includes(classId));
    const slots = d.slots.filter(s => (s.classIds || [s.classId]).includes(classId));
    const gone = slots.filter(s => s.period === p && s.status === "CANCELLED");
    if (gone.length) return named("cancel", [gone[0].subjectId]);
    const added = slots.find(s => s.period === p && s.extra);
    if (added) return named("lesson", [added.subjectId]);
    const movedIn = slots.find(s => s.period === p && s.movedFrom != null);
    if (movedIn) return named("lesson", [movedIn.subjectId]);
    const movedOut = new Set(slots.filter(s => s.movedFrom != null).map(s => s.cardId));
    const own = here.filter(r => r.card.period === p && !movedOut.has(r.card.cardId || r.card.id || `placed_${r.card.lessonId}_${r.card.day}_${r.card.period}`));
    return own.length ? named("lesson", own.map(r => r.subjectId)) : { kind: "free", label: "" };
  };
  const recent = P.recentLoad(school, date);
  d.load = id => {
    let lessonsToday = 0, coversToday = 0;
    for (const p of periods) {
      const kind = d.cell(id, p).kind;
      if (kind === "lesson") lessonsToday++;
      if (kind === "cover") coversToday++;
    }
    return { today: lessonsToday, covers: coversToday, week: (recent[id] || 0) + coversToday };
  };
  d.loadText = id => {
    const l = d.load(id);
    return `${plural(l.today, "lesson")} today, ${plural(l.week, "cover")} this week`;
  };
  d.teaching = new Set(rows.flatMap(r => r.teacherIds));
  d.free = p => (school.teachers || []).filter(t => d.teaching.has(t.id) && d.cell(t.id, p).kind === "free");

  /** Plain-word limits the school set for one teacher, broken by one more cover. */
  d.ruleWarnings = id => {
    const rule = school.coverRules?.teachers?.[id];
    if (!rule) return [];
    const out = [], l = d.load(id);
    if (rule.never) out.push("Marked as not to be asked");
    if (rule.maxDay != null && l.covers >= rule.maxDay) out.push(`Their limit is ${plural(rule.maxDay, "cover")} a day`);
    if (rule.maxWeek != null && l.week >= rule.maxWeek) out.push(`Their limit is ${plural(rule.maxWeek, "cover")} a week`);
    return out;
  };
  d.keepWhy = s => (school.coverRules?.keep || []).find(k => (k.teacherId || k.classId || k.subjectId) &&
    (!k.teacherId || k.teacherId === s.absentTeacherId) && (!k.classId || (s.classIds || []).includes(k.classId)) &&
    (!k.subjectId || k.subjectId === s.subjectId))?.why;

  /** Classes whose whole day is cancelled: [{ id, why }]. */
  d.classesAway = () => (school.classes || []).flatMap(c => {
    const gone = d.slots.filter(s => (s.classIds || []).includes(c.id) && s.status === "CANCELLED");
    if (!gone.length) return [];
    const all = rows.filter(r => r.card.day === plan.day && r.classIds.length === 1 && r.classIds[0] === c.id);
    const ids = new Set(gone.map(s => s.cardId));
    const whole = all.length && all.every(r => ids.has(r.card.cardId || r.card.id || `placed_${r.card.lessonId}_${r.card.day}_${r.card.period}`));
    return whole ? [{ id: c.id, why: gone[0].cancellationReason }] : [];
  });
  d.partText = id => {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(plan.absentPeriods?.[id] || "");
    if (!range) return "Whole day";
    const [a, b] = [Number(range[1]), Number(range[2])];
    if (a === periods[0]) return `Comes after period ${b}`;
    if (b === periods.at(-1)) return `Leaves before period ${a}`;
    return a === b ? `Away in period ${a}` : `Away periods ${a} to ${b}`;
  };
  d.title = () => longDate(date).replace(/ \d{4}$/, "");
  return d;
}
