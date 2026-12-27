import { describe, it, expect } from "vitest";
import "../js/ui/state.js";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";

const MON = "2026-09-07";
const S = window.Substitution;

/** XML import shape: a class's class teacher is stored as `_teacherId`. */
function school() {
  const s = {
    schoolName: "Alias school",
    teachers: [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bala Iyer" }],
    classes: [{ id: "a", name: "VI A", _teacherId: "t1" }],
    subjects: [{ id: "m", name: "Maths" }],
    lessons: [{ id: "L1", teacherIds: ["t1"], classIds: ["a"], subjectId: "m", periodsPerWeek: 1 }],
    cards: [{ lessonId: "L1", day: 0, period: 1 }],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("acting class teacher row for a present class teacher", () => {
  it("is dropped for an imported class (_teacherId), not published", () => {
    const s = window.APP.school = school();
    s.actingCT = [{ date: MON, classId: "a", teacherId: "t2" }];
    const plan = S.buildPlan(s, MON);
    expect(plan.actingCT.a).toBeUndefined();       // t1 is present: no acting teacher
  });
});
