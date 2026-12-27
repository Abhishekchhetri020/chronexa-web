/* Which weekday a date runs as.
 *
 * A school can say that one date runs as another weekday, such as a Saturday
 * that runs as a Monday. dayOf() is the one helper every engine place uses to
 * turn a date into a weekday. The records live on the school as dayRuns:
 *   dayRuns: [{ date: "YYYY-MM-DD", day: 0..6 }]   (0 = Monday .. 6 = Sunday)
 * Bad records are ignored; the calendar weekday is the fallback. */

const isYmd = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** Calendar weekday of a date: 0 = Monday .. 6 = Sunday. */
export function dateToDay(date) {
  const parsed = new Date(`${date}T00:00:00Z`);
  return (parsed.getUTCDay() + 6) % 7;
}

/** Weekday the school runs on a date, honouring a dayRuns record. */
export function dayOf(school, date) {
  const runs = school && Array.isArray(school.dayRuns) ? school.dayRuns : null;
  if (runs) {
    for (let i = runs.length - 1; i >= 0; i--) {
      const run = runs[i];
      if (!run || run.date !== date) continue;
      if (Number.isInteger(run.day) && run.day >= 0 && run.day <= 6) return run.day;
    }
  }
  return dateToDay(date);
}

/** The valid records, oldest first. */
export function listDayRuns(school) {
  return (Array.isArray(school?.dayRuns) ? school.dayRuns : [])
    .filter((r) => r && isYmd(r.date) && Number.isInteger(r.day) && r.day >= 0 && r.day <= 6)
    .map((r) => ({ date: r.date, day: r.day }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * recordDayRun(school, { date, day }) → record or null
 * A day equal to the calendar weekday just clears the record.
 */
export function recordDayRun(school, { date, day } = {}) {
  if (!school || typeof school !== "object") throw new Error("There is no school to change.");
  if (!isYmd(date)) throw new Error("Choose a valid date.");
  if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error("Choose a weekday.");
  const rest = listDayRuns(school).filter((r) => r.date !== date);
  if (day === dateToDay(date)) {
    school.dayRuns = rest;
    return null;
  }
  const record = { date, day };
  school.dayRuns = rest.concat(record);
  return record;
}

/** removeDayRun(school, { date }) → how many records were removed. */
export function removeDayRun(school, { date } = {}) {
  if (!school || typeof school !== "object") return 0;
  const all = listDayRuns(school);
  const rest = all.filter((r) => r.date !== date);
  school.dayRuns = rest;
  return all.length - rest.length;
}
