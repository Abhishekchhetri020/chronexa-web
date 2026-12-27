// Class-teacher aliases: every reader asks the same helper, so a class teacher
// stored as teacherId, _teacherId, teacherid, classteacher, classTeacher or
// homeTeacherId counts the same everywhere.
import { describe, it, expect } from "vitest";
import { classTeacherIdOf } from "../js/solver/weekday_bells.js";
import { CKritTriedny, checkPlacement } from "../js/solver/constraints.js";

const bell = { periods: [{ index: 1, isTeaching: true }, { index: 2, isTeaching: true }] };

describe("class teacher aliases", () => {
  it("classTeacherIdOf reads every spelling the code accepts", () => {
    for (const field of ["_teacherId", "teacherId", "classTeacherId", "teacherid", "classteacher", "classTeacher", "homeTeacherId"]) {
      expect(classTeacherIdOf({ id: "c1", [field]: "t1" }), field).toBe("t1");
    }
  });

  it("CKritTriedny sees a class teacher stored under _teacherId", () => {
    const cls = { id: "c1", name: "Class A", _teacherId: "t1" };
    const lesson = { id: "l1", classIds: ["c1"], teacherIds: ["t2"] };
    const school = { classes: [cls], lessons: [lesson], bell };
    const assignment = [{ lessonId: "l1", day: 0, period: 2, classIds: ["c1"], teacherId: "t2" }];
    expect(CKritTriedny(assignment, new Map([["l1", lesson]]), school).violations).toBe(1);
  });

  it("checkPlacement mentions the last-period class-teacher preference under _teacherId", () => {
    const school = {
      daysPerWeek: 6,
      bell,
      classes: [{ id: "c1", name: "Class A", _teacherId: "t1" }],
      teachers: [{ id: "t1", name: "Asha" }, { id: "t2", name: "Ravi" }],
      subjects: [{ id: "s1", name: "Maths" }],
      lessons: [{ id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t2"], periodsPerWeek: 1 }],
      cards: [],
      relations: [],
    };
    const said = checkPlacement(school, "l1", 0, 2, null);
    expect(said.soft.some(text => text.includes("Class teacher of Class A (Asha) prefers last period"))).toBe(true);
  });
});
