import { occurrenceSpan } from "./card_patterns.js";
/* Supervision duty assignment (Group D row 61).
 *
 * Demand model (aSc "classroomsupervisions" parity view): every classroom
 * marked `needsSupervision` needs one duty teacher per break period per day
 * (bell periods with isTeaching === false). Pre-entered
 * school.classroomsupervisions rows count toward each teacher's totals and
 * block the same teacher in that slot.
 *
 * Per-teacher bounds come from supervisionMinCount / supervisionMaxCount /
 * supervisionMinMinutes / supervisionMaxMinutes (top-level teacher fields or
 * teacher.constraints). Duty minutes derive from the break period's
 * start/end times when present, else settings.supervisionMinutesPerDuty
 * (default 15).
 *
 * Eligibility for a (room, day, break) slot:
 *  - teacher does not teach in that (day, period) in the given assignment;
 *  - teacher is not unavailable (timeOff) unless
 *    settings.supervisionCriteria.noSupervisionOnTimeOff === false;
 *  - settings.supervisionCriteria.avoidFirstPeriod / avoidLastPeriod skip
 *    the first/last bell period (same reading as validateSupervisionCriteria);
 *  - settings.supervisionCriteria.avoidAdjacentLessons (optional) skips
 *    teachers teaching in the teaching period right before/after the break;
 *  - per-teacher and criteria max count/minutes caps are respected.
 *
 * Allocation is a deterministic greedy: slots in (day, break, room) order,
 * eligible teacher with the largest remaining min-deficit first, then the
 * lowest current count/minutes. Unfilled slots and unmet minimums are
 * reported, never silently dropped. Pure function — no solver imports, so
 * the CP-SAT verbatim graph can share it.
 */

function num(v) {
  if (v == null || v === "" || v === "*" || v === "i") return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function periodMinutes(p) {
  const parse = (s) => {
    if (typeof s !== "string") return null;
    const m = s.match(/^(\d{1,2}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  };
  const a = parse(p && p.start), b = parse(p && p.end);
  return (a != null && b != null && b > a) ? b - a : null;
}

function timeOffMark(teacher, day, period) {
  const off = teacher && teacher.timeOff;
  if (!off) return null;
  if (Array.isArray(off)) {
    const row = off[day];
    return Array.isArray(row) ? (row[period - 1] ?? null) : null;
  }
  if (typeof off === "object") return off[`${day}_${period}`] ?? null;
  return null;
}

export function assignSupervisions(school, assignment) {
  const empty = { rows: [], unfilled: [], perTeacher: {}, unmetMins: [] };
  if (!school) return empty;
  const bellPeriods = (school.bell && school.bell.periods) || [];
  const bellBreaks = bellPeriods.filter((p) => p && p.isTeaching === false);
  // Demand slots: bell break periods when the bell models breaks inline;
  // otherwise the school.breaks entity (break index = period before the
  // break, minutes from starttime/endtime) — the GDGPSD/demo shape.
  const breakSlotsDef = [];
  if (bellBreaks.length) {
    for (const bp of bellBreaks) breakSlotsDef.push({ period: bp.index, minutes: null, src: bp, fromBreaks: false });
  } else if (Array.isArray(school.breaks)) {
    for (const br of school.breaks) {
      const idx = parseInt(br && (br.break ?? br.index ?? br.period), 10);
      if (!Number.isFinite(idx)) continue;
      // Duty during the break AFTER period `idx`: the teacher may teach
      // period idx itself; only the adjacency option looks at neighbours.
      breakSlotsDef.push({ period: idx, minutes: null, src: { start: br.starttime ?? br.start, end: br.endtime ?? br.end }, fromBreaks: true });
    }
  }
  const supervisedRooms = (school.classrooms || []).filter((r) => r && r.needsSupervision);
  if (!breakSlotsDef.length || !supervisedRooms.length) return empty;

  const crit = (school.settings && school.settings.supervisionCriteria) || {};
  const defaultMinutes = num(school.settings && school.settings.supervisionMinutesPerDuty) || 15;
  const minutesOf = (p) => periodMinutes(p) ?? defaultMinutes;
  const firstBellIdx = bellPeriods.length ? bellPeriods[0].index : null;
  const lastBellIdx = bellPeriods.length ? bellPeriods[bellPeriods.length - 1].index : null;
  const teachingPeriods = bellPeriods.filter((p) => p && p.isTeaching !== false).map((p) => p.index);
  const prevTeaching = new Map(), nextTeaching = new Map();
  bellPeriods.forEach((p, i) => {
    let prev = null, next = null;
    for (let j = i - 1; j >= 0 && prev == null; j--) if (bellPeriods[j].isTeaching !== false) prev = bellPeriods[j].index;
    for (let j = i + 1; j < bellPeriods.length && next == null; j++) if (bellPeriods[j].isTeaching !== false) next = bellPeriods[j].index;
    prevTeaching.set(p.index, prev);
    nextTeaching.set(p.index, next);
  });

  const lessonById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const days = [];
  const ndays = parseInt(school.daysPerWeek, 10) || (school.days || []).length || 6;
  for (let d = 0; d < ndays; d++) days.push(d);

  // Teaching occupancy per (teacher, day, period), span-expanded like
  // constraints.js (doubles stored per-period rows dedupe through the Set).
  const sameDayCount = new Map();
  for (const c of assignment || []) {
    const k = `${c.lessonId}|${c.day}`;
    sameDayCount.set(k, (sameDayCount.get(k) || 0) + 1);
  }
  const teachingAt = new Map(); // `${tid}|${day}|${period}` -> true
  for (const c of assignment || []) {
    const lesson = lessonById.get(c.lessonId);
    if (!lesson) continue;
    const span = occurrenceSpan(lesson, c);
    const rows = (span > 1 && (c.span || sameDayCount.get(`${c.lessonId}|${c.day}`) === 1))
      ? Array.from({ length: span }, (_, i) => c.period + i)
      : [c.period];
    for (const tid of lesson.teacherIds || []) {
      for (const p of rows) teachingAt.set(`${tid}|${c.day}|${p}`, true);
    }
  }

  const teachers = (school.teachers || []).map((t) => {
    const cons = (t && t.constraints) || {};
    return {
      id: t.id,
      minCount: num(t.supervisionMinCount ?? cons.supervisionMinCount),
      maxCount: num(t.supervisionMaxCount ?? cons.supervisionMaxCount),
      minMinutes: num(t.supervisionMinMinutes ?? cons.supervisionMinMinutes),
      maxMinutes: num(t.supervisionMaxMinutes ?? cons.supervisionMaxMinutes),
      count: 0, minutes: 0, perDay: new Map(),
    };
  });
  const byId = new Map(teachers.map((t) => [t.id, t]));
  const booked = new Set(); // `${tid}|${day}|${period}` already on duty
  const preRows = Array.isArray(school.classroomsupervisions) ? school.classroomsupervisions : [];
  for (const s of preRows) {
    const t = byId.get(s.teacherid);
    if (!t || s.day == null || s.period == null) continue;
    const bp = bellPeriods.find((p) => p.index === s.period);
    t.count += 1;
    t.minutes += bp ? minutesOf(bp) : defaultMinutes;
    t.perDay.set(s.day, (t.perDay.get(s.day) || 0) + 1);
    booked.add(`${t.id}|${s.day}|${s.period}`);
  }

  const eligible = (t, day, period, fromBreaks) => {
    if (booked.has(`${t.id}|${day}|${period}`)) return false;
    if (!fromBreaks && teachingAt.has(`${t.id}|${day}|${period}`)) return false;
    if (crit.noSupervisionOnTimeOff !== false && timeOffMark(t.raw || {}, day, period) === "unavailable") return false;
    if (crit.avoidFirstPeriod && period === firstBellIdx) return false;
    if (crit.avoidLastPeriod && period === lastBellIdx) return false;
    if (crit.avoidAdjacentLessons) {
      const pv = fromBreaks ? period : prevTeaching.get(period);
      const nx = fromBreaks
        ? (teachingPeriods.find((tp) => tp > period) ?? null)
        : nextTeaching.get(period);
      if (pv != null && teachingAt.has(`${t.id}|${day}|${pv}`)) return false;
      if (nx != null && teachingAt.has(`${t.id}|${day}|${nx}`)) return false;
    }
    if (t.maxCount != null && t.count >= t.maxCount) return false;
    if (t.maxMinutes != null && t.minutes >= t.maxMinutes) return false;
    if (crit.maxPerTeacherPerDay > 0 && (t.perDay.get(day) || 0) >= crit.maxPerTeacherPerDay) return false;
    if (crit.maxPerTeacherWeek > 0 && t.count >= crit.maxPerTeacherWeek) return false;
    return true;
  };
  for (const t of teachers) t.raw = (school.teachers || []).find((x) => x.id === t.id);

  const rows = [];
  const unfilled = [];
  let seq = 0;
  const slots = [];
  for (const d of days) for (const bs of breakSlotsDef) for (const r of supervisedRooms) {
    slots.push({ day: d, period: bs.period, classroomid: r.id, minutes: minutesOf(bs.src), fromBreaks: bs.fromBreaks });
  }
  slots.sort((a, b) => a.day - b.day || a.period - b.period || String(a.classroomid).localeCompare(String(b.classroomid)));
  for (const slot of slots) {
    const cands = teachers.filter((t) => eligible(t, slot.day, slot.period, slot.fromBreaks));
    if (!cands.length) { unfilled.push({ ...slot }); continue; }
    const deficit = (t) => Math.max(0, (t.minCount ?? 0) - t.count) * 1000
      + Math.max(0, (t.minMinutes ?? 0) - t.minutes);
    cands.sort((a, b) => deficit(b) - deficit(a) || a.count - b.count || a.minutes - b.minutes
      || String(a.id).localeCompare(String(b.id)));
    const pick = cands[0];
    pick.count += 1;
    pick.minutes += slot.minutes;
    pick.perDay.set(slot.day, (pick.perDay.get(slot.day) || 0) + 1);
    booked.add(`${pick.id}|${slot.day}|${slot.period}`);
    rows.push({
      id: `sup-gen-${++seq}`,
      classroomid: slot.classroomid,
      teacherid: pick.id,
      day: slot.day,
      period: slot.period,
      source: "generated",
    });
  }
  const perTeacher = {};
  const unmetMins = [];
  for (const t of teachers) {
    perTeacher[t.id] = { count: t.count, minutes: t.minutes };
    if (t.minCount != null && t.count < t.minCount) unmetMins.push({ teacherid: t.id, kind: "count", have: t.count, want: t.minCount });
    if (t.minMinutes != null && t.minutes < t.minMinutes) unmetMins.push({ teacherid: t.id, kind: "minutes", have: t.minutes, want: t.minMinutes });
  }
  return { rows, unfilled, perTeacher, unmetMins };
}
