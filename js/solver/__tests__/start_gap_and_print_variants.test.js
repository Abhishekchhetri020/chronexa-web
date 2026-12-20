import { describe, it, expect } from "vitest";
import { advancedViolations } from "../advanced_violations.js";

function makeStartGapSchool(relations) {
  return {
    schoolName: "Start Gap Test School",
    daysPerWeek: 5,
    bell: {
      periods: [1, 2, 3, 4, 5, 6].map((idx) => ({
        index: idx,
        label: `P${idx}`,
        startMin: 480 + (idx - 1) * 45,
        endMin: 525 + (idx - 1) * 45,
        isTeaching: true,
      })),
    },
    subjects: [
      { id: "S1", name: "Maths", short: "MAT" },
      { id: "S2", name: "English", short: "ENG" },
    ],
    teachers: [
      { id: "T1", name: "Teacher One", short: "T1" },
    ],
    classes: [
      { id: "C1", name: "VI A", short: "VIA" },
    ],
    classrooms: [],
    lessons: [
      { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 2 },
      { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 1 },
    ],
    // Day 0: P3 and P4 (2 empty starting periods P1, P2; 2 empty ending periods P5, P6; 0 internal gaps)
    // Day 1: P2 (1 empty starting period P1; 4 empty ending periods P3..P6)
    cards: [
      { id: "K1", lessonId: "L1", day: 0, period: 3 },
      { id: "K2", lessonId: "L1", day: 0, period: 4 },
      { id: "K3", lessonId: "L2", day: 1, period: 2 },
    ],
    relations,
  };
}

describe("Batch 10 — Class & advanced start-gap / end-gap variants (a_67..a_70)", () => {
  it("a_69 (max gaps/day counting starting periods) flags class & teacher when P1..P2 are empty", () => {
    const classSchool = makeStartGapSchool([
      { id: "R_CLS_DAY_START", typ: "a_69", active: true, param1: 1, applyTo: "classes", classids: ["C1"] },
    ]);
    const clsV = advancedViolations(classSchool);
    expect(clsV.length).toBe(1);
    expect(clsV[0].message).toContain("2 gaps (max 1)");

    const teacherSchool = makeStartGapSchool([
      { id: "R_TCH_DAY_START", typ: "a_69", active: true, param1: 1, applyTo: "teachers", teacherIds: ["T1"] },
    ]);
    const tchV = advancedViolations(teacherSchool);
    expect(tchV.length).toBe(1);
    expect(tchV[0].message).toContain("Teacher One");
    expect(tchV[0].message).toContain("2 gaps (max 1)");
  });

  it("a_67 (max gaps/week counting starting periods) sums empty starting periods across days", () => {
    // Day 0 has 2 starting gaps (P1,P2) + Day 1 has 1 starting gap (P1) = 3 total starting gaps across the week
    const school = makeStartGapSchool([
      { id: "R_WK_START", typ: "a_67", active: true, param1: 2, applyTo: "classes", classids: ["C1"] },
    ]);
    const vs = advancedViolations(school);
    expect(vs.length).toBe(1);
    expect(vs[0].message).toContain("3 gaps across the week (max 2)");

    // With limit = 3, zero violations
    const okSchool = makeStartGapSchool([
      { id: "R_WK_START_OK", typ: "a_67", active: true, param1: 3, applyTo: "classes", classids: ["C1"] },
    ]);
    expect(advancedViolations(okSchool)).toHaveLength(0);
  });

  it("a_70 (max gaps/day counting ending periods) and a_68 (weekly ending periods) count trailing empty periods", () => {
    // Day 0 ends at P4 -> 2 trailing empty periods (P5, P6); Day 1 ends at P2 -> 4 trailing empty periods (P3..P6)
    const dayEnd = makeStartGapSchool([
      { id: "R_DAY_END", typ: "a_70", active: true, param1: 2, applyTo: "classes", classids: ["C1"] },
    ]);
    const dayV = advancedViolations(dayEnd);
    expect(dayV.length).toBe(1);
    expect(dayV[0].message).toContain("4 gaps (max 2)");

    const weekEnd = makeStartGapSchool([
      { id: "R_WK_END", typ: "a_68", active: true, param1: 5, applyTo: "classes", classids: ["C1"] },
    ]);
    const wkV = advancedViolations(weekEnd);
    expect(wkV.length).toBe(1);
    expect(wkV[0].message).toContain("6 gaps across the week (max 5)");
  });
});
