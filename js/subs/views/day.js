/* Today: who is away, and the day board where every lesson gets someone. */
import { esc, icon, plural, addDays, longDate, dateToDay, todayYmd, isSchoolDay, isDatedHoliday, nextSchoolDay, DAYS, teacherName } from "../core/kit.js";
import { readDay, isDone, isOpen } from "../day/model.js";
import * as board from "../day/board.js";
import * as side from "../day/panel.js";
import { combo, options, match, picker } from "../day/away.js";
import { extras } from "../day/extras.js";
import { dragging } from "../day/drag.js";
import * as addToday from "../day/add.js";
import * as other from "../day/ways.js";

const phone = matchMedia("(max-width: 767px)");
const Sub = () => window.Substitution;
const LIST = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M9.5 6.5H20M9.5 12H20M9.5 17.5H20M4.5 6.5h.1M4.5 12h.1M4.5 17.5h.1"/></svg>';
/** The whole date heading opens the calendar. */
const openCalendar = input => { try { input.showPicker(); } catch { /* typing still works */ } };
let ctx = null, d = null, root = null, stopDrag = null, found = [], index = 0;
const fresh = () => ({ date: "", open: null, ask: "", q: "", all: false, why: "", part: "", until: "", picker: false, ticked: new Set(), pickwhy: "Sick", trip: "", tripwhy: "", listBy: state?.listBy || "period", form: {} });
let state = null;
state = fresh();

/* The open sheet is one step in the browser's history, so Back closes it instead
 * of leaving the page. `dropping` covers the moment between asking to go back and arriving. */
let dropping = false;
function syncHistory(open) {
  if (dropping) return;
  if (open && !history.state?.dySheet) history.pushState({ dySheet: true }, "");
  else if (!open && history.state?.dySheet) { dropping = true; history.back(); }
}
addEventListener("popstate", () => {
  if (dropping) { dropping = false; if (root?.isConnected) syncHistory(!!state.open); }
  else if (history.state?.dySheet) { if (!state.open || !root?.isConnected) { dropping = true; history.back(); } }
  else if (state.open && root?.isConnected) close();
});

const el = name => root.querySelector(`[data-region="${name}"]`);
/** Replace a region only when it changed, and keep the focus and the caret where they were. */
function put(name, html) {
  const host = el(name);
  if (host._html === html) return;
  const at = document.activeElement, inside = at && host.contains(at), key = inside ? at.closest("[data-k]")?.dataset.k : null;
  const caret = inside && typeof at.selectionStart === "number" ? [at.selectionStart, at.selectionEnd] : null;
  const scroll = host.scrollTop, inner = host.querySelector(".dy-pb, .dy-ticks")?.scrollTop;
  host.innerHTML = host._html = html;
  host.scrollTop = scroll;
  const box = host.querySelector(".dy-pb, .dy-ticks");
  if (box && inner) box.scrollTop = inner;
  if (key) {
    const next = host.querySelector(`[data-k="${CSS.escape(key)}"]`);
    next?.focus({ preventScroll: true });
    if (next && caret) try { next.setSelectionRange(...caret); } catch { /* not a text field */ }
  }
}
/** The side panel is open: the board makes room, and on a phone messages move to the top. */
function sheet(open) {
  root.classList.toggle("has-panel", open);
  document.getElementById("subs").classList.toggle("has-sheet", open);
}
const focusKey = key => root.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });

function headHtml() {
  const S = ctx.school, date = ctx.date, monday = addDays(date, -dateToDay(date));
  const span = (S.cards || []).some(c => Number(c.day) === 6) ? 7 : 6;
  const count = new Map();
  for (const a of S.absences || []) count.set(a.date, (count.get(a.date) || 0) + 1);
  const prev = nextSchoolDay(S, addDays(date, -1), -1), next = nextSchoolDay(S, addDays(date, 1));
  const step = (to, ic, label) => `<button type="button" class="dy-step" data-act="date" data-id="${to || ""}" data-k="${ic}" aria-label="${label}" title="${label}"${to ? "" : " disabled"}>${icon(ic, 20)}</button>`;
  const today = todayYmd(), title = longDate(date).replace(/ \d{4}$/, ""), name = DAYS[dateToDay(date)];
  return `<div class="dy-title${date === today ? "" : " has-today"}">${step(prev, "left", "Previous school day")}<div class="dy-date"><input class="dy-pick" type="date" data-in="date" data-k="date" value="${date}" aria-label="Any date" title="Choose a date"><h1 tabindex="-1">${name.slice(0, 3)}<span class="dy-rest">${name.slice(3)}</span>${esc(title.slice(name.length))}</h1></div>${step(next, "right", "Next school day")}</div>
    <div class="dy-week" role="group" aria-label="This week">${Array.from({ length: span }, (_, i) => addDays(monday, i)).map(day => {
      const n = count.get(day) || 0, off = !isSchoolDay(S, day), name = DAYS[dateToDay(day)];
      return `<button type="button" data-act="date" data-id="${day}" data-k="day:${dateToDay(day)}" aria-pressed="${day === date}"${off ? ' class="is-off"' : ""} aria-label="${esc(`${name.slice(0, 3)} ${Number(day.slice(8))}${off ? " off" : n ? ` ${n} away` : ""}, ${longDate(day)}${off ? ", no lessons" : n ? `, ${n} away` : ", nobody away"}`)}"><span aria-hidden="true">${name.slice(0, 3)} <b>${Number(day.slice(8))}</b></span><small aria-hidden="true">${off ? "off" : n ? `${n} away` : ""}</small></button>`;
    }).join("")}</div>
    <div class="dy-jump${date === today ? " is-today" : ""}"><button type="button" class="sb-btn" data-act="date" data-id="${today}" data-k="today">Today</button></div>
    ${addToday.runsAs(S, date) ? `<p class="dy-runs"><button type="button" data-act="add" data-id="weekday" data-k="runs">${icon("move", 16)}Runs as ${addToday.runsAs(S, date)}</button></p>` : ""}`;
}

function lastRows() {
  const S = ctx.school, last = nextSchoolDay(S, addDays(ctx.date, -1), -1);
  return { last, rows: (S.absences || []).filter(a => a.date === last && !d.away.includes(a.teacherId)) };
}

function panelHtml() {
  const o = state.open;
  if (!o) return "";
  if (o.type === "add") return addToday.panel(ctx, d, state);
  if (o.type === "teacher") return d.away.includes(o.id) ? side.teacherPanel(d, state, o.id) : "";
  if (o.type === "free") return side.freePanel(d, state, o.period);
  const slot = side.slotOf(d, o.key);
  return slot ? side.lessonPanel(d, state, slot, match) : "";
}

function paint() {
  if (state.date !== ctx.date) {
    state = fresh(); state.date = ctx.date;
    const who = root.querySelector("#dy-who");
    if (who) { who.value = ""; closeList(); }
  }
  put("sample", ctx.ws.demo ? `<div class="dy-sample"><p><b>This is a sample school.</b> <span>The teachers and this morning are made up.</span></p><button type="button" class="sb-btn" data-act="own" data-k="own">Start with my own timetable</button></div>` : "");
  document.getElementById("subs").classList.toggle("has-sample", !!ctx.ws.demo);
  put("head", headHtml());
  const S = ctx.school, school = isSchoolDay(S, ctx.date);
  root.classList.toggle("is-closed", !school);
  if (!school) {
    d = null;
    if (state.open?.type !== "add") state.open = null;
    const next = nextSchoolDay(S, addDays(ctx.date, 1));
    const holiday = isDatedHoliday(S, ctx.date);
    put("off", `<div class="dy-calm"><h2>${holiday ? `${esc(longDate(ctx.date))} is a holiday` : `No lessons on ${esc(longDate(ctx.date))}`}</h2>${next ? `<button type="button" class="sb-btn is-dark" data-act="date" data-id="${next}" data-k="nextday">Go to ${esc(longDate(next).replace(/ \d{4}$/, ""))}</button>` : "<p>The timetable has no more school days.</p>"}${holiday ? "" : ` <button type="button" class="sb-btn" data-act="add" data-id="weekday" data-k="runday">School is open: follow another weekday</button>`}</div>`);
    for (const r of ["sum", "board", "free", "extras", "tools", "picker"]) put(r, "");
    const open = state.open?.type === "add" ? addToday.panel(ctx, null, state) : "";
    el("panel").hidden = !open; sheet(!!open);
    put("panel", open);
    syncHistory(!!open);
    return;
  }
  put("off", "");
  d = readDay(ctx);
  const html = panelHtml();
  if (!html) state.open = null;
  const who = root.querySelector("#dy-who");
  who.placeholder = phone.matches ? (d.away.length ? "Who else?" : "Who is away?") : d.away.length ? "Add another: type a name" : "Who is away? Type a name";
  const { rows } = lastRows();
  const copy = rows.length ? `<button type="button" class="sb-link" data-act="copy" data-k="copy">Same teachers as the last school day (${rows.length})</button>` : "";
  // On a phone, once someone is marked, this moves under the board: the first lesson comes first.
  const below = phone.matches && d.away.length > 0;
  put("tools", `<button type="button" class="sb-btn dy-listbtn" data-act="picker" data-k="picker" aria-expanded="${state.picker}" title="Pick from the list">${LIST}<span>Pick from the list</span></button>
    <button type="button" class="sb-btn dy-addbtn" data-act="add" data-id="" data-k="add" aria-expanded="${state.open?.type === "add"}">${icon("plus", 18)}<span>Add<i> to today</i></span></button>
    ${below ? "" : copy}`);
  put("picker", state.picker ? picker(d, state) : "");
  const any = d.away.length || d.slots.length;
  put("sum", any ? board.summary(d) : "");
  put("board", !any ? board.calm(d, state) : phone.matches ? board.list(d, state) : board.table(d, state));
  put("free", any ? board.freeRow(d, state) : "");
  put("extras", (below && copy ? `<p class="dy-again">${copy}</p>` : "") + extras(d, state));
  el("panel").hidden = !html;
  sheet(!!html);
  put("panel", html);
  // Set here, not in the markup: saving a note must not redraw the panel under the next press.
  const note = el("panel").querySelector("[data-note]");
  if (note && note !== document.activeElement) note.value = side.slotOf(d, note.dataset.note)?.note || "";
  const work = el("panel").querySelector("[data-work]");
  if (work && work !== document.activeElement) work.value = Sub().classWorkFor(S, ctx.date, work.dataset.work) || "";
  syncHistory(!!html);
}

/* ── Changes ── */
const lessonsLine = () => {
  const now = readDay(ctx);
  return !now.need.length ? "" : now.open.length ? ` ${now.need.length - now.open.length} of ${now.need.length} lessons covered.` : ` All ${now.need.length} lessons covered.`;
};
/** Mark away and fill, as one step to undo. */
function markAway(groups, label = "Mark away") {
  const ids = groups.flatMap(g => g.ids);
  if (!ids.length) return;
  ctx.edit(label, () => {
    for (const g of groups) ctx.away(g.ids, { ...g.like, fill: false });
    ctx.change(label, () => {});
    ctx.fill();
  });
  const names = ids.length === 1 ? teacherName(ctx.school, ids[0]) : plural(ids.length, "teacher");
  ctx.toast(`${names} marked away.${lessonsLine()}`, { undo: true });
}
function setPart(id, change, say) {
  ctx.edit("Set absence details", school => {
    Object.assign(school.absences.find(a => a.date === ctx.date && a.teacherId === id) || {}, change);
    ctx.change("Set absence details", () => {});
    ctx.fill();
  });
  if (say) ctx.toast(say, { undo: true });
}
/** A change to one lesson; a lesson nobody is away from joins the plan first. */
function onSlot(label, key, fn) {
  return ctx.change(label, plan => {
    let slot = plan.slots.find(s => s.slotKey === key);
    if (!slot) {
      slot = Sub().lessonOptions(ctx.school, plan).find(s => s.slotKey === key);
      if (slot) plan.slots.push(slot);
    }
    if (!slot) return false;
    return fn(plan, slot);
  });
}
/** Give a lesson to a teacher. One already covering that period changes places. */
function assign(key, teacherId, { advance = false } = {}) {
  const slot = d.slots.find(s => s.slotKey === key);
  if (!slot || !slot.absentTeacherId || slot.status === "CANCELLED" || slot.status === "SHIFTED") return ctx.toast("That lesson does not need a teacher.");
  if (slot.substituteTeacherId === teacherId) return;
  const c = side.candidates(d, slot).find(x => x.teacherId === teacherId);
  if (!c) {
    const cell = d.cell(teacherId, slot.period);
    return ctx.toast(`${d.name(teacherId)} cannot take period ${slot.period}: ${cell.kind === "away" ? "away" : cell.kind === "lesson" ? `teaching ${cell.label}` : "not available"}.`, { tone: "bad" });
  }
  const other = c.alreadyInSlot, before = slot.substituteTeacherId;
  onSlot(other ? "Swap substitutes" : "Assign substitute", key, plan => {
    if (other) Sub().setSubstitute(plan, other.slotKey, before || null);
    Sub().setSubstitute(plan, key, teacherId, { score: c.score, reason: (c.why || []).slice(0, 3).join(" · ") || "free this period" });
  });
  ctx.toast(`${d.name(teacherId)} takes ${slot.classSection}, period ${slot.period}.`, { undo: true });
  if (advance) nextOpen(key);
  return true;
}
/** After one is chosen, show the next lesson that still needs someone. */
function nextOpen(key) {
  const at = d.slots.findIndex(s => s.slotKey === key);
  const next = [...d.slots.slice(at + 1), ...d.slots.slice(0, Math.max(0, at))].find(isOpen);
  if (!next) { state.q = ""; paint(); focusKey("ptitle"); return; }
  show({ type: "slot", key: next.slotKey });
}
function swapNames(fromKey, toKey) {
  const a = d.slots.find(s => s.slotKey === fromKey), b = d.slots.find(s => s.slotKey === toKey);
  if (!a || !b || a === b || !isDone(a)) return;
  if (a.period !== b.period) return ctx.toast("Names can swap only within one period.", { tone: "bad" });
  if (!b.absentTeacherId || b.status === "CANCELLED" || b.status === "SHIFTED") return ctx.toast("That lesson does not need a teacher.");
  const x = a.substituteTeacherId, y = b.substituteTeacherId;
  if (x === y) return;
  ctx.change("Swap substitutes", plan => {
    Sub().setSubstitute(plan, a.slotKey, y || null);
    Sub().setSubstitute(plan, b.slotKey, x);
  });
  ctx.toast(y ? `${d.name(x)} and ${d.name(y)} changed places.` : `${d.name(x)} moved to ${b.classSection}.`, { undo: true });
}
function classOut(id, why) {
  const reason = why.trim() || "Out on a trip";
  let done = 0, shared = 0;
  ctx.change("Class away", plan => {
    plan.slots.push(...Sub().lessonOptions(ctx.school, plan).filter(s => s.classIds.length === 1 && s.classIds[0] === id));
    const keys = new Map();
    for (const s of plan.slots) if ((s.classIds || []).includes(id)) {
      if (s.classIds.length > 1) shared++;
      else if (s.status !== "CANCELLED") keys.set(s.cardId, s.slotKey);
    }
    for (const key of keys.values()) Sub().setCancelled(plan, key, true, reason);
    done = keys.size;
    return done > 0;
  });
  const name = d.classes([id]) || "The class";
  ctx.toast(done ? `${plural(done, "lesson")} cancelled.${shared ? " Lessons shared with other classes stay." : ""}` : `${name} has no lessons of its own to cancel.`, { undo: done > 0 });
}

/* ── The panel ── */
function show(open) {
  Object.assign(state, { open, ask: "", q: "", all: false, why: "", part: "", until: "", form: {} });
  paint();
  focusKey("ptitle");
  reveal();
}
/** The sheet covers the bottom of a small screen: keep the lesson above it. */
function reveal() {
  const key = state.open?.type === "slot" ? `slot:${state.open.key}` : null;
  const target = key && root.querySelector(`[data-region="board"] [data-k="${CSS.escape(key)}"]`);
  if (!target) return;
  const r = target.getBoundingClientRect(), sheet = el("panel").getBoundingClientRect();
  const under = sheet.width > innerWidth * .9;
  const bottom = under ? sheet.top : innerHeight;
  if (r.top < 120 || r.bottom > bottom - 8) scrollBy({ top: r.top - (!under ? 160 : phone.matches ? 80 : 128), behavior: "instant" });
}
function close() {
  const o = state.open;
  if (!o) return;
  state.open = null; state.ask = "";
  paint();
  focusKey(o.type === "add" ? "add" : o.type === "slot" ? `slot:${o.key}` : o.type === "teacher" ? `teacher:${o.id}` : `free:${o.period}`);
}

/* ── Type-ahead ── */
function closeList() {
  const input = root.querySelector("#dy-who"), list = root.querySelector("#dy-list");
  list.hidden = true; found = []; index = 0;
  input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant");
}
function showList() {
  const input = root.querySelector("#dy-who"), list = root.querySelector("#dy-list");
  if (!input.value.trim() || !d) return closeList();
  found = match((ctx.school.teachers || []).filter(t => !d.away.includes(t.id)), input.value).slice(0, 8);
  index = Math.min(index, Math.max(0, found.length - 1));
  list.innerHTML = options(found, index); list.hidden = false;
  input.setAttribute("aria-expanded", "true");
  if (found.length) input.setAttribute("aria-activedescendant", `dy-opt-${index}`); else input.removeAttribute("aria-activedescendant");
}
function add(id) {
  const input = root.querySelector("#dy-who");
  input.value = ""; closeList();
  markAway([{ ids: [id], like: {} }]);
  input.focus({ preventScroll: true });
}

/* ── Add to today ── */
const added = addToday.actions({
  ctx: () => ctx, state: () => state, show: o => show(o), close: () => close(), paint: () => paint(), focus: key => focusKey(key),
  toast: (text, o) => ctx.toast(text, o),
  teacherAway: () => {
    state.open = null;
    if (phone.matches) { state.picker = true; state.ticked.clear(); paint(); return; }
    paint(); root.querySelector("#dy-who").focus();
  },
});

/* ── Events ── */
const chains = other.actions({
  ctx: () => ctx, state: () => state, onSlot: (label, key, fn) => onSlot(label, key, fn), focus: key => focusKey(key),
  toast: (text, o) => ctx.toast(text, o),
});
const ACTS = {
  ...added.acts,
  ...chains,
  "ask-change": () => { state.ask = state.ask === "change" ? "" : "change"; state.form = {}; paint(); },
  date: id => { if (id) ctx.setDate(id); },
  picker: () => { state.picker = !state.picker; state.ticked.clear(); paint(); focusKey("picker"); },
  copy: () => {
    const { rows } = lastRows(), groups = new Map();
    for (const r of rows) {
      const key = JSON.stringify([r.type, r.periods, r.reason || ""]);
      if (!groups.has(key)) groups.set(key, { ids: [], like: { type: r.type, periods: r.periods, reason: r.reason || "" } });
      groups.get(key).ids.push(r.teacherId);
    }
    markAway([...groups.values()], "Same teachers as last time");
  },
  slot: key => state.open?.key === key ? close() : show({ type: "slot", key }),
  teacher: id => state.open?.id === id ? close() : show({ type: "teacher", id }),
  free: p => state.open?.period === Number(p) ? close() : show({ type: "free", period: Number(p) }),
  close,
  own: () => ctx.close(),
  listby: v => { state.listBy = v; paint(); },
  all: () => { state.all = true; paint(); },
  fill: () => {
    const n = ctx.fill(), left = readDay(ctx).open.length;
    ctx.toast(left ? `${n ? `${plural(n, "lesson")} filled. ` : ""}${plural(left, "lesson")} left open: nobody free was a safe match. Press one to choose.` : `${plural(n, "lesson")} filled.`, { undo: n > 0 });
    if (!root.contains(document.activeElement)) focusKey(left ? "fill" : "notice");
  },
  notice: () => ctx.go("notice", { date: ctx.date }),
  // On a phone the sheet covers the board: close it, so the new name is in sight.
  assign: id => phone.matches ? assign(state.open.key, id) && close() : assign(state.open.key, id, { advance: true }),
  give: (id, button) => { assign(button.dataset.slotKey, id); focusKey("ptitle"); },
  watch: () => onSlot("Change substitute", state.open.key, (plan, s) => {
    Sub().setSubstitute(plan, s.slotKey, s.substituteTeacherId, { supervision: s.status !== "SUPERVISED", score: s.smartScore, reason: s.smartReason });
  }),
  clear: () => { onSlot("Clear substitute", state.open.key, plan => { Sub().setSubstitute(plan, state.open.key, null); }); ctx.toast("Name taken off.", { undo: true }); },
  uncancel: () => onSlot("Bring the lesson back", state.open.key, plan => { Sub().setCancelled(plan, state.open.key, false); }),
  "ask-move": () => { state.ask = state.ask === "move" ? "" : "move"; paint(); },
  "ask-join": () => { state.ask = state.ask === "join" ? "" : "join"; paint(); },
  "ask-cancel": () => { state.ask = state.ask === "cancel" ? "" : "cancel"; paint(); if (state.ask) focusKey("why"); },
  move: n => {
    const key = state.open.key, to = Number(n);
    state.ask = "";
    onSlot("Move lesson", key, (plan, s) => Sub().movePeriod(ctx.school, plan, s, to));
    ctx.toast(`Lesson moved to period ${to}.`, { undo: true });
    focusKey("ptitle");
  },
  join: to => {
    const key = state.open.key;
    state.ask = "";
    ctx.change("Join two classes", plan => {
      if (!Sub().mergeSlots(plan, key, to)) { Sub().setSubstitute(plan, to, null); Sub().mergeSlots(plan, key, to); }
    });
    ctx.toast("The two classes are joined.", { undo: true });
    focusKey("ptitle");
  },
  split: () => ctx.change("Separate classes", plan => { Sub().unmergeSlots(plan, state.open.key); }),
  part: mode => {
    const id = state.open.id;
    state.part = mode;
    if (mode === "all") return setPart(id, { periods: "all" });
    paint();
    const select = el("panel").querySelector('[data-in="late"], [data-in="early"], [data-in="from"]');
    if (select && mode !== "some") select.dispatchEvent(new Event("change", { bubbles: true }));
  },
  back: id => {
    const name = d.name(id);
    state.open = null;
    ctx.back(id);
    ctx.toast(`${name} is here. Their lessons are back with them.`, { undo: true });
    root.querySelector("#dy-who").focus({ preventScroll: true });
  },
  offduty: id => ctx.change("Set duty pool", plan => { plan.dutyPool = plan.dutyPool.filter(x => x !== id); }),
  classback: id => {
    ctx.change("Class is in", plan => {
      for (const s of plan.slots.filter(x => x.status === "CANCELLED" && x.classIds.length === 1 && x.classIds[0] === id)) Sub().setCancelled(plan, s.slotKey, false);
    });
    ctx.toast("Their lessons are back.", { undo: true });
  },
  clearall: () => {
    ctx.change("Take every name off", plan => { for (const s of plan.slots) if (isDone(s)) Sub().setSubstitute(plan, s.slotKey, null); });
    ctx.toast("Every name is off.", { undo: true });
    focusKey("fill");
  },
};

function onChange(e) {
  const t = e.target, what = t.dataset.in, value = t.value;
  if (!what) return;
  // Only a list changes what else the form offers; redrawing under a typed box would lose the press that left it.
  if (what === "f") { state.form[t.dataset.f] = value; if (t.tagName === "SELECT") paint(); return; }
  if (what === "date" && value) ctx.setDate(value);
  else if (what === "tick") { if (t.checked) state.ticked.add(value); else state.ticked.delete(value); paint(); }
  else if (what === "pickwhy") state.pickwhy = value;
  else if (what === "type") setPart(state.open.id, { type: value });
  else if (what === "late") setPart(state.open.id, { periods: `${d.periods[0]}-${value}` });
  else if (what === "early") setPart(state.open.id, { periods: `${value}-${d.periods.at(-1)}` });
  else if (what === "from" || what === "to") {
    const [a, b] = ["from", "to"].map(k => Number(el("panel").querySelector(`[data-in="${k}"]`).value)).sort((x, y) => x - y);
    setPart(state.open.id, { periods: a === d.periods[0] && b === d.periods.at(-1) ? "all" : `${a}-${b}` });
  }
  else if (what === "until") state.until = value;
  else if (what === "note") onSlot("Note for the teacher", state.open.key, (plan, s) => { s.note = value.trim(); });
  else if (what === "work") {
    const cardId = t.dataset.work, date = ctx.date;
    if (value.trim() !== (Sub().classWorkFor(ctx.school, date, cardId) || "")) ctx.edit("Work for the class", school => { Sub().setClassWork(school, { date, cardId, text: value }); });
  }
  else if (what === "acting") ctx.change(value ? "Assign acting class teacher" : "Clear acting class teacher", plan => {
    plan.actingCT = { ...plan.actingCT };
    if (value) plan.actingCT[t.dataset.id] = value; else delete plan.actingCT[t.dataset.id];
  });
  else if (what === "duty" && value) ctx.change("Set duty pool", plan => { plan.dutyPool = [...new Set([...(plan.dutyPool || []), value])]; });
  else if (what === "trip") state.trip = value;
  else if (what === "tripwhy") state.tripwhy = value;
  else if (what === "other" && value) show({ type: "slot", key: value });
}

function onSubmit(e) {
  e.preventDefault();
  const kind = e.target.dataset.form;
  if (added.submit[kind]) {
    for (const x of e.target.querySelectorAll("[data-f]")) state.form[x.dataset.f] = x.value;
    return added.submit[kind]();
  }
  if (kind === "pick") {
    const ids = [...state.ticked], type = state.pickwhy;
    state.picker = false; state.ticked.clear();
    markAway([{ ids, like: { type } }]);
    paint(); focusKey("picker");
  }
  if (kind === "cancel") {
    const key = state.open.key, why = e.target.querySelector("input").value;
    state.ask = "";
    onSlot("Cancel lesson", key, plan => { Sub().setCancelled(plan, key, true, why); });
    ctx.toast("Lesson cancelled.", { undo: true });
    focusKey("ptitle");
  }
  if (kind === "until") {
    const id = state.open.id, end = e.target.querySelector("input").value;
    const row = (ctx.school.absences || []).find(a => a.date === ctx.date && a.teacherId === id);
    const days = Sub().generateCoverRange(ctx.school, { start: ctx.date, end, teacherIds: [id], type: row?.type, periods: row?.periods });
    ctx.toast(days?.length ? `${plural(days.length, "school day")} planned for ${d.name(id)}.` : "Choose a later date, within a year.", { undo: !!days?.length, tone: days?.length ? "" : "bad" });
  }
  if (kind === "trip") {
    const id = state.trip, why = state.tripwhy;
    if (!id) return;
    state.trip = ""; state.tripwhy = "";
    classOut(id, why);
  }
}

function onInput(e) {
  const what = e.target.dataset.in;
  if (what === "who") { index = 0; showList(); }
  if (what === "f" && e.target.tagName === "INPUT") state.form[e.target.dataset.f] = e.target.value;
  if (what === "why") state.why = e.target.value;
  if (what === "tripwhy") state.tripwhy = e.target.value;
  if (what === "q") {
    state.q = e.target.value;
    const slot = side.slotOf(d, state.open.key), host = root.querySelector("#dy-people");
    host.innerHTML = side.people(d, state, slot, match);
    el("panel")._html = panelHtml();
  }
}

function onKey(e) {
  if (e.key === "Enter" && e.target.matches?.(".dy-pick")) { e.preventDefault(); openCalendar(e.target); return; }
  if (e.target.dataset?.in === "who") {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && found.length) {
      e.preventDefault();
      index = (index + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length;
      showList();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (found[index]) add(found[index].id);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      e.target.value = ""; closeList();
    }
    return;
  }
  if (e.target.dataset?.in === "q" && e.key === "Enter") {
    e.preventDefault();
    root.querySelector("#dy-people .dy-cand")?.click();
  }
  // Arrow keys walk the board.
  const block = e.target.closest?.(".dy-table .dy-block");
  if (block && /^Arrow/.test(e.key)) {
    const cell = block.closest("td"), row = cell.parentElement, rows = [...row.parentElement.children];
    let next = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const all = [...row.querySelectorAll(".dy-block")];
      next = all[all.indexOf(block) + (e.key === "ArrowRight" ? 1 : -1)];
    } else {
      for (let i = rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1); rows[i] && !next; i += e.key === "ArrowDown" ? 1 : -1) next = rows[i].children[cell.cellIndex]?.querySelector(".dy-block");
    }
    if (next) { e.preventDefault(); next.focus(); }
  }
}
function onEscape(e) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if (state.open) { e.preventDefault(); close(); }
  else if (state.picker) { e.preventDefault(); ACTS.picker(); }
}
const onSize = () => { if (root?.isConnected) paint(); };

function build() {
  root = document.createElement("div");
  root.className = "dy";
  root.innerHTML = `<div class="dy-main">
      <div data-region="sample"></div>
      <div class="dy-head" data-region="head"></div>
      <div data-region="off"></div>
      <div class="dy-bar">${combo()}<div class="dy-tools" data-region="tools"></div></div>
      <div data-region="picker"></div>
      <div class="dy-status" data-region="sum"></div>
      <div class="dy-board" data-region="board"></div>
      <div class="dy-free" data-region="free"></div>
      <div data-region="extras"></div>
    </div>
    <div class="dy-panel" data-region="panel" role="dialog" aria-labelledby="dy-panel-title" hidden></div>`;
  root.addEventListener("click", e => {
    if (e.target.matches(".dy-pick")) return openCalendar(e.target);
    const option = e.target.closest('#dy-list [role="option"][data-id]');
    if (option) return add(option.dataset.id);
    const button = e.target.closest("[data-act]");
    if (button) ACTS[button.dataset.act]?.(button.dataset.act === "slot" ? button.dataset.slot : button.dataset.id, button);
  });
  root.addEventListener("change", onChange);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("input", onInput);
  root.addEventListener("keydown", onKey);
  root.addEventListener("mousedown", e => { if (e.target.closest("#dy-list")) e.preventDefault(); });
  root.addEventListener("focusout", e => { if (e.target.dataset?.in === "who") closeList(); });
  stopDrag = dragging(root, {
    label: what => {
      const [kind, id] = [what.slice(0, 1), what.slice(2)];
      return kind === "t" ? d.name(id) : d.name(d.slots.find(s => s.slotKey === id)?.substituteTeacherId);
    },
    drop: (what, key) => what.startsWith("t:") ? assign(key, what.slice(2)) : swapNames(what.slice(2), key),
  });
}

export const dayView = {
  render(host, context) {
    ctx = context;
    const first = !root || root.parentElement !== host;
    if (!root) build();
    if (first) {
      host.replaceChildren(root);
      document.addEventListener("keydown", onEscape);
      // A reload keeps the sheet's history step but not the sheet.
      if (history.state?.dySheet && !dropping) history.replaceState(null, "");
      phone.addEventListener("change", onSize);
      state.open = null; state.picker = false;
    }
    paint();
    // Nobody away yet: on a computer the name box is ready to type in.
    if (first && d && !d.away.length && matchMedia("(pointer: fine)").matches) setTimeout(() => root.querySelector("#dy-who")?.focus({ preventScroll: true }));
  },
  leave() {
    state.open = null;
    sheet(false);
    document.removeEventListener("keydown", onEscape);
    phone.removeEventListener("change", onSize);
    stopDrag?.();
  },
};
