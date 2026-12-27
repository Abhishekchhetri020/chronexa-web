/* Substitution: a module of its own, on its own page (substitution.html).
 * It keeps its own copy of the timetable, so nothing here changes the
 * timetable editor's file. This file is the frame: which school is open, which
 * date, which screen, and the one road every change takes (ctx.change). */
import "../../css/subs/base.css";
import "../../css/subs/start.css";
import "../../css/subs/day.css";
import "../../css/subs/notice.css";
import "../../css/subs/register.css";
import "../../css/subs/staff.css";
import "../ui/state.js";
import "../ui/wizard/create_new.js";
import "../ui/substitution/planner_model.js";
import "../ui/substitution/main.js";
import "../ui/substitution/candidate_ranker.js";
import * as store from "./core/store.js";
import { sampleMorning } from "./sample_morning.js";
import { esc, icon, LOGO, todayYmd, isSchoolDay, nextSchoolDay, addDays, longDate } from "./core/kit.js";
import { startView } from "./views/start.js";
import { dayView } from "./views/day.js";
import { noticeView } from "./views/notice.js";
import { registerView } from "./views/register.js";
import { staffView } from "./views/staff.js";
import { screenView } from "./views/screen.js";

const VIEWS = { start: startView, day: dayView, notice: noticeView, register: registerView, staff: staffView, screen: screenView };
const NAV = [["day", "Today", "day"], ["notice", "Notice", "notice"], ["register", "Register", "register"], ["staff", "Staff and rules", "staff"]];

const root = document.getElementById("subs");
const Sub = () => window.Substitution;
/* Other tabs of this school hear about a saved change: the staff room screen follows it. */
const others = "BroadcastChannel" in window ? new BroadcastChannel("chronexa-subs") : null;
let ws = null, active = null, date = null, shown = "", saving = 0, toastTimer = 0;

/* ── The date and the timetable that was in use on it ── */
function useDate(next) {
  date = next;
  const school = store.schoolOn(ws, date);
  if (window.APP.school !== school) {
    window.APP.history?.clear?.();
    window.APP.school = school;
  }
  window.APP.substitution = null;
}

const ctx = {
  get ws() { return ws; },
  get school() { return window.APP.school; },
  get date() { return date; },
  store,
  /** The day's plan, read fresh from the saved records. */
  plan(on = date) { return Sub().buildPlan(ctx.school, on, { skipProjection: true }); },
  setDate(next, view) { useDate(next); go(view || shown, { date }); },
  /** Every change to a day: fn edits the plan, then it is saved as one undo step. */
  change(label, fn) {
    const plan = ctx.plan();
    if (fn(plan) === false) return false;
    Sub().persistPlan(ctx.school, plan, label);
    return true;
  },
  /** Every change that is not a day's plan (rules, holidays): fn edits the school. */
  edit(label, fn) { window.APP.mutate(label, fn); },
  away(ids, { type = "Sick", periods = "all", reason = "", fill = true } = {}) {
    // Marking away and filling are one step for the person, so one Undo.
    window.APP.mutate("Mark away", s => {
      s.absences = s.absences || [];
      for (const teacherId of ids) {
        const row = s.absences.find(a => a.date === date && a.teacherId === teacherId);
        if (row) Object.assign(row, { type, periods, reason });
        else s.absences.push({ id: `abs_${date}_${teacherId}`, date, teacherId, type, periods, reason });
      }
      if (fill) ctx.fill();
    });
  },
  back(id) { Sub().removeAbsence(ctx.school, { date, teacherId: id }); },
  /** Give every open lesson the best safe teacher. Names chosen by hand stay. */
  fill() {
    const plan = ctx.plan();
    if (!plan.slots.some(s => s.status === "PENDING")) return 0;
    const before = plan.slots.filter(window.SmartPlanner.isFilled).length;
    const next = Sub().planSmartFill(ctx.school, plan).plan || plan;
    Sub().persistPlan(ctx.school, next, "Fill the day");
    return next.slots.filter(window.SmartPlanner.isFilled).length - before;
  },
  undo() { window.APP.undo(); },
  redo() { window.APP.redo(); },
  render() { paint(); },
  go,
  toast,
  open,
  /** The sample school, on a morning already under way. */
  async openSample() {
    await open(await store.demoWorkspace());
    sampleMorning(ctx);
    window.APP.history?.clear?.();
    paint();
  },
  close: () => { ws = null; window.APP.school = null; store.remember(null); go("start"); },
};
window.Subs = ctx;

/* ── Screens ── */
function go(view, params = {}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v != null && v !== "") q.set(k, v);
  const hash = `#${view}${[...q].length ? `?${q}` : ""}`;
  if (location.hash === hash) paint(); else location.hash = hash;
}
function route() {
  const [name, query = ""] = location.hash.slice(1).split("?");
  const params = Object.fromEntries(new URLSearchParams(query));
  return { name: ws ? (VIEWS[name] ? name : "day") : "start", params };
}
function frame() {
  root.innerHTML = `<header class="sb-bar">
    <a class="sb-brand" href="./" aria-label="Substitution, Chronexa home">${LOGO}<span>Substitution</span></a>
    <button type="button" class="sb-school" data-frame="schools" hidden></button>
    <nav class="sb-nav" aria-label="Substitution">${NAV.map(([id, label, ic]) => `<a href="#${id}" data-nav="${id}">${icon(ic)}<span>${label}</span></a>`).join("")}</nav>
    <div class="sb-tools">
      <a class="sb-other" href="./" aria-label="Home" title="Back to the front page">${icon("home")}<span>Home</span></a>
      <span class="sb-saved" role="status"></span>
      <button type="button" class="sb-tool" data-frame="undo" aria-label="Undo" title="Undo">${icon("undo")}</button>
      <button type="button" class="sb-tool" data-frame="redo" aria-label="Redo" title="Redo">${icon("redo")}</button>
      <button type="button" class="sb-tool" data-frame="theme" aria-label="Light or dark" title="Light or dark">${icon("moon")}</button>
    </div></header>
    <main class="sb-main" id="sb-main" tabindex="-1"></main>
    <div class="sb-toast" role="status" aria-live="polite" hidden></div>`;
  root.addEventListener("click", e => {
    const what = e.target.closest("[data-frame]")?.dataset.frame;
    if (what === "undo") ctx.undo();
    else if (what === "reload") location.reload();
    else if (what === "name") { root.querySelector(".sb-toast").hidden = true; go("staff", { part: "copy" }); }
    else if (what === "redo") ctx.redo();
    else if (what === "schools") go("staff", { part: "timetable" });
    else if (what === "theme") {
      const dark = document.documentElement.dataset.theme !== "dark";
      if (dark) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
      try { localStorage.setItem("chronexa.theme", dark ? "dark" : "light"); } catch { /* private window */ }
    }
  });
}
function paint() {
  const { name, params } = route();
  if (ws && params.date && params.date !== date && /^\d{4}-\d\d-\d\d$/.test(params.date)) useDate(params.date);
  const host = root.querySelector(".sb-main"), fresh = name !== shown;
  if (fresh) { active?.leave?.(); host.replaceChildren(); host.className = `sb-main is-${name}`; }
  shown = name; active = VIEWS[name];
  root.dataset.view = name;
  const school = root.querySelector(".sb-school");
  school.hidden = !ws; school.textContent = ws?.name || "";
  root.querySelector(".sb-nav").hidden = !ws;
  root.querySelector(".sb-tools").toggleAttribute("data-idle", !ws);
  for (const a of root.querySelectorAll("[data-nav]")) {
    if (a.dataset.nav === name) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    a.href = `#${a.dataset.nav}${date ? `?date=${date}` : ""}`;
  }
  root.querySelector('[data-frame="undo"]').disabled = !window.APP.history?.canUndo;
  root.querySelector('[data-frame="redo"]').disabled = !window.APP.history?.canRedo;
  document.title = `${ws && name !== "start" ? `${NAV.find(n => n[0] === name)?.[1]} · ` : ""}Substitution · Chronexa`;
  active.render(host, ctx, params);
  if (fresh && name === "notice" && ws.name === "My school") toast("The timetable file had no school name.", { action: ["name", "Add the name"] });
  if (fresh) { window.scrollTo(0, 0); host.querySelector("h1")?.focus?.({ preventScroll: true }); }
}
function toast(text, { undo = false, tone = "", action = undo ? ["undo", "Undo"] : null } = {}) {
  const el = root.querySelector(".sb-toast");
  clearTimeout(toastTimer);
  el.className = `sb-toast ${tone ? `is-${tone}` : ""}`;
  el.innerHTML = `<span>${esc(text)}</span>${action ? `<button type="button" data-frame="${action[0]}">${action[1]}</button>` : ""}`;
  el.hidden = false;
  if (!["reload", "name"].includes(action?.[0])) toastTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

/* ── Opening and saving ── */
async function open(next, { view = "day", on } = {}) {
  ws = next;
  store.remember(ws.id);
  const school = store.schoolOn(ws, on || todayYmd());
  useDate(on || nextSchoolDay(school, todayYmd()) || todayYmd());
  shown = "";
  go(view, { date });
}
async function save() {
  if (!ws) return;
  const mine = ++saving, label = root.querySelector(".sb-saved");
  label.textContent = "Saving";
  try {
    store.absorb(ws, window.APP.school);
    await store.saveWorkspace(ws);
    others?.postMessage(ws.id);
    if (mine === saving) label.textContent = "Saved";
  } catch (error) {
    label.textContent = "Not saved";
    if (error.code === "STALE") return toast(error.message, { tone: "bad", action: ["reload", "Reload"] });
    console.error(error);
    toast("This browser could not save the change. Download a copy from Staff and rules.", { tone: "bad" });
  }
}
if (others) others.onmessage = async e => {
  if (shown !== "screen" || !ws || e.data !== ws.id) return;
  const next = await store.getWorkspace(ws.id).catch(() => null);
  if (next && shown === "screen") { ws = next; useDate(date); paint(); }
};
document.addEventListener("app:school-changed", () => { save(); paint(); });
window.addEventListener("hashchange", paint);
document.addEventListener("keydown", e => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
  e.preventDefault(); if (e.shiftKey) ctx.redo(); else ctx.undo();
});

(async function boot() {
  frame();
  const asked = new URLSearchParams(location.search);
  try {
    if (asked.get("demo") === "blank") await open(await store.demoWorkspace());
    else if (asked.has("demo")) await ctx.openSample();
    else if (asked.has("from")) { 
      const got = await store.takeHandoff();
      if (!got) paint();
      else {
        // This school is here already and its timetable has changed: ask from which day to use it.
        ctx.incoming = got.incoming ? { school: got.incoming.school, fileName: got.incoming.fileName || "the timetable from Chronexa" } : null;
        await open(got.workspace);
        if (ctx.incoming) go("staff", { part: "timetable" });
      }
     }
    else {
      const last = await store.lastWorkspace();
      if (last && !location.hash.startsWith("#start")) {
        ws = last; useDate(nextSchoolDay(store.schoolOn(ws, todayYmd()), todayYmd()) || todayYmd());
      }
      paint();
    }
    if (location.search) history.replaceState(null, "", location.pathname + location.hash);
  } catch (error) { console.error(error); ws = null; paint(); toast(error.message || "That did not open.", { tone: "bad" }); }
  root.dataset.ready = "1";
})();
export { ctx, addDays, longDate, isSchoolDay };
// After one visit the page also opens without internet.
if (location.protocol !== "file:") window.addEventListener("load", () => navigator.serviceWorker?.register("./sw.js", { updateViaCache: "none" }).catch(() => {}));
