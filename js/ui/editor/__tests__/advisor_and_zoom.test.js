import { describe, it, expect } from "vitest";
import "../../state.js";
import "../../components/advisor.js";

describe("Timetable Advisor — intentional teacherless activities & opt-out", () => {
  const makeSchool = () => ({
    daysPerWeek: 5,
    periodsPerDay: 6,
    bell: { periods: [1, 2, 3, 4, 5, 6].map(index => ({ index, isTeaching: true })) },
    subjects: [
      { id: "s_math", name: "Mathematics", abbr: "MAT" },
      { id: "s_leis", name: "Leisure Activity", abbr: "LA" },
    ],
    teachers: [{ id: "t1", name: "Ms. Nutan" }],
    classes: [{ id: "c1", name: "I A" }],
    classrooms: [],
    lessons: [
      { id: "l_math", subjectId: "s_math", classIds: ["c1"], teacherIds: [], periodsPerWeek: 1 },
      { id: "l_leis", subjectId: "s_leis", classIds: ["c1"], teacherIds: [], periodsPerWeek: 1 },
    ],
    cards: [],
    relations: [],
  });

  it("separates Leisure Activity into low-severity teacherless-activity while keeping Maths as med missing-teacher", () => {
    const s = makeSchool();
    const findings = window.Advisor.collectSuggestions(s);
    const med = findings.find(f => f.id === "missing-teacher-group");
    const low = findings.find(f => f.id === "teacherless-activity-group");
    expect(med).toBeTruthy();
    expect(med.severity).toBe("med");
    expect(med.lessonIds).toEqual(["l_math"]);
    expect(low).toBeTruthy();
    expect(low.severity).toBe("low");
    expect(low.lessonIds).toEqual(["l_leis"]);
  });

  it("markTeacherOptional suppresses flagged activity lessons without ignoring genuine missing teachers", () => {
    const s = makeSchool();
    const n = window.Advisor.markTeacherOptional(s, ["l_leis"]);
    expect(n).toBe(1);
    expect(s.lessons.find(l => l.id === "l_leis").allowNoTeacher).toBe(true);
    const findings = window.Advisor.collectSuggestions(s);
    expect(findings.find(f => f.id === "teacherless-activity-group")).toBeUndefined();
    expect(findings.find(f => f.id === "missing-teacher-group")?.lessonIds).toEqual(["l_math"]);
  });
});
