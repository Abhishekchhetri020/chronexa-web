/* Small shared helpers for the Substitution screens. Names, dates, icons. */
import { dateToDay, dayOf, isDatedHoliday, teachingPeriods } from "../../ui/substitution/lifecycle_model.js";
import { subjectFamily } from "../../ui/woven/palette.js";
import { periodClockInterval } from "../../solver/weekday_bells.js";

export { dateToDay, dayOf, isDatedHoliday, teachingPeriods };
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const REASONS = ["Sick", "Leave", "Training", "Official duty", "Personal", "Other"];

export function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** "Tuesday, 27 October 2026"; short: "27 Oct". */
export function longDate(ymd, short = false) {
  const [y, m, d] = ymd.split("-").map(Number);
  return short ? `${d} ${MONTHS[m - 1].slice(0, 3)}` : `${DAYS[dateToDay(ymd)]}, ${d} ${MONTHS[m - 1]} ${y}`;
}
const weekdaysOf = school => new Set((school.cards || []).map(c => Number(c.day)));
export const isSchoolDay = (school, ymd) => weekdaysOf(school).has(dayOf(school, ymd)) && !isDatedHoliday(school, ymd);
export function nextSchoolDay(school, ymd, step = 1) {
  for (let i = 0; i < 40; i++, ymd = addDays(ymd, step)) if (isSchoolDay(school, ymd)) return ymd;
  return null;
}

const find = (school, list, index, id) => school._idx?.[index]?.[id] || (school[list] || []).find(x => x.id === id);
export const teacher = (school, id) => find(school, "teachers", "teacherById", id);
export const teacherName = (school, id) => { const t = teacher(school, id); return t?.name || t?.abbr || "Unknown teacher"; };
export const className = (school, id) => find(school, "classes", "classById", id)?.name || "";
export const subject = (school, id) => find(school, "subjects", "subjectById", id);
/** Attributes that colour a block by its subject: <div ${fam(school, subjectId)}>. */
export function fam(school, subjectId) {
  const f = subjectFamily(subject(school, subjectId));
  return `data-fam="${f.key}"${f.custom ? ` style="--c:${esc(f.c)};--l:${esc(f.l)};--t:${esc(f.t)}"` : ""}`;
}
export function clock(school, classId, day, period) {
  const at = periodClockInterval(school, classId, day, period);
  if (!at) return "";
  const say = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
  return `${say(at[0])} to ${say(at[1])}`;
}

/* 24px line icons, drawn for this module. */
const PATHS = {
  home: '<path d="M3.5 11 12 3.5 20.5 11M5.5 9.5v11h13v-11M10 20.5v-6h4v6"/>',
  day: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M8.5 15l2.4 2.3 4.6-4.6"/>',
  notice: '<path d="M6 3.5h9l4 4v13H6z"/><path d="M14.5 3.5V8H19M9 12h7M9 15.5h7"/>',
  register: '<path d="M4 20.5V10M9.5 20.5V4M15 20.5v-8M20.5 20.5v-13"/>',
  staff: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.8 3.2-5.7 6.5-5.7s5.9 1.9 6.5 5.7M16 5.2a3.5 3.5 0 0 1 0 5.8M18 14.8c2 .8 3.2 2.5 3.5 5.2"/>',
  undo: '<path d="M8.5 5 4 9.5 8.5 14"/><path d="M4.5 9.5H14a5.5 5.5 0 0 1 0 11h-3"/>',
  redo: '<path d="M15.5 5 20 9.5 15.5 14"/><path d="M19.5 9.5H10a5.5 5.5 0 0 0 0 11h3"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>',
  left: '<path d="M14.5 5.5 8 12l6.5 6.5"/>', right: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', print: '<path d="M7 9V3.5h10V9M7 17H4V9.5h16V17h-3"/><path d="M7 14h10v6.5H7z"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 16v4.5h16V16"/>', more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>',
  send: '<path d="M20.5 3.5 10 14M20.5 3.5 14 20.5 10 14 3.5 10z"/>', alert: '<path d="M12 4 2.5 20h19zM12 10v4.5M12 17.2v.1"/>',
  move: '<path d="M4 12h16M15 7l5 5-5 5M9 7l-5 5 5 5"/>', join: '<path d="M5 4v5a4 4 0 0 0 4 4h6a4 4 0 0 1 4 4v3M19 4v5a4 4 0 0 1-4 4"/>',
};
export const icon = (name, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ""}</svg>`;
export const LOGO = '<svg width="28" height="28" viewBox="0 0 40 40" aria-hidden="true"><g stroke-width="6" fill="none" stroke-linecap="round"><path d="M12 5v30M28 5v30" stroke="#ff6a3d"/><path d="M5 12h30" stroke="#fff"/><path d="M5 28h30" stroke="#ff5c86"/><path d="M12 8v9M28 24v9" stroke="#ff6a3d"/></g></svg>';
