import { effectiveDayRows, timetableCardId, teacherOffAt } from "./planner_model.js";
import { dateToDay, dayOf } from "./date_rules.js";

export { dateToDay, dayOf };

export function isDatedHoliday(school, date) {
  return (school.holidays || []).some((h) =>
    h?.startDate && date >= h.startDate && date <= (h.endDate || h.startDate));
}

export function coverDates(school, start, end) {
  const from = new Date(`${start}T00:00:00Z`);
  const until = new Date(`${end}T00:00:00Z`);
  if (!Number.isFinite(+from) || !Number.isFinite(+until) ||
      from.toISOString().slice(0, 10) !== start || until.toISOString().slice(0, 10) !== end ||
      until < from || (until - from) / 86400000 >= 366) return null;
  const weekdays = new Set((school.cards || []).map((card) => Number(card.day)));
  const dates = [];
  for (const day = from; day <= until; day.setUTCDate(day.getUTCDate() + 1)) {
    const date = day.toISOString().slice(0, 10);
    if (weekdays.has(dayOf(school, date)) && !isDatedHoliday(school, date)) dates.push(date);
  }
  return dates;
}

export function absentAt(plan, teacherId, period) {
  if (!plan.absent.includes(teacherId)) return false;
  const range = /^(\d+)\s*-\s*(\d+)$/.exec(plan.absentPeriods?.[teacherId] || "");
  return !range || (period >= Number(range[1]) && period <= Number(range[2]));
}

export function teachingPeriods(school) {
  const bells = school.bell?.periods || [];
  return bells.length
    ? bells.map((p, i) => ({ ...p, index: Number(p.index ?? i + 1) }))
      .filter((p) => !p.isBreak && p.isTeaching !== false).map((p) => p.index)
    : Array.from({ length: school.periodsPerDay || 8 }, (_, i) => i + 1);
}

export function shiftConflict(school, plan, slot, period) {
  if (!teachingPeriods(school).includes(period)) return "Choose a teaching period.";
  if (slot.status === "CANCELLED") return "Restore this lesson before moving it.";
  const wanted = (slot.teacherIds || [slot.absentTeacherId]).filter((id) =>
    id && !absentAt(plan, id, period));
  if (slot.substituteTeacherId && absentAt(plan, slot.substituteTeacherId, period)) {
    return `${slot.substituteTeacher} is absent in P${period}.`;
  }
  if (slot.substituteTeacherId && (slot.lessonAction || absentAt(plan, slot.absentTeacherId, period))) {
    wanted.push(slot.substituteTeacherId);
  }
  const classes = slot.classIds || [slot.classId];
  const idx = school._idx || {};
  for (const id of new Set(wanted)) {
    const teacher = idx.teacherById?.[id] || (school.teachers || []).find((t) => t.id === id);
    const name = teacher?.name || id;
    if (teacherOffAt(teacher, plan.day, period)) return `${name} is unavailable in P${period}.`;
    if ((school.classroomsupervisions || []).some((duty) =>
      (duty.teacherId || duty.teacherid) === id && +duty.day === plan.day && +duty.period === period)) {
      return `${name} already has supervision duty in P${period}.`;
    }
  }
  for (const row of effectiveDayRows(school, plan)) {
    if (timetableCardId(row.card) === slot.cardId || +row.card.period !== period) continue;
    const classId = row.classIds.find((id) => classes.includes(id));
    if (classId) return `${idx.classById?.[classId]?.name || classId} already has a lesson in P${period}.`;
    if (slot.classroomId && row.card.classroomId === slot.classroomId) {
      return `${idx.classroomById?.[slot.classroomId]?.name || "The classroom"} is already in use in P${period}.`;
    }
    const teacherId = row.teacherIds.find((id) => wanted.includes(id));
    if (teacherId) return `${idx.teacherById?.[teacherId]?.name || teacherId} already has a lesson in P${period}.`;
  }
  return null;
}

export function describeAssignment(row) {
  if (row.cancelled) return row.cancellationReason ? `Cancelled — ${row.cancellationReason}` : "Cancelled";
  if (row.status === "RESCHEDULE") return "Reschedule";
  if (row.extra) return row.teacher ? `Extra lesson: ${row.teacher}` : "Extra lesson";
  if (row.lessonChange) {
    const text = row.changeText || "Lesson changed";
    if (row.chosen) return `${row.chosen.teacher}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
    return text;
  }
  if (row.chosen) {
    const base = row.supervised ? `${row.chosen.teacher} (supervision)` : row.chosen.teacher;
    if (!row.roomChange) return base;
    return row.newRoom ? `${base}, room ${row.newRoom}` : `${base}, another room needed`;
  }
  if (row.status === "SHIFTED") return row.originalTeacher || "Original teacher";
  if (row.roomChange) return row.newRoom ? `Room changed to ${row.newRoom}` : "Another room needed";
  return "Substitute still needed";
}

export function describePeriod(row) {
  return row.movedFrom == null ? `P${row.period}` : `P${row.movedFrom} → P${row.period}`;
}

export function publicationContent(school, plan) {
  const names = school._idx || {};
  const teacherName = (id) => names.teacherById?.[id]?.name || id;
  const rows = plan.assignments.map((row) => ({
    period: describePeriod(row),
    className: row.classSection,
    subject: row.subject,
    original: row.originalTeacher,
    action: describeAssignment(row),
    assigneeId: row.chosen?.teacherId || null,
    classWork: row.classWork || "",
  }));
  const acting = Object.entries(plan.actingCT || {}).map(([classId, id]) => ({
    className: names.classById?.[classId]?.name || classId,
    teacher: teacherName(id),
  }));
  const ids = new Set(Object.values(plan.actingCT || {}));
  for (const slot of plan.slots) {
    if (slot.substituteTeacherId) ids.add(slot.substituteTeacherId);
    if (slot.movedFrom != null && slot.status !== "CANCELLED") {
      for (const id of slot.teacherIds || []) {
        if (!absentAt(plan, id, slot.period)) ids.add(id);
      }
    }
  }
  const teachers = Array.from(ids).sort().map((id) => ({ id, name: teacherName(id) }));
  return { schoolName: school.schoolName || "School", date: plan.date, rows, acting, teachers };
}

export function savePublication(school, content, timestamp) {
  const existing = getPublication(school, content.date);
  if (publicationIsCurrent(existing, content)) return existing;
  const published = { ...content, publishedAt: timestamp, responses: {} };
  school.substitutionPublications = { ...school.substitutionPublications, [content.date]: published };
  return published;
}

export function getPublication(school, date) {
  return school.substitutionPublications?.[date] || null;
}

export function publicationIsCurrent(published, content) {
  if (!published) return false;
  const { publishedAt, confirmedAt, responses, ...saved } = published;
  return JSON.stringify(saved) === JSON.stringify(content);
}

export function saveResponse(published, teacherId, response) {
  if (!published?.teachers.some((t) => t.id === teacherId) ||
      !["confirmed", "declined", "pending"].includes(response)) return false;
  published.responses = { ...published.responses, [teacherId]: response };
  return true;
}

/**
 * messageData(school, plan) → what each teacher should be told:
 *   [{ teacherId, teacher, rows: [{ period, movedFrom, classSection, subject,
 *      originalTeacher, action, classWork, own }] }]
 * One entry per teacher who takes a lesson or whose own lesson moved; sorted
 * by teacher name. The class work text is in every row.
 */
export function messageData(school, plan) {
  const names = school._idx || {};
  const teacherName = (id) => names.teacherById?.[id]?.name || id;
  const absent = new Set(plan.absent || []);
  const people = new Map();
  const of = (id) => {
    if (!people.has(id)) people.set(id, { teacherId: id, teacher: teacherName(id), rows: [] });
    return people.get(id);
  };
  for (const row of plan.assignments || []) {
    if (row.chosen) {
      of(row.chosen.teacherId).rows.push({
        period: row.period, movedFrom: row.movedFrom ?? null, classSection: row.classSection,
        subject: row.subject, originalTeacher: row.originalTeacher,
        action: describeAssignment(row), classWork: row.classWork || "", own: false,
      });
    }
    if (row.movedFrom != null && !row.cancelled) {
      for (const id of row.teacherIds || []) {
        if (!id || absent.has(id) || id === row.chosen?.teacherId) continue;
        of(id).rows.push({
          period: row.period, movedFrom: row.movedFrom ?? null, classSection: row.classSection,
          subject: row.subject, originalTeacher: row.originalTeacher,
          action: describeAssignment(row), classWork: row.classWork || "", own: true,
        });
      }
    }
  }
  return [...people.values()].sort((a, b) => String(a.teacher).localeCompare(String(b.teacher)));
}
