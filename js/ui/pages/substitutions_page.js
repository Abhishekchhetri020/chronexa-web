/* Substitutions: who is away, who takes each period, and the notice, together.
 * The rules for choosing live in js/ui/substitution/. */
import { nameOf, cellName, DAY_FULL } from "./model.js";
import { esc, plural, joined, btn, more, undo } from "./parts.js";
import "../substitution/main.js";
import "../substitution/candidate_ranker.js";
import { coverDates, dateToDay, describeAssignment, describePeriod, getPublication, publicationContent, publicationIsCurrent, teachingPeriods } from "../substitution/lifecycle_model.js";
import { periodClockInterval } from "../../solver/weekday_bells.js";
import { clockText } from "../../solver/resource_clock.js";
import { subjectFamily } from "../woven/palette.js";
import "../entities/dialog_shell.js";

const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const REASONS = ["Sick", "Leave", "Duty", "Training", "Other"];
const Sub = () => window.Substitution;
const addDays = (ymd, n) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const longDate = ymd => `${DAY_FULL[dateToDay(ymd)]}, ${Number(ymd.slice(8))} ${MONTH[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`;
const isSchoolDay = (S, ymd) => !!coverDates(S, ymd, ymd)?.length;
function nextSchoolDay(S, ymd, step = 1) {
  for (let i = 0; i < 40; i++, ymd = addDays(ymd, step)) if (isSchoolDay(S, ymd)) return ymd;
  return null;
}
const cap = t => t.replace(/^./, c => c.toUpperCase());
const teacherName = (m, id) => nameOf(m.map.teachers.get(id));
const optionList = (rows, now) => rows.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(now ?? "") ? " selected" : ""}>${esc(t)}</option>`).join("");

/** Today, or the next day with lessons. A day picked by hand stays. */
function startDate(S, view) {
  if (!view.date) view.date = nextSchoolDay(S, Sub().todayYmd()) || Sub().todayYmd();
  return view.date;
}
const isOpen = s => s.status === "PENDING" || s.status === "RESCHEDULE";

function weekPicker(m, view) {
  const start = addDays(view.date, -dateToDay(view.date));
  const days = Array.from({ length: m.nDays }, (_, i) => addDays(start, i));
  const away = d => (m.S.absences || []).filter(a => a.date === d).length;
  return `<div class="pg-dates"><button type="button" class="pg-x" data-go="date" data-id="${addDays(view.date, -7)}" aria-label="Week before">‹</button><div class="pg-week-days" role="group" aria-label="Day">${days.map((d, i) =>
    `<button type="button" data-go="date" data-id="${d}" aria-pressed="${d === view.date}"${isSchoolDay(m.S, d) ? "" : ' class="is-off"'}><span class="pg-sr">${esc(longDate(d))}${away(d) ? `, ${away(d)} away` : ""}</span><span aria-hidden="true">${m.days[i]}</span><b aria-hidden="true">${Number(d.slice(8))}</b>${away(d) ? "<i></i>" : ""}</button>`).join("")}</div><button type="button" class="pg-x" data-go="date" data-id="${addDays(view.date, 7)}" aria-label="Week after">›</button><label class="pg-sr" for="pg-date">Any date</label><input type="date" id="pg-date" data-in="date" value="${view.date}"></div>`;
}

const partOf = row => { const m = /^(\d+)\s*-\s*(\d+)$/.exec(row?.periods || ""); return m ? [Number(m[1]), Number(m[2])] : null; };
function people(m, view, plan, tools) {
  const rows = new Map((m.S.absences || []).filter(a => a.date === view.date).map(a => [a.teacherId, a]));
  const chips = plan.absent.map(id => {
    const part = partOf(rows.get(id));
    return `<span class="pg-away"><button type="button" data-go="away" data-id="${esc(id)}" aria-expanded="${view.away === id}" title="Part of the day, or the reason">${esc(teacherName(m, id))}${part ? ` <small>${part[0]} to ${part[1]}</small>` : ""}</button><button type="button" data-go="back" data-id="${esc(id)}" aria-label="${esc(teacherName(m, id))} is not away">×</button></span>`;
  }).join("");
  const free = (m.S.teachers || []).filter(t => !plan.absent.includes(t.id)).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const adder = `<label class="pg-find"><span class="pg-sr">Who is away</span><input data-in="add-away" list="pg-staff" placeholder="${plan.absent.length ? "Add another teacher" : "Type a teacher’s name"}" autocomplete="off"></label><datalist id="pg-staff">${free.map(t => `<option value="${esc(nameOf(t))}"></option>`).join("")}</datalist>`;
  const open = plan.slots.filter(isOpen).length;
  const line = !plan.slots.length ? (plan.absent.length ? "No lessons to cover on this day." : "") : open ? `<b class="pg-bad">${plural(open, "period")} still ${open === 1 ? "needs" : "need"} someone</b>` : `${plural(plan.slots.length, "period")} to cover, all have someone`;
  const row = rows.get(view.away), part = partOf(row), periods = Array.from({ length: m.nPeriods }, (_, i) => [i + 1, i + 1]);
  const detail = row ? `<div class="pg-bar pg-away-more"><b>${esc(teacherName(m, view.away))}</b><label>Reason <select data-in="away-type">${optionList([...new Set([...REASONS, row.type || "Sick"])].map(r => [r, r]), row.type || "Sick")}</select></label>
    <label>Away from period <select data-in="away-from">${optionList(periods, part?.[0] || 1)}</select></label><label>to <select data-in="away-to">${optionList(periods, part?.[1] || m.nPeriods)}</select></label>${btn("Done", "away", { id: view.away })}</div>` : "";
  return `<div class="pg-aways">${chips}${adder}<p class="pg-mute" role="status">${line}</p>${tools}</div>${view.miss ? `<p class="pg-bad" role="alert">${esc(view.miss)}</p>` : ""}${detail}`;
}

function slotRow(m, view, plan, slot, ranked) {
  const S = m.S, lesson = m.lessons.get(slot.lessonId), subject = m.map.subjects.get(slot.subjectId);
  const load = id => m.week("teachers", id)[plan.day]?.filter(s => s.length).length || 0;
  const clock = periodClockInterval(S, slot.classId, slot.day, slot.period);
  const filled = window.SmartPlanner.isFilled(slot), chosen = ranked.find(c => c.teacherId === slot.substituteTeacherId);
  const short = cellName(S, subject), said = t => slot.subject ? t.replace(slot.subject, short) : t;
  const why = c => {
    const n = load(c.teacherId), reason = said((c.why || []).find(w => w !== "adjacent lesson") || "");
    return cap(`${reason ? `${reason}, ` : ""}${n ? `${n} other ${n === 1 ? "period" : "periods"} that day` : "no lessons that day"}`);
  };
  const others = ranked.filter(c => c.teacherId !== slot.substituteTeacherId);
  const group = (label, list) => list.length ? `<optgroup label="${label}">${list.map(c => `<option value="${esc(c.teacherId)}">${esc(`${c.teacher}: ${why(c)}${c.score < 0 && c.warnings?.length ? ` (${c.warnings[0].replace(/ \(-?\d+\)$/, "")})` : ""}`)}</option>`).join("")}</optgroup>` : "";
  const picker = slot.status === "CANCELLED" ? btn("Bring the lesson back", "uncancel", { id: slot.slotKey }) : slot.status === "SHIFTED" ? "" : others.length
    ? `<select class="pg-pick" data-in="sub" data-key="${esc(slot.slotKey)}" aria-label="${esc(`Who takes ${slot.classSection} in period ${slot.period}`)}"><option value="">${filled ? `${plural(others.length, "other")} free` : `Choose from ${others.length} free`}</option>${group("Best", others.filter(c => c.score >= 30))}${group("Also free", others.filter(c => c.score >= 0 && c.score < 30))}${group("Free, but already doing a lot", others.filter(c => c.score < 0))}</select>` : `<span class="pg-mute">${filled ? "No one else is free" : "No one is free"}</span>`;
  const what = slot.status === "CANCELLED" ? `<b>Cancelled</b><span>${esc(slot.cancellationReason)}</span>`
    : slot.status === "SHIFTED" ? `<b>${esc(slot.absentTeacher)}</b><span>Moved from period ${slot.movedFrom}</span>`
    : filled ? `<b>${esc(slot.substituteTeacher || teacherName(m, slot.substituteTeacherId))}</b><span>${esc([slot.status === "SUPERVISED" ? "Only watches the class" : "", slot.mergedWithKey ? "takes two classes together" : "", slot.movedFrom != null ? `moved from period ${slot.movedFrom}` : "", chosen ? why(chosen) : cap(said(slot.smartReason || "").split(" · ")[0])].filter(Boolean).map((t, i) => i ? t : cap(t)).join(". "))}</span>`
    : `<b class="pg-bad">No one yet</b><span>${others.length ? "Nobody here was a safe match. Choose someone, or change the lesson." : "Move the lesson, join it with another class, or cancel it."}</span>`;
  const act = (label, id) => `<button type="button" data-go="do" data-act="${id}" data-id="${esc(slot.slotKey)}">${label}</button>`;
  const tools = slot.status === "CANCELLED" ? "" : more([filled && act(slot.status === "SUPERVISED" ? "Teaches the lesson" : "Only watches the class", "watch"), act("Move to another period", "move"),
    slot.status !== "SHIFTED" && act(slot.mergedWithKey ? "Separate the two classes" : "Join with another class", slot.mergedWithKey ? "split" : "join"), act("Cancel the lesson", "cancel"), filled && act("Take this name off", "clear")]);
  const fam = subjectFamily(subject);
  const famStyle = fam.custom ? ` style="--c:${fam.c};--l:${fam.l};--dl:${fam.dl};--t:${fam.t}"` : "";
  return `<li class="pg-sub ${isOpen(slot) ? "is-open" : ""}"><span class="pg-sub-p"><b>${slot.period}</b><small>${clock ? clockText(clock[0]) : ""}</small></span>
  <span class="pg-cell is-left" data-fam="${fam.key}"${famStyle}><b>${esc(slot.classSection || "No class")}</b><span>${esc(cellName(S, subject))}</span></span>
  <span class="pg-sub-who">${what}</span>${picker}${tools}${view.doing?.id === slot.slotKey ? doing(m, view, plan, slot) : ""}</li>`;
}

/** The one question a change needs, under the lesson it is about. */
function doing(m, view, plan, slot) {
  const { act } = view.doing, end = `${btn("Not now", "do", { act: "", id: slot.slotKey })}`;
  if (act === "move") {
    const members = plan.slots.filter(s => s.cardId === slot.cardId);
    const all = teachingPeriods(m.S).filter(p => p !== slot.period).map(p => [p, (members.length ? members : [slot]).map(x => Sub().shiftConflict(m.S, plan, x, p)).find(Boolean)]);
    const free = all.filter(x => !x[1]);
    return `<div class="pg-ask"><p>${free.length ? "Move it to period" : "Every other period is taken."}</p>${free.map(([p]) => btn(String(p), "move", { id: slot.slotKey, n: p })).join("")}${all.length > free.length ? `<details><summary class="pg-link">Why not the others?</summary><ul>${all.filter(x => x[1]).map(([p, why]) => `<li>${esc(why.replaceAll(/\bP(\d+)/g, "period $1"))}</li>`).join("")}</ul></details>` : ""}${end}</div>`;
  }
  if (act === "join") {
    const mates = plan.slots.filter(s => s !== slot && s.period === slot.period && !["CANCELLED", "SHIFTED"].includes(s.status));
    return `<div class="pg-ask"><p>${mates.length ? "One teacher takes both. Join it with" : `No other class needs cover in period ${slot.period}, so there is nothing to join it with.`}</p>${mates.map(s => btn(`${s.classSection}, ${s.subject}`, "join", { id: slot.slotKey, to: s.slotKey })).join("")}${end}</div>`;
  }
  return `<form class="pg-ask" data-form="cancel" data-id="${esc(slot.slotKey)}"><label>Why is it cancelled? <input data-in="why" required maxlength="300" placeholder="School assembly"></label><button type="submit" class="pg-btn is-main">Cancel the lesson</button>${btn("Keep it", "do", { act: "", id: slot.slotKey })}</form>`;
}

/** The notice as text for the page, the printer and the file for staff. */
function noticeBody(m, plan, note = "") {
  const rows = plan.assignments, by = new Map();
  for (const r of rows) { const k = r.originalTeacher || "Lesson changes"; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const acting = Object.entries(plan.actingCT || {}).map(([c, t]) => `${nameOf(m.map.classes.get(c))}: ${teacherName(m, t)}`);
  return `<p>${esc(m.S.schoolName || m.S.name || "School")}</p><h1>Substitutions</h1><p>${longDate(plan.date)}</p>
  ${[...by].map(([who, list]) => `<h2>In place of ${esc(who)}</h2><table><tbody>${list.map(r => `<tr><th scope="row">${esc(describePeriod(r).replaceAll("P", "").replace("→", "to"))}</th><td><b>${esc(r.classSection)}</b> <small>${esc(cellName(m.S, m.map.subjects.get(r.subjectId)) || r.subject)}</small></td><td>${esc(describeAssignment(r))}</td><td class="sign"></td></tr>`).join("")}</tbody></table>`).join("")}
  ${acting.length ? `<h2>Class teacher for the day</h2><p>${acting.map(esc).join("<br>")}</p>` : ""}${note.trim() ? `<h2>Note</h2><p class="note">${esc(note)}</p>` : ""}`;
}
const NOTICE_CSS = `body{font:15px/1.4 "IBM Plex Sans",system-ui,sans-serif;color:#111;max-width:46rem;margin:auto;padding:1rem}p{margin:0}h1{font-size:26px;margin:4px 0;line-height:1.2}h2{font-size:15px;margin:20px 0 0;padding-bottom:7px;border-bottom:2px solid #111}table{width:100%;border-collapse:collapse}tr{break-inside:avoid}th,td{padding:7px 10px 7px 0;border-bottom:1px solid #111;text-align:left;vertical-align:top}th{width:5rem}small{color:#444}.sign{width:22%}.note{white-space:pre-wrap}@page{size:A4 portrait;margin:14mm}`;
const noticeDoc = (m, plan, note) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Substitutions ${plan.date}</title><style>${NOTICE_CSS}</style></head><body>${noticeBody(m, plan, note)}</body></html>`;
const noticeText = (m, plan, note) => [m.S.schoolName || "", `Substitutions, ${longDate(plan.date)}`, "",
  ...plan.assignments.map(r => `Period ${describePeriod(r).replaceAll("P", "").replace("→", "to")}, ${r.classSection} (${r.subject}): ${describeAssignment(r)}, in place of ${r.originalTeacher}`),
  ...Object.entries(plan.actingCT || {}).map(([c, t]) => `Class teacher of ${nameOf(m.map.classes.get(c))}: ${teacherName(m, t)}`), ...(note.trim() ? ["", note.trim()] : [])].join("\n").trim();

function share(m, view, plan) {
  const content = publicationContent(m.S, plan), published = getPublication(m.S, plan.date), current = publicationIsCurrent(published, content);
  const empty = !content.rows.length && !content.acting.length;
  const longer = view.longer ? `<form class="pg-ask" data-form="until"><label>Back on <input type="date" data-in="until" min="${addDays(plan.date, 1)}" required></label><button type="submit" class="pg-btn is-main">Plan every day</button></form>` : "";
  const replies = published ? `<h3>${current && published.confirmedAt ? "This day is final" : current ? "Shared" : "Changed since you marked it final"}</h3>${published.teachers.length ? `<ul class="pg-list">${published.teachers.map(t => `<li><span>${esc(t.name)}</span><select data-in="reply" data-id="${esc(t.id)}" aria-label="${esc(`Reply from ${t.name}`)}"${current ? "" : " disabled"}>${optionList([["pending", "No reply yet"], ["confirmed", "Can cover"], ["declined", "Cannot"]], published.responses[t.id] || "pending")}</select></li>`).join("")}</ul><p class="pg-mute pg-small">You note the replies here. Chronexa does not send messages.</p>` : ""}` : "";
  return `<div class="pg-paper">${empty ? `<p>${esc(m.S.schoolName || m.S.name || "School")}</p><h1>Substitutions</h1><p>${longDate(plan.date)}</p><p class="pg-mute">The notice writes itself here when you add who is away.</p>` : noticeBody(m, plan, view.note)}</div>
  ${empty ? "" : `<p class="pg-mute pg-small">This is the notice as it prints. It changes as you choose.</p><label class="pg-note">Note for staff<textarea data-in="note" rows="2" placeholder="Added at the end of the notice">${esc(view.note || "")}</textarea></label>
  <div class="pg-row">${btn("Print notice", "print-notice", {}, "is-main")}${btn("Copy as text", "copy-notice")}${btn("Save for staff", "save-notice")}</div>
  <div class="pg-row">${current && published?.confirmedAt ? "" : btn(published ? "Mark final again" : "Mark this day final", "final")}</div>${replies}`}
  ${plan.absent.length ? `<p class="pg-mute">Away for longer? <button type="button" class="pg-link" data-go="longer" aria-expanded="${!!view.longer}">Set a return date</button></p>${longer}` : ""}`;
}

function extras(m, view, plan) {
  const S = m.S, P = window.SmartPlanner, classOf = Object.entries(P.classTeacherMap(S)).filter(([, t]) => plan.absent.includes(t));
  const acting = classOf.length ? `<section><h3>Class teacher for the day</h3><p class="pg-mute">For attendance and dispersal.</p>${classOf.map(([c, t]) => `<div class="pg-line"><span><b>${esc(nameOf(m.map.classes.get(c)))}</b> instead of ${esc(teacherName(m, t))}</span><select data-in="acting" data-id="${esc(c)}" aria-label="${esc(`Class teacher of ${nameOf(m.map.classes.get(c))} for the day`)}">${optionList([["", "No one yet"], ...P.eligibleActingCTs(S, plan, c).map(x => [x.teacherId, `${x.teacher}: ${x.why[0]}`])], plan.actingCT?.[c])}</select></div>`).join("")}</section>` : "";
  const duty = view.duty || plan.dutyPool?.length ? `<section><h3>On duty this day</h3><p class="pg-mute">These teachers are asked first.</p><div class="pg-aways">${(plan.dutyPool || []).map(id => `<span class="pg-away is-light"><span>${esc(teacherName(m, id))}</span><button type="button" data-go="off-duty" data-id="${esc(id)}" aria-label="${esc(teacherName(m, id))} is not on duty">×</button></span>`).join("")}<label class="pg-find"><span class="pg-sr">Who is on duty</span><input data-in="add-duty" list="pg-staff" placeholder="Add a teacher on duty" autocomplete="off"></label></div></section>` : "";
  const other = view.other ? (() => {
    const options = Sub().lessonOptions(S, plan);
    return `<section><h3>Change another lesson</h3><p class="pg-mute">For a day when a lesson moves or stops without anyone being away.</p>${options.length ? `<div class="pg-row"><select data-in="other" aria-label="Lesson">${optionList(options.map(o => [o.slotKey, `Period ${o.period}, ${o.classSection}, ${o.subject}, ${o.absentTeacher}`]), view.other)}</select>${btn("Move it", "other-do", { act: "move" })}${btn("Cancel it", "other-do", { act: "cancel" })}</div>` : "<p>No lessons on this day.</p>"}</section>`;
  })() : "";
  return acting + duty + other;
}

function coverEmptyState(m, plan, day) {
  const allTeachers = [...m.map.teachers.values()];
  const active = allTeachers.filter(t => m.load("teachers", t.id) > 0);
  const staff = active.length ? active : allTeachers;
  const anyClassId = [...m.map.classes.keys()][0];
  const periods = Array.from({ length: m.nPeriods }, (_, p) => {
    const free = staff.filter(t => m.closed(t, plan.day, p) !== 2 && !m.week("teachers", t.id)[plan.day]?.[p]?.length).length;
    const taught = [...m.map.classes.keys()].some(cid => m.week("classes", cid)[plan.day]?.[p]?.length);
    const clock = anyClassId ? periodClockInterval(m.S, anyClassId, plan.day, p + 1) : null;
    return { p: p + 1, free, taught, clock: clock ? clockText(clock[0]) : "" };
  });
  const maxFree = Math.max(1, ...periods.map(x => x.free));
  const taughtPeriods = periods.filter(x => x.taught);
  const pool = taughtPeriods.length ? taughtPeriods : periods;
  const minFree = Math.min(...pool.map(x => x.free));
  const tightList = minFree < maxFree ? pool.filter(x => x.free === minFree) : [];
  const tightSet = new Set(tightList.map(x => x.p));
  const tightText = tightList.length
    ? ` · Fewest free: ${tightList.length === 1 ? `period ${tightList[0].p}` : `periods ${tightList.map(x => x.p).join(", ")}`} (${minFree})`
    : "";
  const cols = periods.map(x => {
    const pct = Math.max(8, Math.round((x.free / maxFree) * 100));
    const isTight = tightSet.has(x.p);
    return `<div class="wv-cov-col${isTight ? " is-tight" : ""}" role="listitem" aria-label="${esc(`Period ${x.p}: ${x.free} teachers free`)}">
      <b class="wv-cov-n">${x.free}</b>
      <div class="wv-cov-track"><i style="height:${pct}%"></i></div>
      <span class="wv-cov-p">P${x.p}</span>
      ${x.clock ? `<small>${esc(x.clock)}</small>` : ""}
    </div>`;
  }).join("");
  return `<div class="wv-cover-empty">
    <div class="wv-cov-head">
      <div>
        <h2>Everyone is in on ${esc(day)}</h2>
        <p class="pg-mute">Add a teacher who is away above. Chronexa finds someone free for every period and writes the notice on the right.</p>
      </div>
      ${btn("Pick a teacher", "focus-away", {}, "is-main")}
    </div>
    <div class="wv-cov-chart-head">
      <b>Free teachers by period</b>
      <span>${plural(staff.length, "teacher")}${tightText}</span>
    </div>
    <div class="wv-cov-bars" role="list" style="--n:${periods.length}">${cols}</div>
    <p class="wv-cov-foot">Use the bar above to type a name, or pick another day in the week strip.</p>
  </div>`;
}

export function substitutionsPage(m, view) {
  const date = startDate(m.S, view), plan = view.plan = Sub().loadPlan(m.S, date);
  plan.assignments = window.APP.substitution.assignments;
  const day = DAY_FULL[dateToDay(date)], school = isSchoolDay(m.S, date);
  if (view.doing && !plan.slots.some(s => s.slotKey === view.doing.id)) {
    const extra = Sub().lessonOptions(m.S, plan).find(s => s.slotKey === view.doing.id);
    if (extra) view.extra = extra; else view.doing = view.extra = null;
  } else view.extra = null;
  const ranked = new Map(plan.assignments.map(a => [a.slotKey, a.candidates || []]));
  const tool = (label, go, data = "") => `<button type="button" data-go="${go}"${data}>${label}</button>`;
  const tools = more([tool("Same teachers as the last school day", "copy-last"), tool("Who is on duty", "duty"), tool("Change another lesson", "other"), plan.slots.some(s => window.SmartPlanner.isFilled(s)) && tool("Take every name off", "clear-all"),
    tool("Show this day in the timetable", "show-day"), tool("Free teachers list (Excel)", "free-list"), tool("How substitutes are chosen", "weights")]);
  const main = `<div class="pg-head"><h1 tabindex="-1">Who is away on ${day}?</h1>${weekPicker(m, view)}</div>
  <p class="pg-mute pg-row">The Substitution module adds a register, limits for each teacher, and slips to sign. ${btn("Open Substitution", "module")}</p>
  ${school ? `${people(m, view, plan, `<span class="pg-sub-tools">${plan.slots.some(s => s.status === "PENDING") ? btn("Choose for me", "fill", {}, "is-main") : ""}${undo()}${tools}</span>`)}
  ${plan.slots.length || view.extra ? `<ul class="pg-subs">${plan.slots.map(s => slotRow(m, view, plan, s, ranked.get(s.slotKey) || [])).join("")}${view.extra ? slotRow(m, view, plan, view.extra, []) : ""}</ul>` : plan.absent.length ? "" : coverEmptyState(m, plan, day)}
  <div class="pg-extras">${extras(m, view, plan)}</div>`
    : `<p class="pg-empty">${Sub().isDatedHoliday(m.S, date) ? `${longDate(date)} is a holiday.` : `There are no lessons on ${longDate(date)}.`} ${nextSchoolDay(m.S, date) ? btn(`Go to ${longDate(nextSchoolDay(m.S, date)).replace(/ \d{4}$/, "")}`, "date", { id: nextSchoolDay(m.S, date) }) : ""}</p>`}`;
  return { main, panel: school ? share(m, view, plan) : "" };
}

const S = () => window.APP.school;
const slotOf = (view, id) => view.plan.slots.find(s => s.slotKey === id) || (view.extra?.slotKey === id ? (view.plan.slots.push(view.extra), view.extra) : null);
const save = (view, label) => Sub().persistPlan(S(), view.plan, label);
function markAway(view, ctx, ids, like = {}) {
  for (const id of ids) Sub().recordAbsence(S(), { date: view.date, teacherId: id, type: like.type || "Sick", periods: like.periods || "all", reason: like.reason || "" });
  fill(view);
  view.miss = "";
  ctx.render();
}
/** Give every open lesson the best safe teacher. Names chosen by hand stay. */
function fill(view) {
  const plan = Sub().loadPlan(S(), view.date);
  if (!plan.slots.some(s => s.status === "PENDING")) return;
  Sub().applySmartFill(S(), plan, Sub().planSmartFill(S(), plan));
}
function setPart(view, id, change) {
  Sub().mutateCompat("Set absence details", sc => { Object.assign((sc.absences || []).find(a => a.date === view.date && a.teacherId === id) || {}, change); });
  fill(view);
}
const setDuty = (view, ids) => Sub().mutateCompat("Set duty pool", sc => {
  sc.dutyPool = (sc.dutyPool || []).filter(d => d && d.date !== view.date);
  if (ids.length) sc.dutyPool.push({ date: view.date, teacherIds: ids });
});
const findTeacher = text => { const q = text.trim().toLowerCase(); return q && (S().teachers || []).find(t => nameOf(t).toLowerCase() === q || t.abbr?.toLowerCase() === q); };
const later = (ctx, fn) => { fn(); ctx.render(); };

/** The sheet stays, out of sight, until the next one: some browsers still read it after they say they are done. */
function printDoc(html) {
  const frame = document.createElement("iframe");
  frame.className = "pg-print-frame"; frame.title = "Notice to print"; frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow.focus(); frame.contentWindow.print();
  };
  document.querySelector(".pg-print-frame")?.remove();
  document.body.append(frame);
}
function weights(ctx) {
  const P = window.SmartPlanner, D = P.POLICY, now = P.policyFor(S()), { el, openSheet, closeSheet } = window.EntityDialog;
  const words = { bonus: "Points added", penalty: "Points taken off", limit: "Limit" };
  const form = el("form", { class: "chrx-ent-form pg-weights", novalidate: "", onsubmit: e => {
    e.preventDefault();
    const out = {}, inputs = [...form.querySelectorAll("input[name]")], bad = inputs.find(i => !/^\d+$/.test(i.value));
    if (bad) { note.textContent = "Use whole numbers, 0 or more."; bad.focus(); return; }
    for (const i of inputs) if (Number(i.value) !== D[i.name]) out[i.name] = Number(i.value);
    Sub().mutateCompat("Change substitution weights", sc => { if (Object.keys(out).length) sc.substitutionWeights = out; else delete sc.substitutionWeights; });
    closeSheet(); ctx.render();
    ctx.say("Saved. The next choice uses these points.");
  } }, el("p", null, "The free teacher with the most points is chosen first. Names you already chose stay."));
  const note = el("p", { role: "alert" });
  for (const [key, label, kind] of P.WEIGHT_FIELDS) form.append(el("label", { class: "pg-weight" }, el("span", null, label, el("small", null, `${words[kind]}, normally ${D[key]}`)), el("input", { type: "number", min: "0", step: "1", name: key, value: String(now[key]) })));
  form.append(note, el("div", { class: "chrx-ent-form__foot" },
    el("button", { type: "button", class: "chrx-btn", onclick: () => { for (const i of form.querySelectorAll("input[name]")) i.value = D[i.name]; } }, "Normal points"),
    el("button", { type: "submit", class: "chrx-btn chrx-btn--primary" }, "Save")));
  openSheet(form, { title: "How substitutes are chosen" });
}

export const substitutionsGo = {
  module: (d, view, ctx) => import("../../subs/open_from_timetable.js").then(m => m.openSubstitution()).catch(e => ctx.say(e.message, "warn")),
  "focus-away": (d, view, ctx) => ctx.focus('[data-in="add-away"]'),
  date: (d, view, ctx) => { Object.assign(view, { date: d.id, away: null, doing: null, miss: "", note: "", longer: false }); ctx.render(); },
  away: (d, view, ctx) => { view.away = view.away === d.id ? null : d.id; ctx.render(); },
  back: (d, view, ctx) => later(ctx, () => Sub().removeAbsence(S(), { date: view.date, teacherId: d.id })),
  fill: (d, view, ctx) => {
    fill(view);
    const left = Sub().loadPlan(S(), view.date).slots.filter(isOpen).length;
    ctx.render();
    if (left) ctx.say(`${plural(left, "period")} left open: nobody free was a safe match.`, "warn");
  },
  do: (d, view, ctx) => {
    const slot = slotOf(view, d.id);
    if (["move", "join", "cancel"].includes(d.act)) { view.doing = { id: d.id, act: d.act }; return ctx.render(); }
    view.doing = null;
    if (d.act && slot) {
      if (d.act === "watch") Sub().setSubstitute(view.plan, d.id, slot.substituteTeacherId, { supervision: slot.status !== "SUPERVISED", score: slot.smartScore, reason: slot.smartReason });
      if (d.act === "split") Sub().unmergeSlots(view.plan, d.id);
      if (d.act === "clear") Sub().setSubstitute(view.plan, d.id, null);
      save(view, { watch: "Change substitute", split: "Unmerge classes", clear: "Clear substitute" }[d.act]);
    }
    ctx.render();
  },
  move: (d, view, ctx) => later(ctx, () => { const slot = slotOf(view, d.id); if (Sub().movePeriod(S(), view.plan, slot, Number(d.n))) save(view, "Move lesson"); view.doing = null; }),
  join: (d, view, ctx) => later(ctx, () => { const p = view.plan;
    if (!Sub().mergeSlots(p, d.id, d.to)) { Sub().setSubstitute(p, d.to, null); Sub().mergeSlots(p, d.id, d.to); }
    save(view, "Merge classes"); view.doing = null; }),
  uncancel: (d, view, ctx) => later(ctx, () => { Sub().setCancelled(view.plan, d.id, false); save(view, "Un-cancel period"); }),
  "clear-all": (d, view, ctx) => later(ctx, () => { for (const s of view.plan.slots) if (window.SmartPlanner.isFilled(s)) Sub().setSubstitute(view.plan, s.slotKey, null); save(view, "Clear substitutions"); }),
  "copy-last": (d, view, ctx) => {
    const last = nextSchoolDay(S(), addDays(view.date, -1), -1), rows = (S().absences || []).filter(a => a.date === last && !view.plan.absent.includes(a.teacherId));
    if (!rows.length) return ctx.say(last ? `Nobody else was away on ${longDate(last)}.` : "There is no earlier school day.", "warn");
    for (const r of rows) Sub().recordAbsence(S(), { date: view.date, teacherId: r.teacherId, type: r.type, periods: r.periods, reason: r.reason || "" });
    fill(view); ctx.render();
  },
  duty: (d, view, ctx) => { view.duty = !view.duty; ctx.render(); ctx.focus('[data-in="add-duty"]'); },
  "off-duty": (d, view, ctx) => later(ctx, () => setDuty(view, view.plan.dutyPool.filter(id => id !== d.id))),
  other: (d, view, ctx) => { view.other = view.other ? null : Sub().lessonOptions(S(), view.plan)[0]?.slotKey || "none"; ctx.render(); ctx.focus('[data-in="other"]'); },
  "other-do": (d, view, ctx) => { view.doing = { id: view.other, act: d.act }; ctx.render(); ctx.focus(".pg-ask button, .pg-ask input"); },
  "show-day": (d, view, ctx) => {
    window.APP.editor.date = view.date;
    const input = document.getElementById("editor-date-input");
    if (input) { input.value = view.date; input.dispatchEvent(new Event("change", { bubbles: true })); }
    ctx.close();
    ctx.say(`Showing ${longDate(view.date)} with its substitutions. Clear the date in View to see the normal week.`);
  },
  "free-list": (d, view, ctx) => ctx.fire("app:export-excel", { kind: "available" }),
  weights: (d, view, ctx) => weights(ctx),
  longer: (d, view, ctx) => { view.longer = !view.longer; ctx.render(); ctx.focus('[data-in="until"]'); },
  final: (d, view, ctx) => later(ctx, () => { Sub().publishDay(view.date, { confirm: true }); }),
  "print-notice": (d, view, ctx) => printDoc(noticeDoc(ctx.model(), view.plan, view.note)),
  "copy-notice": async (d, view, ctx) => {
    try { await navigator.clipboard.writeText(noticeText(ctx.model(), view.plan, view.note || "")); ctx.say("Copied. Paste it into a message."); }
    catch { ctx.say("The browser did not allow copying. Use Save for staff.", "warn"); }
  },
  "save-notice": (d, view, ctx) => {
    const url = URL.createObjectURL(new Blob([noticeDoc(ctx.model(), view.plan, view.note)], { type: "text/html;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `substitutions-${view.date}.html` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  },
};
/** Escape shuts the question or box open on the day page before the page itself. */
export function substitutionsBack(view, ctx) {
  const open = [["doing", view.doing && `[data-go="do"][data-id="${view.doing.id}"]`], ["away", view.away && `[data-go="away"][data-id="${view.away}"]`],
    ["longer", '[data-go="longer"]'], ["other", '[data-go="other"]'], ["duty", '[data-go="duty"]']].find(([key]) => view[key]);
  if (!open) return false;
  view[open[0]] = null;
  ctx.render();
  ctx.focus(open[1]);
  return true;
}
export function substitutionsChange(target, view, ctx) {
  const what = target.dataset.in, value = target.value;
  if (what === "date" && value) substitutionsGo.date({ id: value }, view, ctx);
  if (what === "add-away" || what === "add-duty") {
    const t = findTeacher(value);
    if (!t) { if (value.trim() && what === "add-away") { view.miss = `No teacher called “${value.trim()}”.`; ctx.render(); } return; }
    if (what === "add-away") markAway(view, ctx, [t.id]);
    else later(ctx, () => setDuty(view, [...new Set([...view.plan.dutyPool || [], t.id])]));
    ctx.focus(`[data-in="${what}"]`);
  }
  if (what === "sub" && value) {
    const slot = slotOf(view, target.dataset.key), c = window.SubstitutionRanker.rankSlot(S(), view.plan, slot).find(x => x.teacherId === value);
    Sub().setSubstitute(view.plan, slot.slotKey, value, { score: c?.score, reason: (c?.why || []).slice(0, 3).join(" · ") || "free this period" });
    save(view, "Assign substitute"); ctx.render();
  }
  if (what === "away-type") later(ctx, () => setPart(view, view.away, { type: value }));
  if (what === "away-from" || what === "away-to") later(ctx, () => {
    const [a, b] = ["away-from", "away-to"].map(k => Number(target.closest(".pg-bar").querySelector(`[data-in="${k}"]`).value)).sort((x, y) => x - y);
    setPart(view, view.away, { periods: a === 1 && b === ctx.model().nPeriods ? "all" : `${a}-${b}` });
  });
  if (what === "acting") later(ctx, () => { view.plan.actingCT = { ...view.plan.actingCT }; if (value) view.plan.actingCT[target.dataset.id] = value; else delete view.plan.actingCT[target.dataset.id]; save(view, value ? "Assign acting class teacher" : "Clear acting class teacher"); });
  if (what === "reply") later(ctx, () => Sub().respondToDay(view.date, target.dataset.id, value));
  if (what === "other") view.other = value;
  if (what === "note") { view.note = value; ctx.render(); }
}
/** Choosing a name from the list counts at once, without leaving the box. */
export function substitutionsInput(target, view, ctx, event) {
  if (/^add-/.test(target.dataset.in || "") && event.inputType !== "insertText" && !event.inputType?.startsWith("delete") && findTeacher(target.value)) substitutionsChange(target, view, ctx);
}
export function substitutionsSubmit(form, view, ctx) {
  if (form.dataset.form === "cancel") later(ctx, () => { slotOf(view, form.dataset.id); Sub().setCancelled(view.plan, form.dataset.id, true, form.querySelector("input").value); save(view, "Cancel lesson"); view.doing = null; });
  if (form.dataset.form === "until") {
    // "Back on Friday" means the last day away is Thursday.
    const end = addDays(form.querySelector("input").value, -1), groups = new Map(), days = new Set();
    for (const id of view.plan.absent) {
      const row = S().absences.find(a => a.date === view.date && a.teacherId === id), key = `${row?.type || "Sick"}|${row?.periods || "all"}`;
      groups.set(key, [...groups.get(key) || [], id]);
    }
    for (const [key, ids] of groups) {
      const [type, periods] = key.split("|");
      for (const d of Sub().generateCoverRange(S(), { start: view.date, end, teacherIds: ids, type, periods }) || []) days.add(d);
    }
    view.longer = false; ctx.render();
    ctx.say(days.size ? `${plural(days.size, "school day")} planned. Days with a dot have someone away.` : "Choose a date with at least one school day before it, within a year.", days.size ? undefined : "warn");
  }
}
export function openSubstitutions(detail, view, ctx) {
  if (detail.date) view.date = detail.date;
  if (detail.teacherId) {
    if (!detail.date) view.date = null; // "Mark absent" means today, whatever day was open here before.
    startDate(S(), view);
    if (!(S().absences || []).some(a => a.date === view.date && a.teacherId === detail.teacherId)) {
      Sub().recordAbsence(S(), { date: view.date, teacherId: detail.teacherId });
      fill(view);
      ctx.say(`Marked away on ${longDate(view.date)}. Undo takes it back.`);
    }
  }
}
