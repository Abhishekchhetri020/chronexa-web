import { EntityDialog } from "../entities/dialog_shell.js";
import { checkPlacement, lessonRoomDomain } from "../../solver/constraints.js";
import { assignClassrooms } from "./grid_actions.js";

export function openRoomPlan(app, initial = "add") {
  const { el, openSheet, closeSheet } = EntityDialog;
  const school = app.school;
  const snapshot = () => JSON.stringify(school, (k,v) => k === "_idx" ? undefined : v);
  const baseline = snapshot();
  const rooms = new Map(school.classrooms.map(r => [r.id, r.name || r.short || r.id]));
  const mode = el("select", { "aria-label":"Assignment scope", onchange:preview },
    el("option",{value:"add"},"Add missing rooms only"),
    el("option",{value:"optimize"},"Optimise rooms · existing assignments may change"));
  mode.value = initial;
  const status = el("p", {role:"status"});
  const list = el("ol", {style:"max-height:42vh;overflow:auto"});
  const apply = el("button",{class:"chrx-btn chrx-btn--primary",onclick:commit},"Apply assignments");
  let changes;

  function preview() {
    const copy = {...school, cards:school.cards.map(c => ({...c}))};
    const result = assignClassrooms(copy, {
      mode:mode.value,
      roomsFor(l) {
        if (l.classroomIdsByCard?.length) return [];
        const domain = lessonRoomDomain(copy,l);
        const ids = domain.rooms.length || domain.required ? domain.rooms : l.allowedRoomIds || [];
        return ids.filter(id => rooms.has(id));
      },
      accepts(c,id) {
        return !checkPlacement(copy,c.lessonId,c.day,c.period,id,c).hard.length;
      }
    });
    changes = [];
    list.replaceChildren();
    copy.cards.forEach((c,i) => {
      const old = school.cards[i].classroomId;
      if (!c.classroomId || c.classroomId === old) return;
      changes.push([i,c.classroomId]);
      const idx = school._idx;
      const lesson = idx.lessonById[c.lessonId];
      const label = [idx.subjectById[lesson.subjectId]?.name,...lesson.classIds.map(id => idx.classById[id]?.name)].join(" · ");
      list.append(el("li",null,label+" · Day "+(c.day+1)+" P"+c.period+" · "+(rooms.get(old)||old||"Empty")+" → "+rooms.get(c.classroomId)));
    });
    const missing = copy.cards.filter(c => !c.classroomId).length;
    status.textContent = changes.length+" changes · "+missing+" cards without explicit rooms · "+result.failed.length+" with no suitable free choice";
    apply.disabled = !changes.length;
  }

  function commit() {
    if (school !== app.school || baseline !== snapshot()) {
      status.textContent = "The timetable changed. Close and reopen to review a new plan.";
      apply.disabled = true;
      return;
    }
    app.mutate("Assign classrooms", s => {
      for (const [i,id] of changes) s.cards[i].classroomId = id;
    });
    closeSheet();
    app.audit?.append?.({entity:"cards",op:"assign-classrooms-bulk",assigned:changes.length});
    window.dispatchEvent(new CustomEvent("entity:changed",{detail:{entity:"cards",source:"assign-classrooms"}}));
  }

  preview();
  openSheet(el("div",null,mode,el("p",null,"Lesson times stay fixed. Locked cards, per-card room plans and lessons without room choices stay unchanged. Undo reverses the batch."),status,list,
    el("button",{class:"chrx-btn",onclick:closeSheet},"Cancel"),apply),{title:"Review classroom assignments"});
}
