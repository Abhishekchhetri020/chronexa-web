/* Notice: the sheet for the wall, and a message for every teacher who is
 * asked. The paper on the right is the page that prints. */
import { esc, plural, icon, longDate, clock, fam, className, teacher, teacherName, todayYmd } from "../core/kit.js";
import { tidyName } from "../../ui/editor/card_labels.js";
import { describeAssignment, describePeriod, publicationContent, publicationIsCurrent, getPublication } from "../../ui/substitution/lifecycle_model.js";

const LAYOUTS = [["staff", "Staff room", "Grouped by who is away"], ["class", "Classes", "What changes for each class"], ["slips", "Slips to sign", "One for each covering teacher"]];
const REPLIES = [["pending", "Not told yet"], ["confirmed", "Knows"], ["declined", "Cannot come"]];
const byName = new Intl.Collator("en", { numeric: true }).compare;
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12 };
const classKey = name => { const m = /^([IVX]+)\b\s*(.*)$/.exec(name); return m && ROMAN[m[1]] ? `${String(ROMAN[m[1]]).padStart(2, "0")} ${m[2]}` : name; };

/** "VII A, VII B, VIII A" reads better as "VII A, B, VIII A". */
export function shortClasses(text) {
  let last = "";
  return String(text || "").split(/,\s*/).map(n => { const m = /^(\S+) (\S+)$/.exec(n); if (!m) { last = ""; return n; } const same = m[1] === last; last = m[1]; return same ? m[2] : n; }).join(", ");
}
const periodText = row => describePeriod(row).replaceAll("P", "").replace("→", "to");
const rules = ctx => ctx.school.coverRules || {};
const layoutOf = ctx => rules(ctx).notice?.layout || "staff";
const noteOf = ctx => rules(ctx).notes?.[ctx.date] || "";

/** What the day says, once, for the paper, the messages and the copies. */
export function read(ctx) {
  const plan = ctx.plan(), s = ctx.school;
  plan.assignments = window.Substitution.projectAssignments(s, plan);
  const slots = new Map(plan.slots.map(x => [x.slotKey, x]));
  const rows = plan.assignments.map(r => {
    const slot = slots.get(r.slotKey);
    return { ...r, slot, subject: tidyName(r.subject || ""), classSection: shortClasses(r.classSection), said: describeAssignment(r).replace(" — ", ": ").replace("(supervision)", "(watches the class)"), time: clock(s, r.classId, plan.day, r.period),
      room: s._idx.classroomById?.[slot?.classroomId]?.name || "", note: slot?.note || "" };
  }).sort((a, b) => a.period - b.period || byName(classKey(a.classSection), classKey(b.classSection)));
  const acting = Object.entries(plan.actingCT || {}).map(([c, t]) => ({ classId: c, teacherId: t, className: className(s, c), teacher: teacherName(s, t) }));
  const people = new Map();
  const of = id => people.get(id) || people.set(id, { id, name: teacherName(s, id), rows: [], acting: [] }).get(id);
  for (const r of rows) {
    if (r.chosen) of(r.chosen.teacherId).rows.push(r);
    // A moved lesson is news for its own teachers too.
    if (r.movedFrom != null && !r.cancelled) for (const id of r.teacherIds || []) if (!plan.absent.includes(id) && id !== r.chosen?.teacherId) of(id).rows.push({ ...r, own: true });
  }
  for (const a of acting) of(a.teacherId).acting.push(a.className);
  return { plan, rows, acting, people: [...people.values()].sort((a, b) => byName(a.name, b.name)), open: rows.filter(r => r.uncovered).length };
}

/* ── The paper ── */
const table = (head, body) => `<table><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${body.join("")}</tbody></table>`;
const work = r => (r.cancelled ? "" : r.classWork || "");
const takes = r => `<b${r.uncovered ? ' class="nt-open"' : ""}>${esc(r.said)}</b>${r.note ? `<small>${esc(r.note)}</small>` : ""}${work(r) ? `<small>Class work: ${esc(work(r))}</small>` : ""}`;
function paper(ctx, d, layout) {
  const s = ctx.school, note = noteOf(ctx), sign = rules(ctx).notice?.sign ?? "";
  const swatch = r => `<i class="nt-sw" ${fam(s, r.subjectId)}></i>`;
  let body = "";
  if (layout === "staff") {
    const groups = Map.groupBy ? Map.groupBy(d.rows, r => r.originalTeacherId || "") : d.rows.reduce((m, r) => m.set(r.originalTeacherId || "", [...m.get(r.originalTeacherId || "") || [], r]), new Map());
    body = [...groups].map(([id, rows]) => `<section><h3>${id ? `In place of ${esc(teacherName(s, id))}` : "Other lesson changes"}</h3>${table(["Period", "Time", "Class", "Subject", "Taken by"],
      rows.map(r => `<tr><td class="nt-p">${esc(periodText(r))}</td><td>${r.time}</td><td><b>${esc(r.classSection)}</b></td><td>${swatch(r)}${esc(r.subject)}</td><td>${takes(r)}</td></tr>`))}</section>`).join("");
  } else if (layout === "class") {
    const by = new Map();
    for (const r of d.rows) for (const id of r.slot?.classIds?.length ? r.slot.classIds : [r.classId]) { const n = className(s, id); by.set(n, [...by.get(n) || [], r]); }
    body = `<div class="nt-cols">${[...by].sort((a, b) => byName(classKey(a[0]), classKey(b[0]))).map(([name, rows]) => `<section><h3>${esc(name)}</h3>${table(["Period", "Subject", "Teacher"],
      rows.map(r => `<tr><td class="nt-p">${esc(periodText(r))}</td><td>${swatch(r)}${esc(r.subject)}</td><td>${takes(r)}</td></tr>`))}</section>`).join("")}</div>`;
  } else {
    body = `<div class="nt-slips">${d.people.map(p => `<section class="nt-slip"><h3>${esc(p.name)}</h3><p>${longDate(ctx.date)}</p>${p.rows.length ? table(["Period", "Time", "Class", "Subject", "In place of"],
      p.rows.map(r => `<tr><td class="nt-p">${esc(periodText(r))}</td><td>${r.time}</td><td><b>${esc(r.classSection)}</b>${r.room ? `<small>${esc(r.room)}</small>` : ""}</td><td>${swatch(r)}${esc(r.subject)}</td><td>${r.own ? "Your own lesson, moved" : esc(r.originalTeacher)}${r.supervised ? "<small>Only watch the class</small>" : ""}${r.note ? `<small>${esc(r.note)}</small>` : ""}${work(r) ? `<small>Class work: ${esc(work(r))}</small>` : ""}</td></tr>`)) : ""}
      ${p.acting.length ? `<p><b>Class teacher today for ${esc(p.acting.join(", "))}</b></p>` : ""}<p class="nt-sign"><span>Signature</span></p></section>`).join("")}</div>`;
  }
  const acting = layout !== "slips" && d.acting.length ? `<section><h3>Class teacher for the day</h3><p class="nt-acting">${d.acting.map(a => `<span><b>${esc(a.className)}</b> ${esc(a.teacher)}</span>`).join("")}</p></section>` : "";
  const head = layout === "slips" ? "" : `<header><div><p>${esc(ctx.ws.name)}</p><h2>Substitutions</h2></div><p class="nt-date"><b>${longDate(ctx.date).split(", ")[0]}</b>${longDate(ctx.date).split(", ")[1]}</p></header>`;
  const foot = layout === "slips" ? "" : `${note.trim() ? `<section><h3>Note</h3><p class="nt-note">${esc(note)}</p></section>` : ""}${sign.trim() ? `<p class="nt-by">${esc(sign)}</p>` : ""}`;
  return `<article class="nt-paper is-${layout}${d.rows.length > 26 ? " is-dense" : ""}" aria-label="The notice as it prints">${head}${body || ""}${acting}${foot}</article>`;
}

/* ── Words ── */
const line = r => `Period ${periodText(r)}${r.time ? ` (${r.time})` : ""}: ${r.classSection}, ${r.subject}`;
function messageFor(ctx, p) {
  return [`Hello ${p.name},`, `for ${longDate(ctx.date)}:`,
    ...p.rows.map(r => r.own ? `• Your lesson moved. ${line(r)}` : `• ${line(r)}, in place of ${r.originalTeacher}${r.supervised ? " (only watch the class)" : ""}${r.room ? `, ${r.room}` : ""}${r.note ? `. ${r.note}` : ""}${work(r) ? `. Class work: ${work(r)}` : ""}`),
    ...(p.acting.length ? [`• Class teacher for the day: ${p.acting.join(", ")}`] : []), "Thank you.", ctx.ws.name].join("\n");
}
function messageAll(ctx, d) {
  const out = [`*Substitutions, ${longDate(ctx.date)}*`, ctx.ws.name];
  // Grouped as the sheet is: a cancelled or moved lesson is nobody's place being taken.
  const groups = new Map();
  for (const r of d.rows) { const id = r.originalTeacherId || ""; groups.set(id, [...groups.get(id) || [], r]); }
  for (const [id, rows] of groups) {
    out.push("", id ? `*In place of ${teacherName(ctx.school, id)}*` : "*Other lesson changes*");
    for (const r of rows) out.push(`Period ${periodText(r)}, ${r.classSection}, ${r.subject}: ${r.said}${work(r) ? `. Class work: ${work(r)}` : ""}`);
  }
  if (d.acting.length) out.push("", "*Class teacher for the day*", ...d.acting.map(a => `${a.className}: ${a.teacher}`));
  if (noteOf(ctx).trim()) out.push("", noteOf(ctx).trim());
  return out.join("\n");
}
const phoneOf = (ctx, id) => String(ctx.ws.staff?.[id]?.phone || teacher(ctx.school, id)?.phone || teacher(ctx.school, id)?.mobile || "").replace(/\D/g, "").replace(/^0+/, "").replace(/^(\d{10})$/, "91$1");
const waLink = (ctx, p) => `https://wa.me/${phoneOf(ctx, p.id)}?text=${encodeURIComponent(messageFor(ctx, p))}`;

let ctxNow = null, root = null, dayNow = null, noteTimer = 0;
function side(ctx, d) {
  const layout = layoutOf(ctx), content = publicationContent(ctx.school, d.plan), published = getPublication(ctx.school, ctx.date), current = publicationIsCurrent(published, content);
  const reply = id => current && published.responses?.[id] || "pending", told = d.people.filter(p => reply(p.id) !== "pending").length;
  return `<div class="nt-block"><h2>Sheet</h2><div class="nt-layouts" role="radiogroup" aria-label="Sheet">${LAYOUTS.map(([id, label, why]) => `<button type="button" role="radio" aria-checked="${id === layout}" data-do="layout" data-id="${id}"><span class="nt-mini is-${id}" aria-hidden="true"><i></i><i></i><i></i><i></i></span><b>${label}</b><small>${why}</small></button>`).join("")}</div>
      ${layout === "slips" ? "" : `<label class="nt-field">Note at the end<textarea class="sb-input" data-in="note" rows="2" placeholder="Assembly is in the hall today">${esc(noteOf(ctx))}</textarea></label>
      <label class="nt-field">Signed by<input class="sb-input" data-in="sign" value="${esc(rules(ctx).notice?.sign ?? "")}" placeholder="Name and position"></label>`}
      <div class="nt-row"><button type="button" class="sb-btn is-main" data-do="print">${icon("print", 20)}Print</button><button type="button" class="sb-btn" data-do="copy-all">Copy as text</button><button type="button" class="sb-btn" data-do="save">Save as a file</button><button type="button" class="sb-btn" data-do="screen">Show on the staff room screen</button></div></div>
    <div class="nt-block"><h2>Tell each teacher</h2><p class="sb-mute">${d.people.length ? `${told} of ${d.people.length} know. WhatsApp opens with the message written; you press send.` : "Nobody has been asked yet."}</p>
      <ul class="nt-people">${d.people.map(p => `<li><div><b>${esc(p.name)}</b><small>${[p.rows.length && plural(p.rows.length, "period") + ": " + p.rows.map(periodText).join(", "), p.acting.length && `class teacher ${p.acting.join(", ")}`].filter(Boolean).map(esc).join(", ")}</small></div>
        <a class="sb-btn" target="_blank" rel="noopener" href="${esc(waLink(ctx, p))}" data-told="${esc(p.id)}" aria-label="WhatsApp ${esc(p.name)}">WhatsApp</a>
        <button type="button" class="sb-btn" data-do="copy" data-id="${esc(p.id)}" aria-label="Copy the message for ${esc(p.name)}">Copy</button>
        <select class="sb-input is-${reply(p.id)}" data-in="reply" data-id="${esc(p.id)}" aria-label="${esc(p.name)}: answer">${REPLIES.map(([v, t]) => `<option value="${v}"${reply(p.id) === v ? " selected" : ""}>${t}</option>`).join("")}</select></li>`).join("")}</ul>
      ${d.people.some(p => reply(p.id) === "declined") ? `<p class="nt-warn">${icon("alert", 20)}<span>Someone cannot come. <button type="button" class="sb-link" data-do="day">Choose another teacher</button></span></p>` : ""}</div>
    <div class="nt-block"><div class="nt-row"><p class="nt-final">${published ? current ? published.confirmedAt ? `<b>This day is final.</b>` : "Shared, not final yet." : "<b>Changed since you marked it final.</b> The answers above start again." : "When everything is settled, mark the day final."}</p>
      ${current && published.confirmedAt ? "" : `<button type="button" class="sb-btn" data-do="final">${published && !current ? "Mark final again" : "Mark this day final"}</button>`}</div></div>`;
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); ctxNow.toast("Copied. Paste it into a message."); }
  catch { ctxNow.toast("The browser did not allow copying. Use Save as a file.", { tone: "bad" }); }
}
const setNotice = (label, change) => ctxNow.edit(label, s => { s.coverRules = { ...s.coverRules, notice: { ...s.coverRules?.notice, ...change } }; });
function saveFile() {
  const css = [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch { return []; } }).map(r => r.cssText).filter(t => /nt-|data-fam|^:root|@page/.test(t) && !/@font-face/.test(t)).join("\n");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Substitutions ${ctxNow.date}</title><style>body{margin:0;padding:16px;font:500 15px/1.4 system-ui,sans-serif;background:#fff}${css}</style></head><body>${root.querySelector(".nt-paper").outerHTML}</body></html>`;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" })), download: `substitutions-${ctxNow.date}.html` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function wire(el) {
  el.addEventListener("click", e => {
    const told = e.target.closest("[data-told]");
    // Opening WhatsApp is not proof that it was sent, so the answer stays the coordinator's to set.
    if (told) return;
    const b = e.target.closest("[data-do]"), what = b?.dataset.do;
    if (!what) return;
    if (what === "layout") setNotice("Choose the sheet", { layout: b.dataset.id });
    else if (what === "print") window.print();
    else if (what === "copy-all") copy(messageAll(ctxNow, dayNow));
    else if (what === "copy") copy(messageFor(ctxNow, dayNow.people.find(p => p.id === b.dataset.id)));
    else if (what === "save") saveFile();
    else if (what === "day") ctxNow.go("day", { date: ctxNow.date });
    else if (what === "screen") {
      document.documentElement.requestFullscreen?.().catch(() => {});
      ctxNow.go("screen", { date: ctxNow.date, pin: ctxNow.date === todayYmd() ? "" : "1" });
    }
    else if (what === "final") window.Substitution.publishDay(ctxNow.date, { confirm: true });
  });
  el.addEventListener("input", e => {
    if (!["note", "sign"].includes(e.target.dataset.in)) return;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => e.target.isConnected && commit(e.target), 700);
  });
  el.addEventListener("change", e => {
    const t = e.target;
    if (t.dataset.in === "reply") {
      window.Substitution.publishDay(ctxNow.date);
      window.Substitution.respondToDay(ctxNow.date, t.dataset.id, t.value);
    } else if (t.dataset.in === "note" || t.dataset.in === "sign") commit(t);
  });
}
function commit(t) {
  clearTimeout(noteTimer);
  const value = t.value, date = ctxNow.date;
  if (t.dataset.in === "sign") { if (value !== (rules(ctxNow).notice?.sign ?? "")) setNotice("Change who signs", { sign: value }); }
  else if (value !== noteOf(ctxNow)) ctxNow.edit("Change the note", s => {
    const notes = { ...s.coverRules?.notes }; if (value.trim()) notes[date] = value; else delete notes[date];
    s.coverRules = { ...s.coverRules, notes };
  });
}

export const noticeView = {
  render(host, ctx) {
    ctxNow = ctx; dayNow = read(ctx);
    const d = dayNow, had = document.activeElement, key = had && host.contains(had) ? had.dataset.in || had.dataset.do ? `[data-${had.dataset.in ? "in" : "do"}="${had.dataset.in || had.dataset.do}"]${had.dataset.id ? `[data-id="${CSS.escape(had.dataset.id)}"]` : ""}` : "" : "";
    const caret = had?.selectionStart, scroll = window.scrollY;
    if (!root?.isConnected) { root = document.createElement("div"); root.className = "nt"; host.append(root); wire(root); }
    root.innerHTML = !d.rows.length && !d.acting.length
      ? `<div class="sb-page nt-none"><h1 tabindex="-1">Nothing to announce</h1><p class="sb-mute">${longDate(ctx.date)}. Nobody is away and no lesson has changed.</p><p class="nt-will">Once someone is away, or a lesson or room changes, this page makes the sheet for the staff room, a message for each teacher and slips to sign.</p><button type="button" class="sb-btn is-main" data-do="day">Mark who is away</button></div>`
      : `<div class="sb-page nt-page"><div class="nt-head"><div><h1 tabindex="-1">Notice</h1><p class="sb-mute">${longDate(ctx.date)}</p></div>${d.open ? `<p class="nt-warn">${icon("alert", 20)}<span><b>${plural(d.open, "lesson")} still ${d.open === 1 ? "needs" : "need"} someone.</b> <button type="button" class="sb-link" data-do="day">Go back and choose</button></span></p>` : ""}</div>
        <div class="nt-side">${side(ctx, d)}</div><div class="nt-desk" tabindex="0" role="region" aria-label="The sheet">${paper(ctx, d, layoutOf(ctx))}</div></div>`;
    if (key) { const el = root.querySelector(key); el?.focus({ preventScroll: true }); if (el && caret != null && "setSelectionRange" in el) el.setSelectionRange(caret, caret); window.scrollTo(0, scroll); }
  },
  leave() { const t = document.activeElement; if (t && ["note", "sign"].includes(t.dataset?.in)) commit(t); },
};
