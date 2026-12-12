/* Live teacher contract totals (gap #15) — pure computation shared by the
 * Lessons-dialog sidebar. A teacher's contract is the optional
 * min/max periods-per-week fields (top-level or in teacher.constraints,
 * several aSc spellings accepted). Without a contract max, the limit shown
 * is timetable capacity: total slots minus time-off unavailable slots minus
 * supervision duty slots already assigned to that teacher. */

function num(v) {
  if (v == null || v === "" || v === "*" || v === "i") return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function contractLimitOf(teacher, which) {
  if (!teacher) return null;
  const cons = teacher.constraints || {};
  if (which === "min") {
    return num(teacher.minPeriodsPerWeek ?? cons.minPeriodsPerWeek
      ?? cons.teachers_minperiodsweek ?? cons.minperiodsweek);
  }
  return num(teacher.maxPeriodsPerWeek ?? cons.maxPeriodsPerWeek
    ?? cons.teachers_maxperiodsweek ?? cons.maxperiodsweek);
}

import { timeOffState, UNAVAILABLE } from "../../solver/time_off.js";

function blockedSlots(teacher, days, periods) {
  const off = teacher && teacher.timeOff;
  if (!off) return 0;
  let count = 0;
  for (let d = 0; d < days; d++) {
    for (let p = 1; p <= periods; p++) {
      if (timeOffState(off, d, p) === UNAVAILABLE) count++;
    }
  }
  return count;
}

export function teacherContractRows(school) {
  if (!school) return [];
  const days = Math.max(1, Math.min(7,
    parseInt(school.daysPerWeek, 10) || (school.days || []).length || 5));
  const periods = Math.max(1, (school.bell?.periods || []).filter((p) => p && p.isTeaching !== false).length
    || school.periodsPerDay || 8);
  const totalSlots = days * periods;
  const dutySlots = new Map();
  const teachingPeriodSet = new Set(((school.bell && school.bell.periods) || [])
    .filter((p) => p && p.isTeaching !== false).map((p) => Number(p.index)));
  for (const s of school.classroomsupervisions || []) {
    if (s.teacherid == null || s.day == null || s.period == null) continue;
    // Break-time duties don't consume teachable slots; lesson-time hall
    // duties (period is a teaching period) do.
    if (teachingPeriodSet.size && !teachingPeriodSet.has(Number(s.period))) continue;
    if (!dutySlots.has(s.teacherid)) dutySlots.set(s.teacherid, new Set());
    dutySlots.get(s.teacherid).add(`${s.day}|${s.period}`);
  }
  const rows = [];
  for (const t of school.teachers || []) {
    const load = (school.lessons || [])
      .filter((l) => (l.teacherIds || []).includes(t.id))
      .reduce((sum, l) => sum + (Number(l.periodsPerWeek) || 0), 0);
    if (!load && !contractLimitOf(t, "min") && !contractLimitOf(t, "max")) continue;
    const blocked = blockedSlots(t, days, periods);
    const duties = dutySlots.get(t.id) ? dutySlots.get(t.id).size : 0;
    const capacity = Math.max(0, totalSlots - blocked - duties);
    const min = contractLimitOf(t, "min");
    const max = contractLimitOf(t, "max");
    let status = "ok";
    if (max != null && load > max) status = "above-max";
    else if (load > capacity) status = "over-capacity";
    else if (min != null && load < min) status = "below-min";
    rows.push({
      teacherId: t.id,
      name: t.name || t.short || t.id,
      load, min, max, capacity,
      blocked, duties,
      status,
    });
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return rows;
}

export function contractStatusText(row) {
  if (row.status === "above-max") return `Over contract max (${row.max}/week)`;
  if (row.status === "over-capacity") return `Over capacity (${row.capacity} free slots)`;
  if (row.status === "below-min") return `Below contract min (${row.min}/week)`;
  if (row.max != null) return `Contract ${row.min != null ? `${row.min}–` : "up to "}${row.max}/week`;
  if (row.min != null) return `Contract min ${row.min}/week`;
  return "Within capacity";
}
