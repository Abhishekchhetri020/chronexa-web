/* Reports: how the work is shared, in pictures first and in one table after. */
import { guided, goTo, openFile } from "./guided.js";
import { nameOf, DAY_FULL } from "./model.js";
import { esc, plural, joined, btn } from "./parts.js";
import { teacherDominantFamily } from "../woven/palette.js";
import "../components/statistics_panel.js";

const TABLES = {
  teachers: ["Teachers", [["name", "Teacher"], ["teaching", "Periods"], ["perDay", "Each day"], ["windows", "Waiting"], ["maxConsec", "Longest run"], ["lastPeriodDays", "Last periods"], ["duties", "Duties"], ["exhaustion", "Of possible"]]],
  classes: ["Classes", [["name", "Class"], ["occupied", "Filled"], ["empty", "Empty"], ["utilization", "Full"]]],
  classrooms: ["Classrooms", [["name", "Classroom"], ["used", "Used"], ["available", "Open"], ["utilization", "Full"]]],
};
const PERCENT = new Set(["exhaustion", "utilization"]);
const rowsOf = (data, kind) => ({ teachers: data.teachers, classes: data.classes, classrooms: data.rooms }[kind]);
const columns = (data, kind) => TABLES[kind][1].filter(([k]) => k !== "duties" || data.teachers.some(t => t.duties));

/** Everything the page says, from the same numbers the checker counts. */
function facts(m, view) {
  const data = window.StatisticsPanel.compute(m.S, { excludeTermIds: view.without || [] });
  const busy = data.teachers.filter(t => t.teaching), average = busy.length ? Math.round(busy.reduce((n, t) => n + t.teaching, 0) / busy.length) : 0;
  const heavy = Math.max(5, Math.round(average * 1.5 / 5) * 5);
  // Only teachers who have lessons: a name without any is rarely someone to send.
  const staff = busy.map(t => m.map.teachers.get(t.id));
  const free = Array.from({ length: m.nDays }, (_, d) => Array.from({ length: m.nPeriods }, (_, p) =>
    staff.filter(t => m.closed(t, d, p) !== 2 && !m.week("teachers", t.id)[d][p].length).length));
  const taught = free.map((row, d) => row.map((_, p) => [...m.map.classes.keys()].some(id => m.week("classes", id)[d][p].length)));
  let hard = null;
  free.forEach((row, d) => row.forEach((n, p) => { if (taught[d][p] && (!hard || n < hard.n)) hard = { n, d, p }; }));
  const full = busy.map(t => ({ ...t, days: t.perDay.map((n, d) => n >= m.nPeriods ? d : -1).filter(d => d >= 0) })).filter(t => t.days.length);
  return { data, busy, average, heavy, free, taught, hard, full };
}

function histogram(f, m) {
  const most = Math.max(...f.busy.map(t => t.teaching)), by = Array.from({ length: most + 1 }, () => []);
  for (const t of f.busy) by[t.teaching].push(t);
  const avgPos = Math.max(5, Math.min(95, ((f.average - 0.5) / Math.max(1, most)) * 100));
  return `<div class="wv-hist-wrap">
    <div class="wv-avg-line" style="left:${avgPos.toFixed(2)}%" aria-hidden="true"><span>Avg&nbsp;${f.average}</span></div>
    <div class="pg-hist" role="list" style="--n:${most}">${by.slice(1).map((list, i) => {
      const n = i + 1;
      const isHeavy = n > f.heavy;
      const countLbl = list.length ? `<em class="wv-hist-n${isHeavy ? " is-heavy" : ""}" aria-hidden="true">${list.length}</em>` : "";
      const axisLbl = (n === 1 || (n % 5 === 0 && most - n !== 1) || n === most) ? String(n) : "";
      return `<div role="listitem" aria-label="${esc(list.length ? `${n} periods: ${list.map(t => t.name).join(", ")}` : `${n} periods: nobody`)}">${countLbl}${list.map(t => {
        const fam = teacherDominantFamily(m.S, t.id);
        const st = fam.custom ? ` style="--c:${fam.c};--t:${fam.t}"` : "";
        return `<button type="button" data-go="who" data-id="${esc(t.id)}" data-fam="${fam.key}"${st} class="${isHeavy ? "is-heavy" : ""}" title="${esc(`${t.name}, ${n} periods`)}" aria-label="${esc(`${t.name}, ${n} periods a week`)}"></button>`;
      }).join("")}<span>${axisLbl}</span></div>`;
    }).join("")}</div>
  </div>`;
}

const value = (row, key) => key === "perDay" ? row.perDay.join(" ") : key === "duties" ? (row.duties ? `${row.duties} (${row.dutyMinutes} min)` : "0") : PERCENT.has(key) ? `${row[key]}%` : row[key];
const sorted = (rows, by, up) => rows.slice().sort((a, b) => {
  const x = by === "perDay" ? a.busiestDay : a[by], y = by === "perDay" ? b.busiestDay : b[by];
  return (typeof x === "string" ? x.localeCompare(y, undefined, { numeric: true }) : x - y) * (up ? 1 : -1);
});
function table(f, view) {
  const kind = view.table ||= "teachers", cols = columns(f.data, kind);
  if (!cols.some(c => c[0] === view.by)) Object.assign(view, { by: cols[1][0], up: false });
  const q = view.find.trim().toLowerCase();
  const rows = sorted(rowsOf(f.data, kind), view.by, view.up).filter(r => !q || r.name.toLowerCase().includes(q));
  return `<div class="pg-tools"><div class="pg-chips" role="group" aria-label="Table">${Object.entries(TABLES).map(([k, [t]]) => `<button type="button" class="pg-chip" data-go="table" data-id="${k}" aria-pressed="${k === kind}">${t}</button>`).join("")}</div><label class="pg-find"><span class="pg-sr">Find</span><input type="search" data-in="find" value="${esc(view.find)}" placeholder="Find a name"></label></div>
  <div class="pg-scroll"><table class="pg-numbers"><thead><tr>${cols.map(([k, t]) => `<th scope="col"${view.by === k ? ` aria-sort="${view.up ? "ascending" : "descending"}"` : ""}><button type="button" data-go="sort" data-id="${k}">${t}</button></th>`).join("")}</tr></thead><tbody>${rows.map(r =>
    `<tr>${cols.map(([k], i) => i ? `<td>${esc(value(r, k))}</td>` : `<th scope="row"><button type="button" class="pg-name" data-go="who" data-kind="${kind}" data-id="${esc(r.id)}">${esc(r.name)}</button></th>`).join("")}</tr>`).join("")}</tbody></table></div>${rows.length ? "" : `<p class="pg-empty">No name like “${esc(view.find)}”.</p>`}`;
}

export function reportsPage(m, view) {
  if (!m.map.teachers.size) return { main: `<div class="pg-head"><h1 tabindex="-1">Reports</h1></div>${guided("Reports show how the work is shared once teachers have lessons.", goTo("Add teachers", "teachers"), openFile())}`, wide: true };
  const f = view.f = facts(m, view), top = f.busy.filter(t => t.teaching > f.heavy);
  const wait = f.busy.filter(t => t.windows).sort((a, b) => b.windows - a.windows).slice(0, 7);
  const most = Math.max(1, ...f.free.flat()), least = Math.min(...f.free.flat());
  const terms = f.data.terms.selectable;
  const main = `<div class="pg-head"><div><h1 tabindex="-1">Is the work shared fairly?</h1><p class="pg-mute">${plural(f.busy.length, "teacher")} ${f.busy.length === 1 ? "has" : "have"} lessons. The average is ${plural(f.average, "period")} a week.</p></div><div class="pg-row">${btn("Save as Excel", "excel")}${btn("Print report", "print-report")}</div></div>
  ${terms.length ? `<div class="pg-chips" role="group" aria-label="Count these terms">${terms.map(t => `<button type="button" class="pg-chip" data-go="term" data-id="${esc(t.id)}" aria-pressed="${!(view.without || []).includes(t.id)}">${esc(t.name)}</button>`).join("")}</div>` : ""}
  ${f.busy.length ? `<section class="wv-report-hero">
    <div class="wv-report-stats">
      <div><b>${f.busy.length}</b><span>teachers with lessons</span></div>
      <div><b>${f.average}</b><span>average periods a week</span></div>
      <div class="${top.length ? "is-heavy" : ""}"><b>${top.length}</b><span>above ${f.heavy} periods</span></div>
    </div>
    ${histogram(f, m)}
    <p class="wv-report-note">Each block is one teacher, coloured by their main subject.${top.length ? ` Outlined in red above ${f.heavy}: ${esc(top.length > 4 ? plural(top.length, "teacher") : joined(top.map(t => `${t.name} (${t.teaching})`)))}.` : ""}</p>
  </section>
  <div class="pg-thirds"><section><h2>Who waits between lessons</h2><p class="pg-mute">Free periods between two lessons on the same day, in a week.</p>${wait.length ? `<ul class="pg-waits">${wait.map(t => `<li><button type="button" class="pg-name pg-cut" data-go="who" data-id="${esc(t.id)}">${esc(t.name)}</button><i><i style="width:${Math.round(100 * t.windows / wait[0].windows)}%"></i></i><b>${t.windows}</b></li>`).join("")}</ul>` : "<p>Nobody waits.</p>"}</section>
  <section><h2>Teachers free in each period</h2><p class="pg-mute">${f.hard ? `Hardest time to find a substitute: ${DAY_FULL[f.hard.d]}, period ${f.hard.p + 1}.` : ""}</p><div class="pg-scroll"><table class="pg-heat"><thead><tr><td></td>${f.free[0].map((_, p) => `<th scope="col">${p + 1}</th>`).join("")}</tr></thead><tbody>${f.free.map((row, d) => `<tr><th scope="row">${m.days[d]}</th>${row.map((n, p) => { const ratio = (n - least) / Math.max(1, most - least); return `<td class="${f.hard?.d === d && f.hard.p === p ? "is-hard " : ""}${ratio > 0.62 ? "is-deep" : ""}" style="--a:${(10 + 46 * ratio).toFixed(0)}%">${n}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div></section>
  <section><h2>Full days with no free period</h2>${f.full.length ? `<p class="pg-mute">${f.full.reduce((n, t) => n + t.days.length, 0)} times this week, a teacher has all ${m.nPeriods} periods.</p><ul class="pg-list is-plain">${f.full.map(t => `<li><button type="button" class="pg-name" data-go="who" data-id="${esc(t.id)}">${esc(t.name)}</button><span class="pg-mute">${t.days.map(d => m.days[d]).join(", ")}</span></li>`).join("")}</ul>` : `<p class="pg-mute">Nobody has all ${m.nPeriods} periods on one day.</p>`}</section></div>` : guided("No lessons are on the timetable yet.", goTo("Add lessons", "lessons"), openFile())}
  <section class="pg-all"><h2>Every number</h2>${table(f, view)}</section>`;
  return { main };
}

/** The same numbers as sheets of a workbook. */
export function reportSheets(m, f) {
  const sheet = kind => [columns(f.data, kind).map(c => c[1]), ...rowsOf(f.data, kind).map(r => columns(f.data, kind).map(([k]) => PERCENT.has(k) ? r[k] / 100 : k === "perDay" || k === "duties" ? value(r, k) : r[k]))];
  return { Teachers: sheet("teachers"), Classes: sheet("classes"), Classrooms: sheet("classrooms"),
    "Free teachers": [["Day", ...f.free[0].map((_, p) => p + 1)], ...f.free.map((row, d) => [DAY_FULL[d], ...row])] };
}

export const reportsGo = {
  who: (d, view, ctx) => ctx.fire("app:open-entity", { kind: d.kind || "teachers", selectId: d.id }),
  table: (d, view, ctx) => { view.table = d.id; view.find = ""; ctx.render(); },
  sort: (d, view, ctx) => { view.up = view.by === d.id ? !view.up : d.id === "name"; view.by = d.id; ctx.render(); },
  term: (d, view, ctx) => { const off = new Set(view.without || []); off.has(d.id) ? off.delete(d.id) : off.add(d.id); view.without = [...off]; ctx.render(); },
  excel: (d, view, ctx) => window.APP.io.saveSheets("report", reportSheets(ctx.model(), view.f)),
  "print-report": () => window.print(),
};
