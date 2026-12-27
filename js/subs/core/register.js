/* The month register: who was away and why, who covered how much, which
 * lessons ended with nobody. Every function takes a workspace and two dates
 * (YYYY-MM-DD) and reads each date's timetable through store.schoolOn, caching
 * the derived lookups per timetable so a month stays quick. */
import { schoolOn, timetableOn } from "./store.js";
import { addDays, dayOf, isDatedHoliday, teachingPeriods } from "./kit.js";
import { cardPeriods } from "../../solver/card_patterns.js";
import { effectiveDayRows } from "../../ui/substitution/planner_model.js";
import { cannotAskAt } from "./staff_rules.js";

const isYmd = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  addDays(value, 0) === value;

function eachDate(from, to) {
  if (!isYmd(from) || !isYmd(to) || from > to) return [];
  const out = [];
  for (let date = from; date <= to && out.length < 366; date = addDays(date, 1)) out.push(date);
  return out;
}

const round3 = (n) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0);

/* ── The timetable side, cached per timetable object ─────────────────────── */
const derivedCache = new WeakMap();

function derivedOf(school) {
  const cached = derivedCache.get(school);
  if (cached) return cached;
  const lessonById = new Map();
  for (const lesson of school.lessons || []) if (lesson && lesson.id != null) lessonById.set(lesson.id, lesson);
  const teacherNameById = new Map();
  for (const t of school.teachers || []) if (t && t.id != null) teacherNameById.set(t.id, t.name || t.abbr || t.id);
  const classNameById = new Map();
  for (const c of school.classes || []) if (c && c.id != null) classNameById.set(c.id, c.name || c.short || c.id);
  const subjectNameById = new Map();
  for (const s of school.subjects || []) if (s && s.id != null) subjectNameById.set(s.id, s.name || s.abbr || s.id);

  const cardsByDay = new Map();       // weekday → [{ card, lesson, cardId, period }]
  const teacherDay = new Map();       // "teacherId|weekday" → rows
  const teacherRows = new Map();      // teacherId → rows
  // Expand spans to one row per period, the same helper the day board uses,
  // so a double lesson counts for both of its periods here too.
  const lessonOf = (card) => lessonById.get(card.lessonId) ||
    lessonById.get(String(card.lessonId || "").replace(/#\d+$/, ""));
  for (const { card, lesson } of cardPeriods(school.cards || [], lessonOf)) {
    if (!card || card.day == null || card.period == null) continue;
    const day = Number(card.day);
    const period = Number(card.period);
    if (!Number.isFinite(day) || !Number.isFinite(period)) continue;
    const row = {
      card, lesson, day, period,
      cardId: card.cardId || card.id || `placed_${card.lessonId}_${card.day}_${card.period}`,
    };
    if (!cardsByDay.has(day)) cardsByDay.set(day, []);
    cardsByDay.get(day).push(row);
    for (const tid of lesson.teacherIds || []) {
      const key = `${tid}|${day}`;
      if (!teacherDay.has(key)) teacherDay.set(key, []);
      teacherDay.get(key).push(row);
      if (!teacherRows.has(tid)) teacherRows.set(tid, []);
      teacherRows.get(tid).push(row);
    }
  }
  const out = { school, cardsByDay, teacherDay, teacherRows, teacherNameById, classNameById, subjectNameById };
  derivedCache.set(school, out);
  return out;
}

/** The workspace's timetable for a date, through schoolOn, cached per entry. */
function monthContext(ws, from, to) {
  const dates = eachDate(from, to);
  const schoolByEntry = new Map();
  const coverBySchool = new Map();
  const byDate = dates.map((date) => {
    const entry = timetableOn(ws, date);
    if (!entry) return { date, school: null, der: null, schoolDay: false };
    if (!schoolByEntry.has(entry)) schoolByEntry.set(entry, schoolOn(ws, date));
    const school = schoolByEntry.get(entry);
    const der = derivedOf(school);
    const day = dayOf(school, date);
    const rows = der.cardsByDay.get(day) || [];
    const schoolDay = rows.length > 0 && !isDatedHoliday(school, date);
    return { date, school, der, schoolDay };
  });
  return { ws, dates, byDate, coverBySchool, schoolByEntry };
}

function latestSchoolOf(ws, ctx) {
  const list = Array.isArray(ws?.timetables) ? ws.timetables.slice().sort((a, b) => String(a.from).localeCompare(String(b.from))) : [];
  if (!list.length) return null;
  const entry = list[list.length - 1];
  return ctx.schoolByEntry.get(entry) || schoolOn(ws, entry.from);
}

/* ── Cover records for one timetable, read once per call ─────────────────── */
function coverOf(ctx, school) {
  let cover = ctx.coverBySchool.get(school);
  if (cover) return cover;
  const absencesByDate = new Map();
  for (const a of school.absences || []) {
    if (!a || typeof a.date !== "string" || !a.teacherId) continue;
    if (!absencesByDate.has(a.date)) absencesByDate.set(a.date, new Map());
    absencesByDate.get(a.date).set(a.teacherId, a);
  }
  const subsByDate = new Map();
  for (const s of school.substitutions || []) {
    if (!s || typeof s.date !== "string") continue;
    if (!subsByDate.has(s.date)) subsByDate.set(s.date, []);
    subsByDate.get(s.date).push(s);
  }
  cover = { absencesByDate, subsByDate };
  ctx.coverBySchool.set(school, cover);
  return cover;
}

const absencesOn = (cover, date) => Array.from(cover.absencesByDate.get(date)?.values() || []);
const substitutionsOn = (cover, date) => cover.subsByDate.get(date) || [];

function periodRange(value) {
  if (value == null || value === "" || value === "all") return null;
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(String(value).trim());
  if (m) {
    const a = Number(m[1]), b = Number(m[2]);
    return a <= b ? [a, b] : [b, a];
  }
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? [n, n] : null;
}

const isFilledRecord = (rec) =>
  !!rec && !!rec.substituteTeacherId &&
  (rec.status == null || rec.status === "" || rec.status === "FILLED" || rec.status === "SUPERVISED");

function cardMatchesRecord(rec, teacherId, card) {
  if (!rec || rec.absentTeacherId !== teacherId) return false;
  if (rec.cardId) return rec.cardId === card.cardId;
  if (rec.lessonId && card.card.lessonId && rec.lessonId !== card.card.lessonId) return false;
  if (rec.movedFrom != null && rec.status !== "CANCELLED") return true;
  return Number(rec.period) === card.period;
}

/** "covered" | "cancelled" | "shifted" | "open" for one lesson of an absent
 *  teacher. A moved (SHIFTED) lesson is not open and nobody covered it: the
 *  day board says it needs no cover any more, and so does this. */
function lessonState(records, teacherId, card) {
  let cancelled = false;
  let covered = false;
  let shifted = false;
  for (const rec of records) {
    if (!cardMatchesRecord(rec, teacherId, card)) continue;
    if (rec.status === "CANCELLED") cancelled = true;
    else if (rec.status === "SHIFTED") shifted = true;
    else if (isFilledRecord(rec)) covered = true;
  }
  if (cancelled) return "cancelled";
  if (covered) return "covered";
  if (shifted) return "shifted";
  return "open";
}

function recordKey(rec) {
  return rec.slotKey || rec.id ||
    `${rec.date || ""}|${rec.cardId || ""}|${rec.absentTeacherId || ""}|${rec.period ?? ""}|${rec.classId || ""}`;
}

/** Filled duties on one date, with a merged pair counting once. */
function dutiesOn(records) {
  const filled = records.filter((r) => isFilledRecord(r));
  const counted = new Set();
  const out = [];
  for (const rec of filled) {
    const key = recordKey(rec);
    if (counted.has(key)) continue;
    counted.add(key);
    if (rec.mergedWithKey) {
      const partner = filled.find((p) => p !== rec && (p.slotKey === rec.mergedWithKey || p.mergedWithKey === rec.slotKey));
      if (partner) counted.add(recordKey(partner));
    }
    out.push({
      teacherId: rec.substituteTeacherId,
      supervised: rec.status === "SUPERVISED" || rec.type === "SUPERVISION",
    });
  }
  return out;
}

/* ── The register functions ──────────────────────────────────────────────── */

/** Per teacher absence summary. `dates` entries carry the fraction internally
 *  for registerSheets; absenceRegister strips it to the public shape. */
function absenceCore(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  const rows = new Map();
  for (const { date, school, der, schoolDay } of ctx.byDate) {
    if (!school || !schoolDay) continue;
    const cover = coverOf(ctx, school);
    const day = dayOf(school, date);
    const subs = substitutionsOn(cover, date);
    for (const absence of absencesOn(cover, date)) {
      const tid = absence.teacherId;
      const cards = der.teacherDay.get(`${tid}|${day}`) || [];
      const range = periodRange(absence.periods);
      const affected = range
        ? cards.filter((c) => c.period >= range[0] && c.period <= range[1])
        : cards;
      const fraction = range && cards.length ? affected.length / cards.length : 1;   // away is away, lessons or not
      const covered = affected.filter((c) => lessonState(subs, tid, c) === "covered").length;
      const type = absence.type || "Sick";
      let row = rows.get(tid);
      if (!row) {
        row = { teacherId: tid, name: der.teacherNameById.get(tid) || tid, days: 0, byReason: {}, dates: [] };
        rows.set(tid, row);
      }
      row.name = der.teacherNameById.get(tid) || row.name;
      row.days += fraction;
      row.byReason[type] = (row.byReason[type] || 0) + fraction;
      row.dates.push({
        date, type, reason: absence.reason || "", periods: absence.periods || "all",
        lessons: affected.length, covered, fraction,
      });
    }
  }
  const list = [...rows.values()];
  for (const row of list) {
    row.days = round3(row.days);
    for (const key of Object.keys(row.byReason)) row.byReason[key] = round3(row.byReason[key]);
    row.dates.sort((a, b) => a.date.localeCompare(b.date));
  }
  list.sort((a, b) => b.days - a.days || String(a.name).localeCompare(String(b.name)) || String(a.teacherId).localeCompare(String(b.teacherId)));
  return { rows: list };
}

/**
 * absenceRegister(ws, from, to)
 *   → [{ teacherId, name, days, byReason: { Sick: 2, … },
 *        dates: [{ date, type, reason, periods, lessons, covered }] }]
 * Sorted by days (most first). Every school day away counts, also one without lessons; a part day
 * is the fraction of that teacher's own lessons it covers.
 */
export function absenceRegister(ws, from, to) {
  return absenceCore(ws, from, to).rows.map((row) => ({
    teacherId: row.teacherId,
    name: row.name,
    days: row.days,
    byReason: { ...row.byReason },
    dates: row.dates.map(({ date, type, reason, periods, lessons, covered }) => ({ date, type, reason, periods, lessons, covered })),
  }));
}

function ruleForTeacher(rules, teacherId) {
  const table = rules && typeof rules === "object" ? rules.teachers : null;
  const record = table && typeof table === "object" ? table[teacherId] : null;
  return record && typeof record === "object" ? record : null;
}

function regularOf(der, teacherId) {
  if (!der) return 0;
  const placed = (der.teacherRows.get(teacherId) || []).length;
  if (placed) return placed;
  let weekly = 0;
  for (const lesson of der.school.lessons || []) {
    if ((lesson.teacherIds || []).includes(teacherId)) weekly += Number(lesson.periodsPerWeek) || 0;
  }
  return weekly;
}

/**
 * coverRegister(ws, from, to)
 *   → [{ teacherId, name, covered, supervised, byDate: { date: n },
 *        regular, limit, never }]
 * One row for every teacher in the latest timetable, zeros included. A merged
 * pair counts once; `covered` includes supervised duties.
 */
export function coverRegister(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  const latest = latestSchoolOf(ws, ctx);
  if (!latest) return [];
  const der = derivedOf(latest);
  const rules = latest.coverRules || ws?.cover?.coverRules || null;
  const rows = [];
  const byId = new Map();
  for (const t of latest.teachers || []) {
    if (!t || t.id == null) continue;
    const rule = ruleForTeacher(rules, t.id);
    const row = {
      teacherId: t.id,
      name: t.name || t.abbr || t.id,
      covered: 0,
      supervised: 0,
      byDate: {},
      regular: regularOf(der, t.id),
      limit: rule && Number.isFinite(rule.maxWeek) ? rule.maxWeek : null,
      never: !!(rule && rule.never),
    };
    rows.push(row);
    byId.set(t.id, row);
  }
  for (const { date, school, der: then, schoolDay } of ctx.byDate) {
    if (!school || !schoolDay) continue;
    const cover = coverOf(ctx, school);
    for (const duty of dutiesOn(substitutionsOn(cover, date))) {
      let row = byId.get(duty.teacherId);
      if (!row) {
        // Someone who has left since: what they covered still counts.
        row = { teacherId: duty.teacherId, name: then.teacherNameById.get(duty.teacherId) || duty.teacherId, covered: 0, supervised: 0, byDate: {}, regular: 0, limit: null, never: true };
        rows.push(row); byId.set(row.teacherId, row);
      }
      row.covered += 1;
      if (duty.supervised) row.supervised += 1;
      row.byDate[date] = (row.byDate[date] || 0) + 1;
    }
  }
  return rows;
}

/**
 * openLessons(ws, from, to)
 *   → [{ date, period, teacherId, teacher, classId, className, classIds,
 *        subjectId, subject, cardId }]
 * Lessons of an absent teacher that ended with nobody (no fill, not cancelled).
 */
export function openLessons(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  const out = [];
  for (const { date, school, der, schoolDay } of ctx.byDate) {
    if (!school || !schoolDay) continue;
    const cover = coverOf(ctx, school);
    const day = dayOf(school, date);
    const subs = substitutionsOn(cover, date);
    for (const absence of absencesOn(cover, date)) {
      const tid = absence.teacherId;
      const cards = der.teacherDay.get(`${tid}|${day}`) || [];
      const range = periodRange(absence.periods);
      for (const card of cards) {
        if (range && (card.period < range[0] || card.period > range[1])) continue;
        if (lessonState(subs, tid, card) !== "open") continue;
        const classIds = card.lesson.classIds || [];
        const classId = classIds[0] || "";
        out.push({
          date,
          period: card.period,
          teacherId: tid,
          teacher: der.teacherNameById.get(tid) || tid,
          classId,
          className: classIds.map((id) => der.classNameById.get(id) || id).join(", "),
          classIds,
          subjectId: card.lesson.subjectId || "",
          subject: der.subjectNameById.get(card.lesson.subjectId) || card.lesson.subjectId || "",
          cardId: card.cardId,
        });
      }
    }
  }
  out.sort((a, b) =>
    a.date.localeCompare(b.date) ||
    a.period - b.period ||
    String(a.className).localeCompare(String(b.className)) ||
    String(a.teacher).localeCompare(String(b.teacher)));
  return out;
}

/**
 * dayTotals(ws, from, to) — one row per calendar date in the range (zeros on
 * holidays and days without lessons):
 *   [{ date, away, lessons, covered, cancelled, open, off? }], off on a day without school
 */
export function dayTotals(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  return ctx.byDate.map(({ date, school, der, schoolDay }) => {
    const row = { date, away: 0, lessons: 0, covered: 0, cancelled: 0, open: 0 };
    if (!school || !schoolDay) return { ...row, off: true };
    const cover = coverOf(ctx, school);
    const day = dayOf(school, date);
    const subs = substitutionsOn(cover, date);
    const away = new Set();
    for (const absence of absencesOn(cover, date)) {
      const tid = absence.teacherId;
      const cards = der.teacherDay.get(`${tid}|${day}`) || [];
      away.add(tid);
      const range = periodRange(absence.periods);
      const affected = range
        ? cards.filter((c) => c.period >= range[0] && c.period <= range[1])
        : cards;
      for (const card of affected) {
        row.lessons += 1;
        const state = lessonState(subs, tid, card);
        if (state === "covered") row.covered += 1;
        else if (state === "cancelled") row.cancelled += 1;
        else if (state === "open") row.open += 1;
      }
    }
    row.away = away.size;
    return row;
  });
}

/**
 * fairness(rows) — compares only the teachers who may be asked (rows with
 * `never: true` are left out):
 *   { average, most, least, above: [row], below: [row] }
 */
export function fairness(rows) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => r && r.never !== true);
  const counts = list.map((r) => Number(r.covered) || 0);
  const total = counts.reduce((sum, n) => sum + n, 0);
  const average = list.length ? total / list.length : 0;
  const most = list.length ? Math.max(...counts) : 0;
  const least = list.length ? Math.min(...counts) : 0;
  return {
    average,
    most,
    least,
    above: list.filter((_, i) => counts[i] > average),
    below: list.filter((_, i) => counts[i] < average),
  };
}

/** Text cells starting = + - @ (or tab/CR) must not become formulas. */
function safeCell(value) {
  if (typeof value !== "string") return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}
function headingRow(cells) {
  return cells.map(safeCell);
}

/**
 * registerSheets(ws, from, to) → { Absences: rows, "Cover done": rows,
 * "Lessons with no cover": rows } — plain arrays of rows with headings, ready
 * for a spreadsheet; text that looks like a formula is made harmless.
 */
export function registerSheets(ws, from, to) {
  const absences = absenceCore(ws, from, to).rows;
  const cover = coverRegister(ws, from, to);
  const open = openLessons(ws, from, to);

  const absRows = [headingRow(["Date", "Teacher", "Type", "Reason", "Periods", "Lessons", "Covered", "Days"])];
  for (const row of absences) {
    for (const day of row.dates) {
      absRows.push([
        safeCell(day.date), safeCell(row.name), safeCell(day.type), safeCell(day.reason),
        safeCell(day.periods), day.lessons, day.covered, round3(day.fraction),
      ]);
    }
  }

  const coverRows = [headingRow(["Teacher", "Covered", "Supervised", "Lessons per week", "Limit"])];
  for (const row of cover) {
    coverRows.push([
      safeCell(row.name), row.covered, row.supervised, row.regular,
      row.limit == null ? "" : row.limit,
    ]);
  }

  const openRows = [headingRow(["Date", "Period", "Class", "Subject", "Teacher"])];
  for (const row of open) {
    openRows.push([safeCell(row.date), row.period, safeCell(row.className), safeCell(row.subject), safeCell(row.teacher)]);
  }

  return { Absences: absRows, "Cover done": coverRows, "Lessons with no cover": openRows };
}

/* ── Patterns ────────────────────────────────────────────────────────────── */

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * absencePatterns(ws, from, to) → absences by weekday and by month:
 *   { total, weekdays: [{ day, name, days } x7], months: [{ month, days }] }
 * Days count like the register: a full day is 1, a part day is the fraction
 * of that teacher's own lessons it covers.
 */
export function absencePatterns(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  const weekdays = WEEKDAYS.map((name, day) => ({ day, name, days: 0 }));
  const months = new Map();
  for (const date of ctx.dates) if (!months.has(date.slice(0, 7))) months.set(date.slice(0, 7), 0);
  let total = 0;
  for (const { date, school, der, schoolDay } of ctx.byDate) {
    if (!school || !schoolDay) continue;
    const cover = coverOf(ctx, school);
    const day = dayOf(school, date);
    for (const absence of absencesOn(cover, date)) {
      const cards = der.teacherDay.get(`${absence.teacherId}|${day}`) || [];
      const range = periodRange(absence.periods);
      const affected = range ? cards.filter((c) => c.period >= range[0] && c.period <= range[1]) : cards;
      const fraction = range && cards.length ? affected.length / cards.length : 1;
      weekdays[day].days += fraction;
      const month = date.slice(0, 7);
      months.set(month, (months.get(month) || 0) + fraction);
      total += fraction;
    }
  }
  return {
    total: round3(total),
    weekdays: weekdays.map((w) => ({ ...w, days: round3(w.days) })),
    months: [...months].sort((a, b) => a[0].localeCompare(b[0])).map(([month, days]) => ({ month, days: round3(days) })),
  };
}

/**
 * lostLessonPatterns(ws, from, to) → lessons lost (nobody or cancelled):
 *   { total, byClass: [{ classId, className, lessons, open, cancelled }],
 *     bySubject: [{ subjectId, subject, lessons, open, cancelled }] }
 * A joined lesson counts once in `total` and in each of its classes.
 */
export function lostLessonPatterns(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  const byClass = new Map();
  const bySubject = new Map();
  let total = 0;

  const add = (kind, classIds, der, subjectId) => {
    total += 1;
    for (const classId of classIds) {
      let row = byClass.get(classId);
      if (!row) {
        row = { classId, className: der.classNameById.get(classId) || classId, lessons: 0, open: 0, cancelled: 0 };
        byClass.set(classId, row);
      }
      row.lessons += 1;
      row[kind] += 1;
    }
    const subjectKey = subjectId || "";
    let row = bySubject.get(subjectKey);
    if (!row) {
      row = { subjectId: subjectKey, subject: der.subjectNameById.get(subjectKey) || subjectKey, lessons: 0, open: 0, cancelled: 0 };
      bySubject.set(subjectKey, row);
    }
    row.lessons += 1;
    row[kind] += 1;
  };

  for (const { date, school, der, schoolDay } of ctx.byDate) {
    if (!school || !schoolDay) continue;
    const cover = coverOf(ctx, school);
    const subs = substitutionsOn(cover, date);
    const seen = new Set();
    for (const rec of subs) {
      if (!rec || rec.status !== "CANCELLED") continue;
      const key = `${rec.cardId || rec.slotKey || rec.id || ""}|${rec.classId || ""}|${rec.absentTeacherId || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const classIds = (rec.classIds && rec.classIds.length ? rec.classIds : [rec.classId]).filter(Boolean);
      add("cancelled", classIds, der, rec.subjectId);
    }
    const day = dayOf(school, date);
    for (const absence of absencesOn(cover, date)) {
      const tid = absence.teacherId;
      const cards = der.teacherDay.get(`${tid}|${day}`) || [];
      const range = periodRange(absence.periods);
      for (const card of cards) {
        if (range && (card.period < range[0] || card.period > range[1])) continue;
        if (lessonState(subs, tid, card) !== "open") continue;
        add("open", (card.lesson.classIds || []).filter(Boolean), der, card.lesson.subjectId);
      }
    }
  }

  const sortRows = (key) => (a, b) => b.lessons - a.lessons || String(a[key]).localeCompare(String(b[key]));
  return {
    total,
    byClass: [...byClass.values()].sort(sortRows("className")),
    bySubject: [...bySubject.values()].sort(sortRows("subject")),
  };
}

/**
 * coverSharePattern(ws, from, to) → covers per teacher against the share
 * expected from their free periods:
 *   { totalCovers, totalFreePeriods,
 *     teachers: [{ teacherId, name, covered, freePeriods, expected,
 *                  difference, never? }] }
 * A free period is a teaching period on a school day when the teacher has no
 * lesson (after that day's cancellations and shifts), is not away then and is
 * not marked never or cannot-ask. `expected` is
 * totalCovers * freePeriods / totalFreePeriods over the teachers who may be
 * asked; `difference` is covered minus expected. Rounded to three decimals.
 */
export function coverSharePattern(ws, from, to) {
  const ctx = monthContext(ws, from, to);
  const rows = coverRegister(ws, from, to);
  const freePeriods = new Map();
  for (const { date, school, der, schoolDay } of ctx.byDate) {
    if (!school || !schoolDay) continue;
    const cover = coverOf(ctx, school);
    const day = dayOf(school, date);
    const periods = teachingPeriods(school);
    const savedSlots = substitutionsOn(cover, date).map((s) => ({
      slotKey: s.slotKey, cardId: s.cardId, status: s.status, period: s.period,
      movedFrom: s.movedFrom ?? null, absentTeacherId: s.absentTeacherId,
      substituteTeacherId: s.substituteTeacherId, mergedWithKey: s.mergedWithKey,
    }));
    const effective = effectiveDayRows(school, { date, day, slots: savedSlots });
    const busy = new Set();
    for (const row of effective) {
      for (const tid of row.teacherIds || []) busy.add(`${tid}|${row.card.period}`);
    }
    const away = new Map();
    for (const absence of absencesOn(cover, date)) away.set(absence.teacherId, periodRange(absence.periods));
    const rules = school.coverRules || ws?.cover?.coverRules || null;
    for (const teacher of school.teachers || []) {
      if (!teacher || teacher.id == null) continue;
      if (rules?.teachers?.[teacher.id]?.never) continue;
      let free = 0;
      const awayRange = away.has(teacher.id) ? away.get(teacher.id) : null;
      for (const p of periods) {
        if (busy.has(`${teacher.id}|${p}`)) continue;
        if (away.has(teacher.id) && (!awayRange || (p >= awayRange[0] && p <= awayRange[1]))) continue;
        if (cannotAskAt(school, teacher.id, day, p)) continue;
        free += 1;
      }
      freePeriods.set(teacher.id, (freePeriods.get(teacher.id) || 0) + free);
    }
  }

  const totalCovers = rows.reduce((sum, row) => sum + (Number(row.covered) || 0), 0);
  const pool = rows.filter((row) => row && row.never !== true);
  let totalFreePeriods = 0;
  for (const row of pool) totalFreePeriods += freePeriods.get(row.teacherId) || 0;

  return {
    totalCovers,
    totalFreePeriods,
    teachers: rows.map((row) => {
      const free = freePeriods.get(row.teacherId) || 0;
      const expected = row.never === true || !totalFreePeriods
        ? 0
        : round3((totalCovers * free) / totalFreePeriods);
      return {
        teacherId: row.teacherId,
        name: row.name,
        covered: row.covered,
        freePeriods: free,
        expected,
        difference: round3(row.covered - expected),
        ...(row.never === true ? { never: true } : {}),
      };
    }),
  };
}
