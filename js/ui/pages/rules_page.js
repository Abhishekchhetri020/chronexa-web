/* Rules: say one as a sentence, see what it allows, and read all the others. */
import { guided, goTo, openFile } from "./guided.js";
import { nameOf, subjectName, count, DAY_FULL } from "./model.js";
import { esc, plural, joined, btn, more, undo } from "./parts.js";
import { WHEN, allows, saveRule } from "../components/add_rule.js";
import { classTeacherIdOf } from "../../solver/weekday_bells.js";
import { cardPeriodReader } from "../../solver/card_patterns.js";
import "../components/inputted_constraints_dialog.js";
import "../entities/relations.js";

const natural = new Intl.Collator(undefined, { numeric: true });
const FEW = 8;
const option = (value, label, now) => `<option value="${esc(value)}"${String(value) === String(now) ? " selected" : ""}>${esc(label)}</option>`;
const word = (name, label, html) => `<span class="pg-word"><select data-in="rule" data-part="${name}" aria-label="${label}">${html}</select></span>`;

function startRule(m) {
  const big = [...m.S.subjects || []].sort((a, b) => m.load("subjects", b.id) - m.load("subjects", a.id));
  const first = big.find(s => /math/i.test(nameOf(s))) || big[0];
  return { who: first ? `subjects:${first.id}` : "class-teacher:*", when: first ? "in" : "first", a: 1, b: Math.max(1, Math.ceil(m.nPeriods / 2)), strength: 1 };
}
const parse = r => ({ kind: r.who.slice(0, r.who.indexOf(":")), id: r.who.slice(r.who.indexOf(":") + 1), when: r.when, a: Number(r.a), b: Number(r.b), strength: Number(r.strength) });
const ownWords = { "class-teacher": [["first", "in period 1"]] };
const whens = kind => ownWords[kind] || [...WHEN.map(w => [w.id, w.label]), ...(kind === "subjects" ? [["is-first", "as the first lesson of the day"], ["is-last", "as the last lesson of the day"]] : [])];

function sentence(m, r) {
  const S = m.S, rule = parse(r), byName = (a, b) => natural.compare(nameOf(a), nameOf(b));
  const names = (kind, label, say) => `<optgroup label="${label}">${[...S[kind] || []].sort(byName).map(e => option(`${kind}:${e.id}`, say(e), r.who)).join("")}</optgroup>`;
  const who = `<optgroup label="Class teachers">${option("class-teacher:*", "every class teacher", r.who)}${[...S.classes || []].filter(c => classTeacherIdOf(c)).sort(byName).map(c => option(`class-teacher:${c.id}`, `the class teacher of ${nameOf(c)}`, r.who)).join("")}</optgroup>
  ${names("subjects", "Subjects", subjectName)}${names("teachers", "Teachers", nameOf)}`;
  const needs = WHEN.find(w => w.id === r.when)?.needs;
  const periods = now => Array.from({ length: m.nPeriods }, (_, i) => option(i + 1, String(i + 1), now)).join("");
  const values = needs === "span" ? `${word("a", "From period", periods(r.a))} to ${word("b", "To period", periods(r.b))}`
    : needs === "period" ? word("a", "Which period", periods(r.a))
    : needs === "day" ? word("a", "Which day", DAY_FULL.slice(0, m.nDays).map((d, i) => option(i, d, r.a)).join("")) : "";
  const strict = r.when.startsWith("is-");
  return `<p class="pg-say-rule">${word("strength", "How strict", strict ? option(2, "Always", 2) : option(2, "Always", r.strength) + option(1, "If possible", r.strength))} keep ${word("who", "Who the rule is about", who)} ${
    word("when", "When", whens(rule.kind).map(([id, t]) => option(id, t, r.when)).join(""))} ${values}</p>`;
}

/** How many of its lessons sit in each period now, and how many are outside. */
function counts(m, rule) {
  const at = Array.from({ length: m.nDays }, () => Array(m.nPeriods).fill(0));
  const lessons = m.lessons, periodsOf = cardPeriodReader(m.S.cards);
  const mine = rule.kind === "class-teacher"
    ? l => (l.classIds || []).some(id => (rule.id === "*" || id === rule.id) && l.teacherIds?.includes(classTeacherIdOf(m.map.classes.get(id))))
    : rule.kind === "teachers" ? l => l.teacherIds?.includes(rule.id) : l => l.subjectId === rule.id;
  for (const c of m.S.cards || []) {
    const l = lessons.get(c.lessonId);
    if (!l || c.day == null || !mine(l)) continue;
    for (const p of periodsOf(l, c)) if (at[c.day]?.[p - 1] != null) at[c.day][p - 1]++;
  }
  return at;
}
function effect(m, r) {
  const rule = parse(r), at = counts(m, rule), ok = allows(m.S, rule);
  const all = at.flat().reduce((a, b) => a + b, 0);
  let out = 0;
  at.forEach((row, d) => row.forEach((n, i) => { if (!ok(d, i + 1)) out += n; }));
  const who = rule.kind === "class-teacher" ? "Class teachers’ lessons" : rule.kind === "subjects" ? `${subjectName(m.map.subjects.get(rule.id))} lessons` : `${nameOf(m.map.teachers.get(rule.id))}’s lessons`;
  const inside = all - out;
  const text = rule.kind === "class-teacher" ? `<b>${inside} class-teacher ${inside === 1 ? "lesson is" : "lessons are"} in period 1</b> in the timetable now.`
    : !all ? `<b>Nothing is placed yet</b>, so nothing has to move.` : out ? `<b>${out} of ${plural(all, "period")}</b> ${out === 1 ? "sits" : "sit"} outside this rule now.` : `<b>All ${plural(all, "period")}</b> already follow this rule.`;
  const week = `<div class="pg-week is-count" style="--n:${m.nPeriods}"><span></span>${Array.from({ length: m.nPeriods }, (_, i) => `<span class="pg-week-h">${i + 1}</span>`).join("")}${at.map((row, d) =>
    `<span class="pg-week-d">${m.days[d]}</span>${row.map((n, i) => `<span class="pg-count ${ok(d, i + 1) ? "is-in" : ""}">${n || ""}</span>`).join("")}`).join("")}</div>`;
  return { text: `${text} ${out || rule.kind === "class-teacher" ? "Saving does not move lessons. Generate or Improve will." : ""}`, week, title: `${esc(who)} in each period now` };
}

/** Every rule in the file, as { group, word, text, state, bad, go, data }. */
export function rows(m) {
  const S = m.S, out = [];
  const add = (group, w, text, go, data, state = "", bad = false) => out.push({ group, word: w, text, go, data, state, bad });
  const LIST = { teacher: "teachers", class: "classes", room: "classrooms", subject: "subjects" };
  const GROUP = { teacher: "Teachers", class: "Classes", room: "Rooms", subject: "Subjects" };
  const together = new Map();
  for (const c of window.InputtedConstraintsDialog.collectConstraints(S)) {
    const [axis, id] = c.show || [];
    if (c.kind === "Time-off") {
      const e = m.map[LIST[axis]].get(id);
      for (const part of c.details.split(" · ")) {
        const [w, when] = part.split(/: (.*)/), never = w === "Never";
        const level = never ? 2 : 1;
        const broken = m.week(LIST[axis], id).reduce((n, row, d) => n + row.filter((s, p) => s.length && m.closed(e, d, p) === level).length, 0);
        add(GROUP[axis], never ? "Never" : "If possible not", `${c.target}: ${when}`, "act", { act: "timeoff", kind: LIST[axis], id }, broken ? plural(broken, "lesson") + " there now" : "Kept", never && broken > 0);
      }
    } else if (c.kind === "Rule") {
      const soft = c.details.startsWith("Soft"), [name, ...what] = c.target.split(" · ");
      const value = c.details.replace(/^(Hard|Soft) · /, "");
      add(GROUP[axis], soft ? "If possible" : "Always", `${name}: ${what.join(" ").replace(/^./, x => x.toLowerCase())}${value === "Enabled" ? "" : `, ${value}`}`, "act", { act: "constraints", kind: LIST[axis], id });
    } else if (c.kind === "Default") {
      const text = c.target.replace(/^School (default|rule) · /, "").replace(/^./, x => x.toUpperCase());
      add("Whole school", /hard/i.test(c.badge) ? "Always" : "If possible", text, "fire", { id: "app:solver-params" });
    } else if (c.type === "locked-cards") {
      add("Whole school", "Always", `${c.target.replace("card", "lesson")} ${/^1 /.test(c.target) ? "stays" : "stay"} in place`, "", {});
    } else if (c.kind !== "Relation") {
      // The same wish on many lessons reads as one rule: "Dance uses the MP Hall".
      const what = c.target.split(" · ")[0], key = `${c.type}|${what}|${c.details}`;
      if (!together.has(key)) together.set(key, { c, what, n: 0 });
      together.get(key).n++;
    }
  }
  for (const { c, what, n } of together.values()) {
    const subjectOf = [...m.map.subjects.values()].find(s => nameOf(s) === what), name = subjectOf ? subjectName(subjectOf) : what;
    const text = c.type === "lesson-room" ? `${name} ${c.details.replace("preferred room: ", "uses the ").replace("the the ", "the ").replace("double-period lab", "is a double period").replace("lab required", "needs a lab").replaceAll(" · ", ", ")}` : `${name}: ${c.details.replace(/^./, x => x.toLowerCase())}`;
    add(c.type === "lesson-room" ? "Rooms" : "Subjects", "Always", text, "lessons", { scope: "subjects", id: subjectOf?.id }, plural(n, "lesson"));
  }
  const all = window.EntityRelations;
  (S.relations || []).forEach((r, i) => {
    const s = all.summaryRow(r, i), subjects = (r.subjectids || []).map(id => m.map.subjects.get(id)).filter(Boolean).map(subjectName);
    const text = r.typ === "n_18" && subjects.length ? `${joined(subjects)} run at the same time` : `${s.label}${s.subjects === "All subjects" ? "" : `: ${subjects.length && !r.subject2ids?.length ? joined(subjects) : s.subjects}`}`;
    const soft = !["strict", "hard"].includes(s.importance);
    add("Between lessons", soft ? "If possible" : "Always", `${text}${s.classes === "All classes" ? "" : ` in ${joined(s.classes.split(", "))}`}${s.parameters ? ` (${s.parameters})` : ""}`, "act", { act: "edit", kind: "relations", id: s.id }, r.disabled ? "Switched off" : "");
  });
  return out;
}

export function rulesPage(m, view) {
  const r = view.rule ||= startRule(m), S = m.S;
  // A name that was deleted meanwhile must not stay in the sentence.
  const { kind, id } = parse(r);
  if (kind !== "class-teacher" && !m.map[kind]?.has(id)) Object.assign(r, startRule(m));
  const { text, week, title } = effect(m, r), all = rows(m);
  const tool = (label, data) => `<button type="button" data-go="${data.go}"${Object.entries(data).filter(([k]) => k !== "go").map(([k, v]) => ` data-${k}="${v}"`).join("")}>${label}</button>`;
  const tools = more([tool("Test every rule between lessons", { go: "act", act: "test-all", kind: "relations" }), tool("Change many at once", { go: "act", act: "batch", kind: "relations" }), tool("Limits for the whole school", { go: "fire", id: "app:solver-params" })]);
  if (!(S.lessons || []).length && !all.length && !(S.scoreRules || []).length) return { main: `<div class="pg-head"><h1 tabindex="-1">Rules</h1><div class="pg-row">${tools}</div></div>${guided("Rules say when lessons may happen, so add your lessons first.", goTo("Add lessons", "lessons"), openFile())}`, wide: true };
  const q = view.find.trim().toLowerCase();
  const found = all.filter(x => !q || `${x.word} ${x.text} ${x.group} ${x.state}`.toLowerCase().includes(q));
  const idle = Array.isArray(S.scoreRules) ? S.scoreRules : [];
  const groups = ["Teachers", "Classes", "Subjects", "Between lessons", "Rooms", "Whole school"].map(g => [g, found.filter(x => x.group === g)]).filter(g => g[1].length);
  const line = x => `<li><b>${x.word}</b><span class="pg-grow">${esc(x.text)}</span>${x.state ? `<span class="${x.bad ? "pg-bad" : "pg-mute"}">${esc(x.state)}</span>` : ""}${x.go && x.data.id !== undefined ? `<button type="button" class="pg-link" data-go="${x.go}"${Object.entries(x.data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join("")} aria-label="${esc(`Change: ${x.text}`)}">Change</button>` : ""}</li>`;
  const opened = view.opened ||= {};
  const main = `<section class="pg-composer"><div><h1 tabindex="-1">Say the rule</h1><p class="pg-mute">Pick the words. The week beside it shows what the rule allows before you save it.</p>
  ${sentence(m, r)}<p class="pg-effect" aria-live="polite">${text}</p>${view.problem ? `<p class="pg-bad" role="alert">${esc(view.problem)}</p>` : ""}
  <p class="pg-mute pg-small">“Always” is never broken: a lesson stays unplaced instead. “If possible” is a wish.</p>
  <div class="pg-row">${btn("Save rule", "save-rule", {}, "is-main")}${btn("Another kind of rule", "act", { act: "new", kind: "relations" })}</div></div>
  <div class="pg-preview"><p><b>${title}</b></p>${week}<p class="pg-mute pg-small">Shaded periods are inside the rule. The others are outside it.</p></div></section>
  <div class="pg-tools pg-rules-h"><h2>${all.length ? plural(all.length, "rule") : "No rules yet"}</h2><div class="pg-row">${undo()}${tools}<label class="pg-find"><span class="pg-sr">Find a rule</span><input type="search" data-in="find" value="${esc(view.find)}" placeholder="Find a rule" autocomplete="off"></label></div></div>
  ${idle.length ? `<section class="pg-bar"><p class="pg-grow">${plural(idle.length, "old rule")} never had any effect: ${esc(idle.map(x => x.name || "Custom rule").join("; "))}. Say the ones you want again above.</p>${btn("Remove them", "drop-idle")}</section>` : ""}
  <div class="pg-rules">${groups.map(([g, list]) => { const some = opened[g] || q ? list : list.slice(0, FEW);
    return `<section><h3>${g}</h3><ul class="pg-rule-list">${some.map(line).join("")}</ul>${list.length > FEW && !q ? `<button type="button" class="pg-link" data-go="more-rules" data-id="${g}">${opened[g] ? "Show fewer" : `Show all ${list.length}`}</button>` : ""}</section>`; }).join("") || (all.length ? `<p class="pg-empty">Nothing matches “${esc(view.find)}”.</p>` : `<p class="pg-mute">Generate only avoids clashes until you say a rule.</p>`)}</div>`;
  return { main, wide: true };
}

export const rulesGo = {
  "more-rules": (d, view, ctx) => { view.opened[d.id] = !view.opened[d.id]; ctx.render(); },
  "save-rule": (d, view, ctx) => {
    view.problem = saveRule(window.APP.school, parse(view.rule));
    if (view.problem) return ctx.render();
    ctx.say("Rule saved. Generate or Improve will follow it.");
  },
  "drop-idle": (d, view, ctx) => {
    const n = window.APP.school.scoreRules.length;
    window.APP.mutate("Remove unused rules", s => { delete s.scoreRules; });
    window.APP.audit?.append?.({ entity: "scoreRules", op: "clear", count: n });
    ctx.render();
  },
};
/** A word of the sentence changed. */
export function rulesChange(target, view, ctx) {
  if (target.dataset.in !== "rule") return;
  const r = view.rule, part = target.dataset.part, m = ctx.model();
  r[part] = target.value; view.problem = "";
  const kind = parse(r).kind;
  if (part === "who" && !whens(kind).some(([id]) => id === r.when)) r.when = whens(kind)[0][0];
  const needs = WHEN.find(w => w.id === r.when)?.needs;
  if (part === "when" || part === "who") {
    if (needs === "day" && part === "when") r.a = 0;
    if (needs === "period" && part === "when") r.a = m.nPeriods;
    if (needs === "span" && part === "when") Object.assign(r, { a: 1, b: Math.ceil(m.nPeriods / 2) });
    if (r.when.startsWith("is-")) r.strength = 2;
  }
  if (needs === "span" && Number(r.a) > Number(r.b)) part === "a" ? r.b = r.a : r.a = r.b;
  ctx.render();
}
