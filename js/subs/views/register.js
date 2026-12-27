/* Register: a month or any run of days. Who was away and why, who covered,
 * and whether it was shared fairly. */
import { esc, plural, icon, longDate, todayYmd, addDays, dateToDay } from "../core/kit.js";
import { absenceRegister, coverRegister, dayTotals, fairness, openLessons, registerSheets } from "../core/register.js";
import { computeFreeTeachers, freeTeacherSlotRows, freeTeacherGridRows } from "../../ui/io/free_teachers.js";
import { shortClasses } from "./notice.js";
import { patterns, patternSheets } from "./patterns.js";
import "../../ui/io/lazy_cdn.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
let ctx = null, root = null, range = null, sort = "covered", openId = null;
const num = n => Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
const lastOf = ym => { const [y, m] = ym.split("-").map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`; };
const monthRange = ym => ({ from: `${ym}-01`, to: lastOf(ym) });
const stepMonth = (ym, n) => { const [y, m] = ym.split("-").map(Number), d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
/** April to the end of the shown month: a school year so far. */
const schoolYear = () => { const ym = range.to.slice(0, 7), y = Number(ym.slice(0, 4)) - (Number(ym.slice(5)) < 4 ? 1 : 0); return { from: `${y}-04-01`, to: lastOf(ym) }; };
const isMonth = r => r.from.slice(0, 7) === r.to.slice(0, 7) && r.from.endsWith("-01") && r.to === lastOf(r.to.slice(0, 7));
const title = r => isMonth(r) ? `${MONTHS[Number(r.from.slice(5, 7)) - 1]} ${r.from.slice(0, 4)}` : `${longDate(r.from, true)} to ${longDate(r.to, true)} ${r.to.slice(0, 4)}`;

function calendar(days) {
  const by = new Map(days.map(d => [d.date, d])), most = Math.max(1, ...days.map(d => d.away)), start = addDays(range.from, -dateToDay(range.from));
  const cells = [];
  for (let d = start; d <= range.to || dateToDay(d) !== 0; d = addDays(d, 1)) {
    if (dateToDay(d) === 6 && (by.get(d)?.off ?? true)) continue;
    const y = by.get(d), x = y?.off ? null : y, out = d < range.from || d > range.to;
    cells.push(out ? "<span></span>" : x ? `<button type="button" data-do="day" data-id="${d}" class="${x.away ? "has" : ""}${x.open ? " is-open" : ""}" style="--w:${Math.round(18 + 82 * x.away / most)}%" aria-label="${esc(`${Number(d.slice(8))}${x.away ? ` ${x.away}` : ""}, ${longDate(d)}: ${x.away ? `${x.away} away, ${plural(x.covered, "lesson")} covered${x.open ? `, ${x.open} with nobody` : ""}` : "everyone in"}`)}"><b>${Number(d.slice(8))}</b>${x.away ? `<i>${x.away}</i>` : ""}</button>` : `<span class="is-off"><b>${Number(d.slice(8))}</b></span>`);
  }
  const sunday = days.some(d => !d.off && dateToDay(d.date) === 6);
  return `<div class="rg-cal" style="--n:${sunday ? 7 : 6}" role="group" aria-label="Days">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", ...(sunday ? ["Sun"] : [])].map(d => `<em aria-hidden="true">${d}</em>`).join("")}${cells.join("")}</div>`;
}

function covering(rows, fair) {
  const list = rows.filter(r => r.covered > 0 || !r.never).sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : b.covered - a.covered || a.name.localeCompare(b.name));
  const most = Math.max(1, ...list.map(r => r.covered)), at = Math.min(100, fair.average / most * 100);
  return `<ul class="rg-bars" style="--avg:${at}%">${list.map(r => { const n = r.covered; return `<li><span>${esc(r.name)}</span><span class="rg-bar" aria-hidden="true"><i style="width:${n / most * 100}%"${n > fair.average * 1.5 && n > 2 ? ' class="is-high"' : ""}></i></span><b>${n}</b><small>${r.regular} lessons a week</small></li>`; }).join("")}</ul>`;
}
function away(rows) {
  return `<ul class="rg-away">${rows.map(r => `<li><button type="button" data-do="person" data-id="${esc(r.teacherId)}" aria-expanded="${openId === r.teacherId}"><span><b>${esc(r.name)}</b><small>${Object.entries(r.byReason).map(([k, n]) => `${esc(k)} ${num(n)}`).join(", ")}</small></span><strong>${num(r.days)} <small>${r.days === 1 ? "day" : "days"}</small></strong></button>
    ${openId === r.teacherId ? `<ol>${r.dates.map(d => `<li><button type="button" class="sb-link" data-do="day" data-id="${d.date}">${longDate(d.date)}</button><span>${esc(d.type)}${d.periods && d.periods !== "all" ? `, periods ${esc(String(d.periods).replace("-", " to "))}` : ""}${d.reason ? `, ${esc(d.reason)}` : ""}. ${d.lessons ? `${d.covered} of ${plural(d.lessons, "lesson")} covered` : "No lessons that day"}</span></li>`).join("")}</ol>` : ""}</li>`).join("")}</ul>`;
}

/* ── Files ── */
const download = (blob, name) => { const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); };
async function spreadsheet(sheets, name) {
  try {
    await window.APP.ensureXlsx();
    const X = window.XLSX, wb = X.utils.book_new();
    for (const s of sheets) { const ws = X.utils.aoa_to_sheet(s.rows); ws["!cols"] = s.rows[0].map((_, c) => ({ wch: Math.min(44, Math.max(8, ...s.rows.map(r => String(r[c] ?? "").length + 2))) })); X.utils.book_append_sheet(wb, ws, s.name.slice(0, 31)); }
    X.writeFile(wb, `${name}.xlsx`);
  } catch {
    // Without internet the Excel writer cannot load; a plain sheet opens in Excel too.
    const cell = v => /[",\n]/.test(String(v ?? "")) ? `"${String(v).replaceAll('"', '""')}"` : String(v ?? "");
    download(new Blob(["\ufeff", sheets.map(s => [s.name, ...s.rows.map(r => r.map(cell).join(","))].join("\n")).join("\n\n")], { type: "text/csv;charset=utf-8" }), `${name}.csv`);
    ctx.toast("No internet, so it was saved as a plain sheet. Excel opens it.");
  }
}

function wire(el) {
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-do]"), what = b?.dataset.do, id = b?.dataset.id;
    if (!what) return;
    if (what === "month") { range = monthRange(id); openId = null; ctx.render(); }
    else if (what === "day") ctx.go("day", { date: id });
    else if (what === "year") { range = schoolYear(); openId = null; ctx.render(); }
    else if (what === "today") ctx.go("day", { date: ctx.date });
    else if (what === "person") { openId = openId === id ? null : id; ctx.render(); }
    else if (what === "sort") { sort = id; ctx.render(); }
    else if (what === "print") window.print();
    else if (what === "excel") spreadsheet([...Object.entries(registerSheets(ctx.ws, range.from, range.to)).map(([name, rows]) => ({ name, rows })), ...patternSheets(ctx.ws, range.from, range.to)], `substitution-register-${range.from}-to-${range.to}`);
    else if (what === "free") { const data = computeFreeTeachers(ctx.school); spreadsheet([{ name: "Free teachers", rows: freeTeacherGridRows(data) }, { name: "By period", rows: freeTeacherSlotRows(data) }], "free-teachers"); }
  });
  el.addEventListener("change", e => {
    const k = e.target.dataset.in, v = e.target.value;
    if ((k === "from" || k === "to") && v) {
      const next = { ...range, [k]: v };
      if (next.from > next.to) next[k === "from" ? "to" : "from"] = v;
      if ((new Date(next.to) - new Date(next.from)) / 864e5 > 400) return ctx.toast("Choose a year or less.", { tone: "bad" });
      range = next; openId = null; ctx.render();
    }
  });
}

export const registerView = {
  render(host, c) {
    ctx = c; range ||= monthRange(ctx.date.slice(0, 7));
    if (!root?.isConnected) { root = document.createElement("div"); root.className = "sb-page rg"; host.append(root); wire(root); }
    const had = document.activeElement?.dataset, key = root.contains(document.activeElement) && (had.do || had.in) ? `[data-${had.do ? "do" : "in"}="${had.do || had.in}"]${had.id ? `[data-id="${CSS.escape(had.id)}"]` : ""}` : "", y = window.scrollY;
    const { from, to } = range, days = dayTotals(ctx.ws, from, to), gone = absenceRegister(ctx.ws, from, to).filter(r => r.dates.length), cover = coverRegister(ctx.ws, from, to), fair = fairness(cover), open = openLessons(ctx.ws, from, to);
    const sum = k => days.reduce((n, d) => n + d[k], 0), covered = sum("covered"), ym = from.slice(0, 7), any = gone.length || covered || open.length;
    root.innerHTML = `<div class="rg-head"><div><p class="rg-school">${esc(ctx.ws.name)}, substitution register</p><h1 tabindex="-1">${title(range)}</h1><p class="sb-mute">${any ? `${plural(num(gone.reduce((n, r) => n + r.days, 0)), "day")} away, ${plural(covered, "lesson")} covered${sum("cancelled") ? `, ${sum("cancelled")} cancelled` : ""}${open.length ? `, ${open.length} with nobody` : ""}.` : "Nobody was away in these days."}</p></div>
      <div class="rg-tools"><button type="button" class="sb-btn rg-step" data-do="month" data-id="${stepMonth(ym, -1)}" aria-label="Month before">${icon("left", 20)}</button><button type="button" class="sb-btn rg-step" data-do="month" data-id="${stepMonth(ym, 1)}" aria-label="Month after">${icon("right", 20)}</button>
        <button type="button" class="sb-btn" data-do="year">Since April</button>
        <label>From <input class="sb-input" type="date" data-in="from" value="${from}"></label><label>to <input class="sb-input" type="date" data-in="to" value="${to}"></label>
        <button type="button" class="sb-btn is-dark" data-do="excel"${any ? "" : " disabled"}>Excel</button><button type="button" class="sb-btn" data-do="print"${any ? "" : " disabled"}>${icon("print", 20)}Print</button></div></div>
    <div class="rg-body"><section class="rg-days"><h2>Days</h2>${days.length > 62 ? '<p class="sb-mute">Choose two months or less to see each day.</p>' : `<p class="sb-mute">The number is how many were away.</p>${calendar(days)}`}
        ${open.length ? `<h2 class="rg-gap">Lessons nobody took</h2><ul class="rg-open">${open.slice(0, 12).map(o => `<li><button type="button" class="sb-link" data-do="day" data-id="${o.date}">${longDate(o.date, true)}</button><span>Period ${o.period}, ${esc(shortClasses(o.className || o.classSection || ""))}, ${esc(o.subject || "")}</span></li>`).join("")}</ul>${open.length > 12 ? `<p class="sb-mute">and ${open.length - 12} more in the Excel file.</p>` : ""}` : ""}
        <p class="rg-gap"><button type="button" class="sb-link" data-do="free">Free teachers in every period (Excel)</button></p></section>
      ${any ? `<section><h2>Who was away</h2>${gone.length ? away(gone) : '<p class="sb-mute rg-none">Nobody.</p>'}</section>
      <section><div class="rg-row"><h2>Who covered</h2><span class="rg-sort" role="group" aria-label="Order"><button type="button" data-do="sort" data-id="covered" aria-pressed="${sort === "covered"}">Most first</button><button type="button" data-do="sort" data-id="name" aria-pressed="${sort === "name"}">By name</button></span></div>
        <p class="sb-mute">${covered ? `${num(Math.round(fair.average * 10) / 10)} each on average, marked by the line.` : "Nobody was asked."}</p>${covering(cover, fair)}</section>` : `<section class="rg-empty"><h2>Nothing is recorded for these days</h2><p>When you mark a teacher away on Today, this page counts the days, the reasons and who covered, shows the patterns over time and saves it all to Excel.</p><button type="button" class="sb-btn is-main" data-do="today">Mark who is away</button></section>`}</div>
    ${any ? patterns(ctx.ws, from, to) : ""}`;
    if (key) { root.querySelector(key)?.focus({ preventScroll: true }); window.scrollTo(0, y); }
  },
};
