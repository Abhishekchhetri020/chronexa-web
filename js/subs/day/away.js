/* Who is away: type two or three letters and press Enter, or tick several. */
import { esc, icon, plural, REASONS } from "../core/kit.js";

const bare = name => String(name || "").replace(/^(ms|mr|mrs|md|dr|prof|miss|sr)\.?\s+/i, "");
/** Initials, the start of any word, or any part of the name; best first. */
export function match(teachers, query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return teachers.map(t => {
    const name = String(t.name || t.abbr || "").toLowerCase(), words = bare(name).split(/[\s.()]+/).filter(Boolean);
    const abbr = String(t.abbr || t.short || "").toLowerCase(), initials = words.map(w => w[0]).join("");
    const rank = abbr === q || initials === q ? 0 : bare(name).startsWith(q) ? 1 : words.some(w => w.startsWith(q)) ? 2
      : abbr.startsWith(q) || initials.startsWith(q) ? 3 : name.includes(q) ? 4 : 9;
    return { t, rank, name };
  }).filter(x => x.rank < 9).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).map(x => x.t);
}

export const combo = () => `<div class="dy-combo">${icon("search", 20)}
  <input class="sb-input" id="dy-who" type="text" role="combobox" aria-label="Who is away" aria-expanded="false" aria-controls="dy-list" aria-autocomplete="list" autocomplete="off" spellcheck="false" data-in="who" data-k="who">
  <ul id="dy-list" role="listbox" aria-label="Teachers" hidden></ul></div>`;

export function options(found, index) {
  return found.map((t, i) => `<li role="option" id="dy-opt-${i}" aria-selected="${i === index}" data-id="${esc(t.id)}"><b>${esc(t.name || t.abbr)}</b><small>${esc(t.abbr || "")}</small></li>`).join("")
    || `<li class="dy-empty" role="option" aria-disabled="true" aria-selected="false">No teacher by that name</li>`;
}

export function picker(d, state) {
  const rest = (d.school.teachers || []).filter(t => !d.away.includes(t.id)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const n = rest.filter(t => state.ticked.has(t.id)).length;
  return `<form class="dy-picker" data-form="pick" aria-label="Pick teachers who are away">
    <div class="dy-ticks">${rest.map(t => `<label><input type="checkbox" data-in="tick" value="${esc(t.id)}" data-k="tick:${esc(t.id)}"${state.ticked.has(t.id) ? " checked" : ""}><span>${esc(t.name || t.abbr)}</span></label>`).join("")}</div>
    <div class="dy-pickbar"><label>Reason <select class="sb-input" data-in="pickwhy" data-k="pickwhy">${REASONS.map(r => `<option${r === state.pickwhy ? " selected" : ""}>${r}</option>`).join("")}</select></label>
      <button type="submit" class="sb-btn is-dark" data-k="markpicked"${n ? "" : " disabled"}>${n ? `Mark ${plural(n, "teacher")} away` : "Tick who is away"}</button>
      <button type="button" class="sb-link" data-act="picker" data-k="closepick">Close</button></div></form>`;
}
