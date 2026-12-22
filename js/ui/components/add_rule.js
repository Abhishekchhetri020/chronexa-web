// "Add a rule": common wishes written as one sentence, saved as data every
// solver, the checker and the Rules list already obey: availability on a
// subject or teacher, a first/last card relationship, or class teacher periods.
import "../state.js";
import "../entities/dialog_shell.js";
import { parseClassTeacherGrid, classTeacherIdOf, weekdayClosed } from "../../solver/weekday_bells.js";
import { timeOffState } from "../../solver/time_off.js";

const { el, uid } = window.EntityDialog;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const AVOID = 1, NEVER = 2;

const size = school => ({ days: school.daysPerWeek || school.settings?.daysPerWeek || 6,
  periods: school.periodsPerDay || school.bell?.periods?.length || 8 });

/** The last teaching period of a day; short days end earlier. */
function lastPeriod(school, day) {
  let p = size(school).periods;
  while (p > 1 && (weekdayClosed(school, day, p) || school.bell?.periods?.find(b => +b.index === p)?.isTeaching === false)) p--;
  return p;
}

/** Each "when" says which slots the rule closes. */
export const WHEN = [
  { id: "until", label: "only up to period", needs: "period", closes: (s, d, p, v) => p > v },
  { id: "from", label: "only from period", needs: "period", closes: (s, d, p, v) => p < v },
  { id: "notlast", label: "not in the last period of the day", closes: (s, d, p) => p === lastPeriod(s, d) },
  { id: "notperiod", label: "not in period", needs: "period", closes: (s, d, p, v) => p === v },
  { id: "onday", label: "only on", needs: "day", closes: (s, d, p, v) => d !== v },
  { id: "notday", label: "not on", needs: "day", closes: (s, d, p, v) => d === v },
];

/** Close slots for one subject or teacher, keeping every restriction it has. */
export function closedTimes(school, entity, whenId, value, strength) {
  const when = WHEN.find(w => w.id === whenId);
  const { days, periods } = size(school);
  return Array.from({ length: days }, (_, d) => Array.from({ length: periods }, (_, i) =>
    Math.max(timeOffState(entity.timeOff, d, i + 1), when.closes(school, d, i + 1, value) ? strength : 0)));
}

/** Why the rule cannot be kept, or "". A teacher, or one class's lessons in a
 * subject, needs at least as many open periods as it has lessons. */
export function tooTight(school, kind, entity, times) {
  const open = times.flatMap((row, d) => row.filter((v, i) => v !== NEVER && !weekdayClosed(school, d, i + 1))).length;
  const load = new Map();
  for (const l of school.lessons || []) {
    if (kind === "teachers" ? !l.teacherIds?.includes(entity.id) : l.subjectId !== entity.id) continue;
    // Groups taught side by side share a period, so count each group apart.
    for (const owner of kind === "teachers" ? [entity.id] : l.classIds || []) {
      const key = owner + "|" + (kind === "teachers" ? "" : (l.groupIds || []).join());
      load.set(key, (load.get(key) || 0) + (l.periodsPerWeek || 0));
    }
  }
  const most = Math.max(0, ...load.values());
  return most > open ? `${entity.name} has ${most} periods a week, but this rule leaves only ${open} open. Choose “If possible” or allow more periods.` : "";
}

/** Tick period 1 on every day for the class teacher of these classes. */
export function classTeacherFirst(school, classes, strength) {
  const { days, periods } = size(school);
  const done = classes.filter(cls => classTeacherIdOf(cls));
  for (const cls of done) {
    const old = parseClassTeacherGrid(cls.constraints?.classTeacherPos) || [];
    const grid = Array.from({ length: days }, (_, d) => "1" + String(old[d] || "").padEnd(periods, "0").slice(1, periods));
    const strict = strength === NEVER || cls.constraints?.teacherPositionMode === "mandatory";
    cls.constraints = { ...cls.constraints, classTeacherPos: [[grid]], teacherPositionMode: strict ? "mandatory" : "preferred" };
  }
  return done.length;
}

export function openAddRule({ onDone } = {}) {
  const school = window.APP?.school;
  if (!school) return;
  const byName = rows => [...rows || []].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  const { days, periods } = size(school);
  const select = (label, options, onchange) => el("select", { "aria-label": label, onchange },
    ...options.map(([value, text]) => el("option", { value: String(value) }, text)));

  const about = select("Rule about", [["subjects", "Subject"], ["teachers", "Teacher"], ["class-teacher", "Class teacher"]], draw);
  const who = el("select", { "aria-label": "Who" });
  const when = el("select", { "aria-label": "When", onchange: drawValue });
  const value = el("select", { "aria-label": "Which one" });
  const strength = select("How strict", [[NEVER, "Always"], [AVOID, "If possible"]]);
  const problem = el("p", { class: "chrx-bt-status", role: "alert" });
  const fill = (node, options) => node.replaceChildren(...options.map(([v, text]) => el("option", { value: String(v) }, text)));
  const line = (label, node) => el("label", { class: "chrx-rule-line" }, el("span", null, label), node);
  const whenLine = line("When", el("span", { class: "chrx-rule-when" }, when, value)), whoLine = line("Who", who);
  const strengthLine = line("How strict", strength);
  const form = el("div", { class: "chrx-rule" }, line("Rule about", about), whoLine, whenLine, strengthLine,
    el("p", { class: "chrx-rule-note" }, "“Always” is never broken: a lesson stays unplaced instead. “If possible” is a wish."), problem,
    el("div", { class: "chrx-ent-form__foot" },
      el("button", { type: "button", class: "chrx-btn", onclick: () => window.EntityDialog.closeSheet() }, "Cancel"),
      el("button", { type: "button", class: "chrx-btn chrx-btn--primary", onclick: add }, "Add rule")));

  function draw() {
    const kind = about.value;
    const rows = byName(kind === "class-teacher" ? school.classes : school[kind]);
    fill(who, [...(kind === "class-teacher" ? [["*", "Every class"]] : []), ...rows.map(r => [r.id, r.name || r.id])]);
    fill(when, kind === "class-teacher" ? [["first", "takes period 1 every day"]] : [
      ...WHEN.map(w => [w.id, w.label]),
      ...(kind === "subjects" ? [["is-first", "must be the first period of the day"], ["is-last", "must be the last period of the day"]] : [])]);
    drawValue();
  }
  function drawValue() {
    problem.textContent = "";
    const needs = WHEN.find(w => w.id === when.value)?.needs;
    fill(value, needs === "day" ? DAYS.slice(0, days).map((d, i) => [i, d])
      : needs === "period" ? Array.from({ length: periods }, (_, i) => [i + 1, String(i + 1)]) : []);
    value.hidden = !needs;
    if (needs === "period") value.value = String(when.value === "from" ? Math.floor(periods / 2) + 1 : Math.ceil(periods / 2));
    // A first/last relationship has no "if possible" form in the solvers.
    const fixed = when.value.startsWith("is-");
    if (fixed) strength.value = String(NEVER);
    strength.disabled = fixed;
  }

  function add() {
    const kind = about.value, level = Number(strength.value), v = Number(value.value);
    const entity = (kind === "class-teacher" ? school.classes : school[kind])?.find(r => r.id === who.value);
    if (!entity && who.value !== "*") { problem.textContent = "Choose who the rule is about."; return; }
    let write;
    if (kind === "class-teacher") {
      const classes = entity ? [entity] : school.classes;
      if (!classes.some(c => classTeacherIdOf(c))) {
        problem.textContent = entity ? `${entity.name} has no class teacher yet. Choose one in Classes first.` : "No class has a class teacher yet. Choose them in Classes first.";
        return;
      }
      write = () => classTeacherFirst(school, classes, level);
    } else if (when.value.startsWith("is-")) {
      const positions = when.value.slice(3);
      const same = (school.relations || []).find(r => r.typ === "n_16" && !r.disabled && !r.classids?.length && r.subjectids?.includes(entity.id));
      if (same) { problem.textContent = `${entity.name} already has a first or last period rule. Change it from the Rules list.`; return; }
      write = s => { (s.relations ||= []).push({ id: uid("rel"), typ: "n_16", importance: "strict", disabled: false,
        subjectids: [entity.id], classids: [], positions }); };
    } else {
      const times = closedTimes(school, entity, when.value, v, level);
      const tight = tooTight(school, kind, entity, times);
      if (tight) { problem.textContent = tight; return; }
      write = () => { entity.timeOff = times; };
    }
    window.APP.mutate("Add rule", write);
    window.APP.audit?.append?.({ entity: kind === "class-teacher" ? "classes" : kind, op: "add-rule", id: who.value, rule: when.value });
    window.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: kind, source: "add-rule" } }));
    finished = entity?.name || "Class teacher";
    window.EntityDialog.closeSheet();
  }
  let finished;
  draw();
  window.EntityDialog.openSheet(form, { title: "Add a rule", onClose: () => onDone?.(finished) });
  about.focus();
}
