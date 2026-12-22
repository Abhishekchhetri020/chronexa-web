/* What the checker found, put the way a person would say it: two lessons in
 * one place are one clash, not two rows. */
import "../components/verification_panel_pro.js";
import { cardPeriodReader } from "../../solver/card_patterns.js";
import { DAY_FULL, nameOf } from "./model.js";

const PLACE = [
  [/^(.*) already teaches /, "teacher", "teachers", "teacherIds"],
  [/^Class (.*) already has .* in this period/, "class", "classes", "classIds"],
  [/^Room (.*) is full — /, "room", "classrooms", null],
];
export const slotName = (day, period) => `${DAY_FULL[day]}, period ${period}`;

/** Findings → { clashes, rules, waiting, wishes }. Each is { key, slot, title, line, cards }. */
export function groupIssues(school, found) {
  const lessons = new Map((school.lessons || []).map(l => [l.id, l]));
  const out = { clashes: [], rules: [], waiting: [], wishes: [] };
  const seen = new Map();
  const put = (list, key, make, v) => {
    let issue = seen.get(key);
    if (!issue) { issue = { key, cards: [], ...make() }; seen.set(key, issue); out[list].push(issue); }
    if (v.card && !issue.cards.some(x => x.card === v.card)) issue.cards.push({ card: v.card, lesson: v.lesson || lessons.get(v.card.lessonId) });
    return issue;
  };
  const classNames = l => (l?.classIds || []).map(id => nameOf((school.classes || []).find(c => c.id === id)));
  let periodsOf = null;
  for (const v of found) {
    if (v.type === "coverage") {
      put("waiting", `w|${v.lesson?.id || v.entity}`, () => ({ title: v.entity.replaceAll(" · ", ", "), line: v.message, lesson: v.lesson, classId: v.lesson?.classIds?.[0] }), v);
      continue;
    }
    const place = v.severity === "hard" && v.card && PLACE.map(([re, axis, list, ids]) => ({ axis, list, ids, name: v.message.match(re)?.[1] })).find(p => p.name);
    if (place) {
      const { day, period } = v.card, owner = (school[place.list] || []).find(e => nameOf(e) === place.name);
      const issue = put("clashes", `c|${place.axis}|${place.name}|${day}|${period}`, () => ({ axis: place.axis, owner, name: place.name, day, period, slot: slotName(day, period) }), v);
      // The checker names each side only when it starts here. Bring the others in.
      periodsOf ||= cardPeriodReader(school.cards);
      if (owner) for (const card of school.cards) {
        if (card.day !== day || issue.cards.some(x => x.card === card)) continue;
        const lesson = lessons.get(card.lessonId);
        const here = place.ids ? lesson?.[place.ids]?.includes(owner.id) : card.classroomId === owner.id;
        if (lesson && here && periodsOf(lesson, card).includes(period)) issue.cards.push({ card, lesson });
      }
      continue;
    }
    const at = v.card?.day != null ? slotName(v.card.day, v.card.period) : "";
    // "Asha has 7 periods on Tue" is one problem, not one for each of the seven.
    const whole = / has \d+ .*\(limit/.test(v.message);
    put(v.severity === "hard" ? "rules" : "wishes", `${v.severity}|${v.message}|${whole ? "" : v.card ? `${v.card.day}|${v.card.period}` : v.entity}`, () => ({
      title: v.message, slot: whole ? "" : at, line: whole ? "" : v.entity.replaceAll(" · ", ", ").replace(/, \w{3}, period \d+$/, ""), classId: v.classId }), v);
  }
  for (const c of out.clashes) {
    const who = [...new Set(c.cards.flatMap(x => classNames(x.lesson)))];
    c.line = c.axis === "class" ? c.name : who.length > 3 ? `${who.length} classes` : who.join(" and ");
    c.title = c.axis === "room" ? `${c.cards.length === 2 ? "Two" : c.cards.length} classes need the ${c.name.replace(/^the /i, "")} at once` : `${c.name} has ${c.cards.length === 2 ? "two" : c.cards.length} lessons at once`;
  }
  const order = (a, b) => (a.day ?? 9) - (b.day ?? 9) || (a.period ?? 0) - (b.period ?? 0);
  out.clashes.sort(order);
  return out;
}
export const findIssues = (school, matches) => groupIssues(school, window.VerificationPro.collectViolations(school, matches));
/** What the red button in the bar counts. */
export function countClashes(school) {
  if (!school) return 0;
  const g = findIssues(school);
  return g.clashes.length + g.rules.length;
}
window.VerificationPro.countClashes = countClashes;
