/* Check: every clash, why it is one, and the change that puts it right. */
import { guided, goTo, openFile } from "./guided.js";
import { nameOf, cellName, DAY_FULL, setRoomLimit } from "./model.js";
import { esc, plural, btn, teachers, subject, undo } from "./parts.js";
import { findIssues } from "./issues.js";
import { rowMatcher } from "../editor/grid_actions.js";
import { revealEntity } from "../editor/reveal_entity.js";
import { roomMaxConcurrentLessons } from "../../solver/constraints.js";
import { subjectFamily } from "../woven/palette.js";

let issues = null, forSchool = null, fixes = new Map(), timer = 0;
const flat = g => [...g.clashes, ...g.rules, ...g.waiting, ...g.wishes];
const SECTIONS = [["clashes", "Clashes"], ["rules", "Broken rules"], ["waiting", "Not placed yet"], ["wishes", "Wishes not met"]];
const FEW = 40;

export function forget() { issues = null; fixes = new Map(); }
function look(S, view) {
  const s = view.scope || {};
  issues = findIssues(S, s.card ? c => c === s.card : rowMatcher(S, s.perspective, s.rowId));
  forSchool = S;
}
const classesOf = (m, l) => (l?.classIds || []).map(id => nameOf(m.map.classes.get(id)));

function optionsFor(S, issue) {
  if (!fixes.has(issue.key)) {
    const all = issue.cards.map(party => window.VerificationPro.listFixes(S, party).slice(0, 12).map(to => ({ ...to, party })));
    // The best of each lesson first, so "another" is a really different change.
    const list = [];
    for (let i = 0; i < 12; i++) for (const one of all) if (one[i]) list.push(one[i]);
    fixes.set(issue.key, list.sort((a, b) => a.score - b.score));
  }
  return fixes.get(issue.key);
}

/** One class on the days that change, before or after. */
function strips(m, classId, days, card, fix) {
  const week = m.week("classes", classId);
  const at = (d, p) => {
    if (fix) {
      if (d === fix.d && p === fix.p) return { lesson: fix.party.lesson, on: true };
      if (d === card.day && p === card.period) return fix.swapCard ? { lesson: m.lessons.get(fix.swapCard.lessonId), on: true } : { lesson: null, on: true };
    }
    const slot = week[d][p - 1];
    return { lesson: slot[0]?.lesson, bad: !fix && d === card.day && p === card.period };
  };
  return `<div class="pg-days">${days.map(d => `<div style="--n:${m.nPeriods}"><p><b>${DAY_FULL[d]}</b></p><div class="pg-day">${Array.from({ length: m.nPeriods }, (_, i) => `<span class="pg-week-h">${i + 1}</span>`).join("")}${Array.from({ length: m.nPeriods }, (_, i) => {
    const { lesson, on, bad } = at(d, i + 1);
    if (!lesson) return `<span class="pg-cell is-free ${on ? "is-new" : ""}">Free</span>`;
    const fam = subjectFamily(m.map.subjects.get(lesson.subjectId));
    const famStyle = fam.custom ? ` style="--c:${fam.c};--l:${fam.l};--dl:${fam.dl};--t:${fam.t}"` : "";
    return `<span class="pg-cell is-wrap ${bad ? "is-clash" : ""} ${on ? "is-new" : ""}" data-fam="${fam.key}"${famStyle}><b>${esc(cellName(m.S, m.map.subjects.get(lesson.subjectId)))}</b></span>`;
  }).join("")}</div></div>`).join("")}</div>`;
}

function detail(m, issue, view) {
  const open = issue.lesson ? btn("Open the lesson", "lesson", { id: issue.lesson.id }) : "";
  const cards = issue.cards.filter(x => x.card.day != null);
  const show = cards.length || issue.classId ? btn("Show in timetable", "show") : "";
  const head = `<h2>${esc(issue.title)}</h2>`;
  if (!cards.length) return `${head}<p class="pg-mute">${esc(issue.line)}</p><div class="pg-row">${open || (issue.classId ? btn("Rules for this class", "act", { act: "constraints", kind: "classes", id: issue.classId }) : "")}${show}</div>`;
  const isClash = !!issue.axis;
  const boxes = `<div class="pg-parties">${cards.slice(0, 6).map(({ lesson }) => `<div class="${isClash ? "is-bad" : ""}"><b>${esc(classesOf(m, lesson).slice(0, 4).join(", ") || "No class")}</b><span>${esc([subject(m, lesson), teachers(m, lesson)].filter(Boolean).join(", "))}</span></div>`).join("")}</div>`;
  const options = optionsFor(m.S, issue), n = options.length ? (view.option || 0) % options.length : 0, fix = options[n];
  const first = fix ? fix.party : cards[0], classId = first.lesson?.classIds?.[0];
  const days = [...new Set([first.card.day, fix?.d ?? first.card.day])].sort((a, b) => a - b);
  const now = classId ? `<h3>Now, class ${esc(nameOf(m.map.classes.get(classId)))}</h3>${strips(m, classId, days, first.card)}` : "";
  const refused = window.VerificationPro.moveRefusal(first.card, first.lesson);
  const sub = l => subject(m, l);
  const say = f => f.swapCard ? `swap ${sub(f.party.lesson)} with ${sub(m.lessons.get(f.swapCard.lessonId))} on ${DAY_FULL[f.d]}` : `move ${sub(f.party.lesson)} to ${DAY_FULL[f.d]}, period ${f.p}`;
  const cost = f => `${f.swapCard ? "Two lessons change places." : "One lesson moves to a free period."} ${f.score ? `It goes against ${plural(f.score, "wish", "wishes")}, but` : "Teachers and rooms are free, and"} no rule breaks.`;
  const good = fix ? `<section class="pg-fix"><div class="pg-fix-h"><div><h3>${n ? "Another fix" : "Best fix"}: ${esc(say(fix))}</h3><p class="pg-mute">${cost(fix)}</p></div>${btn(fix.swapCard ? "Make this swap" : "Make this move", "fix", {}, "is-main")}</div>${classId ? strips(m, classId, days, first.card, fix) : ""}</section>`
    : `<section class="pg-fix is-none"><h3>No single change puts this right</h3><p class="pg-mute">${refused ? `${esc(refused)}.` : "Every other period breaks a rule for this lesson."} ${isClash ? "Generate can move several lessons at once." : ""}</p></section>`;
  return `${head}<p class="pg-mute">${esc([issue.slot, isClash ? "" : issue.line].filter(Boolean).join(". "))}</p>${boxes}${now}${good}
  <div class="pg-row pg-fix-end"><p class="pg-mute pg-grow">You can undo any fix. ${undo()}</p>${options.length > 1 ? btn("Try another fix", "another") : ""}${show}</div>`;
}

const shut = view => view.shut ||= { wishes: true };
export function checkPage(m, view, ctx) {
  // With no lessons there is nothing to pass, and nothing to print.
  if (!(m.S.lessons || []).length) return { main: `<div class="pg-head"><h1 tabindex="-1">Nothing to check yet</h1></div>${guided("There are no lessons yet, so there is nothing to check.", goTo("Add lessons", "lessons"), openFile())}`, wide: true };
  const title = view.scope?.label ? `Check ${esc(view.scope.label)}` : "Check";
  if (!issues || forSchool !== m.S) {
    clearTimeout(timer);
    // Say so first: a big school takes about a second to check.
    timer = setTimeout(() => { if (ctx.is("check")) { look(m.S, view); ctx.render(); } }, 30);
    return { rail: `<h1 tabindex="-1">${title}</h1><p class="pg-mute" role="status">Checking every lesson…</p>`, main: "" };
  }
  const all = flat(issues), bad = issues.clashes.length + issues.rules.length;
  const chosen = all.find(i => i.key === view.chosen) || all[0];
  view.chosen = chosen?.key;
  const rooms = new Set(issues.clashes.map(c => c.axis + c.name)), cause = issues.clashes[0];
  const why = issues.clashes.length > 1 && rooms.size === 1 && !issues.rules.length
    ? `They have the same cause: ${esc(cause.name)}${cause.axis === "room" ? ` holds ${plural(roomMaxConcurrentLessons(cause.owner), "class", "classes")} at once` : ""}.` : "";
  const row = i => `<button type="button" class="pg-issue ${i.axis ? "is-bad" : ""}" data-go="issue" data-id="${esc(i.key)}"${i === chosen ? ' aria-current="true"' : ""}><b>${esc(i.axis ? i.slot : i.title)}</b><span>${esc(i.axis ? i.line : [i.slot, i.line].filter(Boolean).join(", "))}</span></button>`;
  const section = ([key, name]) => {
    const list = issues[key], closed = shut(view)[key];
    if (!list.length) return "";
    const some = view.all ? list : list.slice(0, FEW);
    return `<section>${bad && key === "clashes" && !issues.rules.length ? "" : `<h3><button type="button" class="pg-fold" data-go="fold" data-id="${key}" aria-expanded="${!closed}">${name} <span class="pg-mute">${list.length}</span></button></h3>`}${closed ? "" : some.map(row).join("")}${!closed && some.length < list.length ? `<button type="button" class="pg-link" data-go="all">Show all ${list.length}</button>` : ""}</section>`;
  };
  const need = Math.max(0, ...issues.clashes.filter(c => c.axis === "room" && c.name === cause.name).map(c => c.cards.length));
  const share = cause?.axis === "room" && cause.owner ? `<section class="pg-cause"><h3>Or change the cause</h3><p class="pg-mute">If ${esc(cause.name)} can take ${need} classes together, ${issues.clashes.filter(c => c.name === cause.name).length > 1 ? "these clashes go" : "this clash goes"} away.</p>${btn(`Let the room hold ${need}`, "hold", { id: cause.owner.id, n: need })}</section>` : "";
  const heading = bad ? plural(bad, issues.rules.length ? "problem" : "clash", issues.rules.length ? "problems" : "clashes") : "No clashes";
  const fine = bad ? "" : `<p class="pg-mute">${issues.waiting.length ? `${plural(issues.waiting.length, "lesson")} still ${issues.waiting.length === 1 ? "needs" : "need"} a place.` : "Every rule is kept."}</p>`;
  const rail = `<h1 tabindex="-1">${heading}</h1>${view.scope?.label ? `<p class="pg-mute">Only ${esc(view.scope.label)}. <button type="button" class="pg-link" data-go="everything">Check everything</button></p>` : ""}${why ? `<p class="pg-mute">${why}</p>` : fine}
  ${issues.clashes.length + issues.rules.length > 1 ? btn("Fix all I can", "fix-all") : ""}
  ${SECTIONS.map(section).join("")}${share}<p class="pg-mute pg-rail-end">${issues.waiting.length ? "" : "Every lesson has a place."}</p>`;
  return { rail, main: chosen ? detail(m, chosen, view) : `<div class="pg-done"><h2>Nothing to put right</h2><p class="pg-mute">No teacher, class or room is in two places at once, every lesson has a period, and every rule is kept.</p><div class="pg-row">${btn("Print timetables", "fire", { id: "app:print-preview" }, "is-main")}${btn("Back to the timetable", "timetable")}</div></div>` };
}

const picked = view => flat(issues || { clashes: [], rules: [], waiting: [], wishes: [] }).find(i => i.key === view.chosen);
export const checkGo = {
  issue: (d, view, ctx) => { view.chosen = d.id; view.option = 0; ctx.render(); ctx.top(); },
  fold: (d, view, ctx) => { const s = shut(view); s[d.id] = !s[d.id]; ctx.render(); },
  another: (d, view, ctx) => { view.option = (view.option || 0) + 1; ctx.render(); },
  everything: (d, view, ctx) => { view.scope = null; forget(); ctx.render(); },
  fix: (d, view, ctx) => {
    const issue = picked(view), options = issue && optionsFor(window.APP.school, issue);
    const fix = options?.[(view.option || 0) % options.length];
    if (!fix) return;
    view.option = 0;
    window.VerificationPro.applyFix(fix.party.card, fix);
    ctx.say(fix.swapCard ? "The two lessons changed places." : "The lesson moved.");
  },
  "fix-all": (d, view, ctx) => {
    const S = window.APP.school, V = window.VerificationPro;
    let done = 0;
    const seen = new Set();
    for (const { card, lesson } of [...issues.clashes, ...issues.rules].flatMap(i => i.cards)) {
      if (seen.has(card) || card.day == null) continue;
      seen.add(card);
      if (!V.collectViolations(S, c => c === card).some(v => v.severity === "hard")) continue;
      const to = V.suggestFix(S, { card, lesson });
      if (to) { V.applyFix(card, to); done++; }
    }
    ctx.say(done ? `${plural(done, "lesson")} moved. Undo takes them back one by one.` : "No single change puts these right. Generate can move several lessons at once.", done ? undefined : "warn");
  },
  hold: d => setRoomLimit(d.id, Number(d.n)),
  show: (d, view, ctx) => {
    const issue = picked(view), at = issue?.cards.find(x => x.card.day != null)?.card;
    const classId = issue?.classId;
    ctx.close();
    if (at) document.dispatchEvent(new CustomEvent("editor:focusCard", { detail: { cardId: `placed_${at.lessonId}_${at.day}_${at.period}`, card: at } }));
    else if (classId) revealEntity("class", classId);
  },
};
