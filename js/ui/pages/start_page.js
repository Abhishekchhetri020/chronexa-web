/* Start: bring what you have, or build it step by step and see what is left. */
import { rows as ruleRows } from "./rules_page.js";
import { bellsUnsaved } from "./bells_page.js";
import { readSchedules } from "../entities/bell_schedules.js";
import { nameOf } from "./model.js";
import { esc, plural, btn } from "./parts.js";
import { attachHistory, historyKey, get, list, record } from "../components/version_history.js";
import { subjectFamily } from "../woven/palette.js";
import "../start_screen.js";
import "../onboarding/school_templates.js";
import "../onboarding/bulk_add_wizard.js";

const app = () => window.APP;
const TICK = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/** Timetables opened before in this browser, newest first, one line each. */
let recent = null;
export function forgetStart() { recent = null; }

async function findRecent(ctx) {
  recent = [];
  // One line for each timetable: a renamed one keeps its key, so the newest name wins.
  const seen = new Set(), found = [];
  for (const v of await list().catch(() => [])) {
    const name = v.schoolName || "Untitled";
    const key = v.historyKey || name;
    if (seen.has(key) || found.length === 4) continue;
    seen.add(key);
    const full = await get(v.id).catch(() => null);
    if (full?.payload) found.push({ source: "snapshot", schoolName: name, ts: v.ts, historyKey: v.historyKey, payload: full.payload });
  }
  recent = found.length ? found : window.StartScreen.collectRecent().slice(0, 4).map(e => ({ ...e, ts: e.timeMs }));
  if (ctx.is("start")) ctx.render();
}
/** Breaks the school has named, or the longer gaps in its usual day. */
export function breakCount(S) {
  const day = S.bell?.periods ? readSchedules(S, () => "usual").schedules[0].periods : [];
  const gaps = day.filter((p, i) => i && p.start != null && day[i - 1].end != null && p.start - day[i - 1].end >= 10).length;
  return Math.max(gaps, (S.breaks || []).length);
}
/** One class's week as coloured blocks, enough to know the file again. */
function glance(S) {
  const lessons = new Map((S.lessons || []).map(l => [l.id, l])), first = (S.classes || []).find(c => (S.lessons || []).some(l => l.classIds?.includes(c.id)));
  if (!first) return "";
  const days = Math.min(7, S.daysPerWeek || 6), bySubj = new Map((S.subjects || []).map(s => [s.id, subjectFamily(s).c]));
  const week = Array.from({ length: days }, () => new Map());
  for (const c of S.cards || []) { const l = lessons.get(c.lessonId); if (l?.classIds?.includes(first.id)) week[c.day]?.set(c.period, bySubj.get(l.subjectId) || "#77706a"); }
  return `<span class="pg-glance" aria-hidden="true">${week.map(d => `<span>${[...d].sort((a, b) => a[0] - b[0]).map(([, c]) => `<i style="background:${c}"></i>`).join("")}</span>`).join("")}</span>`;
}
const when = ts => { const d = new Date(ts), today = new Date().toDateString() === d.toDateString(); return today ? `today, ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : d.toLocaleDateString([], { day: "numeric", month: "long" }); };

export function startPage(m, view, ctx) {
  const S = m.S, need = [...m.map.classes.values()].filter(c => !m.lessonsOf("classes", c.id).length);
  const periods = S.bell?.periods?.length || S.periodsPerDay || 0, breaks = breakCount(S), n = k => (S[k] || []).length;
  const rules = ruleRows(m).length;
  const ready = n("lessons") && !need.length, placed = (S.cards || []).some(c => c.day != null && c.period);
  const steps = [
    ["School day", !!periods, periods ? `${plural(periods, "period")}, ${plural(breaks, "break")}, ${plural(S.daysPerWeek || 6, "day")}${bellsUnsaved() ? ". Not saved yet" : ""}` : "Periods, breaks and days", "bells", "Set up school day", "Set up school day"],
    ["Subjects", n("subjects"), n("subjects") ? `${plural(n("subjects"), "subject")} added` : "Maths, English, Science and the rest", "subjects", null, "Add subjects", "subjects"],
    ["Classes", n("classes"), n("classes") ? `${plural(n("classes"), "class", "classes")} added` : "One for every section", "classes", null, "Add classes", "classes"],
    ["Teachers", n("teachers"), n("teachers") ? `${plural(n("teachers"), "teacher")} added` : "Everyone who takes lessons", "teachers", null, "Add teachers", "teachers"],
    ["Lessons", ready, ready ? `${plural(n("lessons"), "lesson")} for ${plural(n("classes"), "class", "classes")}` : `Who teaches what, and how often. ${need.length && need.length < n("classes") ? `${plural(need.length, "class", "classes")} still ${need.length === 1 ? "needs" : "need"} lessons: ${esc(need.slice(0, 3).map(nameOf).join(", "))}${need.length > 3 ? " and more" : ""}.` : ""}`, "lessons", n("lessons") ? "Continue" : "Add lessons", n("lessons") ? "Continue lessons" : "Add lessons"],
    ["Rules", rules, rules ? `${plural(rules, "rule")} so far` : "Optional. Times off, rooms and lessons that go together.", "rules", "Add rules", "Add rules"],
    ["Generate", placed, placed ? "There is a timetable already. Generate again to look for a better one." : ready ? "Everything is there. Let Chronexa place the lessons." : n("lessons") ? "You can try it now. It places the lessons you have." : "Ready when there are lessons.", "generate", "Generate", "Generate timetable"],
  ];
  const done = steps.filter(s => s[1]).length;
  const required = steps.filter(s => s[3] !== "rules");
  const reqDone = required.filter(s => s[1]).length;
  const totalSteps = steps.length;
  const nextStep = required.find(s => !s[1]) || steps[6];
  const nextPaste = nextStep[6] ? btn("Paste a list instead", "pasteNext", { kind: nextStep[6] }, "pg-next-paste") : "";
  const nextTitle = placed ? "Your timetable is built" : `Next step: ${nextStep[0]}`;
  const nextText = placed ? "Open the timetable to move lessons by hand, or generate again for another layout." : (nextStep[2] || "Continue setting up your school.");
  const nextActions = placed
    ? `${btn("Open timetable", "close", {}, "is-main")}${btn("Generate again", "step", { id: "generate" })}`
    : `${btn(nextStep[5], "step", { id: nextStep[3] }, "is-main")}${nextPaste}`;
  if (!recent) findRecent(ctx);
  const main = `<div class="pg-narrow"><div class="pg-head"><div><h1 tabindex="-1">Start a timetable</h1><p class="pg-mute">${reqDone} of ${totalSteps} core steps ready${S.schoolName ? ` in ${esc(S.schoolName)}` : ""}. You can change everything later.</p></div></div>
  <section class="pg-next" aria-label="Next step"><div class="pg-next-copy"><div class="pg-next-meta">${placed ? `All ${totalSteps} steps complete` : `Step ${steps.indexOf(nextStep) + 1} of ${totalSteps}`}</div><h2>${esc(nextTitle)}</h2><p>${nextText}</p></div><div class="pg-next-actions">${nextActions}</div></section>
  <div class="pg-dayline-h pg-steps-h"><h2>Steps to your timetable</h2><p class="pg-mute">${done} of ${steps.length} ticked. Rules are optional; do steps in any order.</p></div>
  <ol class="pg-steps">${steps.map(([name, ok, text, go, open]) => {
    const isNext = !placed && nextStep[3] === go;
    return `<li class="${ok ? "is-done" : ""}${isNext ? " is-next" : ""}"><button type="button" data-go="step" data-id="${go}"><span class="pg-tickmark">${ok ? TICK : ""}</span><b>${name}${go === "rules" ? ' <span class="pg-opt">(optional)</span>' : ""}</b><span class="pg-mute">${text}</span><span class="pg-link">${isNext ? "Next" : ok && go !== "generate" ? "Change" : open || "Add"}<span class="pg-sr"> ${ok ? "" : "(not done)"}</span></span></button></li>`;
  }).join("")}</ol>
  <div class="pg-ways-h"><h2>Bring what you already have</h2></div>
  <div class="pg-ways"><section class="is-main" data-drop><h2>Open a file</h2><p>Drop a timetable XML file, or a file saved from Chronexa. Teachers, classes, lessons and rules come in together.</p>${btn("Choose a file", "file")}</section>
  <section><h2>Paste from Excel</h2><p>Copy a list from a sheet and paste it.</p><div class="pg-row">${[["teachers", "Teachers"], ["classes", "Classes"], ["subjects", "Subjects"], ["classrooms", "Rooms"]].map(([k, t]) => btn(t, "paste", { kind: k })).join("")}</div></section>
  <section><h2>Try the sample</h2><p>A full school of 26 classes to practise on.</p>${btn("Open sample", "sample")}</section></div>
  <section class="pg-new"><h2>Begin a new school</h2><p class="pg-mute">This puts the timetable you have open away. You find it again under Recent.</p><div class="pg-row">${window.SchoolTemplates.CHOICES.map(c => btn(c.id === "blank" ? "Empty school" : c.label, "new", { id: c.id }).replace("<button", `<button title="${esc(c.subtitle || "")}"`)).join("")}</div></section>
  ${recent?.length ? `<h2>Recent</h2><div class="pg-recent">${recent.map((r, i) => `<button type="button" data-go="recent" data-id="${i}"><b>${esc(r.schoolName)}</b><span class="pg-mute">${plural((r.payload.classes || []).length, "class", "classes")}, ${plural((r.payload.cards || []).length, "period")} placed, ${when(r.ts)}</span>${glance(r.payload)}</button>`).join("")}</div>` : ""}</div>`;
  return { main };
}

/** Another school is about to take the place of this one: keep a copy first. */
async function putAway() {
  const S = app().school;
  if (S && !S._isDemo && ((S.lessons || []).length || (S.teachers || []).length)) await record(S, { label: "Before opening another timetable", force: true });
}
export const startGo = {
  file: () => document.getElementById("xml-file").click(),
  close: (d, view, ctx) => ctx.close(),
  pasteNext: d => window.BulkAddWizard.open(d.kind, app().school),
  sample: async (d, view, ctx) => { await putAway(); ctx.fire("app:open-demo"); },
  step: (d, view, ctx) => d.id === "generate" ? ctx.fire("app:generate") : window.ChrxPages.open(d.id),
  new: async (d, view, ctx) => {
    await putAway();
    window.OnboardingWiring.onTemplatePicked(d.id, window.SchoolTemplates.applyChoice(d.id));
  },
  recent: async (d, view, ctx) => {
    const entry = recent[d.id];
    if (historyKey(app().school) !== entry.historyKey) await putAway();
    window.StartScreen.restoreRecent(entry);
    if (entry.historyKey) attachHistory(app().school, entry.historyKey);
    ctx.close();
  },
};
/** A file dropped anywhere on the page opens. */
export function startWire(root, ctx) {
  const holds = e => ctx.is("start") && [...e.dataTransfer?.types || []].includes("Files");
  const mark = on => root.querySelector("[data-drop]")?.classList.toggle("is-over", on);
  root.addEventListener("dragover", e => { if (holds(e)) { e.preventDefault(); mark(true); } });
  root.addEventListener("dragleave", e => { if (holds(e) && !root.contains(e.relatedTarget)) mark(false); });
  root.addEventListener("drop", async e => {
    if (!holds(e)) return;
    e.preventDefault(); mark(false);
    const input = document.getElementById("xml-file"), files = e.dataTransfer.files;
    if (!files.length) return;
    await putAway();
    input.files = files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
