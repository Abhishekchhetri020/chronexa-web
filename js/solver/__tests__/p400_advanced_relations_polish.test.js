import { describe, it, expect } from "vitest";
import { solve } from "../csp_solver.js";
import { advancedViolations } from "../advanced_violations.js";

function makeBell(n = 6) {
  return { periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, isTeaching: true })) };
}

function baseSchool(relations) {
  return {
    daysPerWeek: 5,
    periodsPerDay: 6,
    bell: makeBell(6),
    classes: [
      { id: "C1", name: "X A", timeOff: {} },
      { id: "C2", name: "X B", timeOff: {} },
    ],
    teachers: ["T1", "T2", "T3", "T4", "T5"].map((id) => ({ id, name: id, timeOff: {} })),
    subjects: [
      { id: "S1", name: "Math" },
      { id: "S2", name: "Physics" },
      { id: "S3", name: "Chemistry" },
      { id: "S4", name: "English" },
      { id: "S5", name: "PE" },
    ],
    classrooms: [],
    groups: [],
    cards: [],
    relations,
    lessons: [
      { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
      { id: "L2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 3, periodsPerCard: 1 },
      { id: "L3", classIds: ["C1"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 2, periodsPerCard: 1 },
      { id: "L4", classIds: ["C1"], subjectId: "S4", teacherIds: ["T4"], periodsPerWeek: 3, periodsPerCard: 1 },
      { id: "L5", classIds: ["C1"], subjectId: "S5", teacherIds: ["T5"], periodsPerWeek: 2, periodsPerCard: 1 },
      { id: "L6", classIds: ["C2"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
      { id: "L7", classIds: ["C2"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 3, periodsPerCard: 1 },
    ],
  };
}

describe("p400 — Advanced card relations (a_*) optimization in balanceComplete()", () => {
  it("resolves a_15 (max parallel cards across classes = 1) to 0 violations", () => {
    const s = baseSchool([
      { id: "R1", typ: "a_15", subjectids: ["S1", "S2"], param1: 1, importance: "strict" },
    ]);
    const res = solve(s, { mode: "generate", seed: 11, timeBudgetMs: 2500 });
    expect(res.stats.unplaced).toBe(0);
    expect(advancedViolations({ ...s, cards: res.assignment })).toHaveLength(0);
  });

  it("resolves a_37 (max consecutive periods for combined subjects = 1) to 0 violations", () => {
    const s = baseSchool([
      { id: "R1", typ: "a_37", subjectids: ["S1", "S2"], classids: ["C1"], param1: 1, importance: "strict" },
    ]);
    const res = solve(s, { mode: "generate", seed: 11, timeBudgetMs: 2500 });
    expect(res.stats.unplaced).toBe(0);
    expect(advancedViolations({ ...s, cards: res.assignment })).toHaveLength(0);
  });

  it("resolves a_3 (min 3 periods/day, empty day ok) and a_6 (max consecutive = 1) to 0 violations", () => {
    const s3 = baseSchool([
      { id: "R1", typ: "a_3", subjectids: ["S1", "S2", "S3", "S4"], classids: ["C1"], param1: 3, importance: "strict" },
    ]);
    const r3 = solve(s3, { mode: "generate", seed: 11, timeBudgetMs: 2500 });
    expect(r3.stats.unplaced).toBe(0);
    expect(advancedViolations({ ...s3, cards: r3.assignment })).toHaveLength(0);

    const s6 = baseSchool([
      { id: "R1", typ: "a_6", subjectids: ["S1", "S2"], classids: ["C1"], param1: 1, importance: "strict" },
    ]);
    const r6 = solve(s6, { mode: "generate", seed: 11, timeBudgetMs: 2500 });
    expect(r6.stats.unplaced).toBe(0);
    expect(advancedViolations({ ...s6, cards: r6.assignment })).toHaveLength(0);
  });

  it("resolves a_1 (cannot be on same day with max 1 exception) to 0 violations", () => {
    const s = baseSchool([
      { id: "R1", typ: "a_1", subjectids: ["S1"], subject2ids: ["S2"], classids: ["C1"], param1: 1, importance: "strict" },
    ]);
    const res = solve(s, { mode: "generate", seed: 11, timeBudgetMs: 2500 });
    expect(res.stats.unplaced).toBe(0);
    expect(advancedViolations({ ...s, cards: res.assignment })).toHaveLength(0);
  });
});
