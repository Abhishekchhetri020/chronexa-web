import { expect, it } from "vitest";
import { schedulingView } from "../weekday_bells.js";

it("reads pre-upgrade editor divisions, strict language pairs and marked mornings without mutating the file", () => {
  const classes = ["a","b"].map(id => ({
    id, teacherId:"teacher"+id, constraints:{ classTeacherPos:[[["1000000"]]] },
    divisions:[{ groups:[{id:id+"1"},{id:id+"2"}] }]
  }));
  const lessons = classes.flatMap(({id})=>["1","2"].map(subjectId => ({
    id:id+subjectId, subjectId, classIds:[id], classGroupMap:{[id]:id+subjectId}
  })));
  const relation = { id:"pair", typ:"n_12", importance:"strict", subjectids:["1","2"], classids:[] };
  const school = { classes, lessons, relations:[relation] };
  const view = schedulingView(school);
  expect(view.relations.map(r=>r.lessonids)).toEqual([["a1","a2"],["b1","b2"]]);
  expect(view.classes[0].constraints.teacherPositionMode).toBe("mandatory");
  expect(view.lessons[2].groupIds).toEqual(["b1"]);
  expect(view.groups).toHaveLength(4);
  expect(school.lessons[2].groupIds).toBeUndefined();
  expect(school.classes[0].constraints.teacherPositionMode).toBeUndefined();
  expect(school.relations[0].typ).toBe("n_12");
  expect(schedulingView(view)).toBe(view);
});

it("preserves explicit cross-class rules and imported teacher preferences", () => {
  const cls = { id:"a", _teacherId:"t", constraints:{classTeacherPos:[[["1"]]]} };
  const relation = {typ:"n_12",importance:"strict",perClass:false,subjectids:["1","2"]};
  const view = schedulingView({ classes:[cls], relations:[relation], lessons:[] });
  expect(view.classes[0]).toBe(cls);
  expect(view.relations[0]).toBe(relation);
});
