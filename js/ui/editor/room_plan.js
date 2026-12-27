import { EntityDialog } from "../entities/dialog_shell.js";
import { checkPlacement, lessonRoomDomain } from "../../solver/constraints.js";
import { check as checkRelations } from "../../solver/relation_enforcer.js";
import { occurrenceSpan } from "../../solver/card_patterns.js";
import { assignClassrooms } from "./grid_actions.js";

/**
 * Plan rooms on copied cards; the school itself is never changed.
 *   "add"       rooms only where one is missing
 *   "optimize"  may also re-pick rooms that are already assigned
 *   "move"      like optimize, then moves a lesson that still has no free room
 *               to an empty slot where one is free, or swaps it with another
 *               lesson of the same classes, if that breaks no rule
 * Returns { cards, changes: [index], failed }.
 */
export function planRooms(school, mode) {
  const copy = { ...school, cards: school.cards.map(c => ({ ...c })) };
  const known = new Set(school.classrooms.map(r => r.id));
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  const roomsFor = l => {
    if (l.classroomIdsByCard?.length) return [];
    const domain = lessonRoomDomain(copy, l);
    const ids = domain.rooms.length || domain.required ? domain.rooms : l.allowedRoomIds || [];
    return ids.filter(id => known.has(id));
  };
  const issues = (c, room) => checkPlacement(copy, c.lessonId, c.day, c.period, room, c);
  const { failed } = assignClassrooms(copy, {
    mode: mode === "add" ? "add" : "optimize", roomsFor,
    accepts: (c, id) => !issues(c, id).hard.length,
  });
  let left = failed;
  // Exchange the times of two single lessons of exactly the same classes, so
  // neither class gains or loses a period.
  function swapForRoom(c, l) {
    const same = [...l.classIds || []].sort().join();
    const at = ({ day, period, classroomId }) => ({ day, period, classroomId });
    const mine = at(c);
    let best = null;
    for (const other of same ? copy.cards : []) {
      const o = lessons.get(other.lessonId);
      if (other === c || other.locked || !o || o.id === l.id || occurrenceSpan(o, other) > 1 ||
          o.fixedDay != null || o.fixedPeriod != null || [...o.classIds || []].sort().join() !== same) continue;
      const theirs = at(other);
      if (theirs.day == null || (theirs.day === mine.day && theirs.period === mine.period)) continue;
      const options = roomsFor(o);
      for (const room of roomsFor(l)) for (const otherRoom of options.length ? options : [theirs.classroomId]) {
        Object.assign(c, theirs, { classroomId: room });
        Object.assign(other, mine, { classroomId: otherRoom });
        const found = [issues(c, room), issues(other, otherRoom),
          checkRelations(copy, c.lessonId, c.day, c.period, c), checkRelations(copy, other.lessonId, other.day, other.period, other)];
        const cost = found.reduce((n, r) => n + r.soft.length, 0);
        if (!found.some(r => r.hard.length) && (!best || cost < best.cost)) best = { other, room, otherRoom, theirs, cost };
        Object.assign(c, mine);
        Object.assign(other, theirs);
      }
    }
    if (!best) return false;
    Object.assign(c, best.theirs, { classroomId: best.room });
    Object.assign(best.other, mine, { classroomId: best.otherRoom });
    return true;
  }
  if (mode === "move") {
    const days = school.daysPerWeek || 6;
    const periods = (school.bell?.periods || []).filter(p => p.isTeaching !== false).map(p => p.index);
    left = failed.filter(c => {
      const l = lessons.get(c.lessonId);
      // Moving one row of a longer block would tear it apart.
      if (!l || occurrenceSpan(l, c) > 1 || l.fixedDay != null || l.fixedPeriod != null) return true;
      const from = { day: c.day, period: c.period };
      const people = new Set([...l.classIds || [], ...l.teacherIds || []]);
      const busy = new Set();
      for (const other of copy.cards) {
        const o = lessons.get(other.lessonId);
        if (other === c || !o || ![...o.classIds || [], ...o.teacherIds || []].some(id => people.has(id))) continue;
        for (let k = 0; k < occurrenceSpan(o, other); k++) busy.add(other.day + "|" + (other.period + k));
      }
      let best = null;
      for (let day = 0; day < days; day++) for (const period of periods) {
        if (busy.has(day + "|" + period)) continue;
        c.day = day; c.period = period;
        const relations = checkRelations(copy, c.lessonId, day, period, c);
        if (relations.hard.length) continue;
        for (const room of roomsFor(l)) {
          const found = issues(c, room);
          const cost = found.soft.length + relations.soft.length;
          if (!found.hard.length && (!best || cost < best.cost)) best = { day, period, room, cost };
        }
      }
      if (!best) {
        Object.assign(c, from);
        return !swapForRoom(c, l);
      }
      Object.assign(c, { day: best.day, period: best.period, classroomId: best.room });
      return false;
    });
  }
  const changes = copy.cards.flatMap((c, i) => {
    const old = school.cards[i];
    return (c.classroomId && c.classroomId !== old.classroomId) || c.day !== old.day || c.period !== old.period ? [i] : [];
  });
  return { cards: copy.cards, changes, failed: left };
}

export function openRoomPlan(app, initial = "add") {
  const { el, openSheet, closeSheet } = EntityDialog;
  const school = app.school;
  const snapshot = () => JSON.stringify(school, (k,v) => k === "_idx" ? undefined : v);
  const baseline = snapshot();
  const rooms = new Map(school.classrooms.map(r => [r.id, r.name || r.short || r.id]));
  const mode = el("select", {
    class:"chrx-input",
    style:"width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--line,#cbd5e1);background:var(--surface,#fff);font-size:13.5px",
    "aria-label":"Assignment scope",
    onchange:preview
  },
    el("option",{value:"add"},"Add missing rooms only"),
    el("option",{value:"optimize"},"Optimise rooms · existing assignments may change"),
    el("option",{value:"move"},"Improve the timetable · lessons may also move"));
  mode.value = initial;
  const status = el("p", {
    role:"status",
    style:"margin:0;padding:8px 12px;border-radius:8px;background:rgba(15,23,42,0.045);font-size:12.5px;font-weight:500;color:var(--ink,#0f172a)"
  });
  const list = el("ol", {style:"margin:0;padding-left:20px;max-height:42vh;overflow:auto;display:flex;flex-direction:column;gap:4px;font-size:13px"});
  const apply = el("button",{class:"chrx-btn chrx-btn--primary",onclick:commit},"Use these rooms");
  const note = el("p", {class:"chrx-ent-help", style:"margin:0;font-size:13px;line-height:1.45"});
  let plan;

  function preview() {
    plan = planRooms(school, mode.value);
    const { cards, changes } = plan;
    const slot = c => "Day "+(c.day+1)+" P"+c.period;
    list.replaceChildren(...changes.map(i => {
      const old = school.cards[i], c = cards[i];
      const idx = school._idx;
      const lesson = idx.lessonById[c.lessonId];
      const label = [idx.subjectById[lesson.subjectId]?.name,...lesson.classIds.map(id => idx.classById[id]?.name)].join(" · ");
      const moved = c.day !== old.day || c.period !== old.period;
      return el("li",null,label+" · "+(moved ? slot(old)+" → " : "")+slot(c)+" · "+(rooms.get(old.classroomId)||old.classroomId||"No room")+" → "+(rooms.get(c.classroomId)||"No room"));
    }));
    note.textContent = (mode.value === "move"
      ? "A lesson moves, or swaps with another lesson of the same class, only when no room is free at its present time and only if no rule is broken."
      : "Lesson times stay fixed.")
      + " Locked lessons, and lessons with no room choices, stay as they are. One Undo takes it all back.";
    const missing = cards.filter(c => !c.classroomId).length;
    list.hidden = changes.length === 0;
    status.textContent = `${changes.length} ${changes.length === 1 ? "change" : "changes"} · ${missing} ${missing === 1 ? "lesson" : "lessons"} without a room · ${plan.failed.length} where no suitable room is free`;
    apply.disabled = !plan.changes.length;
  }

  function commit() {
    if (school !== app.school || baseline !== snapshot()) {
      status.textContent = "The timetable changed. Close and reopen to review a new plan.";
      apply.disabled = true;
      return;
    }
    app.mutate("Assign classrooms", s => {
      for (const i of plan.changes) {
        const { day, period, classroomId } = plan.cards[i];
        Object.assign(s.cards[i], { day, period, classroomId });
      }
    });
    closeSheet();
    app.audit?.append?.({entity:"cards",op:"assign-classrooms-bulk",assigned:plan.changes.length});
    window.dispatchEvent(new CustomEvent("entity:changed",{detail:{entity:"cards",source:"assign-classrooms"}}));
  }

  preview();
  const foot = el("div", {
    class:"chrx-ent-form__foot",
    style:"display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--line,#e2e8f0);margin-top:4px"
  }, el("button",{class:"chrx-btn",onclick:closeSheet},"Cancel"), apply);
  openSheet(el("div",{class:"chrx-room-plan",style:"display:flex;flex-direction:column;gap:12px;padding:4px 0"},mode,note,status,list,foot),
    {title:"Give rooms to lessons"});
}
