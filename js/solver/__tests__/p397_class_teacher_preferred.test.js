import { describe, it, expect } from "vitest";
import { solve } from "../csp_solver.js";

function makeBell(n = 6) {
  return { periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, isTeaching: true })) };
}

describe("p397 — Class teacher position (preferred & mandatory modes)", () => {
  it("preferred mode: places class teacher on period 1 for all 5 days when feasible", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [{
        id: "C1", name: "VI A", classTeacherId: "T1",
        constraints: {
          teacherPositionMode: "preferred",
          classTeacherPos: [[["100000", "100000", "100000", "100000", "100000"]]],
        },
      }],
      subjects: [
        { id: "S1", name: "Math" },
        { id: "S2", name: "Sci" },
        { id: "S3", name: "Eng" },
      ],
      teachers: [
        { id: "T1", name: "Mr. T1" },
        { id: "T2", name: "Ms. T2" },
        { id: "T3", name: "Mr. T3" },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1_T1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "L2_T2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "L3_T3", classIds: ["C1"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 5, periodsPerCard: 1 },
      ],
    };

    const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed: 42 });
    expect(res.stats.unplaced).toBe(0);
    for (let d = 0; d < 5; d++) {
      const p1 = res.assignment.find(c => c.day === d && c.period === 1);
      expect(p1?.lessonId).toBe("L1_T1");
    }
  });

  it("preferred mode (2 classes cross-teaching): verifies homeroom teacher teaches *their own* class at P1", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [
        {
          id: "C1", name: "VI A", classTeacherId: "T1",
          constraints: {
            teacherPositionMode: "preferred",
            classTeacherPos: [[["100000", "100000", "100000", "100000", "100000"]]],
          },
        },
        {
          id: "C2", name: "VI B", classTeacherId: "T2",
          constraints: {
            teacherPositionMode: "preferred",
            classTeacherPos: [[["100000", "100000", "100000", "100000", "100000"]]],
          },
        },
      ],
      subjects: [
        { id: "S1", name: "Math" },
        { id: "S2", name: "Sci" },
        { id: "S3", name: "Eng" },
      ],
      teachers: [
        { id: "T1", name: "Mr. T1" },
        { id: "T2", name: "Ms. T2" },
        { id: "T3", name: "Mr. T3" },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "C1_T1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "C1_T2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "C1_T3", classIds: ["C1"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "C2_T2", classIds: ["C2"], subjectId: "S1", teacherIds: ["T2"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "C2_T1", classIds: ["C2"], subjectId: "S2", teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "C2_T3", classIds: ["C2"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 5, periodsPerCard: 1 },
      ],
    };

    const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed: 42 });
    expect(res.stats.unplaced).toBe(0);
    for (let d = 0; d < 5; d++) {
      expect(res.assignment.find(c => c.day === d && c.period === 1 && c.lessonId.startsWith("C1_"))?.lessonId).toBe("C1_T1");
      expect(res.assignment.find(c => c.day === d && c.period === 1 && c.lessonId.startsWith("C2_"))?.lessonId).toBe("C2_T2");
    }
  });

  it("mandatory mode with split subjects (3/wk + 2/wk) and >5/wk load places class teacher at P1 every day", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [{
        id: "C1", name: "VI A", classTeacherId: "T1",
        constraints: {
          teacherPositionMode: "mandatory",
          classTeacherPos: [[["100000", "100000", "100000", "100000", "100000"]]],
        },
      }],
      subjects: [
        { id: "S1", name: "Math" },
        { id: "S2", name: "Sci" },
        { id: "S3", name: "Eng" },
      ],
      teachers: [
        { id: "T1", name: "Mr. T1" },
        { id: "T2", name: "Ms. T2" },
        { id: "T3", name: "Mr. T3" },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1_T1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "L2_T1", classIds: ["C1"], subjectId: "S2", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L3_T2", classIds: ["C1"], subjectId: "S3", teacherIds: ["T2"], periodsPerWeek: 5, periodsPerCard: 1 },
      ],
    };

    const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed: 42 });
    expect(res.stats.unplaced).toBe(0);
    for (let d = 0; d < 5; d++) {
      const p1 = res.assignment.find(c => c.day === d && c.period === 1);
      expect(["L1_T1", "L2_T1"]).toContain(p1?.lessonId);
    }
  });
});
