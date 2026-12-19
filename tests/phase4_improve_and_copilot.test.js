import { describe, it, expect, beforeEach } from "vitest";
import "../js/solver/improve_mode.js";
import "../js/ui/components/ai_copilot.js";

function makeSchoolWithGaps() {
  const lessons = [
    { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"] },
    { id: "L2", subjectId: "S2", classIds: ["C2"], teacherIds: ["T1"] },
    { id: "L3", subjectId: "S1", classIds: ["C1"], teacherIds: ["T2"] },
  ];
  return {
    daysPerWeek: 5,
    bell: { periods: [1, 2, 3, 4, 5].map(index => ({ index, isTeaching: true })) },
    classes: [{ id: "C1", name: "6A" }, { id: "C2", name: "6B" }],
    teachers: [{ id: "T1", name: "Ms. Rao" }, { id: "T2", name: "Mr. Das" }],
    subjects: [{ id: "S1", name: "Math" }, { id: "S2", name: "Science" }],
    lessons,
    // T1 teaches Mon P1 and Mon P4 -> 2 idle gaps (P2, P3)
    cards: [
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L2", day: 0, period: 4 },
      { lessonId: "L3", day: 1, period: 2 },
    ],
  };
}

describe("Phase 4 ImproveMode & AICopilot", () => {
  beforeEach(() => {
    window.SolverConstraints = { checkPlacement: () => ({ hard: [], soft: [] }) };
    window.RelationEnforcer = { check: () => ({ hard: [], soft: [] }) };
  });

  it("counts teacher gaps accurately and closes them via single-card relocation", () => {
    const school = makeSchoolWithGaps();
    expect(window.ImproveMode.countTeacherGaps(school)).toBe(2);

    const res = window.ImproveMode.run(school, { timeLimitSec: 2, maxSwapsTried: 500 });
    expect(res.status).toBe("IMPROVED");
    expect(res.gapsBefore).toBe(2);
    expect(res.gapsAfter).toBe(0);
    expect(res.relocations).toBeGreaterThanOrEqual(1);
    expect(res.after).toBeLessThan(res.before);
  });

  it("AICopilot analyzes teacher gaps, parses day/period, and lists free teachers", () => {
    const school = makeSchoolWithGaps();
    const gapReport = window.AICopilot.analyzeTeacherGaps(school);
    expect(gapReport.totalGaps).toBe(2);
    expect(gapReport.teachers[0].name).toBe("Ms. Rao");

    expect(window.AICopilot.parseDayPeriod("free teachers Mon P1")).toEqual({ day: 0, period: 1 });
    expect(window.AICopilot.parseDayPeriod("who is free tuesday period 2")).toEqual({ day: 1, period: 2 });

    const freeMonP1 = window.AICopilot.findFreeTeachers(school, 0, 1);
    expect(freeMonP1.map(t => t.name)).toEqual(["Mr. Das"]);
  });
});
