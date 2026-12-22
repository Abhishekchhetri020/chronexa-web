// "Add a rule": common wishes written as one sentence, saved as data every
// solver, the checker and the Rules list already obey: availability on a
// subject or teacher, a first/last card relationship, or class teacher periods.
import "../state.js";
import "../entities/dialog_shell.js";
import { parseClassTeacherGrid, classTeacherIdOf, weekdayClosed } from "../../solver/weekday_bells.js";
import { timeOffState } from "../../solver/time_off.js";

const { uid } = window.EntityDialog;
const NEVER = 2;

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
  { id: "in", label: "in periods", needs: "span", closes: (s, d, p, a, b) => p < a || p > b },
  { id: "notlast", label: "out of the last period", closes: (s, d, p) => p === lastPeriod(s, d) },
  { id: "notperiod", label: "out of period", needs: "period", closes: (s, d, p, v) => p === v },
  { id: "onday", label: "only on", needs: "day", closes: (s, d, p, v) => d !== v },
  { id: "notday", label: "away from", needs: "day", closes: (s, d, p, v) => d === v },
];

/** Close slots for one subject or teacher, keeping every restriction it has. */
export function closedTimes(school, entity, whenId, value, strength, to) {
  const when = WHEN.find(w => w.id === whenId);
  const { days, periods } = size(school);
  return Array.from({ length: days }, (_, d) => Array.from({ length: periods }, (_, i) =>
    Math.max(timeOffState(entity.timeOff, d, i + 1), when.closes(school, d, i + 1, value, to) ? strength : 0)));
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

/** Which periods of the week a rule leaves open, as (day, period) => boolean. */
export function allows(school, rule) {
  if (rule.kind === "class-teacher") return (d, p) => p === 1;
  if (rule.when === "is-first") return (d, p) => p === 1;
  if (rule.when === "is-last") return (d, p) => p === lastPeriod(school, d);
  const when = WHEN.find(w => w.id === rule.when);
  return (d, p) => !when.closes(school, d, p, rule.a, rule.b);
}

/** Save { kind, id, when, a, b, strength }. Returns why it cannot be kept, or "". */
export function saveRule(school, { kind, id, when, a, b, strength }) {
  const rows = kind === "class-teacher" ? school.classes : school[kind];
  const entity = rows?.find(r => r.id === id);
  if (!entity && id !== "*") return "Choose who the rule is about.";
  let write;
  if (kind === "class-teacher") {
    const classes = entity ? [entity] : school.classes;
    if (!classes.some(c => classTeacherIdOf(c))) {
      return entity ? `${entity.name} has no class teacher yet. Choose one in Classes first.` : "No class has a class teacher yet. Choose them in Classes first.";
    }
    write = () => classTeacherFirst(school, classes, strength);
  } else if (when.startsWith("is-")) {
    const positions = when.slice(3);
    if ((school.relations || []).some(r => r.typ === "n_16" && !r.disabled && !r.classids?.length && r.subjectids?.includes(entity.id))) {
      return `${entity.name} already has a first or last period rule. Change that one below.`;
    }
    write = s => { (s.relations ||= []).push({ id: uid("rel"), typ: "n_16", importance: "strict", disabled: false,
      subjectids: [entity.id], classids: [], positions }); };
  } else {
    const times = closedTimes(school, entity, when, a, strength, b);
    const tight = tooTight(school, kind, entity, times);
    if (tight) return tight;
    write = () => { entity.timeOff = times; };
  }
  window.APP.mutate("Add rule", write);
  window.APP.audit?.append?.({ entity: kind === "class-teacher" ? "classes" : kind, op: "add-rule", id, rule: when });
  window.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: kind, source: "add-rule" } }));
  return "";
}
