/* Search: every tool and every name, on one page.
 * Empty, it lists what Chronexa can do. With text, the matches are on the left
 * and what you can do with the chosen one is on the right. */
import { buildModel, KINDS, count, nameOf } from "./model.js";
import { esc, plural, strip, subject } from "./parts.js";
import { revealEntity } from "../editor/reveal_entity.js";
import { runLockAll } from "../editor/school_tools.js";
import "./page.js";
import "../state.js";

const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
const entity = (kind, detail) => () => fire("app:open-entity", { kind, ...detail });
const event = (name, detail) => () => fire(name, detail);
const GROUPS = [
  ["School data", [["Teachers", entity("teachers")], ["Classes", entity("classes")], ["Subjects", entity("subjects")], ["Classrooms", entity("classrooms")], ["Lessons", entity("lessons")], ["Bell times", entity("bells")], ["Students", entity("students")], ["Buildings", entity("buildings")], ["Terms", entity("terms")], ["Weeks", entity("weeks")]]],
  ["Timetable", [["Generate", event("app:generate")], ["Improve", event("app:improve")], ["Check for clashes", event("app:verify")], ["Rules", event("app:list-constraints")], ["Reports", event("app:statistics")], ["Advice", event("app:advisor")], ["Give rooms to lessons", () => window.APP?.ai?.assignClassroomsBulk?.()], ["Lock every lesson", () => runLockAll(true)], ["Unlock every lesson", () => runLockAll(false)]]],
  ["Every day", [["Substitutions", event("app:substitutions")], ["Supervision duty", entity("supervisions")], ["Holidays", entity("holidays")], ["Assistant", event("app:open-copilot")]]],
  ["Print and share", [["Print timetables", event("app:print-preview")], ["Excel, PDF or picture", event("app:export-dialog")], ["Calendar file", event("app:export-ics")], ["Web page for staff", event("app:publish-timetable")]]],
  ["Files and help", [["Start page", event("app:new")], ["Open or import", event("app:open-file")], ["Save a copy", event("app:save-as")], ["Earlier versions", event("app:open-version-history")], ["Help and settings", event("app:help-center")]]],
];
/* The rest, in our words. The second name is the one the menus use for it. */
const MORE = [
  ["Change many lessons", [["Swap two days"], ["Swap two periods"], ["Move lessons by class"], ["Fill the empty periods", "Auto-fill empty cells"], ["Take off lessons that are not locked", "Remove unlocked cards"], ["Take every classroom off", "Remove all classrooms"], ["Drop lessons that have no place", "Delete all unplaced cards"]]],
  ["Compare and keep", [["Compare two timetables", "Compare timetables"], ["Compare with the last saved copy", "Compare with last saved"], ["Compare with another file"], ["Download a copy to keep", "Snapshot"], ["Save this view", "Save current view"], ["Saved views", "Manage saved views"]]],
  ["Ways to look at it", [["Students’ timetables", event("app:perspective", { kind: "student" })], ["Supervision timetable", event("app:perspective", { kind: "supervision" })], ["One name at a time", "Focus mode"], ["Teachers’ work in a week", "Teacher workload"], ["Where a subject is taught", "Subject usage"]]],
  ["Groups and choices", [["Split classes", "Divisions"], ["Groups", entity("groups")], ["Grades"], ["Course groups"], ["Subjects students choose", "Elective enrollment"], ["Choice blocks", "Option blocks"], ["Your own fields", "Custom fields"]]],
  ["For special cases", [["Generate in the cloud", "Generate in cloud"], ["Settings for the next Generate", "Conditions for this run"], ["Relax some rules", "Relaxed conditions"], ["Limits by subject tag", "Tag daily caps"], ["Rules for supervision duty", "Supervision criteria"], ["Print settings", "Print defaults"], ["Ask a question or report a fault", "Questions / Comments"]]],
];
/* Other words people use for the same job. */
const ALSO = {
  "Bell times": "bell times & breaks|bell times / periods|school settings|periods|breaks|days", "Classrooms": "rooms", "Buildings": "building",
  "Generate": "generate timetable|solve", "Improve": "improve schedule|improve current schedule", "Check for clashes": "verification|verify all|conflicts|problems|test timetable",
  "Rules": "constraints", "Reports": "statistics|teacher workload|workload", "Advice": "advisor|advisor — suggest improvements|suggest", "Give rooms to lessons": "assign default classrooms",
  "Lock every lesson": "lock all|lock all placed lessons", "Unlock every lesson": "unlock all|unlock all placed lessons",
  "Substitutions": "absent|cover", "Supervision duty": "supervisions", "Assistant": "copilot|ai", "Day patterns": "days",
  "Print timetables": "print preview|pdf", "Excel, PDF or picture": "export|export dialog|png", "Calendar file": "calendar (ics)|export to calendar (ics)", "Web page for staff": "publish timetable|share",
  "Start page": "new timetable|show demo file|sample", "Open or import": "open|import|asc|xml", "Save a copy": "save as|save", "Earlier versions": "version history|snapshots|backup|restore",
  "Help and settings": "help & guide|help center (search)|help, settings and shortcuts|documentation|shortcuts|theme",
};
/* Menu entries under a name that says what they do. */
const NAMED = {
  "available teachers (.xlsx)": "Free teachers list in Excel", "import students csv": "Students from a file", "solver parameters": "Solver settings",
  "relations": "Lessons that go together", "export xml": "Timetable file as XML", "optimise classrooms (lessons stay put)": "Better rooms, same periods", "add missing classrooms": "Rooms for lessons without one",
  "suggest placements (beta)": "Suggest a place for a lesson", "cleanup last card move": "Tidy up after the last move", "import from clipboard": "Paste from the clipboard",
  "class": "See classes", "teacher": "See teachers", "subject": "See subjects", "room": "See classrooms", "light": "Light theme", "dark": "Dark theme", "fit rows (100%)": "Normal zoom",
  "reset saved row and card filters": "Show every row and card again", "manage saved views": "Saved views", "course groups": "Course groups", "test": "Test the timetable",
};
/* Menu entries that mean nothing without their menu around them, or say the same as one above. */
const HIDDEN = new Set(["close", "days", "views", "editor", "bells", "new", "tools", "supervision", "building", "customize", "exit focus mode", "rules between lessons", "solver params", "students csv (choices)", "help",
  "quick add", "school settings", "stop generation", "25%", "50%", "75%", "100%", "125%", "150%", "200%", ...Object.values(ALSO).flatMap(w => w.split("|"))]);
const ONE = { teachers: "Teacher", classes: "Class", subjects: "Subject", classrooms: "Classroom" };

let box = null, menu = [], items = [], hits = [], at = 0, query = "", model = null, opener = null, source = () => [];
/** Tell the page where the tools and names come from. */
export const useItems = fn => { source = fn; };
export const isOpen = () => !!box?.isConnected;

const same = label => String(label).toLowerCase().replace(/^open /, "").replace(/…|\.\.\.$/g, "").trim();
/** Every job once, under the name this page gives it, then what else the menus have, then the school's own names. */
function gather() {
  const all = source(), seen = new Set(), ours = [];
  menu = all;
  for (const [section, list] of LISTS.flat()) for (const entry of list) {
    const run = jobOf(entry), also = [typeof entry[1] === "string" && entry[1], ...(ALSO[entry[0]] || "").split("|")].filter(Boolean).map(same);
    if (!run || seen.has(same(entry[0]))) continue;
    [same(entry[0]), ...also].forEach(w => seen.add(w));
    ours.push({ label: entry[0], sub: section, run, also });
  }
  return ours.concat(all.filter(i => {
    const key = i.entity ? `${i.entity.kind}:${i.entity.id}` : same(i.label);
    return key && !(HIDDEN.has(key) && !i.entity) && !key.startsWith("command palette") && !seen.has(key) && seen.add(key);
  }).map(i => i.entity ? { ...i, sub: ONE[i.entity.kind] || i.sub }
    : { ...i, label: NAMED[same(i.label)] || i.label.replace(/…$/, ""), also: [same(i.label)], sub: /^open$|⌘/i.test(i.sub || "") ? "" : (i.sub || "").split(" › ").pop() }));
}
const plain = t => t.toLowerCase().replace(/[’']/g, "");
function match(text) {
  // The same name, then names that start with the text, then words that do, then other words for it.
  const q = plain(text).replace(/…/g, "").trim(), word = same(q), parts = q.split(/\s+/);
  const rank = i => {
    const name = plain(i.label);
    return (name === q ? 0 : i.also?.includes(word) ? .2 : name.startsWith(q) ? 1 : name.split(/[\s.(]+/).some(w => w.startsWith(q)) ? 2 : name.includes(q) ? 3 : 4) + (i.entity ? 0 : .5);
  };
  return items.filter(i => { const all = plain(`${i.label} ${i.sub || ""} ${i.also?.join(" ") || ""}`); return parts.every(w => all.includes(w)); })
    .map(i => [rank(i), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]).slice(0, 40);
}

export function open(fresh) {
  if (fresh === true) query = "";
  if (isOpen()) { box.querySelector("input").select(); return; }
  opener = document.activeElement;
  box = document.createElement("div");
  box.id = "chrx-palette"; box.className = "pg pg-search is-open";
  box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", "Command search");
  box.innerHTML = `<div class="pg-main"><div class="pg-find-all"><div class="pg-search-h"><h1>What do you want to do?</h1><button type="button" class="pg-x" data-close aria-label="Close search">×</button></div>
  <input type="text" role="combobox" aria-expanded="true" aria-controls="chrx-palette-list" aria-label="Search or do anything" placeholder="A name, or what you want to do" autocomplete="off" spellcheck="false" value="${esc(query)}"><div class="pg-found"></div></div></div>`;
  items = gather(); model = null;
  document.body.append(box);
  document.getElementById("chrx-main")?.setAttribute("inert", "");
  const input = box.querySelector("input");
  input.addEventListener("input", () => draw(input.value));
  box.addEventListener("click", e => {
    const b = e.target.closest("[data-hit],[data-do],[data-tool],[data-close]");
    if (!b) return;
    if (b.dataset.close != null) close();
    else if (b.dataset.do != null) leave(actions(hits[at])[b.dataset.do][1], true);
    else if (b.dataset.tool != null) { const [n, g, i] = b.dataset.tool.split("."); leave(jobOf(LISTS[n][g][1][i])); }
    else choose(Number(b.dataset.hit), true);
  });
  box.addEventListener("pointermove", e => {
    const row = e.target.closest("[data-hit]");
    if (row && Number(row.dataset.hit) !== at) mark(Number(row.dataset.hit));
  });
  box.addEventListener("keydown", key);
  draw(query);
  input.focus(); input.select();
}
export function close() {
  if (!isOpen()) return;
  box.remove(); box = null; model = null;
  if (!window.ChrxPages.isOpen()) document.getElementById("chrx-main")?.removeAttribute("inert");
  if (opener?.isConnected) opener.focus({ preventScroll: true });
}
/** Run something and go: the text stays for next time only after a name. */
function leave(run, keep) {
  query = keep ? box.querySelector("input").value : "";
  close();
  try { run(); } catch (e) { console.error(e); }
}
function choose(i) {
  const it = hits[i];
  if (it) leave(it.entity ? actions(it)[0][1] : it.run, !!it.entity);
}
function key(e) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
  const typing = e.target.matches("input");
  if (e.key === "Enter" && typing) { e.preventDefault(); choose(at); }
  if (/^Arrow(Up|Down)$/.test(e.key) && typing && hits.length) {
    e.preventDefault();
    mark((at + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length, true);
  }
  if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
}
/* What a name on the page does: its own job, or the menu entry it stands for. */
const jobOf = ([label, does]) => typeof does === "function" ? does : menu.find(i => !i.entity && same(i.label) === same(does || label))?.run;
const LISTS = [GROUPS, MORE];
const groups = n => `<div class="pg-groups">${LISTS[n].map(([name, list], g) => {
  const jobs = list.map((entry, i) => jobOf(entry) ? `<button type="button" data-tool="${n}.${g}.${i}">${entry[0]}</button>` : "").join("");
  return jobs && `<section><h3>${name}</h3>${jobs}</section>`;
}).join("")}</div>`;

function draw(text) {
  const q = text.toLowerCase().trim(), out = box.querySelector(".pg-found");
  at = 0;
  hits = q ? match(q) : [];
  if (!q) {
    out.innerHTML = `<h2>Everything Chronexa can do</h2>${groups(0)}<details class="pg-all"><summary>Less often</summary>${groups(1)}</details>`;
    return;
  }
  out.innerHTML = hits.length ? `<div class="pg-hits"><div id="chrx-palette-list" role="listbox" aria-label="Matches">${hits.map((it, i) =>
    `<div class="chrx-palette-item" role="option" id="pg-hit-${i}" data-hit="${i}"><b>${esc(it.label)}</b><span class="chrx-palette-item__sub">${esc(it.sub || "")}</span></div>`).join("")}</div><div class="pg-about"></div></div>`
    : `<p class="pg-empty">Nothing is called “${esc(text.trim())}”.</p>`;
  if (hits.length) mark(0);
}
function mark(i, scroll) {
  at = i;
  for (const row of box.querySelectorAll("[data-hit]")) {
    const on = Number(row.dataset.hit) === i;
    row.classList.toggle("is-active", on); row.setAttribute("aria-selected", on);
    if (on && scroll) row.scrollIntoView({ block: "nearest" });
  }
  box.querySelector("input").setAttribute("aria-activedescendant", `pg-hit-${i}`);
  about(hits[i]);
}
function actions(it) {
  const { kind, id } = it.entity, name = `: ${it.label}`;
  const act = job => () => window.EntityDialog.act(window[{ teachers: "EntityTeachers", classes: "EntityClasses", subjects: "EntitySubjects", classrooms: "EntityClassrooms" }[kind]].open, job, id);
  const own = model ? model.lessonsOf(kind, id).length : 0;
  return [
    [kind === "subjects" ? "Open this subject" : "Open this week", entity(kind, { selectId: id }), "Enter", name],
    ["Show in the timetable", () => { window.ChrxPages.close(); window.ChrxShell.focusEditor(); revealEntity(KINDS[kind].axis, id); }, "", name],
    kind === "teachers" && ["Mark absent", event("app:substitutions", { teacherId: id }), "Today", name],
    ["Change lessons", entity("lessons", { scopeKey: KINDS[kind].scope, filterId: id }), plural(own, "lesson"), name],
    ["Rules", act("constraints"), "", name],
    ["Time off", act("timeoff"), "", name],
    ["Edit details", act("edit"), "", name],
    kind !== "subjects" && ["Print timetable", event("app:print-scope", { scope: { type: KINDS[kind].axis, id } }), "One page", name],
  ].filter(Boolean);
}
function about(it) {
  const side = box.querySelector(".pg-about");
  if (!it?.entity) { side.innerHTML = ""; return; }
  model ||= buildModel(window.APP.school);
  const { kind, id } = it.entity, e = model.map[kind].get(id), own = model.lessonsOf(kind, id);
  const per = new Map();
  for (const l of own) per.set(subject(model, l), (per.get(subject(model, l)) || 0) + count(l));
  const names = [...per].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]).join(", "), n = own.reduce((t, l) => t + count(l), 0);
  const say = kind === "classes" ? `${model.filled(kind, id)} of ${model.capacity} periods filled` : kind === "classrooms" ? `Taken in ${model.filled(kind, id)} periods`
    : kind === "subjects" ? `${plural(n, "period")} a week` : n ? `${names}. ${plural(n, "period")} a week` : "No lessons yet";
  side.innerHTML = `<div class="pg-about-card"><h2>${esc(nameOf(e))}</h2><p class="pg-mute">${ONE[kind]}. ${esc(say)}.</p>${kind === "subjects" ? "" : strip(model, kind, id)}</div>
  <div class="pg-acts">${actions(it).map(([label, , hint, name], i) => `<button type="button" data-do="${i}" aria-label="${esc(label + name)}"><b>${label}</b><span class="pg-mute">${hint}</span></button>`).join("")}</div>`;
}
document.addEventListener("click", e => {
  if (isOpen() && !box.contains(e.target) && !e.target.closest?.(".chrx-kbd-search")) close();
}, true);
window.addEventListener("page:changed", close);
document.addEventListener("step:changed", close);
