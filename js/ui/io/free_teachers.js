/* Available teachers per period (gap #18) — pure computation shared by the
 * Excel cover sheet and the print template.
 *
 * A teacher is FREE in a (day, period) slot when they are not teaching
 * (span-expanded from the placed cards), not on a supervision duty
 * (classroomsupervisions rows, including generated ones merged on apply),
 * and not unavailable in their timeOff. Optional subject filter keeps only
 * teachers who teach that subject.
 */

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function spanOf(lesson, card) {
  return Math.max(1, (card && card.span) || lesson.lessonLength || lesson.periodsPerCard || (lesson.isLabDouble ? 2 : 1));
}

function timeOffUnavailable(teacher, day, period) {
  const off = teacher && teacher.timeOff;
  if (!off) return false;
  let mark = null;
  if (Array.isArray(off)) {
    const row = off[day];
    mark = Array.isArray(row) ? (row[period - 1] ?? null) : null;
  } else if (typeof off === "object") {
    mark = off[`${day}_${period}`] ?? null;
  }
  return mark === "unavailable" || mark === "blocked" || mark === 2 || mark === "2";
}

export function computeFreeTeachers(school, { subjectId = null } = {}) {
  const teachers = (school.teachers || [])
    .filter((t) => t && t.id != null)
    .filter((t) => !subjectId || (t.subjects || []).includes(subjectId));
  const teacherById = new Map(teachers.map((t) => [t.id, t]));
  const lessonById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const periods = ((school.bell && school.bell.periods) || [])
    .filter((p) => p && p.isTeaching !== false)
    .map((p) => Number(p.index))
    .filter(Number.isFinite);
  const periodList = periods.length ? periods : [1, 2, 3, 4, 5, 6, 7, 8];
  const ndays = Math.max(1, parseInt(school.daysPerWeek, 10) || (school.days || []).length || 6);

  const sameDayCount = new Map();
  for (const c of school.cards || []) {
    const k = `${c.lessonId}|${c.day}`;
    sameDayCount.set(k, (sameDayCount.get(k) || 0) + 1);
  }
  const busy = new Map(); // `${tid}|${day}|${period}` -> "teaching" (duty/off added later take precedence in reporting order)
  for (const c of school.cards || []) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson) continue;
    const span = spanOf(lesson, c);
    const rows = (span > 1 && sameDayCount.get(`${c.lessonId}|${c.day}`) === 1)
      ? Array.from({ length: span }, (_, i) => c.period + i)
      : [c.period];
    for (const tid of lesson.teacherIds || []) {
      for (const p of rows) busy.set(`${tid}|${c.day}|${p}`, "teaching");
    }
  }
  for (const s of school.classroomsupervisions || []) {
    if (s.teacherid == null || s.day == null || s.period == null) continue;
    busy.set(`${s.teacherid}|${s.day}|${s.period}`, "duty");
  }

  const slots = [];
  for (let d = 0; d < ndays; d++) {
    for (const p of periodList) {
      const free = [], teaching = [], duty = [], off = [];
      for (const t of teachers) {
        const state = busy.get(`${t.id}|${d}|${p}`) || (timeOffUnavailable(t, d, p) ? "off" : null);
        const entry = { id: t.id, name: t.name || t.short || t.id };
        if (state === "teaching") teaching.push(entry);
        else if (state === "duty") duty.push(entry);
        else if (state === "off") off.push(entry);
        else free.push(entry);
      }
      slots.push({ day: d, period: p, free, teaching, duty, off });
    }
  }
  return {
    days: Array.from({ length: ndays }, (_, i) => ({ index: i, label: DAY_NAMES[i] || `Day ${i + 1}` })),
    periods: periodList,
    slots,
    teachers: teachers.map((t) => ({ id: t.id, name: t.name || t.short || t.id, subjects: t.subjects || [] })),
    subjectId: subjectId || null,
  };
}

/** Sheet rows for the Excel cover sheet: one row per (day, period). */
export function freeTeacherSlotRows(data) {
  const rows = [["Day", "Period", "Free teachers", "Count", "On duty", "Time off"]];
  const names = (list) => list.map((t) => t.name).join(", ");
  for (const slot of data.slots) {
    const dayLabel = (data.days[slot.day] || {}).label || `Day ${slot.day + 1}`;
    rows.push([dayLabel, `P${slot.period}`, names(slot.free), slot.free.length, names(slot.duty), names(slot.off)]);
  }
  return rows;
}

/** Teacher × day grid rows (the classic matrix form). */
export function freeTeacherGridRows(data) {
  const rows = [["Teacher", "Day", ...data.periods.map((p) => `P${p}`)]];
  const bySlot = new Map(data.slots.map((s) => [`${s.day}|${s.period}`, s]));
  for (const t of data.teachers) {
    for (const day of data.days) {
      const row = [t.name, day.label];
      for (const p of data.periods) {
        const slot = bySlot.get(`${day.index}|${p}`);
        const hasT = (list) => list && list.some((x) => x.id === t.id);
        row.push(!slot ? "" : hasT(slot.duty) ? "duty" : hasT(slot.teaching) ? "booked" : hasT(slot.off) ? "off" : "free");
      }
      rows.push(row);
    }
  }
  return rows;
}
