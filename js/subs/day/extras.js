/* Below the board: class teachers, duty, a class that is out, other changes. */
import { esc, icon, plural } from "../core/kit.js";
import { isDone } from "./model.js";

const sorted = list => [...list].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));

export function extras(d, state) {
  const S = d.school, P = window.SmartPlanner;
  const stand = Object.entries(P.classTeacherMap(S)).filter(([, t]) => d.away.includes(t));
  const acting = stand.length ? `<section class="dy-sec"><h2>Class teacher for the day</h2><p>For attendance and dispersal.</p>${stand.map(([c, t]) => `<label class="dy-line"><span><b>${esc(d.classes([c]))}</b> instead of ${esc(d.name(t))}</span>
    <select class="sb-input" data-in="acting" data-id="${esc(c)}" data-k="acting:${esc(c)}" aria-label="${esc(`Class teacher of ${d.classes([c])} for the day`)}"><option value="">No one yet</option>${P.eligibleActingCTs(S, d.plan, c).map(x => `<option value="${esc(x.teacherId)}"${d.plan.actingCT?.[c] === x.teacherId ? " selected" : ""}>${esc(x.teacher)}${x.stars >= 3 ? ", teaches them today" : ""}</option>`).join("")}</select></label>`).join("")}</section>` : "";

  const duty = d.plan.dutyPool || [];
  const standing = window.Substitution.listStandingDuty(S).filter(x => x.day === d.plan.day);
  const weekly = standing.length ? `<ul class="dy-standing" aria-label="Standing duty">${standing.map(x => `<li><b>Period ${x.period}</b> ${esc(x.teacherIds.map(d.name).join(", "))}</li>`).join("")}</ul>` : "";
  const dutySec = `<section class="dy-sec"><h2>On duty today</h2><p>Teachers on duty are asked first.</p>${weekly}
    ${duty.length ? `<ul class="dy-chips">${duty.map(id => `<li><span>${esc(d.name(id))}</span><button type="button" data-act="offduty" data-id="${esc(id)}" data-k="offduty:${esc(id)}" aria-label="${esc(d.name(id))} is not on duty">${icon("close", 16)}</button></li>`).join("")}</ul>` : ""}
    <select class="sb-input" data-in="duty" data-k="duty" aria-label="Add a teacher on duty"><option value="">Add a teacher on duty</option>${sorted(S.teachers || []).filter(t => !duty.includes(t.id) && !d.away.includes(t.id)).map(t => `<option value="${esc(t.id)}">${esc(t.name || t.abbr)}</option>`).join("")}</select></section>`;

  const gone = d.classesAway();
  const classSec = `<section class="dy-sec"><h2>A class is out for the day</h2><p>On a trip, say. Its lessons are cancelled and its teachers become free.</p>
    ${gone.length ? `<ul class="dy-chips">${gone.map(c => `<li><span>${esc(d.classes([c.id]))}${c.why ? `, ${esc(c.why)}` : ""}</span><button type="button" data-act="classback" data-id="${esc(c.id)}" data-k="classback:${esc(c.id)}" aria-label="${esc(d.classes([c.id]))} is in after all">${icon("close", 16)}</button></li>`).join("")}</ul>` : ""}
    <form class="dy-form" data-form="trip"><select class="sb-input" data-in="trip" data-k="trip" aria-label="Class that is out" required><option value="">Choose a class</option>${sorted(S.classes || []).filter(c => !gone.some(g => g.id === c.id)).map(c => `<option value="${esc(c.id)}"${state.trip === c.id ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select>
    <input class="sb-input" data-in="tripwhy" data-k="tripwhy" aria-label="Why the class is out" maxlength="300" value="${esc(state.tripwhy)}" placeholder="Out on a trip"><button type="submit" class="sb-btn" data-k="dotrip">Cancel their lessons</button></form></section>`;

  const others = window.Substitution.lessonOptions(S, d.plan);
  const other = `<section class="dy-sec"><h2>Change another lesson</h2><p>Move or cancel a lesson when nobody is away.</p>${others.length ? `<select class="sb-input" data-in="other" data-k="other" aria-label="Change another lesson"><option value="">Choose a lesson</option>${others.map(o => `<option value="${esc(o.slotKey)}">${esc(`Period ${o.period}, ${o.classSection}, ${o.subject}, ${o.absentTeacher}`)}</option>`).join("")}</select>` : "<p>No other lessons on this day.</p>"}</section>`;

  const filled = d.slots.filter(isDone).length;
  return `<div class="dy-secs">${acting}${dutySec}${classSec}${other}</div>
    ${filled ? `<p class="dy-clear"><button type="button" class="sb-link" data-act="clearall" data-k="clearall">Take every name off</button> <span>${plural(filled, "name")} on this day</span></p>` : ""}`;
}
