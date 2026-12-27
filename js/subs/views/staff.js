/* Staff and rules: who may be asked and how much, lessons to protect, how the
 * best teacher is found, holidays, the timetable in use, and a copy to keep. */
import { esc, plural, icon, longDate, teacherName, className, subject, todayYmd, nextSchoolDay, dateToDay, DAYS, teachingPeriods } from "../core/kit.js";
import { weekdaysTaught } from "../day/add.js";
import { listDayRuns, recordDayRun, removeDayRun } from "../../ui/substitution/date_rules.js";
import { compareTimetables, addTimetable } from "../core/timetable_update.js";
import { tidyName } from "../../ui/editor/card_labels.js";

const PARTS = [["people", "Who can be asked"], ["times", "Times and duty"], ["keep", "Lessons to protect"], ["points", "How people are chosen"], ["holidays", "Holidays"], ["timetable", "Timetable"], ["copy", "Schools and copies"]];
const byName = new Intl.Collator("en", { numeric: true }).compare;
const ONE = { teachers: "teacher", classes: "class", subjects: "subject" };
let ctx = null, root = null, part = "people", find = "", incoming = null, problem = "";
const picked = { cant: "", duty: "" };
const Sub = () => window.Substitution;

const rules = () => ctx.school.coverRules || {};
const setRules = (label, change) => ctx.edit(label, s => { s.coverRules = { ...s.coverRules, ...change({ ...s.coverRules }) }; });
const names = list => [...(list || [])].map(x => ({ id: x.id, name: tidyName(x.name || x.abbr || "Unnamed") })).sort((a, b) => byName(a.name, b.name));
const options = (list, any, now = "") => `<option value="">${any}</option>${list.map(x => `<option value="${esc(x.id)}"${x.id === now ? " selected" : ""}>${esc(x.name)}</option>`).join("")}`;

/** Periods each teacher gives in a week. */
function loads(school) {
  const out = new Map();
  for (const row of window.SmartPlanner.timetableRows(school)) for (const id of row.teacherIds) {
    if (!out.has(id)) out.set(id, new Set());
    out.get(id).add(`${row.card.day}|${row.card.period}`);
  }
  return id => out.get(id)?.size || 0;
}

/* ── People ── */
function people() {
  const T = rules().teachers || {}, load = loads(ctx.school), all = names(ctx.school.teachers), idle = all.filter(t => !load(t.id) && !T[t.id]?.never);
  const count = (id, key, label, name) => `<input class="sb-input" type="number" inputmode="numeric" min="0" max="60" data-in="limit" data-key="${key}" data-id="${esc(id)}" value="${T[id]?.[key] ?? ""}" placeholder="No limit" aria-label="${esc(name)}: most ${label}">`;
  return `<div class="st-top"><div><h2>Who can be asked</h2><p class="sb-mute">Switch off anyone who should never get a substitution. Limits hold when Chronexa chooses; you can still go over one by hand.</p></div>
      <label class="st-find">${icon("search", 20)}<span class="sb-sr">Find a teacher</span><input class="sb-input" type="search" data-in="find" value="${esc(find)}" placeholder="Find a teacher"></label></div>
    ${idle.length ? `<p class="st-hint"><span><b>${plural(idle.length, "teacher")}</b> ${idle.length === 1 ? "has" : "have"} no lessons in this timetable, so they always look free.</span><button type="button" class="sb-btn" data-do="idle">Do not ask them</button></p>` : ""}
    <form class="st-all" data-form="everyone"><b>Everyone at once</b><label>Most in a day <input class="sb-input" type="number" min="1" max="12" name="maxDay" placeholder="2"></label><label>Most in a week <input class="sb-input" type="number" min="1" max="60" name="maxWeek" placeholder="6"></label><button class="sb-btn">Set for all</button></form>
    <table class="st-people"><thead><tr><th scope="col">Teacher</th><th scope="col">Lessons a week</th><th scope="col">Can be asked</th><th scope="col">Most in a day</th><th scope="col">Most in a week</th><th scope="col">WhatsApp number</th></tr></thead><tbody>
    ${all.map(t => `<tr data-name="${esc(t.name.toLowerCase())}"${T[t.id]?.never ? ' class="is-never"' : ""}><th scope="row">${esc(t.name)}</th><td data-label="Lessons a week">${load(t.id)}</td>
      <td data-label="Can be asked"><button type="button" class="st-switch" role="switch" aria-checked="${!T[t.id]?.never}" data-do="ask" data-id="${esc(t.id)}" aria-label="${esc(t.name)} can be asked"><i></i></button></td>
      <td data-label="Most in a day">${count(t.id, "maxDay", "in a day", t.name)}</td><td data-label="Most in a week">${count(t.id, "maxWeek", "in a week", t.name)}</td>
      <td data-label="WhatsApp number"><input class="sb-input" type="tel" data-in="phone" data-id="${esc(t.id)}" value="${esc(ctx.ws.staff?.[t.id]?.phone || "")}" placeholder="Not set" aria-label="${esc(t.name)}: WhatsApp number" autocomplete="off"></td></tr>`).join("")}</tbody></table>
    <p class="st-none sb-mute" hidden>No teacher has that name.</p>
    <details class="st-paste"><summary>Paste names and numbers from Excel</summary><form data-form="phones"><label class="sb-mute" for="st-phones">Two columns: name, then number. Names must match the timetable.</label><textarea id="st-phones" class="sb-input" name="text" rows="5" placeholder="Ms. Asha&#9;98765 43210"></textarea><button class="sb-btn is-dark">Add numbers</button></form></details>
    <p class="sb-mute">Numbers stay in this browser and in the copies you download. They only open WhatsApp from the notice.</p>`;
}

/* ── Times and duty ── */
/** One week as buttons: periods down, weekdays across. */
function grid(kind, label, state) {
  const S = ctx.school, days = weekdaysTaught(S);
  return `<table class="st-week" aria-label="${esc(label)}"><thead><tr><th scope="col"><span class="sb-sr">Period</span></th>${days.map(d => `<th scope="col">${DAYS[d].slice(0, 3)}</th>`).join("")}</tr></thead><tbody>${teachingPeriods(S).map(p => `<tr><th scope="row">${p}</th>${days.map(d => {
    const cell = state(d, p);
    return `<td><button type="button" data-do="cell" data-kind="${kind}" data-id="${kind}-${d}-${p}" data-day="${d}" data-period="${p}" aria-pressed="${cell.on}" aria-label="${esc(`${kind === "duty" ? "Duty, " : ""}${DAYS[d]} period ${p}${cell.say ? `, ${cell.say}` : ""}`)}">${esc(cell.text)}</button></td>`;
  }).join("")}</tr>`).join("")}</tbody></table>`;
}
const whenText = list => weekdaysTaught(ctx.school).flatMap(d => { const ps = list.filter(x => x.day === d).map(x => x.period); return ps.length ? [`${DAYS[d].slice(0, 3)} ${ps.join(", ")}`] : []; }).join("; ");
const chooser = (kind, label) => `<label class="st-who">${label}<select class="sb-input" aria-label="${label}" data-in="who-${kind}" data-id="${kind}">${options(names(ctx.school.teachers), "Choose a teacher", picked[kind])}</select></label>`;

function times() {
  const S = ctx.school, cant = Sub().listCannotAsk(S), duty = Sub().listStandingDuty(S);
  const by = new Map();
  for (const x of cant) by.set(x.teacherId, [...by.get(x.teacherId) || [], x]);
  const who = picked.cant, mine = new Set((by.get(who) || []).map(x => `${x.day}-${x.period}`));
  const dutyOf = picked.duty, at = (d, p) => duty.find(x => x.day === d && x.period === p)?.teacherIds || [];
  return `<h2>Times a teacher cannot be asked</h2><p class="sb-mute">For a meeting, a part-time day or a duty elsewhere. Chronexa will not choose them then; you still can by hand.</p>
    ${chooser("cant", "Teacher")}
    ${who ? `<p>Press the periods when ${esc(teacherName(S, who))} cannot be asked.</p>${grid("cant", `When ${teacherName(S, who)} cannot be asked`, (d, p) => ({ on: mine.has(`${d}-${p}`), text: mine.has(`${d}-${p}`) ? "No" : "", say: mine.has(`${d}-${p}`) ? "cannot be asked" : "" }))}` : ""}
    ${by.size ? `<ul class="st-list">${[...by].map(([id, list]) => `<li><div><b>${esc(teacherName(S, id))}</b><small>${esc(whenText(list))}</small></div><button type="button" class="sb-btn" data-do="times-of" data-id="${esc(id)}" aria-label="Change ${esc(teacherName(S, id))}">Change</button></li>`).join("")}</ul>` : ""}
    <h2 class="st-next">Standing duty</h2><p class="sb-mute">Teachers who are on duty at the same time every week. They are asked first.</p>
    ${chooser("duty", "Teacher on duty")}
    ${dutyOf ? `<p>Press the periods when ${esc(teacherName(S, dutyOf))} is on duty. The number is everyone on duty then.</p>${grid("duty", `When ${teacherName(S, dutyOf)} is on duty`, (d, p) => { const ids = at(d, p); return { on: ids.includes(dutyOf), text: ids.length ? String(ids.length) : "", say: ids.length ? `on duty: ${ids.map(i => teacherName(S, i)).join(", ")}` : "" }; })}` : ""}
    ${duty.length ? `<ul class="st-list">${weekdaysTaught(S).filter(d => duty.some(x => x.day === d)).map(d => `<li><div><b>${DAYS[d]}</b><small>${duty.filter(x => x.day === d).map(x => `Period ${x.period}: ${esc(x.teacherIds.map(i => teacherName(S, i)).join(", "))}`).join("<br>")}</small></div></li>`).join("")}</ul>` : ""}`;
}
function toggleCell(b) {
  const kind = b.dataset.kind, teacherId = picked[kind], day = Number(b.dataset.day), period = Number(b.dataset.period), on = b.getAttribute("aria-pressed") === "true";
  if (kind === "cant") ctx.edit("Change when a teacher can be asked", s => { (on ? Sub().removeCannotAsk : Sub().recordCannotAsk)(s, { teacherId, day, period }); });
  else ctx.edit("Change standing duty", s => {
    const now = Sub().listStandingDuty(s).find(x => x.day === day && x.period === period)?.teacherIds || [];
    Sub().recordStandingDuty(s, { day, period, teacherIds: on ? now.filter(i => i !== teacherId) : [...now, teacherId] });
  });
}

/* ── Lessons to protect ── */
function keep() {
  const s = ctx.school, list = rules().keep || [], say = k => [k.classId && className(s, k.classId), k.subjectId && tidyName(subject(s, k.subjectId)?.name || ""), k.teacherId && `with ${teacherName(s, k.teacherId)}`].filter(Boolean).join(", ") || "Every lesson";
  return `<h2>Lessons to protect</h2><p class="sb-mute">Some lessons should move to another period and not go to whoever is free, such as Class X Maths before the boards. Chronexa leaves these for you to move.</p>
    ${list.length ? `<ul class="st-list">${list.map((k, i) => `<li><div><b>${esc(say(k))}</b>${k.why ? `<small>${esc(k.why)}</small>` : ""}</div><button type="button" class="sb-btn" data-do="unkeep" data-id="${i}" aria-label="Remove ${esc(say(k))}">Remove</button></li>`).join("")}</ul>` : ""}
    <form class="st-form" data-form="keep"><label>Class<select class="sb-input" name="classId">${options(names(s.classes), "Any class")}</select></label><label>Subject<select class="sb-input" name="subjectId">${options(names(s.subjects), "Any subject")}</select></label>
      <label>Teacher<select class="sb-input" name="teacherId">${options(names(s.teachers), "Any teacher")}</select></label><label>Why<input class="sb-input" name="why" maxlength="120" placeholder="Board class"></label><button class="sb-btn is-dark">Protect these lessons</button></form>`;
}

/* ── Points ── */
function points() {
  const P = window.SmartPlanner, now = P.policyFor(ctx.school), group = (kind, title, why) => `<fieldset><legend>${title}</legend><p class="sb-mute">${why}</p>${P.WEIGHT_FIELDS.filter(f => f[2] === kind).map(([key, label]) => `<label class="st-point"><span>${label.replace(" (equable)", "")}</span><input class="sb-input" type="number" min="0" step="1" required name="${key}" value="${now[key]}">${now[key] !== P.POLICY[key] ? `<small>normally ${P.POLICY[key]}</small>` : ""}</label>`).join("")}</fieldset>`;
  return `<h2>How people are chosen</h2><p class="sb-mute">Only teachers who are free that period are considered. Each one collects points, and the highest is chosen. The normal points suit most schools.</p>
    <form class="st-points" data-form="points">${group("bonus", "Points added", "Good reasons to choose someone.")}${group("penalty", "Points taken off", "So that the same people are not asked again and again.")}${group("limit", "Turning points", "When the points above begin to count.")}
      <div class="st-row"><button class="sb-btn is-dark">Save</button><button type="button" class="sb-btn" data-do="normal">Back to normal points</button></div></form>`;
}

/* ── Holidays ── */
function holidays() {
  const list = (ctx.school.holidays || []).map((h, i) => ({ ...h, i })).filter(h => h.startDate).sort((a, b) => a.startDate < b.startDate ? -1 : 1);
  return `<h2>Holidays</h2><p class="sb-mute">These days need no substitutions and are left out of the register.</p>
    ${list.length ? `<ul class="st-list">${list.map(h => `<li><div><b>${esc(h.name || "Holiday")}</b><small>${longDate(h.startDate)}${h.endDate && h.endDate !== h.startDate ? ` to ${longDate(h.endDate)}` : ""}</small></div><button type="button" class="sb-btn" data-do="unholiday" data-id="${h.i}" aria-label="Remove ${esc(h.name || "holiday")}">Remove</button></li>`).join("")}</ul>` : ""}
    <form class="st-form" data-form="holiday"><label>First day<input class="sb-input" type="date" name="startDate" required></label><label>Last day<input class="sb-input" type="date" name="endDate"></label><label>Name<input class="sb-input" name="name" maxlength="60" placeholder="Holi"></label><button class="sb-btn is-dark">Add holiday</button></form>
    ${dayRuns()}`;
}
function dayRuns() {
  const runs = listDayRuns(ctx.school);
  return `<h2 class="st-next">Days that follow another weekday</h2><p class="sb-mute">When a Saturday works as Monday, say. That date then uses Monday's lessons.</p>
    ${runs.length ? `<ul class="st-list">${runs.map(r => `<li><div><b>${longDate(r.date)}</b><small>Follows ${DAYS[r.day]}</small></div><button type="button" class="sb-btn" data-do="unrun" data-id="${r.date}" aria-label="Remove ${longDate(r.date)}">Remove</button></li>`).join("")}</ul>` : ""}
    <form class="st-form" data-form="run"><label>Date<input class="sb-input" type="date" name="date" required></label><label>Follows<select class="sb-input" name="day">${weekdaysTaught(ctx.school).map(d => `<option value="${d}">${DAYS[d]}</option>`).join("")}</select></label><button class="sb-btn is-dark">Add this day</button></form>`;
}

/* ── The timetable in use ── */
function timetable() {
  const list = ctx.ws.timetables, now = ctx.store.timetableOn(ctx.ws, todayYmd()) || list[0], s = now.school;
  const rows = [...list].reverse().map(t => `<li${t === now ? ' class="is-now"' : ""}><div><b>${t.from <= "2000-01-01" ? "First timetable" : `From ${longDate(t.from)}`}</b><small>${esc(t.fileName || "Brought from Chronexa")}, ${plural(t.school.teachers.length, "teacher")}, ${plural(t.school.classes.length, "class", "classes")}</small></div><span class="st-used">${t === now ? '<span class="st-tag">In use today</span>' : ""}${t === list[0] ? "" : `<label>Used until<input class="sb-input" type="date" data-in="until" data-id="${t.from}" min="${t.from}" value="${esc(t.until || "")}"></label>`}</span></li>`).join("");
  if (!incoming) return `<h2>Timetable</h2><p class="sb-mute">When the school timetable changes, bring the new file. Past days keep the old one, and everyone's record carries on.</p>
    <ul class="st-list">${rows}</ul>${list.length > 1 ? '<p class="sb-mute">After its last date, the timetable before it is used again. Leave it empty to keep it until the next change.</p>' : ""}<div class="st-row"><label class="sb-btn is-dark st-file">${icon("upload", 20)}Bring a changed timetable<input type="file" class="sb-sr" data-in="timetable" accept=".xml,.chronexa,.json"></label></div>${problem ? `<p class="st-bad" role="alert">${esc(problem)}</p>` : ""}`;
  const d = incoming.diff, change = (title, x) => x.added.length || x.removed.length ? `<div><h3>${title}</h3>${x.added.length ? `<p><b>New:</b> ${x.added.map(t => esc(t.name)).join(", ")}</p>` : ""}${x.removed.length ? `<p><b>No longer there:</b> ${x.removed.map(t => esc(t.name)).join(", ")}</p>` : ""}</div>` : "";
  const unsure = [["teachers", d.teachers], ["classes", d.classes], ["subjects", d.subjects]].flatMap(([kind, x]) => (x.maybeSame || []).map((p, i) => ({ kind, p, i })));
  return `<h2>What changes in ${esc(incoming.fileName)}</h2><p>${[...d.teachers.notes || [], ...d.classes.notes || [], ...d.subjects.notes || [], d.summary.at(-1)].map(esc).join(" ")}</p><div class="st-diff">${change("Teachers", d.teachers)}${change("Classes", d.classes)}${change("Subjects", d.subjects)}</div>
    <form class="st-update" data-form="update">${unsure.length ? `<fieldset><legend>Is this the same?</legend><p class="sb-mute">Tick it to carry the old record on. Leave it empty for a different person.</p>${unsure.map(({ kind, p, i }) => `<label class="st-same"><input type="checkbox" name="same" value="${kind}:${i}"><span><b>${esc(p.old.name)}</b> is now <b>${esc(p.new.name)}</b></span></label>`).join("")}</fieldset>` : ""}
      <label class="st-from">Use it from<input class="sb-input" type="date" name="from" required value="${nextSchoolDay(ctx.school, todayYmd()) || todayYmd()}"></label><label class="st-from">Used until (optional)<input class="sb-input" type="date" name="until"></label><div class="st-row"><button class="sb-btn is-main">Use this timetable</button><button type="button" class="sb-btn" data-do="forget">Not now</button></div>${problem ? `<p class="st-bad" role="alert">${esc(problem)}</p>` : ""}</form>`;
}

/* ── Schools and copies ── */
function copies() {
  return `<h2>Schools and copies</h2><p class="sb-mute">Everything is kept in this browser on this device. Download a copy now and then, and to move to another computer.</p>
    <form class="st-form is-short" data-form="name"><label>School name<input class="sb-input" name="name" required maxlength="90" value="${esc(ctx.ws.name)}"></label><button class="sb-btn">Rename</button></form>
    <div class="st-row"><button type="button" class="sb-btn is-dark" data-do="download">Download a copy</button><button type="button" class="sb-btn" data-do="other">Open another school or a copy</button></div>`;
}
const BODY = { people, times, keep, points, holidays, timetable, copy: copies };

function filter() {
  const q = find.trim().toLowerCase(); let n = 0;
  for (const tr of root.querySelectorAll(".st-people tbody tr")) { const hit = !q || tr.dataset.name.includes(q); tr.hidden = !hit; n += hit; }
  const none = root.querySelector(".st-none"); if (none) none.hidden = n > 0;
}
const setTeacher = (label, id, change) => setRules(label, r => {
  const teachers = { ...r.teachers }, next = { ...teachers[id], ...change };
  for (const k of Object.keys(next)) if (next[k] == null || next[k] === false) delete next[k];
  if (Object.keys(next).length) teachers[id] = next; else delete teachers[id];
  return { teachers };
});
async function savePhones(change) {
  ctx.ws.staff = { ...ctx.ws.staff };
  change(ctx.ws.staff);
  try { await ctx.store.saveWorkspace(ctx.ws); } catch (e) { ctx.toast(e.message, { tone: "bad" }); }
}
const digits = s => s.replace(/[^\d+]/g, "");
const plain = s => tidyName(s).toLowerCase().replace(/^(mr|mrs|ms|miss|dr|shri|smt)\.?\s+/, "").replace(/[.\s]+/g, " ").trim();

function wire(el) {
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-do]"), what = b?.dataset.do, id = b?.dataset.id;
    if (!what) return;
    if (what === "part") { incoming = null; problem = ""; ctx.go("staff", { part: id }); }
    else if (what === "ask") setTeacher("Change who can be asked", id, { never: b.getAttribute("aria-checked") === "true" });
    else if (what === "idle") { const load = loads(ctx.school), ids = ctx.school.teachers.filter(t => !load(t.id)).map(t => t.id); setRules("Do not ask teachers without lessons", r => ({ teachers: { ...r.teachers, ...Object.fromEntries(ids.map(i => [i, { ...r.teachers?.[i], never: true }])) } })); ctx.toast(`${plural(ids.length, "teacher")} will not be asked.`, { undo: true }); }
    else if (what === "unkeep") setRules("Stop protecting lessons", r => ({ keep: (r.keep || []).filter((_, i) => i !== Number(id)) }));
    else if (what === "cell") toggleCell(b);
    else if (what === "times-of") { picked.cant = id; ctx.render(); root.querySelector(".st-week button")?.focus(); }
    else if (what === "unrun") { ctx.edit("Back to its own weekday", s => { removeDayRun(s, { date: id }); }); ctx.toast("Removed.", { undo: true }); }
    else if (what === "unholiday") ctx.edit("Remove a holiday", s => { s.holidays = s.holidays.filter((_, i) => i !== Number(id)); });
    else if (what === "normal") { ctx.edit("Normal points", s => { delete s.substitutionWeights; }); ctx.toast("Normal points are back.", { undo: true }); }
    else if (what === "forget") { incoming = null; problem = ""; ctx.render(); }
    else if (what === "download") {
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(ctx.store.backup(ctx.ws)), download: `${ctx.ws.name.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "school"}-substitution-${todayYmd()}.json` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } else if (what === "other") ctx.close();
  });
  // A box saves as focus leaves it, and saving redraws the page. Wait until focus
  // (or the press that moved it) has arrived, so it is not thrown away.
  let pressed = false;
  el.addEventListener("pointerdown", () => {
    pressed = true;
    const up = () => { pressed = false; removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
    addEventListener("pointerup", up); addEventListener("pointercancel", up);
  });
  const settled = fn => pressed ? addEventListener("pointerup", () => setTimeout(fn), { once: true }) : setTimeout(fn);
  el.addEventListener("input", e => { if (e.target.dataset.in === "find") { find = e.target.value; filter(); } });
  el.addEventListener("change", async e => {
    const t = e.target, what = t.dataset.in;
    if (what === "who-cant" || what === "who-duty") { picked[what.slice(4)] = t.value; ctx.render(); }
    else if (what === "until") {
      const from = t.dataset.id, value = t.value;
      settled(async () => {
        try { ctx.store.setTimetableUntil(ctx.ws, from, value); await ctx.store.saveWorkspace(ctx.ws); ctx.setDate(ctx.date, "staff"); ctx.toast(value ? `Used until ${longDate(value)}.` : "No last date."); }
        catch (error) { ctx.toast(error.message, { tone: "bad" }); ctx.render(); }
      });
    } else if (what === "limit") {
      const n = t.value.trim() === "" ? null : Math.max(0, Math.round(Number(t.value)));
      const id = t.dataset.id, change = { [t.dataset.key]: Number.isFinite(n) ? n : null };
      settled(() => setTeacher("Change a limit", id, change));
    } else if (what === "phone") {
      const v = digits(t.value), id = t.dataset.id;
      t.value = v;
      settled(() => savePhones(staff => { staff[id] = { ...staff[id], phone: v }; }));
    }
    else if (what === "timetable" && t.files[0]) {
      const file = t.files[0]; problem = "";
      try { const school = await ctx.store.readTimetable(file); incoming = { school, fileName: file.name, diff: compareTimetables(ctx.ws.timetables.at(-1).school, school) }; }
      catch (error) { problem = error.message || "That file did not open."; }
      ctx.render();
    }
  });
  el.addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, data = Object.fromEntries(new FormData(f)), what = f.dataset.form;
    if (what === "everyone") {
      const put = Object.fromEntries(["maxDay", "maxWeek"].filter(k => data[k]).map(k => [k, Number(data[k])]));
      if (!Object.keys(put).length) return ctx.toast("Type a number first.");
      setRules("Set limits for everyone", r => ({ teachers: Object.fromEntries(ctx.school.teachers.map(t => [t.id, { ...r.teachers?.[t.id], ...put }])) }));
      ctx.toast("Set for everyone.", { undo: true });
    } else if (what === "keep") {
      const rule = Object.fromEntries(Object.entries(data).filter(([, v]) => v));
      if (!rule.classId && !rule.subjectId && !rule.teacherId) return ctx.toast("Choose a class, a subject or a teacher.", { tone: "bad" });
      setRules("Protect lessons", r => ({ keep: [...r.keep || [], rule] }));
    } else if (what === "holiday") {
      const endDate = data.endDate || data.startDate;
      if (endDate < data.startDate) return ctx.toast("The last day is before the first.", { tone: "bad" });
      ctx.edit("Add a holiday", s => { s.holidays = [...s.holidays || [], { startDate: data.startDate, endDate, name: data.name.trim() || "Holiday" }]; });
    } else if (what === "run") {
      try {
        if (Number(data.day) === dateToDay(data.date)) return ctx.toast(`That date is already a ${DAYS[Number(data.day)]}.`, { tone: "bad" });
        ctx.edit("Follow another weekday", s => { recordDayRun(s, { date: data.date, day: Number(data.day) }); });
        ctx.toast(`${longDate(data.date)} follows ${DAYS[Number(data.day)]}.`, { undo: true });
      } catch (error) { ctx.toast(error.message, { tone: "bad" }); }
    } else if (what === "points") {
      const D = window.SmartPlanner.POLICY, out = {};
      for (const [k, v] of Object.entries(data)) if (Number(v) !== D[k]) out[k] = Number(v);
      ctx.edit("Change the points", s => { if (Object.keys(out).length) s.substitutionWeights = out; else delete s.substitutionWeights; });
      ctx.toast("Saved. The next choice uses these points.", { undo: true });
    } else if (what === "phones") {
      const by = new Map(); for (const t of ctx.school.teachers) { const k = plain(t.name || ""); by.set(k, by.has(k) ? null : t.id); }
      const missed = []; let n = 0;
      await savePhones(staff => { for (const row of data.text.split("\n")) { const m = /^(.*?)[\t,;]\s*([+\d][\d\s-]{8,})\s*$/.exec(row.trim()); if (!row.trim()) continue; const id = m && by.get(plain(m[1])); if (id) { staff[id] = { ...staff[id], phone: digits(m[2]) }; n++; } else missed.push(row.split(/[\t,;]/)[0].trim()); } });
      ctx.render(); ctx.toast(`${plural(n, "number")} added.${missed.length ? ` Not matched: ${missed.slice(0, 4).join(", ")}${missed.length > 4 ? ` and ${missed.length - 4} more` : ""}.` : ""}`, missed.length ? { tone: "bad" } : {});
    } else if (what === "name") { ctx.ws.name = data.name.trim(); await ctx.store.saveWorkspace(ctx.ws).catch(err => ctx.toast(err.message, { tone: "bad" })); ctx.render(); ctx.toast("Renamed."); }
    else if (what === "update") {
      const same = [...f.querySelectorAll('[name="same"]:checked')].map(x => { const [kind, i] = x.value.split(":"), p = incoming.diff[kind].maybeSame[i]; return { kind: ONE[kind], oldId: p.old.id, newId: p.new.id }; });
      for (const kind of Object.keys(ONE)) for (const p of incoming.diff[kind].same) same.push({ kind: ONE[kind], ...p });
      if (data.until && data.until < data.from) { problem = "The last date is before the first."; return ctx.render(); }
      try {
        const done = addTimetable(ctx.ws, incoming.school, { from: data.from, fileName: incoming.fileName, same });
        if (data.until) ctx.store.setTimetableUntil(ctx.ws, data.from, data.until);
        await ctx.store.saveWorkspace(ctx.ws);
        const lost = done?.orphans?.length || 0;
        incoming = null; problem = "";
        await ctx.open(ctx.ws, { view: "staff", on: ctx.date });
        ctx.toast(lost ? `The new timetable starts ${longDate(data.from)}. ${plural(lost, "planned substitution")} from that day no longer ${lost === 1 ? "fits" : "fit"}: check those days.` : `The new timetable starts ${longDate(data.from)}.`, lost ? { tone: "bad" } : {});
      } catch (error) { problem = error.message; ctx.render(); }
    }
  });
}

export const staffView = {
  render(host, c, params = {}) {
    ctx = c;
    if (params.part && BODY[params.part]) part = params.part;
    if (ctx.incoming) { incoming = { ...ctx.incoming, diff: compareTimetables(ctx.ws.timetables.at(-1).school, ctx.incoming.school) }; ctx.incoming = null; part = "timetable"; }
    if (!root?.isConnected) { root = document.createElement("div"); root.className = "sb-page st"; host.append(root); wire(root); }
    const had = document.activeElement, d = root.contains(had) ? had.dataset : null, y = window.scrollY;
    const key = d && (d.do || d.in) ? `[data-${d.do ? "do" : "in"}="${d.do || d.in}"]${d.id ? `[data-id="${CSS.escape(d.id)}"]` : ""}${d.key ? `[data-key="${d.key}"]` : ""}` : "";
    root.innerHTML = `<h1 tabindex="-1">Staff and rules</h1><div class="st-body"><nav class="st-parts" aria-label="Staff and rules">${PARTS.map(([id, label]) => `<button type="button" data-do="part" data-id="${id}"${id === part ? ' aria-current="true"' : ""}>${label}</button>`).join("")}</nav><section class="st-main">${BODY[part]()}</section></div>`;
    if (part === "people") filter();
    const bar = root.querySelector(".st-parts"), now = bar.querySelector("[aria-current]");
    bar.scrollLeft = now.offsetLeft - (bar.clientWidth - now.offsetWidth) / 2;
    if (key) { root.querySelector(key)?.focus({ preventScroll: true }); window.scrollTo(0, y); }
  },
  leave() { incoming = null; problem = ""; find = ""; picked.cant = picked.duty = ""; },
};
