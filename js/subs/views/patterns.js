/* What the register shows over time: which days people are away, which classes
 * lose lessons, and whether covering is shared fairly. Bars with the number
 * beside them. */
import { esc, plural } from "../core/kit.js";
import { absencePatterns, lostLessonPatterns, coverSharePattern } from "../core/register.js";
import { tidyName } from "../../ui/editor/card_labels.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const num = n => String(Math.round(n * 10) / 10);
const monthName = m => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

function read(ws, from, to) {
  const away = absencePatterns(ws, from, to), lost = lostLessonPatterns(ws, from, to), share = coverSharePattern(ws, from, to);
  return { away, lost, share, weekdays: away.weekdays.filter(w => w.day < 6 || w.days) };
}

/** One row a thing: its name, a bar against the biggest, the number. */
function bars(rows) {
  const most = Math.max(1, ...rows.map(r => r.n));
  return `<ul class="rg-pat">${rows.map(r => `<li><span>${esc(r.name)}</span><span class="rg-bar" aria-hidden="true"><i style="width:${r.n / most * 100}%"></i>${r.mark == null ? "" : `<u style="left:${Math.min(100, r.mark / most * 100)}%"></u>`}</span><b>${esc(r.say ?? num(r.n))}</b></li>`).join("")}</ul>`;
}
const block = (title, why, body) => `<section aria-label="${title}"><h3>${title}</h3><p class="sb-mute">${why}</p>${body}</section>`;
const more = (list, keep) => (list.length > keep ? `<p class="sb-mute">and ${list.length - keep} more in the Excel file.</p>` : "");

export function patterns(ws, from, to) {
  const { away, lost, share, weekdays } = read(ws, from, to);
  const lostRows = (list, key) => bars(list.slice(0, 8).map(r => ({ name: key === "subject" ? tidyName(r[key]) : r[key], n: r.lessons })));
  // Those furthest from their share first: that is who to look at.
  const people = share.teachers.filter(t => !t.never).sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference) || b.covered - a.covered);
  const fairRows = bars(people.slice(0, 10).map(t => ({ name: t.name, n: t.covered, mark: t.expected, say: `${t.covered} of ${num(t.expected)}` })));
  return `<h2>Patterns</h2><div class="rg-patterns">
    ${away.total ? block("Away by weekday", "Days of absence on each weekday.", bars(weekdays.map(w => ({ name: w.name, n: w.days })))) : ""}
    ${away.total ? block("Away by month", "Days of absence in each month.", bars(away.months.slice(away.months.findIndex(m => m.days)).map(m => ({ name: monthName(m.month), n: m.days })))) : ""}
    ${block("Lessons lost by class", lost.total ? `${plural(lost.total, "lesson")} cancelled or left with nobody.` : "No lesson was cancelled or left with nobody.", lost.total ? lostRows(lost.byClass, "className") + more(lost.byClass, 8) : "")}
    ${lost.total ? block("Lessons lost by subject", "The same lessons, by subject.", lostRows(lost.bySubject, "subject") + more(lost.bySubject, 8)) : ""}
    ${share.totalCovers ? block("Fair share", "Lessons covered, and the share their free periods would give them (the line).", fairRows + more(people, 10)) : ""}</div>`;
}

/* A spreadsheet must not read a name as a formula. */
const cell = v => (typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
export function patternSheets(ws, from, to) {
  const { away, lost, share, weekdays } = read(ws, from, to);
  const sheet = (name, head, rows) => ({ name, rows: [head, ...rows.map(r => r.map(cell))] });
  const gone = r => [r.lessons, r.open, r.cancelled];
  return [
    sheet("Away by weekday", ["Weekday", "Days away"], weekdays.map(w => [w.name, w.days])),
    sheet("Away by month", ["Month", "Days away"], away.months.map(m => [monthName(m.month), m.days])),
    sheet("Lost by class", ["Class", "Lessons lost", "Nobody", "Cancelled"], lost.byClass.map(r => [r.className, ...gone(r)])),
    sheet("Lost by subject", ["Subject", "Lessons lost", "Nobody", "Cancelled"], lost.bySubject.map(r => [r.subject, ...gone(r)])),
    sheet("Fair share", ["Teacher", "Covered", "Free periods", "Fair share", "Difference"], share.teachers.map(t => [t.name, t.covered, t.freePeriods, t.expected, t.difference])),
  ];
}
