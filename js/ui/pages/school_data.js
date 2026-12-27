/* The five School data pages. Each returns { main, side, rail } as HTML. */
import { guided, addFirst, pasteFrom, goTo, orphanLine } from "./guided.js";
import { count, nameOf, subjectName, cellName, stepOf, readLesson } from "./model.js";
import { esc, plural, joined, btn, more, strip, bars, week, teachers, subject, rules } from "./parts.js";
import { roomMaxConcurrentLessons } from "../../solver/constraints.js";
import { subjectLabels } from "../editor/card_labels.js";
import { teacherDominantFamily, teacherInitials, subjectFamily, wovenIcon } from "../woven/palette.js";

const famAttrs = subj => {
  const f = subjectFamily(subj);
  return `data-fam="${f.key}"${f.custom ? ` style="--c:${f.c};--l:${f.l};--t:${f.t}"` : ""}`;
};

const natural = new Intl.Collator(undefined, { numeric: true });
const byName = (a, b) => natural.compare(nameOf(a), nameOf(b));
const act = (label, name, kind, id) => `<button type="button" data-go="act" data-act="${name}" data-kind="${kind}"${id ? ` data-id="${esc(id)}"` : ""}>${label}</button>`;

function head(title, line, kind, add, extra = "") {
  return `<div class="pg-head"><div><h1 tabindex="-1">${esc(title)}</h1><p class="pg-mute">${line}</p></div><div class="pg-row">${extra}${
    btn("Paste a list", "paste", { kind })}${btn(add, "act", { act: "new", kind }, "is-main")}</div></div>`;
}
const dayHeads = m => `<span class="pg-strip pg-strip-h">${m.days.map(d => `<span>${d}</span>`).join("")}</span>`;
const chips = (view, list) => `<div class="pg-chips" role="group" aria-label="Show">${list.map(([id, label, n]) =>
  `<button type="button" class="pg-chip" data-go="filter" data-id="${id}" aria-pressed="${view.filter === id}">${label}${n == null ? "" : ` <b>${n}</b>`}</button>`).join("")}</div>`;
const find = (view, label) => `<label class="pg-find"><span class="pg-sr">${label}</span><input type="search" data-in="find" value="${esc(view.find)}" placeholder="${label}" autocomplete="off"></label>`;
const matches = (view, ...text) => !view.find || text.join(" ").toLowerCase().includes(view.find.toLowerCase().trim());
const nothing = (view, what) => `<p class="pg-empty">${view.find ? `Nothing matches “${esc(view.find)}”.` : what}</p>`;

/** Tools for the whole list: the ones that need no row. */
const listTools = (kind, extra = []) => more([act("Change many at once", "batch", kind), ...extra, act("Your own columns", "customfields", kind)]);
const sideHead = (entity, line, kind) => `<div class="pg-side-head"><div><h2>${esc(nameOf(entity))}</h2><p class="pg-mute">${line}</p></div>${btn("Edit details", "act", { act: "edit", kind, id: entity.id })}</div>`;
const weekHint = () => `<p class="pg-mute pg-small">Select a free period to close it. Generate then keeps it empty. Select a lesson to change it.</p>`;
const extraWork = (kind, entity, items = []) => more([...items, act("Time off", "timeoff", kind, entity.id), act("Rules", "constraints", kind, entity.id), act("Copy these settings", "copy", kind, entity.id), act("Delete", "delete", kind, entity.id)]);
const waiting = (m, list) => list.reduce((n, l) => n + Math.max(0, count(l) - (m.placed.get(l.id) || 0)), 0);
const waitingSay = n => n ? `, ${plural(n, "period")} not placed yet` : "";

/** A list with nothing in it: its title, its tools, and how to begin. */
const emptyList = (title, tools, line, main, second, above = "") =>
  ({ main: `<div class="pg-head"><h1 tabindex="-1">${title}</h1><div class="pg-row">${tools}</div></div>${above}${guided(line, main, second)}`, wide: true });

// ── Teachers (Woven layout) ──
export function teachersPage(m, view) {
  const all = m.S.teachers || [];
  if (!all.length) return emptyList("Teachers", listTools("teachers"), "Add your teachers one by one, or paste the whole list from Excel.",
    addFirst("Add teacher", "teachers"), pasteFrom("teachers"), orphanLine(m.S));
  const load = new Map(all.map(t => [t.id, m.load("teachers", t.id)]));
  const teaches = t => {
    const per = new Map();
    for (const l of m.lessonsOf("teachers", t.id)) { const s = subject(m, l); per.set(s, (per.get(s) || 0) + count(l)); }
    return [...per].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]).join(", ");
  };
  const heavy = t => load.get(t.id) > 30, idle = t => !load.get(t.id);
  const rows = all.filter(view.filter === "heavy" ? heavy : view.filter === "idle" ? idle : () => true)
    .map(t => [t, teaches(t)]).filter(([t, s]) => matches(view, nameOf(t), t.abbr, s))
    .sort(view.filter === "name" ? (a, b) => byName(a[0], b[0]) : (a, b) => load.get(b[0].id) - load.get(a[0].id) || byName(a[0], b[0]));

  const chipItems = [["", "Busiest first"], ["name", "A to Z"]];
  if (all.some(heavy) || view.filter === "heavy") chipItems.push(["heavy", "Over 30", all.filter(heavy).length]);
  if (all.some(idle)) chipItems.push(["idle", "No lessons yet", all.filter(idle).length]);

  const main = `<div class="woven-tt-hd">
    <h1 tabindex="-1">Teachers</h1>
    ${chips(view, chipItems)}
    <button type="button" class="pg-btn is-main woven-add-btn" data-go="act" data-act="new" data-kind="teachers">${wovenIcon("plus", 17)} Teacher</button>
    ${listTools("teachers", [act("Paste a list", "paste", "teachers")])}
  </div>
  ${orphanLine(m.S)}
  <div class="pg-tools woven-tt-tools">${find(view, "Find a teacher")}</div>
  <div class="pg-table is-teachers woven-sk-list">
  ${rows.map(([t, s]) => {
    const fam = teacherDominantFamily(m.S, t.id);
    const avStyle = fam.custom ? ` style="--c:${fam.c};--t:${fam.t}"` : "";
    return `<button type="button" class="pg-tr woven-sk" data-go="pick" data-id="${esc(t.id)}">` +
      `<span class="woven-av" data-fam="${fam.key}"${avStyle} aria-hidden="true">${esc(teacherInitials(nameOf(t)))}</span>` +
      `<span class="woven-sk-who"><b>${esc(nameOf(t))}</b><small class="pg-cut">${esc(s || "No lessons yet")}</small></span>` +
      `${strip(m, "teachers", t.id)}` +
      `<em class="pg-num woven-sk-count">${load.get(t.id)}</em>` +
    `</button>`;
  }).join("") || nothing(view, "No teachers here.")}</div>`;

  const first = rows[0]?.[0];
  return { main, first: first?.id, side: t => {
    const own = m.lessonsOf("teachers", t.id);
    const classes = new Set(own.flatMap(l => l.classIds || []));
    const tWeek = m.week("teachers", t.id);
    const totalSlots = m.nDays * m.nPeriods;
    const filledSlots = tWeek.reduce((n, r) => n + r.filter(s => s.length).length, 0);
    const freeSlots = Math.max(0, totalSlots - filledSlots);
    const fullDayNames = tWeek
      .map((r, d) => r.filter(s => s.length).length >= m.nPeriods ? m.days[d] : null)
      .filter(Boolean);
    const fullDaySub = fullDayNames.length
      ? `full day${fullDayNames.length === 1 ? "" : "s"}, ${joined(fullDayNames)}`
      : "full days";
    const ownRules = (window.InputtedConstraintsDialog?.collectConstraints(m.S) || [])
      .filter(r => /^teacher-(timeoff|constraint|field)/.test(r.type) && r.show?.[0] === "teacher" && r.show[1] === t.id);
    const mainSubj = teaches(t);
    const subLine = own.length
      ? `Teaches ${mainSubj || "lessons"} to ${plural(classes.size, "class", "classes")}. Free ${plural(freeSlots, "period")} a week.${waitingSay(waiting(m, own))}`
      : "No lessons yet.";

    return `<div class="woven-one-head">
      <h2>${esc(nameOf(t))}</h2>
      <p class="pg-mute">${esc(subLine)}</p>
    </div>
    ${week(m, "teachers", t)}
    <div class="woven-facts">
      <div><b>${load.get(t.id)}</b><span>periods a week</span></div>
      <div><b>${fullDayNames.length}</b><span>${esc(fullDaySub)}</span></div>
      <div><b>${ownRules.length}</b><span>${ownRules.length === 1 ? "rule" : "rules"}</span></div>
    </div>
    <div class="pg-row woven-one-act">
      <button type="button" class="pg-btn is-main woven-thread-btn" data-go="thread" data-id="${esc(t.id)}">Show thread</button>
      ${btn("Mark absent", "absent", { id: t.id })}
      ${btn("Edit details", "act", { act: "edit", kind: "teachers", id: t.id })}
      ${extraWork("teachers", t, [
        `<button type="button" data-go="lessons" data-scope="teachers" data-id="${esc(t.id)}">Lessons</button>`,
        `<button type="button" data-go="print" data-type="teacher" data-id="${esc(t.id)}">Print week</button>`,
      ])}
    </div>
    ${weekHint()}
    ${rules(m, "teacher", t, "teachers")}`;
  } };
}

// ── Classes ──
export function classesPage(m, view) {
  const all = m.S.classes || [];
  const real = all.filter(c => m.lessonsOf("classes", c.id).length || !all.some(x => m.lessonsOf("classes", x.id).length));
  const rest = all.filter(c => !real.includes(c));
  const list = real.filter(c => matches(view, nameOf(c)));
  if (!all.length) return emptyList("Classes", listTools("classes"), "Add one class for every section, or paste the whole list from Excel.",
    addFirst("Add class", "classes"), pasteFrom("classes"));
  // The tab counts every name in the file; say why the cards are fewer.
  const counted = rest.length ? ` ${plural(real.length, "class has", "classes have")} lessons and ${plural(rest.length, "name has", "names have")} none. Those are listed at the end.` : "";
  const main = `${head("Classes", `Every class shows its own week. Rows are days, and a colour is a subject.${counted}`, "classes", "Add class",
    listTools("classes", [act("Rename groups", "rename-groups", "classes"), act("Rename divisions", "rename-divisions", "classes")]))}
  ${all.length > 12 ? `<div class="pg-tools">${find(view, "Find a class")}</div>` : ""}
  <div class="pg-cards">${list.map(c => `<button type="button" class="pg-card" data-go="pick" data-id="${esc(c.id)}"><span class="pg-card-h"><b>${esc(nameOf(c))}</b><span class="pg-mute">${m.filled("classes", c.id)} of ${m.capacity}</span></span><span class="pg-mini">${m.week("classes", c.id).map(r => bars(m, "classes", c.id, r)).join("")}</span></button>`).join("") || nothing(view, "No classes yet.")}</div>
  ${rest.length ? `<p class="pg-mute">Also in this file with no lessons: ${rest.map(c => `<button type="button" class="pg-link" data-go="pick" data-id="${esc(c.id)}">${esc(nameOf(c))}</button>`).join(", ")}</p>` : ""}`;
  return { main, first: list[0]?.id, side: c => {
    const own = m.lessonsOf("classes", c.id), filled = m.filled("classes", c.id);
    const split = own.map(l => [l, m.groupsOf(l, c.id)]).filter(x => x[1].length);
    const groups = split.length ? `<h3>Groups</h3><ul class="pg-list">${split.map(([l, g]) => `<li><span><b>${esc(g.map(x => x.name).join(", "))}</b> ${esc(subject(m, l))}${teachers(m, l) ? `, ${esc(teachers(m, l))}` : ""}</span><span class="pg-mute">${plural(count(l), "period")}</span></li>`).join("")}</ul>` : "";
    return `${sideHead(c, `${filled >= m.capacity ? `All ${m.capacity} periods filled` : `${filled} of ${m.capacity} periods filled`}, ${plural(own.length, "lesson")}${waitingSay(waiting(m, own))}`, "classes")}
    ${week(m, "classes", c)}${weekHint()}${groups}${rules(m, "class", c, "classes")}
    <div class="pg-row">${btn("Lessons", "lessons", { scope: "classes", id: c.id })}${btn("Split the class", "act", { act: "divisions", kind: "classes", id: c.id })}${btn("Print week", "print", { type: "class", id: c.id })}${extraWork("classes", c)}</div>`;
  } };
}

// ── Classrooms ──
export function classroomsPage(m, view) {
  const all = m.S.classrooms || [], total = m.nDays * m.nPeriods;
  if (!all.length) return emptyList("Classrooms", listTools("classrooms"), "Rooms are optional. Add the ones that only one class can use at a time.",
    addFirst("Add classroom", "classrooms"), pasteFrom("classrooms"));
  const used = new Map(all.map(r => [r.id, m.filled("classrooms", r.id)]));
  const list = all.filter(r => matches(view, nameOf(r), r.abbr)).sort((a, b) => used.get(b.id) - used.get(a.id) || byName(a, b));
  const { d, p } = view.slot, free = all.filter(r => !m.week("classrooms", r.id)[d]?.[p]?.length && m.closed(r, d, p) !== 2).sort(byName);
  const pick = (what, options, now) => `<select data-in="${what}" aria-label="${what === "day" ? "Day" : "Period"}">${options.map((o, i) => `<option value="${i}"${i === now ? " selected" : ""}>${o}</option>`).join("")}</select>`;
  const main = `${head("Classrooms", "Coloured periods are taken, blank ones are free. Red means a clash.", "classrooms", "Add classroom", listTools("classrooms"))}
  ${all.length > 12 ? `<div class="pg-tools">${find(view, "Find a classroom")}</div>` : ""}
  <div class="pg-table is-rooms"><div class="pg-tr is-head"><span>Room</span><span>Periods</span>${dayHeads(m)}</div>
  ${list.map(r => `<button type="button" class="pg-tr" data-go="pick" data-id="${esc(r.id)}"><b>${esc(nameOf(r))}</b><span class="pg-mute">${used.get(r.id) ? `${total - used.get(r.id)} free` : "Not used"}</span>${strip(m, "classrooms", r.id)}</button>`).join("") || nothing(view, "No classrooms yet.")}</div>
  ${all.length ? `<section class="pg-bar"><p><b>Need a room now?</b> Free on ${pick("day", m.days, d)} period ${pick("period", Array.from({ length: m.nPeriods }, (_, i) => i + 1), p)}</p><p class="pg-grow">${free.length ? esc(joined(free.map(nameOf))) : "Every room is taken."}</p></section>` : ""}`;
  return { main, first: list[0]?.id, side: r => {
    const rows = m.week("classrooms", r.id), limit = roomMaxConcurrentLessons(r);
    const what = new Set(rows.flat(2).map(x => subject(m, x.lesson)));
    const clashes = rows.flat().filter(s => m.clash("classrooms", r.id, s)), need = Math.max(0, ...clashes.map(s => new Set(s.map(x => x.lesson.id)).size));
    return `${sideHead(r, `Taken in ${used.get(r.id)} of ${total} periods`, "classrooms")}${week(m, "classrooms", r)}${weekHint()}
    <h3>How it is used</h3><ul class="pg-list"><li><span>Classes it holds at once</span><span class="pg-mute">${limit >= 99 ? "Any number" : limit}</span></li>
    <li><span>Used for</span><span class="pg-mute">${esc([...what].slice(0, 4).join(", ") || "Nothing yet")}</span></li>
    ${clashes.length ? `<li><span>Clashes</span><button type="button" class="pg-link" data-go="clashes">${clashes.length}, see the fix</button></li>` : ""}</ul>
    ${rules(m, "room", r, "classrooms")}
    <div class="pg-row">${clashes.length ? btn(`Let it hold ${need} classes`, "hold", { id: r.id, n: need }) : ""}${btn("Lessons", "lessons", { scope: "classrooms", id: r.id })}${btn("Print week", "print", { type: "room", id: r.id })}${extraWork("classrooms", r)}</div>`;
  } };
}

// ── Subjects ──
const BIG = 16;
export function subjectsPage(m, view) {
  const all = m.S.subjects || [];
  if (!all.length) return emptyList("Subjects", listTools("subjects"), "Add the subjects you teach, or paste the whole list from Excel.",
    addFirst("Add subject", "subjects"), pasteFrom("subjects"));
  const classes = (m.S.classes || []).filter(c => m.lessonsOf("classes", c.id).length);
  const cols = classes.length ? classes : m.S.classes || [];
  const cells = new Map(all.map(s => {
    const per = new Map();
    for (const l of m.lessonsOf("subjects", s.id)) for (const c of l.classIds || []) per.set(c, [...per.get(c) || [], l]);
    return [s.id, per];
  }));
  const { classMetrics } = window.LessonsGridMatrix.__test;
  const load = (s, c) => { const own = cells.get(s.id).get(c.id); return own ? own.length === 1 ? count(own[0]) : classMetrics(m.S, c.id, own).total : 0; };
  const total = new Map(all.map(s => [s.id, cols.reduce((n, c) => n + load(s, c), 0)]));
  const found = all.filter(s => matches(view, nameOf(s), s.abbr)).sort((a, b) => total.get(b.id) - total.get(a.id) || byName(a, b));
  const list = view.all || view.find ? found : found.slice(0, BIG);
  const cell = view.cell && cells.has(view.cell.s) && m.map.classes.has(view.cell.c) ? view.cell : null;
  const row = s => {
    const staff = new Set(m.lessonsOf("subjects", s.id).flatMap(l => l.teacherIds || [])).size;
    const fam = subjectFamily(s);
    const customStyle = fam.custom ? ` style="--c:${fam.c};--l:${fam.l};--dl:${fam.dl};--t:${fam.t}"` : "";
    return `<tr data-fam="${fam.key}"${customStyle}><th scope="row"><button type="button" data-go="pick" data-id="${esc(s.id)}"><i class="wv-subj-dot" aria-hidden="true"></i>${esc(subjectName(s))}</button></th><td class="pg-num">${total.get(s.id)}</td><td class="pg-num pg-mute">${staff || "None"}</td>${cols.map(c => {
      const n = load(s, c), on = cell?.s === s.id && cell.c === c.id;
      const level = n >= 3 ? "high" : n ? "low" : "";
      return `<td><button type="button" class="pg-n" data-go="cell" data-s="${esc(s.id)}" data-c="${esc(c.id)}"${n ? ` style="--n:${Math.min(n, 8)}" data-level="${level}"` : ""} aria-pressed="${on}" aria-label="${esc(`${subjectName(s)} in ${nameOf(c)}: ${n}`)}">${n || ""}</button></td>`;
    }).join("")}</tr>`;
  };
  const main = `${head("Subjects", "The whole school on one page: periods a week for each class in each subject. Select a number to change it.", "subjects", "Add subject", listTools("subjects"))}
  ${all.length > 12 ? `<div class="pg-tools">${find(view, "Find a subject")}</div>` : ""}
  ${list.length ? `<div class="pg-scroll"><table class="pg-matrix"><thead><tr><th scope="col">Subject</th><th scope="col" class="pg-num">Periods</th><th scope="col" class="pg-num">Teachers</th>${cols.map(c => `<th scope="col">${esc(nameOf(c))}</th>`).join("")}</tr></thead><tbody>${list.map(row).join("")}</tbody></table></div>` : nothing(view, "No subjects yet.")}
  ${found.length > BIG && !view.find ? `<p class="pg-mute">${view.all ? `All ${found.length} subjects.` : `Showing the ${BIG} biggest of ${found.length} subjects.`} <button type="button" class="pg-link" data-go="all">${view.all ? "Show fewer" : "Show all"}</button></p>` : ""}
  ${cell ? cellBar(m, m.map.subjects.get(cell.s), m.map.classes.get(cell.c), cells.get(cell.s).get(cell.c) || []) : ""}`;
  return { main, wide: true, side: s => {
    const own = m.lessonsOf("subjects", s.id), staff = [...new Set(own.flatMap(l => l.teacherIds || []))].map(id => nameOf(m.map.teachers.get(id)));
    return `${sideHead(s, `${plural(total.get(s.id), "period")} a week in ${plural(new Set(own.flatMap(l => l.classIds || [])).size, "class", "classes")}`, "subjects")}
    <h3>Teachers</h3><p>${esc(joined(staff) || "Nobody yet.")}</p>${rules(m, "subject", s, "subjects")}
    <div class="pg-row">${btn("Lessons", "lessons", { scope: "subjects", id: s.id })}${extraWork("subjects", s)}${btn("Close", "unpick")}</div>`;
  } };
}
const stepper = (l, big = "") => {
  const step = stepOf(l), n = count(l);
  if (!step) return `<span class="pg-step ${big}"><b>${n}</b>${btn("Change", "act", { act: "edit", kind: "lessons", id: l.id })}</span>`;
  return `<span class="pg-step ${big}"><button type="button" data-go="count" data-id="${esc(l.id)}" data-n="${n - step}" aria-label="One less">−</button><b>${n}</b><button type="button" data-go="count" data-id="${esc(l.id)}" data-n="${n + step}" aria-label="One more">+</button></span>`;
};
function cellBar(m, s, c, own) {
  const load = m.metrics.get(c.id).total, left = m.capacity - load;
  const room = left > 0 ? `${esc(nameOf(c))} has room for ${plural(left, "more period")}.` : left < 0 ? `${esc(nameOf(c))} has ${plural(-left, "period")} too many for its week of ${m.capacity}.`
    : `${esc(nameOf(c))} is full at ${m.capacity}. One more ${esc(subjectName(s))} period means taking one from another subject.`;
  const line = l => {
    const others = (l.classIds || []).filter(id => id !== c.id).map(id => nameOf(m.map.classes.get(id)));
    return `<div class="pg-bar-line"><span class="pg-grow">${esc(teachers(m, l) || "No teacher yet")}${others.length ? `<small>Taught together with ${esc(joined(others.slice(0, 4)))}${others.length > 4 ? " and more" : ""}. A change counts for all.</small>` : ""}</span>${stepper(l, "is-big")}${btn("Change teacher", "act", { act: "edit", kind: "lessons", id: l.id })}</div>`;
  };
  return `<section class="pg-bar is-cell" aria-label="${esc(`${subjectName(s)} in ${nameOf(c)}`)}"><div><h2>${esc(subjectName(s))} in ${esc(nameOf(c))}</h2><p class="pg-mute">${room}</p></div>
  <div class="pg-grow">${own.map(line).join("") || `<div class="pg-bar-line"><span class="pg-grow">Not taught here yet.</span>${btn("Add 1 period", "add-cell", { s: s.id, c: c.id }, "is-main")}</div>`}</div><button type="button" class="pg-x" data-go="cell" aria-label="Close">×</button></section>`;
}

// ── Lessons ──
export function lessonsPage(m, view) {
  let { scope, id } = view;
  if (!m.map[scope]?.has(id)) {
    scope = view.by; id = (m.S[scope] || []).find(e => m.lessonsOf(scope, e.id).length)?.id || m.S[scope]?.[0]?.id;
  }
  const entity = m.map[scope]?.get(id);
  const people = [...(m.S[view.by] || [])], has = e => m.lessonsOf(view.by, e.id).length > 0;
  if (view.by === "teachers") people.sort(byName);
  people.sort((a, b) => has(b) - has(a));
  const rail = `<div class="pg-chips">${[["classes", "By class"], ["teachers", "By teacher"]].map(([k, t]) => `<button type="button" class="pg-chip" data-go="by" data-id="${k}" aria-pressed="${view.by === k}">${t}</button>`).join("")}</div>
  <nav class="pg-names ${view.by === "teachers" ? "is-one" : ""}" aria-label="${view.by === "teachers" ? "Teachers" : "Classes"}">${people.map(e => `<button type="button" data-go="lessons" data-scope="${view.by}" data-id="${esc(e.id)}"${e.id === id ? ' aria-current="true"' : ""} class="${has(e) ? "" : "pg-mute"}">${esc(nameOf(e))}</button>`).join("")}</nav>`;
  if (!entity) return emptyList("Lessons", "", "Every lesson belongs to a class, so add your classes first.", goTo("Add a class", "classes"), pasteFrom("classes"));
  const own = [...m.lessonsOf(scope, id)].sort((a, b) => count(b) - count(a) || natural.compare(subject(m, a), subject(m, b)));
  const load = scope === "classes" ? m.metrics.get(id).total : own.reduce((n, l) => n + count(l), 0);
  const cap = m.capacity, late = waiting(m, own);
  const title = { classes: `What ${nameOf(entity)} learns each week`, teachers: `What ${nameOf(entity)} teaches each week`, subjects: `Who learns ${subjectName(entity)}`, classrooms: `What happens in ${nameOf(entity)}` }[scope];
  const fill = scope === "classes" ? load === cap ? `fill all ${cap} periods` : load < cap ? `fill ${load} of ${cap} periods` : `need ${load} periods, but the week has ${cap}` : `make ${plural(load, "period")}`;
  // Groups of one division run at the same time, so they share one block.
  const blocks = [];
  if (scope === "classes") {
    const done = new Set();
    for (const l of own) {
      const g = m.groupsOf(l, id);
      if (!g.length) { blocks.push({ n: count(l), of: [l] }); continue; }
      const key = String(g[0].divisionTag ?? 0);
      if (done.has(key)) continue;
      done.add(key);
      const mates = own.filter(x => m.groupsOf(x, id).some(y => String(y.divisionTag ?? 0) === key));
      const per = new Map();
      for (const x of mates) for (const y of m.groupsOf(x, id)) per.set(y.id, (per.get(y.id) || 0) + count(x));
      blocks.push({ n: Math.max(...per.values()), of: mates });
    }
  } else blocks.push(...own.map(l => ({ n: count(l), of: [l] })));
  blocks.sort((a, b) => b.n - a.n);
  const sum = Math.max(1, scope === "classes" ? Math.max(cap, load) : load);
  const blockData = b => {
    const names = [...new Set(b.of.map(l => cellName(m.S, m.map.subjects.get(l.subjectId))))];
    const fams = [...new Map(b.of.map(l => {
      const f = subjectFamily(m.map.subjects.get(l.subjectId));
      return [f.custom ? f.c : f.key, f];
    })).values()];
    const share = b.n / sum * 100, step = 100 / fams.length, fits = t => share > t.length * 1.05 + 2.2;
    const say = names.length > 2 ? `${names.length} choices` : names.length === 2 ? names.join(" or ")
      : [names[0], ...subjectLabels(m.S.subjects, m.map.subjects.get(b.of[0].subjectId) || {}, [])].find(fits) || "";
    const bg = fams.length === 1 ? fams[0].c : `linear-gradient(90deg,${fams.map((f, i) => `${f.c} ${i * step}% ${(i + 1) * step}%`).join()})`;
    const ink = fams[0].t;
    const titleText = `${names.join(", ")}: ${plural(b.n, "period")}`;
    return { n: b.n, say: fits(say) ? say : "", bg, ink, titleText };
  };
  const parts = blocks.map(blockData);
  const shownParts = parts.filter(p => p.say);
  const extraParts = parts.filter(p => !p.say);
  const extraPeriods = extraParts.reduce((a, p) => a + p.n, 0);
  const stackHtml = shownParts.map(p =>
    `<span style="flex:${p.n} 0 auto;background:${p.bg};color:${p.ink}" title="${esc(p.titleText)}">${esc(p.say)}</span>`
  ).join("") + (extraParts.length
    ? `<span class="is-more" style="flex:${extraPeriods} 0 auto" title="${esc(extraParts.map(p => p.titleText).join("\n"))}">+${extraParts.length} more (${extraPeriods})</span>`
    : "");
  const row = l => {
    const put = Math.min(count(l), m.placed.get(l.id) || 0), n = count(l), g = scope === "classes" ? m.groupsOf(l, id) : [];
    const room = m.map.classrooms.get(l.preferredRoomId);
    const with_ = (l.classIds || []).filter(c => c !== id).map(c => nameOf(m.map.classes.get(c)));
    const who = scope === "teachers" ? "" : teachers(m, l) || "No teacher yet";
    const classes = scope === "classes" ? "" : with_.length > 4 ? plural(with_.length, "class", "classes") : with_.join(", ");
    const detail = [classes, who].filter(Boolean).join(", ");
    const note = [g.length ? `Group ${g.map(x => x.name).join(", ")}` : "", scope === "classes" && with_.length ? `with ${with_.length > 3 ? plural(with_.length, "other class", "other classes") : with_.join(", ")}` : ""].filter(Boolean).join(", ");
    return `<div class="pg-tr" ${famAttrs(m.map.subjects.get(l.subjectId))}><button type="button" class="pg-open" data-go="lesson" data-id="${esc(l.id)}"><i class="wv-subj-dot" aria-hidden="true"></i><span><b>${esc(subject(m, l))}</b>${note ? `<small>${esc(note)}</small>` : ""}</span></button><span>${esc(detail)}${room ? `<span class="pg-mute">${detail ? ", " : ""}${esc(nameOf(room))}</span>` : ""}</span><span class="pg-dots" role="img" aria-label="${put} of ${n} placed">${Array.from({ length: Math.min(n, 14) }, (_, i) => `<i class="${i < put ? "is-in" : ""}"></i>`).join("")}</span>${stepper(l)}<button type="button" class="pg-x" data-go="act" data-act="delete" data-kind="lessons" data-id="${esc(l.id)}" aria-label="${esc(`Delete ${subject(m, l)}`)}">×</button></div>`;
  };
  const tools = more([act("New lesson with every option", "new", "lessons", id), `<button type="button" data-go="act" data-act="change" data-kind="lessons" data-ids="own">Change all ${own.length} together</button>`]);
  // The example is made of this school's own names.
  const example = i => [subjectName(m.S.subjects?.[i] || { name: "Maths" }), nameOf(m.S.teachers?.[i] || { name: "Teacher" }), i ? 5 : 1].join(", ");
  const main = `<div class="pg-head"><div><h1 tabindex="-1">${esc(title)}</h1><p class="pg-mute">${plural(own.length, "lesson")} ${own.length === 1 ? fill.replace(/^fill|^make|^need/, w => w + "s") : fill}${late ? `. ${plural(late, "period")} not placed in the timetable yet` : ""}.</p></div>
  <div class="pg-row">${own.length ? tools + btn(scope === "classes" ? "Copy to another class" : "Copy lessons", "act", { act: scope === "classes" ? "copy-class" : "copy", kind: "lessons", ids: "own" }) : ""}${scope === "classes" ? btn("Paste a list", "paste-lessons") : btn("Add lesson", "act", { act: "new", kind: "lessons", id }, "is-main")}</div></div>
  ${shownParts.length ? `<div class="pg-stack" aria-hidden="true">${stackHtml}${scope === "classes" && load < cap ? `<span class="is-open" style="flex:${cap - load} 0 auto">${cap - load > 2 ? `${cap - load} free` : ""}</span>` : ""}</div>` : ""}
  ${scope === "classes" ? view.pasting ? `<form class="pg-add is-many" data-form="paste"><textarea data-in="paste" rows="6" aria-label="Lessons to add, one on each line" placeholder="${esc(example(0))}&#10;${esc(example(1))}">${esc(view.text)}</textarea><div class="pg-row">${btn("Cancel", "paste-lessons")}<button class="pg-btn is-main">Add lessons</button></div></form>`
    : `<form class="pg-add" data-form="add"><input data-in="add" value="${esc(view.text)}" aria-label="Add a lesson" placeholder="${esc(example(0))}" autocomplete="off"><button class="pg-btn is-main">Add lesson</button></form>` : ""}
  ${scope === "classes" ? `<p class="pg-mute pg-say" role="status">${addSays(m, view, id)}</p>` : ""}
  ${own.length ? `<div class="pg-table is-lessons"><div class="pg-tr is-head"><span>Subject</span><span>${scope === "teachers" ? "Class and room" : scope === "classes" ? "Teacher and room" : "Class, teacher and room"}</span><span>Placed in the week</span><span class="pg-mid">Periods</span><span></span></div>${own.map(row).join("")}</div>` : `<p class="pg-empty">No lessons yet.</p>`}`;
  return { main, rail, own: own.map(l => l.id), scope, id };
}
/** What the add box says about the text in it. */
export function addSays(m, view, classId) {
  const lines = view.text.split("\n").filter(t => t.trim());
  if (!lines.length) return "Type subject, teacher, periods.";
  const read = lines.map(t => readLesson(m.S, t, classId)), bad = read.findIndex(r => r.error);
  if (bad >= 0) return `${lines.length > 1 ? `Line ${bad + 1}: ` : ""}${esc(read[bad].error)}`;
  const n = read.reduce((x, r) => x + r.row.count, 0), left = m.capacity - m.metrics.get(classId).total, name = esc(nameOf(m.map.classes.get(classId)));
  const what = lines.length > 1 ? `${plural(lines.length, "lesson")}, ${plural(n, "period")}` : `${esc(subjectName(read[0].subject))}${read[0].teacher ? ` with ${esc(nameOf(read[0].teacher))}` : ", no teacher yet"}, ${plural(n, "period")}`;
  return `${what}. ${n <= left ? `Fits: ${name} has ${plural(left, "free period")}.` : left > 0 ? `This is too much: ${name} has ${plural(left, "free period")}.` : `This would not fit yet: ${name} has no free period.`}`;
}

// ── Students ──
const studentName = st => `${st?.firstName || ""} ${st?.lastName || ""}`.trim() || "Unnamed student";
export function studentsPage(m, view) {
  const all = m.S.students || [];
  const tools = more([
    act("Import CSV", "importcsv", "students"),
    act("Seminar sections", "seminars", "students"),
    act("Your own columns", "customfields", "students"),
  ]);
  if (!all.length) {
    return emptyList(
      "Students",
      more([act("Your own columns", "customfields", "students")]),
      "Individual students are optional. Add them for personal electives, import a CSV list, or assign seminar sections after generating.",
      addFirst("Add student", "students"),
      `${btn("Import CSV", "act", { act: "importcsv", kind: "students" })}${btn("Seminar sections", "act", { act: "seminars", kind: "students" })}`,
    );
  }
  const cfList = (window.CustomFields && window.CustomFields.getFields?.(m.S, "students")) || [];
  const chosenByStudent = new Map();
  for (const e of m.S.studentSubjects || []) {
    if (!e || e.studentId == null || e.subjectId == null) continue;
    const subj = m.map.subjects.get(e.subjectId);
    const label = subj ? subjectName(subj) : String(e.subjectId);
    if (!chosenByStudent.has(e.studentId)) chosenByStudent.set(e.studentId, []);
    chosenByStudent.get(e.studentId).push(label);
  }
  const classLabel = st => {
    const c = m.map.classes.get(st.classId);
    return c ? (c.abbr || c.name || "") : "";
  };
  const classFull = st => {
    const c = m.map.classes.get(st.classId);
    return c ? nameOf(c) : "Unassigned";
  };
  const rows = all
    .map(st => ({
      st,
      name: studentName(st),
      cls: classLabel(st),
      subjects: (chosenByStudent.get(st.id) || []).join(", "),
      gender: st.gender || "",
      email: st.email || "",
      cf: cfList.map(cf => String(st.customValues?.[cf.id] ?? "")),
    }))
    .filter(r => matches(view, r.name, r.cls, r.subjects, r.gender, r.email, ...r.cf))
    .sort(view.filter === "class"
      ? (a, b) => natural.compare(a.cls || "zzz", b.cls || "zzz") || natural.compare(a.name, b.name)
      : (a, b) => natural.compare(a.name, b.name));

  const gridCols = cfList.length
    ? `minmax(150px, 1.3fr) minmax(80px, .7fr) minmax(130px, 1.2fr) 68px minmax(150px, 1.1fr) repeat(${cfList.length}, minmax(96px, .85fr))`
    : "";
  const gridStyle = gridCols ? ` style="grid-template-columns:${gridCols}"` : "";
  const tableHtml = `<div class="pg-table is-students${cfList.length ? " has-cf" : ""}">
    <div class="pg-tr is-head"${gridStyle}><span>Name</span><span>Class</span><span>Chosen subjects</span><span>Gender</span><span>Email</span>${cfList.map(cf => `<span>${esc(cf.label || cf.name || cf.id)}</span>`).join("")}</div>
    ${rows.map(r => `<button type="button" class="pg-tr" data-go="pick" data-id="${esc(r.st.id)}"${gridStyle}>
      <b class="pg-cut">${esc(r.name)}</b>
      <span class="${r.cls ? "pg-cut" : "pg-mute"}">${esc(r.cls || "Unassigned")}</span>
      <span class="${r.subjects ? "pg-cut" : "pg-mute"}">${esc(r.subjects || "None")}</span>
      <span class="${r.gender ? "" : "pg-mute"}">${esc(r.gender || "")}</span>
      <span class="${r.email ? "pg-cut" : "pg-mute"}">${esc(r.email || "")}</span>
      ${r.cf.map(v => `<span class="${v ? "pg-cut" : "pg-mute"}">${esc(v)}</span>`).join("")}
    </button>`).join("") || nothing(view, "No students here.")}
  </div>`;

  const main = `<div class="pg-head">
    <div><h1 tabindex="-1">Students</h1><p class="pg-mute">${plural(all.length, "student")}. Double-click a row to edit, or press N to add a student.</p></div>
    <div class="pg-row">${tools}${btn("Add student", "act", { act: "new", kind: "students" }, "is-main")}</div>
  </div>
  <div class="pg-tools">
    ${chips(view, [["", "A to Z"], ["class", "By class"]])}
    ${find(view, "Find a student")}
  </div>
  ${cfList.length ? `<div class="pg-scroll">${tableHtml}</div>` : tableHtml}`;

  return {
    main,
    first: rows[0]?.st.id,
    side: st => {
      const name = studentName(st);
      const chosen = chosenByStudent.get(st.id) || [];
      const details = [
        ["Class", classFull(st)],
        ["Gender", st.gender || ""],
        ["Date of birth", st.dob || ""],
        ["Email", st.email || ""],
        ["Parent email", st.parentEmail || ""],
        ["Notes", st.notes || ""],
        ...cfList.map(cf => [cf.label || cf.name || cf.id, String(st.customValues?.[cf.id] ?? "")]),
      ].filter(([, v]) => v);
      return `<div class="pg-side-head">
        <div><h2>${esc(name)}</h2><p class="pg-mute">${esc(classFull(st))}${chosen.length ? `, ${plural(chosen.length, "chosen subject")}` : ""}</p></div>
        ${btn("Edit details", "act", { act: "edit", kind: "students", id: st.id })}
      </div>
      <h3>Chosen subjects</h3>
      ${chosen.length
        ? `<ul class="pg-list">${chosen.map(s => `<li><span>${esc(s)}</span></li>`).join("")}</ul>`
        : `<p class="pg-mute">No elective subjects chosen yet.</p>`}
      <h3>Details</h3>
      <ul class="pg-list">${details.map(([k, v]) => `<li><span class="pg-mute">${esc(k)}</span><span>${esc(v)}</span></li>`).join("")}</ul>
      <div class="pg-row">
        ${btn("Delete", "act", { act: "delete", kind: "students", id: st.id })}
      </div>`;
    },
  };
}
