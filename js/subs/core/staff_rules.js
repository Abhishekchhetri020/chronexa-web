/* Times a teacher cannot be asked, and standing duty times, saved with the
 * staff rules on the school:
 *   school.coverRules.teachers[teacherId].cannotAsk = [{ day, period }]
 *   school.coverRules.duty = [{ day, period, teacherIds }]
 * day is 0 Monday to 6 Sunday; period is a teaching period number.
 * Bad records are ignored safely. Readers are pure; the record helpers change
 * the school (call them inside ctx.edit, one Undo step). */
const goodDay = (n) => Number.isInteger(n) && n >= 0 && n <= 6;
function maxPeriodOf(school) {
  const bells = school?.bell?.periods || (Array.isArray(school?.bells) ? school.bells[0]?.periods : null);
  if (Array.isArray(bells) && bells.length) {
    const last = Math.max(...bells.map((p, i) => Number(p?.index) || i + 1));
    if (Number.isFinite(last) && last > 0) return last;
  }
  const n = Number(school?.periodsPerDay);
  return Number.isFinite(n) && n > 0 ? n : 20;
}
const goodPeriod = (school, n) => Number.isInteger(n) && n > 0 && n <= maxPeriodOf(school);

const rulesOf = (school) => {
  const r = school && school.coverRules;
  return r && typeof r === "object" && !Array.isArray(r) ? r : {};
};

/** True when this teacher cannot be asked at that weekday and period. */
export function cannotAskAt(school, teacherId, day, period) {
  const d = Number(day), p = Number(period);
  if (!teacherId || !goodDay(d) || !goodPeriod(school, p)) return false;
  const record = rulesOf(school).teachers?.[teacherId];
  const list = Array.isArray(record?.cannotAsk) ? record.cannotAsk : [];
  return list.some((t) => t && Number(t.day) === d && Number(t.period) === p);
}

/** Teachers on standing duty at that weekday and period. */
export function standingDutyAt(school, day, period) {
  const d = Number(day), p = Number(period);
  if (!goodDay(d) || !goodPeriod(school, p)) return [];
  const list = Array.isArray(rulesOf(school).duty) ? rulesOf(school).duty : [];
  const ids = [];
  for (const rec of list) {
    if (!rec || Number(rec.day) !== d || Number(rec.period) !== p) continue;
    for (const id of Array.isArray(rec.teacherIds) ? rec.teacherIds : []) {
      if (typeof id === "string" && id && !ids.includes(id)) ids.push(id);
    }
  }
  return ids;
}

/** All valid cannot-ask times, optionally for one teacher, sorted by day and period. */
export function listCannotAsk(school, teacherId) {
  const table = rulesOf(school).teachers;
  if (!table || typeof table !== "object") return [];
  const out = [];
  for (const [id, record] of Object.entries(table)) {
    if (teacherId && id !== teacherId) continue;
    for (const t of Array.isArray(record?.cannotAsk) ? record.cannotAsk : []) {
      if (!t) continue;
      const day = Number(t.day), period = Number(t.period);
      if (!goodDay(day) || !goodPeriod(school, period)) continue;
      out.push({ teacherId: id, day, period });
    }
  }
  return out.sort((a, b) => a.day - b.day || a.period - b.period ||
    String(a.teacherId).localeCompare(String(b.teacherId)));
}

/** Add one time a teacher cannot be asked; the same time twice stays once. */
export function recordCannotAsk(school, { teacherId, day, period } = {}) {
  if (!school || typeof school !== "object") throw new Error("There is no school to change.");
  if (typeof teacherId !== "string" || !teacherId) throw new Error("Choose a teacher.");
  const d = Number(day), p = Number(period);
  if (!goodDay(d)) throw new Error("Choose a weekday.");
  if (!goodPeriod(school, p)) throw new Error("Choose a teaching period.");
  const rules = { ...rulesOf(school) };
  const teachers = { ...(rules.teachers && typeof rules.teachers === "object" ? rules.teachers : {}) };
  const current = Array.isArray(teachers[teacherId]?.cannotAsk) ? teachers[teacherId].cannotAsk : [];
  const rest = current.filter((t) => t && !(Number(t.day) === d && Number(t.period) === p));
  teachers[teacherId] = { ...(teachers[teacherId] || {}), cannotAsk: rest.concat({ day: d, period: p }) };
  rules.teachers = teachers;
  school.coverRules = rules;
  return { teacherId, day: d, period: p };
}

/** Remove one time a teacher cannot be asked. Returns how many were removed. */
export function removeCannotAsk(school, { teacherId, day, period } = {}) {
  if (!school || typeof school !== "object" || typeof teacherId !== "string" || !teacherId) return 0;
  const d = Number(day), p = Number(period);
  if (!goodDay(d) || !goodPeriod(school, p)) return 0;
  const rules = { ...rulesOf(school) };
  const teachers = { ...(rules.teachers && typeof rules.teachers === "object" ? rules.teachers : {}) };
  const record = teachers[teacherId] && typeof teachers[teacherId] === "object" ? { ...teachers[teacherId] } : null;
  if (!record) return 0;
  const list = Array.isArray(record.cannotAsk) ? record.cannotAsk : [];
  const rest = list.filter((t) => !t || !(Number(t.day) === d && Number(t.period) === p));
  const removed = list.length - rest.length;
  if (rest.length) record.cannotAsk = rest;
  else delete record.cannotAsk;
  if (Object.keys(record).length) teachers[teacherId] = record;
  else delete teachers[teacherId];
  rules.teachers = teachers;
  school.coverRules = rules;
  return removed;
}

/** All valid standing duty times, merged by day and period. */
export function listStandingDuty(school) {
  const list = Array.isArray(rulesOf(school).duty) ? rulesOf(school).duty : [];
  const by = new Map();
  for (const rec of list) {
    if (!rec) continue;
    const day = Number(rec.day), period = Number(rec.period);
    if (!goodDay(day) || !goodPeriod(school, period)) continue;
    const key = `${day}|${period}`;
    if (!by.has(key)) by.set(key, { day, period, teacherIds: [] });
    const row = by.get(key);
    for (const id of Array.isArray(rec.teacherIds) ? rec.teacherIds : []) {
      if (typeof id === "string" && id && !row.teacherIds.includes(id)) row.teacherIds.push(id);
    }
  }
  return [...by.values()].sort((a, b) => a.day - b.day || a.period - b.period);
}

/** Set the standing duty teachers for one weekday and period (empty teacherIds clears it). */
export function recordStandingDuty(school, { day, period, teacherIds } = {}) {
  if (!school || typeof school !== "object") throw new Error("There is no school to change.");
  const d = Number(day), p = Number(period);
  if (!goodDay(d)) throw new Error("Choose a weekday.");
  if (!goodPeriod(school, p)) throw new Error("Choose a teaching period.");
  const ids = [...new Set((Array.isArray(teacherIds) ? teacherIds : []).filter((id) => typeof id === "string" && id))];
  const rules = { ...rulesOf(school) };
  const rest = (Array.isArray(rules.duty) ? rules.duty : [])
    .filter((rec) => rec && !(Number(rec.day) === d && Number(rec.period) === p));
  if (!ids.length) {
    rules.duty = rest;
    school.coverRules = rules;
    return null;
  }
  const record = { day: d, period: p, teacherIds: ids };
  rules.duty = rest.concat(record);
  school.coverRules = rules;
  return record;
}

/** Remove the standing duty at one weekday and period. Returns how many records were removed. */
export function removeStandingDuty(school, { day, period } = {}) {
  if (!school || typeof school !== "object") return 0;
  const d = Number(day), p = Number(period);
  if (!goodDay(d) || !goodPeriod(school, p)) return 0;
  const rules = { ...rulesOf(school) };
  const all = Array.isArray(rules.duty) ? rules.duty : [];
  const rest = all.filter((rec) => !rec || !(Number(rec.day) === d && Number(rec.period) === p));
  rules.duty = rest;
  school.coverRules = rules;
  return all.length - rest.length;
}
