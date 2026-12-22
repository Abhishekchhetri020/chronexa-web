/* Help, settings, keys and earlier versions, side by side. */
import { esc, plural, btn } from "./parts.js";
import { TOPICS, findTopics } from "../components/help_topics.js";
import { list, whenText as when } from "../components/version_history.js";
import { schoolColours } from "../editor/card_tone.js";

const get = (k, or) => { try { return localStorage.getItem(k) ?? or; } catch { return or; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
const mac = /Mac|iPhone|iPad/.test(navigator.platform), key = k => mac ? `⌘${k}` : `Ctrl ${k}`;
const START_ON = "chronexa.editor.startOn";

const SETTINGS = [
  { id: "theme", name: "Theme", now: () => { const t = get("chronexa.theme", ""); return t === "light" || t === "dark" ? t : "system"; },
    set: (v, ctx) => ctx.fire("app:appearance", { mode: v }), of: [["system", "Same as computer"], ["light", "Light"], ["dark", "Dark"]] },
  { id: "color", name: "Colour cards by", now: () => get("chronexa.editor.colorBy", "subject"),
    set: (v, ctx) => ctx.fire("app:color-by", { axis: v }), of: [["subject", "Subject"], ["teacher", "Teacher"], ["class", "Class"], ["room", "Room"]] },
  { id: "zoom", name: "Card size", now: () => get("chronexa.editor.zoom", "far"),
    set: (v, ctx) => ctx.fire("app:editor-zoom", { zoom: v }), of: [["far", "Whole school"], ["mid", "Comfortable"], ["near", "Big"]] },
  { id: "start", name: "Open the timetable on", now: () => get(START_ON, "class"), set: v => { put(START_ON, v); }, of: [["class", "Classes"], ["teacher", "Teachers"], ["room", "Rooms"]] },
  { id: "own", name: "Colours from the aSc file", now: () => String(schoolColours()), set: () => document.getElementById("editor-toggle-skin")?.click(), of: [["false", "Off"], ["true", "On"]] },
];
const KEYS = [["Search", "K"], ["Undo", "Z"], ["Redo", "⇧Z"], ["Save a copy", "⇧S"], ["Open a file", "O"], ["Print", "P"], ["Generate", "G"], ["Check", "V"]];

let versions = null;
export function forgetHelp() { versions = null; }
async function findVersions(ctx) { versions = []; versions = await list().catch(() => []); if (ctx.is("help")) ctx.render(); }
function topics(view) {
  const found = view.find ? findTopics(view.find) : view.all ? TOPICS : TOPICS.filter(t => t.first || t.id === view.topic);
  return `<ul class="pg-help">${found.map(t => `<li id="help-${t.id}"${t.id === view.topic ? ' class="is-open"' : ""}><div><button type="button" class="pg-open" data-go="topic" data-id="${t.id}" aria-expanded="${t.id === view.topic}"><b>${esc(t.q)}</b></button>${t.go ? `<button type="button" class="pg-link" data-go="show" data-id="${t.id}" aria-label="Show me: ${esc(t.q)}">Show me</button>` : ""}</div>${t.id === view.topic ? `<p>${esc(t.a)}</p>` : ""}</li>`).join("")}</ul>
  ${found.length ? "" : `<p class="pg-empty">Nothing found for “${esc(view.find)}”. Try one simple word, such as print or absent.</p>`}`;
}
export function helpPage(m, view, ctx) {
  if (!versions) findVersions(ctx);
  const seg = s => `<div class="pg-set"><b id="set-${s.id}">${s.name}</b><div class="pg-seg" role="group" aria-labelledby="set-${s.id}">${s.of.map(([v, t]) => `<button type="button" data-go="set" data-set="${s.id}" data-id="${v}" aria-pressed="${s.now() === v}">${t}</button>`).join("")}</div></div>`;
  const main = `<div class="pg-halves is-help"><div>
  <section><h1 tabindex="-1">How do I…</h1><p class="pg-mute">Each answer opens the real page and points at the right place.</p>
  <label class="pg-find is-wide"><span class="pg-sr">Search help</span><input type="search" data-in="find" value="${esc(view.find)}" placeholder="What do you want to do?"></label>
  ${topics(view)}${view.find ? "" : `<div class="pg-row">${btn(view.all ? "Show fewer" : `See all ${TOPICS.length} answers`, "all-help")}</div>`}</section>
  <section><h2>Keyboard shortcuts</h2><dl class="pg-keys">${KEYS.map(([n, k]) => `<div><dt>${n}</dt><dd><kbd>${key(k)}</kbd></dd></div>`).join("")}<div><dt>Go back, or close</dt><dd><kbd>Esc</kbd></dd></div><div><dt>Full screen</dt><dd><kbd>F</kbd></dd></div></dl></section></div>
  <div><section><h2>Settings</h2>${SETTINGS.map(seg).join("")}</section>
  <section><h2>Earlier versions</h2><p class="pg-mute">Saved by itself as you work. Going back can be undone.</p>
  ${versions?.length ? `<ul class="pg-versions">${versions.slice(0, 5).map((v, i) => `<li><div><b>${when(v.ts)}</b><span class="pg-mute">${esc(v.label || "Change")}: ${plural(v.cards | 0, "period")} placed</span></div>${i ? `<div class="pg-row">${btn("Compare", "compare", { id: v.id })}${btn("Go back to this", "back-to", { id: v.id })}</div>` : `<span class="pg-mute">Newest</span>`}</li>`).join("")}</ul>${versions.length > 5 ? `<div class="pg-row">${btn(`See all ${versions.length}`, "versions")}</div>` : ""}` : `<p>None yet. The first one is saved after your first change.</p>`}</section>
  <section><h2>About Chronexa</h2><p class="pg-mute">Version ${esc(window.APP_VER || "dev")}. Free and open. Your timetable stays in this browser.</p><div class="pg-row">${btn("Start page", "start")}<a class="pg-btn" href="https://github.com/Abhishekchhetri020/chronexa-web/issues/new" target="_blank" rel="noopener">Tell us about a problem</a></div></section></div></div>`;
  return { main };
}
export function openHelp(detail, view) {
  if (!detail.topic) return;
  Object.assign(view, { topic: detail.topic, find: "", all: true });
  requestAnimationFrame(() => document.getElementById(`help-${detail.topic}`)?.scrollIntoView({ block: "center" }));
}
/** Open the page and light up the place the answer talks about. */
export function showTopic(id, ctx) {
  const t = TOPICS.find(x => x.id === id), [app, name, kind] = t.go.split(":");
  if (app === "app") return ctx.fire(`app:${name}`, kind ? { kind } : {});
  if (t.go === "timetable") ctx.close();
  else window.ChrxPages.open(t.go);
  // After the page has settled: a page may draw twice as it opens.
  setTimeout(() => {
    const place = t.at && document.querySelector(t.at.split(", ").map(s => (/^\.chrx/.test(s) ? s : `#chrx-page ${s}`)).join(", "));
    if (!place) return;
    place.scrollIntoView({ block: "center" });
    place.classList.add("pg-pointed");
    setTimeout(() => place.classList.remove("pg-pointed"), 3200);
  }, 150);
}
export const helpGo = {
  topic: (d, view, ctx) => { view.topic = view.topic === d.id ? null : d.id; ctx.render(); },
  "all-help": (d, view, ctx) => { view.all = !view.all; ctx.render(); },
  show: (d, view, ctx) => showTopic(d.id, ctx),
  set: (d, view, ctx) => { SETTINGS.find(s => s.id === d.set).set(d.id, ctx); ctx.render(); },
  start: () => window.ChrxPages.open("start"),
  versions: () => window.ChrxPages.open("versions"),
  compare: d => window.ChrxPages.open("versions", { id: d.id, act: "diff" }),
  "back-to": d => window.ChrxPages.open("versions", { id: d.id, act: "restore" }),
};
/** The view chosen in Settings, whenever a timetable opens. */
window.addEventListener("app:school-loaded", () => setTimeout(() => {
  const want = get(START_ON, "class"), editor = window.APP.editor;
  if (window.APP.school && want !== "class" && editor && (editor.perspective || "class") !== want) window.dispatchEvent(new CustomEvent("app:perspective", { detail: { kind: want } }));
}, 350));

window.HelpCenter = { open: topic => window.ChrxPages.open("help", { topic }), TOPICS };
