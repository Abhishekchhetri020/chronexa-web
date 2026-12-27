/* Small pieces every page is built from. Pages are written as HTML text; all
 * names from the timetable go through esc(). */
import { nameOf, subjectName, cellName } from "./model.js";
import { subjectFamily } from "../woven/palette.js";

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const joined = list => list.length < 2 ? list.join("") : list.slice(0, -1).join(", ") + " and " + list.at(-1);
/** A button. `go` names what it does, the rest travels as data. */
export const btn = (label, go, data = {}, cls = "") =>
  `<button type="button" class="pg-btn ${cls}" data-go="${go}"${attrs(data)}>${esc(label)}</button>`;
export const attrs = data => Object.entries(data).filter(([, v]) => v != null).map(([k, v]) => ` data-${k}="${esc(v)}"`).join("");
export const more = items => `<details class="pg-more"><summary class="pg-btn">More</summary><div class="pg-more-list">${items.filter(Boolean).join("")}</div></details>`;

/** One day of a week as bars: a colour is a lesson, a gap is a free period. */
export function bars(m, kind, id, row) {
  const n = row.length;
  const famColor = lesson => subjectFamily(m.map.subjects.get(lesson?.subjectId)).c;
  const stops = row.map((slot, p) => {
    const c0 = slot.length ? famColor(slot[0].lesson) : "";
    const colour = !slot.length ? "var(--free)" : m.clash(kind, id, slot) ? "var(--bad)" : c0;
    const a = (p / n * 100).toFixed(2), b = ((p + 1) / n * 100).toFixed(2);
    const other = slot.length && slot.find(x => famColor(x.lesson) !== c0);
    const mid = ((p + .5) / n * 100).toFixed(2);
    const fill = other && colour !== "var(--bad)"
      ? `${colour} ${a}% ${mid}%,${famColor(other.lesson)} ${mid}% calc(${b}% - 1.5px)`
      : `${colour} ${a}% calc(${b}% - 1.5px)`;
    return `${fill},transparent calc(${b}% - 1.5px) ${b}%`;
  });
  return `<i style="background:linear-gradient(90deg,${stops.join()})"></i>`;
}
export function strip(m, kind, id) {
  const week = m.week(kind, id);
  const say = week.map((r, d) => `${m.days[d]} ${r.filter(s => s.length).length}`).join(", ");
  return `<span class="pg-strip" role="img" aria-label="${esc(`Periods taken: ${say}`)}">${week.map(r => bars(m, kind, id, r)).join("")}</span>`;
}

/** The whole week in the side panel. */
export function week(m, kind, entity) {
  const rows = m.week(kind, entity.id);
  const label = d => i => `${m.days[d]} period ${i + 1}`;
  const cell = (d, p, slot) => {
    const say = label(d)(p);
    if (!slot.length) {
      const state = m.closed(entity, d, p);
      return `<button type="button" class="pg-cell is-${state === 2 ? "closed" : "free"}" data-go="close" data-d="${d}" data-p="${p}" aria-pressed="${state === 2}" aria-label="${say}: ${state === 2 ? "closed" : state ? "free, better left empty" : "free"}">${state === 2 ? "Closed" : state ? "Rather not" : "Free"}</button>`;
    }
    const lines = [...new Map(slot.map(x => [x.lesson.id, x.lesson])).values()].map(l => {
      const subject = cellName(m.S, m.map.subjects.get(l.subjectId));
      const classes = (l.classIds || []).map(id => nameOf(m.map.classes.get(id)));
      if (kind === "classes") return [subject];
      const who = classes.length > 2 ? plural(classes.length, "class", "classes") : classes.join(", ") || "No class";
      return kind === "teachers" ? [who, subject] : [who];
    });
    const bad = m.clash(kind, entity.id, slot);
    const text = lines.length > 1 ? lines.map(l => `<b>${esc(l[0])}</b>`).join(" ") : `<b>${esc(lines[0][0])}</b> ${lines[0][1] ? `<span>${esc(lines[0][1])}</span>` : ""}`;
    const long = lines.flat().some(t => t.split(" ").some(w => w.length > 7)) || lines.flat().join(" ").split(" ").length > 3;
    const fam = subjectFamily(m.map.subjects.get(slot[0].lesson.subjectId));
    const famStyle = fam.custom ? `;--c:${fam.c};--l:${fam.l};--dl:${fam.dl};--t:${fam.t}` : "";
    return `<button type="button" class="pg-cell ${bad ? "is-clash" : ""} ${lines.length > 1 || long ? "is-small" : ""} ${kind === "classes" && lines.length === 1 ? "is-wrap" : ""}" data-fam="${fam.key}" style="--h:${m.hue(slot[0].lesson)}${famStyle}" data-go="lesson" data-id="${esc(slot[0].lesson.id)}" aria-label="${esc(`${say}: ${lines.map(l => l.join(" ")).join(" ")}${bad ? ", clash" : ""}`)}">${text}</button>`;
  };
  return `<div class="pg-week" style="--n:${m.nPeriods}"><span></span>${Array.from({ length: m.nPeriods }, (_, p) => `<span class="pg-week-h">${p + 1}</span>`).join("")}${
    rows.map((r, d) => `<span class="pg-week-d">${m.days[d]}</span>${r.map((slot, p) => cell(d, p, slot)).join("")}`).join("")}</div>`;
}

export const teachers = (m, lesson) => {
  const list = (lesson.teacherIds || []).map(id => nameOf(m.map.teachers.get(id)));
  return list.length > 2 ? plural(list.length, "teacher") : list.join(", ");
};
export const subject = (m, lesson) => subjectName(m.map.subjects.get(lesson.subjectId));

/** The rules written for one teacher, class or room, in the words Rules uses. */
export function rules(m, axis, entity, kind) {
  const own = (window.InputtedConstraintsDialog?.collectConstraints(m.S) || [])
    .filter(r => /^(teacher|class|room|subject)-(timeoff|constraint|field)/.test(r.type) && r.show?.[0] === axis && r.show[1] === entity.id);
  const name = nameOf(entity);
  const row = r => {
    const what = r.kind === "Time-off" ? "Time off" : r.target.replace(`${name} · `, "");
    const go = r.kind === "Time-off" ? "timeoff" : "constraints";
    return `<li><span><b>${esc(what)}</b> ${esc(r.details.replace(/^(Hard|Soft) · /, ""))}</span><button type="button" class="pg-link" data-go="act" data-act="${go}" data-kind="${kind}" data-id="${esc(entity.id)}">Change</button></li>`;
  };
  return `<h3>Rules for ${esc(name)}</h3>${own.length ? `<ul class="pg-list">${own.map(row).join("")}</ul>` : `<p class="pg-mute">None yet.</p>`}`;
}

export const undo = () => `<button type="button" class="pg-link pg-undo" data-go="undo"${window.APP.history?.canUndo ? "" : " disabled"}>Undo</button>`;
