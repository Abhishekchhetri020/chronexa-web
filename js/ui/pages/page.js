/* A page: one job, full screen, under the same bar as the timetable.
 * The timetable stays as it was underneath, so going back is instant. */
import { buildModel, setCount, addLessons, toggleClosed, setRoomLimit, readLesson, KINDS } from "./model.js";
import { teachersPage, classesPage, classroomsPage, subjectsPage, lessonsPage, studentsPage, addSays } from "./school_data.js";
import { checkPage, checkGo, forget } from "./check_page.js";
import { rulesPage, rulesGo, rulesChange } from "./rules_page.js";
import { substitutionsPage, substitutionsGo, substitutionsChange, substitutionsInput, substitutionsSubmit, openSubstitutions, substitutionsBack } from "./substitutions_page.js";
import { reportsPage, reportsGo } from "./reports_page.js";
import { bellsPage, bellsGo, bellsInput, bellsChange, bellsWire, forgetBells, resetBells } from "./bells_page.js";
import { startPage, startGo, startWire, forgetStart } from "./start_page.js";
import { helpPage, helpGo, openHelp, forgetHelp } from "./help_page.js";
import { mount as mountVersions, unmount as unmountVersions } from "../components/version_history.js";
import { esc, plural, undo } from "./parts.js";
import { realClassCount } from "../../util/class_rows.js";
import "../entities/dialog_shell.js";
import "../state.js";

/* Pages that are a job of their own: { label, render, go, change, forget }. */
const JOBS = {
  rules: { label: "Rules", render: rulesPage, go: rulesGo, change: rulesChange },
  check: { label: "Check", render: checkPage, go: checkGo, forget },
  substitutions: { label: "Substitutions", render: substitutionsPage, go: substitutionsGo, change: substitutionsChange, input: substitutionsInput, submit: substitutionsSubmit, open: openSubstitutions },
  reports: { label: "Reports", render: reportsPage, go: reportsGo },
  bells: { label: "The school day", data: true, render: bellsPage, go: bellsGo, input: bellsInput, change: bellsChange, forget: forgetBells },
  start: { label: "Start", render: startPage, go: startGo, forget: forgetStart },
  help: { label: "Help and settings", render: helpPage, go: helpGo, open: openHelp, forget: forgetHelp },
  versions: { label: "Earlier versions", mount: mountVersions, unmount: unmountVersions },
  // Print keeps its own sheet of paper: it stands beside the page, not in it.
  print: { label: "Print", mount: () => app().printPreview.mount(), unmount: () => app().printPreview.unmount() },
};
const TABS = [["teachers", "Teachers"], ["classes", "Classes"], ["subjects", "Subjects"], ["classrooms", "Classrooms"], ["lessons", "Lessons"], ["students", "Students"]];
const RENDER = { teachers: teachersPage, classes: classesPage, subjects: subjectsPage, classrooms: classroomsPage, lessons: lessonsPage, students: studentsPage };
const ENTITY = { teachers: "EntityTeachers", classes: "EntityClasses", subjects: "EntitySubjects", classrooms: "EntityClassrooms", lessons: "EntityLessons", students: "EntityStudents", relations: "EntityRelations" };
const fire = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
const say = (text, kind) => window._chrxNotify?.(text, kind);

const fresh = () => ({ filter: "", find: "", chosen: null, picked: [], cell: null, all: false, slot: { d: 0, p: 0 }, by: "classes", scope: "classes", id: null, text: "", pasting: false, top: 0 });
let queued = false, views = {}, root = null, kind = null, last = "teachers", model = null, shown = null, opener = null;
const view = () => views[kind] ||= fresh();
const app = () => window.APP;
/** The rows most recently clicked, for ⌘ and Shift. */
let anchor = null;

/* The timetable behind a page rests (content-visibility in pages.css): out of
 * sight, reach and speech, and not redrawn. `inert` would restyle every cell. */
const restsHidden = !!globalThis.CSS?.supports?.("content-visibility", "hidden");

export const isOpen = () => !!kind;
export const current = () => kind;

export function open(next, detail = {}) {
  if (!(RENDER[next] || JOBS[next]) || !app().school) return false;
  if (!root) {
    root = document.createElement("div");
    root.id = "chrx-page"; root.className = "pg";
    root.setAttribute("role", "region"); root.tabIndex = -1;
    wire();
  }
  if (!kind) opener = document.activeElement;
  else leave();
  if (JOBS[next]?.mount) root.remove(); else document.body.append(root);
  document.body.classList.add("chrx-page-open");
  if (!restsHidden) document.getElementById("chrx-main")?.setAttribute("inert", "");
  const again = kind === next;
  kind = next;
  if (RENDER[next] || JOBS[next].data) last = next;
  if (JOBS[next]?.mount) {
    if (!again || detail.fresh || detail.act) JOBS[next].mount(detail);
    fire("page:changed", { kind });
    return true;
  }
  const v = view();
  if (detail.selectId) Object.assign(v, { chosen: detail.selectId, picked: [], filter: "", find: "" });
  if (next === "check") { v.scope = detail.card ? { label: "this lesson", ...detail } : detail.rowId != null ? detail : null; forget(); }
  JOBS[next]?.open?.(detail, v, ctx);
  if (next === "lessons" && detail.filterId) {
    const scope = Object.keys(KINDS).find(k => KINDS[k].scope === detail.scopeKey) || Object.keys(KINDS).find(k => app().school[k]?.some(e => e.id === detail.filterId));
    showLessons(scope, detail.filterId);
  }
  render(!again);
  if (!again || detail.selectId) root.querySelector("h1")?.focus({ preventScroll: true });
  if (detail.selectId) root.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" });
  const activeTab = root.querySelector('.pg-tabs [aria-current="page"]');
  if (activeTab) {
    const nav = activeTab.parentElement;
    if (nav && nav.scrollWidth > nav.clientWidth) {
      const targetRight = activeTab.offsetLeft + activeTab.offsetWidth + 44;
      if (targetRight > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = targetRight - nav.clientWidth;
    }
  }
  fire("page:changed", { kind });
  return true;
}
function leave() {
  if (JOBS[kind]?.unmount) JOBS[kind].unmount();
  else view().top = root.querySelector(".pg-main")?.scrollTop || 0;
}
export function close() {
  if (!kind) return;
  leave();
  kind = null; model = null;
  root.remove();
  document.body.classList.remove("chrx-page-open");
  document.getElementById("chrx-main")?.removeAttribute("inert");
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
  fire("page:changed", { kind: null });
}
export const openLast = () => open(last);

function showLessons(scope, id) {
  const v = views.lessons ||= fresh();
  if (v.id !== id) Object.assign(v, { text: "", pasting: false });
  Object.assign(v, { scope, id });
  if (scope === "classes" || scope === "teachers") v.by = scope;
}

/* A field reports its change while the mouse is still going down on the next
 * button. Drawing then would take that button away before the click lands. */
let pressed = false, waiting = false;
addEventListener("pointerdown", () => { pressed = true; }, true);
for (const up of ["pointerup", "pointercancel"]) addEventListener(up, () => { pressed = false; if (waiting) setTimeout(() => { if (waiting) render(); }); }, true);

function render(moved) {
  if (!kind) return;
  if (pressed && !moved) { waiting = true; return; }
  waiting = false;
  const S = app().school;
  if (!S) return close();
  queued = false;
  const v = view(), before = root.querySelector(".pg-main"), top = moved ? v.top : before?.scrollTop || 0;
  const sideTop = moved ? 0 : root.querySelector(".pg-side")?.scrollTop || 0, railTop = root.querySelector(".pg-rail")?.scrollTop || 0;
  const across = moved ? 0 : root.querySelector(".pg-scroll")?.scrollLeft || 0;
  const held = moved ? null : hold();
  model ||= buildModel(S);
  shown = JOBS[kind] ? JOBS[kind].render(model, v, ctx) : RENDER[kind](model, v);
  if (RENDER[kind] && kind !== "lessons" && !shown.wide && !(v.chosen && model.map[kind].has(v.chosen))) v.chosen = shown.first;
  const n = k => k === "classes" ? realClassCount(S) : (S[k] || []).length;
  root.setAttribute("aria-label", JOBS[kind]?.label || TABS.find(t => t[0] === kind)[1]);
  root.dataset.page = kind;
  root.innerHTML = `${shown.rail ? `<aside class="pg-rail">${shown.rail}</aside>` : ""}<div class="pg-main"><div class="pg-top"><button type="button" class="pg-back" data-go="timetable">Timetable</button>
  ${JOBS[kind] && !JOBS[kind].data ? "" : `<nav class="pg-tabs" aria-label="School data">${TABS.map(([k, t]) => `<button type="button" data-go="tab" data-id="${k}"${k === kind ? ' aria-current="page"' : ""}>${t} <span>${n(k)}</span></button>`).join("")}<button type="button" data-go="tab" data-id="bells"${kind === "bells" ? ' aria-current="page"' : ""}>Bell times</button></nav>`}
  ${undo()}</div>${shown.main}</div><aside class="pg-side" aria-label="Details" hidden></aside>`;
  side();
  root.querySelector(".pg-main").scrollTop = top;
  root.querySelector(".pg-side").scrollTop = sideTop;
  if (shown.rail) root.querySelector(".pg-rail").scrollTop = railTop;
  const wide = root.querySelector(".pg-scroll");
  if (wide) wide.scrollLeft = across;
  held?.();
}
/** The panel and the marks on the chosen row, without drawing the list again. */
function side() {
  const box = root.querySelector(".pg-side");
  if (shown.panel) { box.hidden = false; box.innerHTML = shown.panel; }
  if (!shown.side) return;
  const v = view(), entity = model.map[kind].get(v.chosen);
  const on = new Set(v.picked.length > 1 ? v.picked : [v.chosen]);
  for (const row of root.querySelectorAll('.pg-main [data-go="pick"]')) {
    if (on.has(row.dataset.id)) row.setAttribute("aria-current", "true"); else row.removeAttribute("aria-current");
  }
  box.hidden = !entity;
  box.innerHTML = !entity ? "" : v.picked.length > 1 ? manyPicked(v) : shown.side(entity);
}
function manyPicked(v) {
  const labelOf = e => e?.name || [e?.firstName, e?.lastName].filter(Boolean).join(" ") || e?.abbr || "";
  const names = v.picked.map(id => labelOf(model.map[kind].get(id))).filter(Boolean);
  const batchBtn = kind === "students" ? "" : `<button type="button" class="pg-btn" data-go="act" data-act="batch" data-kind="${kind}" data-ids="picked">Change together</button>`;
  return `<h2>${names.length} ${kind} selected</h2><p class="pg-mute">${esc(names.slice(0, 12).join(", "))}${names.length > 12 ? " and more" : ""}</p><div class="pg-row">
  ${batchBtn}<button type="button" class="pg-btn" data-go="act" data-act="delete" data-kind="${kind}" data-ids="picked">Delete</button><button type="button" class="pg-btn" data-go="unpick">Clear</button></div>`;
}
/** Redrawing must not take the keyboard away from what was being used. */
function hold() {
  const a = document.activeElement;
  if (!root.contains(a)) return null;
  const input = a.dataset.in, from = a.selectionStart, to = a.selectionEnd;
  const data = { ...a.dataset }, label = a.getAttribute("aria-label");
  delete data.n;
  const back = () => {
    if (input) {
      const next = root.querySelector(`[data-in="${input}"]`);
      next?.focus({ preventScroll: true });
      try { if (from != null) next?.setSelectionRange(from, to); } catch { /* a choice has no cursor */ }
      return;
    }
    if (!data.go) return;
    const same = [...root.querySelectorAll(`[data-go="${data.go}"]`)].filter(b => Object.keys(data).every(k => b.dataset[k] === data[k]));
    (same.find(b => b.getAttribute("aria-label") === label) || same[0])?.focus({ preventScroll: true });
  };
  // What had the focus may be gone. The page keeps it, or the keys would go nowhere.
  return () => { back(); if (!root.contains(document.activeElement)) (root.querySelector("h1") || root).focus({ preventScroll: true }); };
}

/** Make a record the chosen one — a new one, after adding it on its page. */
export function select(id) {
  if (!kind || !RENDER[kind] || !id) return false;
  model = null;
  Object.assign(view(), { chosen: id, picked: [], filter: "", find: "" });
  render();
  root.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "center" });
  return true;
}

function stale() {
  model = null;
  for (const job of Object.values(JOBS)) job.forget?.();
  if (!kind || queued || JOBS[kind]?.mount) return;
  queued = true;
  requestAnimationFrame(() => { if (queued) render(); });
}

function run(action, ofKind, ids) {
  window.EntityDialog.act(window[ENTITY[ofKind]].open, action, ids);
}
/** What a job page may ask for. */
const ctx = {
  render: () => render(), say, fire, close: () => close(), is: k => kind === k,
  focus: what => root.querySelector(what)?.focus(),
  model: () => model ||= buildModel(app().school),
  top: () => { root.querySelector(".pg-main").scrollTop = 0; if (matchMedia("(max-width: 1023px)").matches) root.querySelector(".pg-main").scrollIntoView(); },
};
const GO = {
  fire: d => fire(d.id),
  timetable: close,
  tab: d => open(d.id),
  undo: () => fire("app:undo"),
  clashes: () => fire("app:verify"),
  filter: d => { view().filter = d.id; render(); },
  all: () => { view().all = !view().all; render(); },
  by: d => { const v = view(); v.by = d.id; if (v.scope !== d.id) Object.assign(v, { scope: d.id, id: null, text: "", pasting: false }); render(); },
  lessons: d => { showLessons(d.scope, d.id); if (kind === "lessons") render(); else open("lessons"); },
  lesson: d => run("edit", "lessons", d.id),
  absent: d => fire("app:substitutions", { teacherId: d.id }),
  thread: d => window.WovenDock?.showThread?.(d.id),
  print: d => fire("app:print-scope", { scope: { type: d.type, id: d.id } }),
  paste: d => window.BulkAddWizard.open(d.kind, app().school),
  hold: d => setRoomLimit(d.id, Number(d.n)),
  close: d => toggleClosed(kind, view().chosen, Number(d.d), Number(d.p)),
  unpick: () => { const v = view(); v.picked = []; if (shown.wide) v.chosen = null; side(); },
  cell: d => { const v = view(), same = v.cell && v.cell.s === d.s && v.cell.c === d.c; v.cell = !d.s || same ? null : { s: d.s, c: d.c }; render(); root.querySelector(".pg-bar.is-cell")?.scrollIntoView({ block: "nearest" }); },
  "add-cell": d => addLessons([{ subjectId: d.s, classId: d.c, count: 1 }]),
  "paste-lessons": () => { const v = view(); v.pasting = !v.pasting; v.text = ""; render(); root.querySelector(v.pasting ? "textarea" : ".pg-add input")?.focus(); },
  count: d => {
    if (Number(d.n) < 1) return run("delete", "lessons", d.id);
    const was = setCount(d.id, Number(d.n));
    if (was?.refused) say(was.refused, "warn");
    else if (was?.removed) say(`${plural(was.removed, "placed period")} taken off the timetable. Undo brings it back.`);
  },
  act: d => {
    if (d.act === "new" && d.kind === "lessons" && d.id) return window.EntityLessons.createDirect(d.id);
    const ids = d.ids === "own" ? shown.own : d.ids === "picked" ? view().picked : d.id;
    run(d.act, d.kind, ids);
  },
  pick: (d, e) => {
    const v = view(), order = [...root.querySelectorAll('.pg-main [data-go="pick"]')].map(b => b.dataset.id);
    if (e.metaKey || e.ctrlKey) {
      const set = new Set(v.picked.length ? v.picked : [v.chosen].filter(Boolean));
      set.has(d.id) ? set.delete(d.id) : set.add(d.id);
      v.picked = [...set];
    } else if (e.shiftKey && order.includes(anchor)) {
      const [a, b] = [order.indexOf(anchor), order.indexOf(d.id)].sort((x, y) => x - y);
      v.picked = order.slice(a, b + 1);
    } else v.picked = [];
    if (!e.shiftKey) anchor = d.id;
    v.chosen = d.id;
    side();
    const box = root.querySelector(".pg-side");
    box.scrollTop = 0;
    if (matchMedia("(max-width: 1023px)").matches) box.scrollIntoView({ block: "start" });
  },
};

function submit(form) {
  const v = view(), lines = v.text.split("\n").filter(t => t.trim());
  const read = lines.map(t => readLesson(app().school, t, shown.id));
  if (!lines.length || read.some(r => r.error)) { form.querySelector("[data-in]").focus(); return; }
  Object.assign(v, { text: "", pasting: false });
  addLessons(read.map(r => r.row));
  say(`${plural(read.length, "lesson")} added.`);
  requestAnimationFrame(() => requestAnimationFrame(() => root.querySelector('[data-in="add"]')?.focus()));
}

function wire() {
  bellsWire(root, ctx);
  startWire(root, ctx);
  root.addEventListener("click", e => {
    const b = e.target.closest("[data-go]");
    for (const d of root.querySelectorAll("details[open]")) if (!d.contains(e.target) || b) d.open = false;
    if (!b || b.disabled) return;
    const own = JOBS[kind]?.go[b.dataset.go];
    if (own) own(b.dataset, view(), ctx); else GO[b.dataset.go]?.(b.dataset, e);
  });
  // "More" opens to whichever side, and up or down, keeps all of it in view. The side panel
  // and the list cut off whatever passes their edge, so their edges count, not only the window's.
  root.addEventListener("toggle", e => {
    const list = e.target.open && e.target.querySelector(":scope > .pg-more-list");
    if (!list) return;
    list.removeAttribute("style");
    const room = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    for (let n = e.target.parentElement; n; n = n.parentElement) {
      if (getComputedStyle(n).overflow === "visible") continue;
      const r = n.getBoundingClientRect();
      room.left = Math.max(room.left, r.left); room.right = Math.min(room.right, r.right);
      room.top = Math.max(room.top, r.top); room.bottom = Math.min(room.bottom, r.bottom);
    }
    const at = e.target.getBoundingClientRect(), box = list.getBoundingClientRect(), gap = 8;
    if (box.left < room.left + gap || box.right > room.right - gap) {
      const toRight = room.right - at.left >= at.right - room.left;
      Object.assign(list.style, toRight ? { left: "0", right: "auto" } : { left: "auto", right: "0" });
    }
    if (box.top < room.top + gap || box.bottom > room.bottom - gap) {
      const above = at.top - room.top, below = room.bottom - at.bottom, down = below >= above;
      Object.assign(list.style, down ? { top: "calc(100% + 4px)", bottom: "auto" } : { top: "auto", bottom: "calc(100% + 4px)" },
        { maxHeight: `${Math.max(below, above) - gap - 4}px`, overflowY: "auto" });
    }
  }, true);
  root.addEventListener("submit", e => { e.preventDefault(); const own = JOBS[kind]?.submit; if (own) own(e.target, view(), ctx); else submit(e.target); });
  root.addEventListener("input", e => {
    const v = view(), what = e.target.dataset.in;
    JOBS[kind]?.input?.(e.target, v, ctx, e);
    if (what === "find") { v.find = e.target.value; render(); }
    if (what === "add" || what === "paste") { v.text = e.target.value; root.querySelector(".pg-say").innerHTML = addSays(model, v, shown.id); }
  });
  root.addEventListener("change", e => {
    JOBS[kind]?.change?.(e.target, view(), ctx);
    const v = view(), what = e.target.dataset.in;
    if (what === "day" || what === "period") { v.slot = { ...v.slot, [what === "day" ? "d" : "p"]: Number(e.target.value) }; render(); }
  });
  // A list pasted into the one-line box opens the box for many lines.
  root.addEventListener("paste", e => {
    const text = e.clipboardData?.getData("text/plain") || "";
    if (e.target.dataset?.in !== "add" || !text.trim().includes("\n")) return;
    e.preventDefault();
    Object.assign(view(), { pasting: true, text: text.trim() });
    render(); root.querySelector("textarea")?.focus();
  });
  // Up and Down walk through the rows; the timetable underneath hears no key.
  root.addEventListener("keydown", e => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault(); e.stopPropagation();
      if (stepBack()) { /* one thing at a time */ }
      else if (e.target.dataset.in === "find" && e.target.value) { view().find = ""; render(); }
      else close();
      return;
    }
    const row = e.target.closest('[data-go="pick"]');
    if (row && /^Arrow(Up|Down)$/.test(e.key)) {
      const rows = [...root.querySelectorAll('.pg-main [data-go="pick"]')], next = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); GO.pick(next.dataset, {}); next.scrollIntoView({ block: "nearest" }); }
    }
    if (kind === "students") {
      const typing = e.target.matches?.("input, textarea, select, [contenteditable]");
      if (row && e.key === "Enter") { e.preventDefault(); run("edit", "students", row.dataset.id); return; }
      if (row && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        const ids = view().picked.length > 1 ? view().picked : row.dataset.id;
        run("delete", "students", ids);
        return;
      }
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        run("new", "students");
        return;
      }
    }
    if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
  });
  root.addEventListener("dblclick", e => {
    if (kind !== "students") return;
    const row = e.target.closest('.pg-main [data-go="pick"]');
    if (row) run("edit", "students", row.dataset.id);
  });
}
document.addEventListener("app:school-changed", stale);
document.addEventListener("customfields:changed", stale);
// A record just added on this page becomes its chosen one.
window.addEventListener("entity:changed", (e) => {
  const added = e.detail?.addedId;
  if (added && e.detail?.entity === kind && RENDER[kind]) return void select(added);
  stale();
});
document.addEventListener("entity:changed", stale);
for (const target of [window, document]) target.addEventListener("app:school-loaded", () => { views = {}; resetBells(); close(); });
window.addEventListener("app:close", close);
// A new timetable, or another view of it, is something to look at.
window.addEventListener("app:solve-applied", close);
window.addEventListener("app:perspective", () => { if (kind !== "help") close(); });
/** Shuts what is open inside the page, the top one only; false when nothing is. */
function stepBack() {
  const list = root.querySelector("details[open]");
  if (list) { list.open = false; list.querySelector("summary").focus(); return true; }
  const v = view();
  if (v.pasting) { GO["paste-lessons"](); return true; }
  if (v.cell) { GO.cell({}); return true; }
  if (v.picked.length > 1) { GO.unpick(); return true; }
  return kind === "substitutions" && substitutionsBack(v, ctx);
}
// Escape goes back to the timetable even when nothing on the page has the focus.
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || e.defaultPrevented || !kind || JOBS[kind]?.mount || document.activeElement !== document.body) return;
  if (document.querySelector("dialog[open], .chrx-ent-sheet, .chrx-ent-standalone, #chrx-palette, .csu-backdrop.is-open")) return;
  e.preventDefault();
  if (!stepBack()) close();
});
const needsFile = () => { if (!app().school) { say("Open a timetable first.", "error"); return true; } };
const page = kind => e => { if (!needsFile()) open(kind, e.detail || {}); };
window.addEventListener("app:new", page("start"));
window.addEventListener("app:help-center", page("help"));
window.addEventListener("app:documentation", page("help"));
window.addEventListener("app:open-help-guide", page("help"));
window.addEventListener("app:open-shortcuts", page("help"));
window.addEventListener("app:preferences", page("help"));
window.addEventListener("app:open-version-history", page("versions"));
window.addEventListener("app:list-constraints", page("rules"));
window.addEventListener("app:statistics", page("reports"));
window.addEventListener("app:substitutions", page("substitutions"));
window.addEventListener("app:verify", page("check"));
window.addEventListener("app:verification-pro", page("check"));
window.addEventListener("app:suggest-fix", page("check"));
document.addEventListener("step:changed", close);

window.ChrxPages = { open, close, openLast, isOpen, current, select };
