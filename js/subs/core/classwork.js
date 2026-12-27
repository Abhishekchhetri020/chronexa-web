/* Work for the class: one text per lesson (card) and date, kept with the plan.
 *
 *   school.classWork = [{ date, cardId, text }]
 *
 * The text is attached to every plan slot of that lesson and date by
 * buildPlan, and carried in plan rows, notice data and message data.
 * Bad records are ignored safely. */
const isYmd = (value) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

const clean = (rec) => {
  if (!rec || typeof rec !== "object" || !isYmd(rec.date) ||
      typeof rec.cardId !== "string" || !rec.cardId ||
      typeof rec.text !== "string") return null;
  const text = rec.text.trim();
  return text ? { date: rec.date, cardId: rec.cardId, text } : null;
};

/** All valid work texts, optionally for one date, oldest date first. */
export function listClassWork(school, date) {
  return (Array.isArray(school?.classWork) ? school.classWork : [])
    .map(clean)
    .filter(Boolean)
    .filter((rec) => !isYmd(date) || rec.date === date)
    .sort((a, b) => a.date.localeCompare(b.date) || a.cardId.localeCompare(b.cardId));
}

/** The work text for one lesson and date, or "". */
export function classWorkFor(school, date, cardId) {
  if (!isYmd(date) || !cardId) return "";
  const rec = (Array.isArray(school?.classWork) ? school.classWork : [])
    .map(clean)
    .find((entry) => entry && entry.date === date && entry.cardId === cardId);
  return rec ? rec.text : "";
}

/**
 * setClassWork(school, { date, cardId, text }) → the record, or null when the
 * text is empty (the work is removed). Throws a plain sentence for a bad date
 * or lesson id.
 */
export function setClassWork(school, { date, cardId, text } = {}) {
  if (!school || typeof school !== "object") throw new Error("There is no school to change.");
  if (!isYmd(date)) throw new Error("Choose a valid date.");
  if (typeof cardId !== "string" || !cardId) throw new Error("Choose a lesson.");
  const value = String(text ?? "").trim();
  const all = Array.isArray(school.classWork) ? school.classWork : [];
  const rest = all.filter((rec) => !rec || rec.date !== date || rec.cardId !== cardId);
  if (!value) {
    school.classWork = rest;
    return null;
  }
  const record = { date, cardId, text: value };
  school.classWork = rest.concat(record);
  return record;
}
