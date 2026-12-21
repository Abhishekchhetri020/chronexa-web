import { describe, it, expect } from "vitest";
import { solve } from "../csp_solver.js";
import { check as checkRelation } from "../relation_enforcer.js";

function blockDays(daysList, periodsPerDay = 6) {
  const m = {};
  for (const d of daysList) {
    for (let p = 1; p <= periodsPerDay; p++) m[`${d}_${p}`] = 2;
  }
  return m;
}

function makeBaseSchool(extra = {}) {
  return {
    daysPerWeek: 5,
    periodsPerDay: 6,
    bell: { periods: Array.from({ length: 6 }, (_, i) => ({ index: i + 1, isTeaching: true })) },
    classes: [
      { id: "C1", name: "VI A", timeOff: {} },
      { id: "C2", name: "VI B", timeOff: {} },
    ],
    subjects: [
      { id: "S1", name: "Lab" },
      { id: "S2", name: "French" },
      { id: "S3", name: "English" },
    ],
    teachers: [
      { id: "T1", name: "Mr. T1", timeOff: {} },
      { id: "T2", name: "Ms. T2", timeOff: {} },
      { id: "T3", name: "Mr. T3", timeOff: {} },
    ],
    classrooms: [],
    groups: [],
    lessons: [],
    cards: [],
    relations: [],
    ...extra,
  };
}

describe("p396 — Card relations n_10, n_11, n_12, n_13 pairing & divided-group daily cap", () => {
  it("n_10 (different classes in one day): pairs same-subject lessons across classes even when one class is day-blocked", () => {
    const s = makeBaseSchool({
      classes: [
        { id: "C1", name: "VI A", timeOff: blockDays([0, 1]) },
        { id: "C2", name: "VI B", timeOff: {} },
      ],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L2", classIds: ["C2"], subjectId: "S1", teacherIds: ["T2"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
      relations: [
        { id: "R10", typ: "n_10", subjectids: ["S1"], classids: ["C1", "C2"], importance: "strict" },
      ],
    });
    const res = solve(s, { timeBudgetMs: 2000, seed: 42 });
    expect(res.stats.unplaced).toBe(0);
    const d1 = res.assignment.filter(c => c.lessonId === "L1").map(c => c.day).sort();
    const d2 = res.assignment.filter(c => c.lessonId === "L2").map(c => c.day).sort();
    expect(d1).toHaveLength(2);
    expect(d1.every(d => d >= 2)).toBe(true);
    expect(d2).toEqual(d1);
    const violations = checkRelation(s.relations[0], res.assignment, s);
    expect(violations.hard).toHaveLength(0);
    expect(violations.soft).toHaveLength(0);
  });

  it("n_11 (divided cards from one subject on one day): places both subgroups on identical days and clears relation_enforcer", () => {
    const s = makeBaseSchool({
      groups: [
        { id: "G1", name: "Group 1", classId: "C1", divisionTag: "1" },
        { id: "G2", name: "Group 2", classId: "C1", divisionTag: "1" },
      ],
      teachers: [
        { id: "T1", name: "Mr. T1", timeOff: blockDays([0, 1]) },
        { id: "T2", name: "Ms. T2", timeOff: {} },
      ],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], groupIds: ["G1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L2", classIds: ["C1"], subjectId: "S1", teacherIds: ["T2"], groupIds: ["G2"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
      relations: [
        { id: "R11", typ: "n_11", subjectids: ["S1"], classids: ["C1"], importance: "strict" },
      ],
    });
    const res = solve(s, { timeBudgetMs: 2000, seed: 43 });
    expect(res.stats.unplaced).toBe(0);
    const d1 = res.assignment.filter(c => c.lessonId === "L1").map(c => c.day).sort();
    const d2 = res.assignment.filter(c => c.lessonId === "L2").map(c => c.day).sort();
    expect(d1).toHaveLength(2);
    expect(d1.every(d => d >= 2)).toBe(true);
    expect(d2).toEqual(d1);
    const violations = checkRelation(s.relations[0], res.assignment, s);
    expect(violations.hard).toHaveLength(0);
    expect(violations.soft).toHaveLength(0);
  });

  it("n_12 (start group subjects together): synchronizes both day and period across subgroups when one teacher is day-blocked", () => {
    const s = makeBaseSchool({
      groups: [
        { id: "G1", name: "Group 1", classId: "C1", divisionTag: "1" },
        { id: "G2", name: "Group 2", classId: "C1", divisionTag: "1" },
      ],
      teachers: [
        { id: "T1", name: "Mr. T1", timeOff: blockDays([0, 1]) },
        { id: "T2", name: "Ms. T2", timeOff: {} },
      ],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], groupIds: ["G1"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], groupIds: ["G2"], periodsPerWeek: 3, periodsPerCard: 1 },
      ],
      relations: [
        { id: "R12", typ: "n_12", subjectids: ["S1", "S2"], classids: ["C1"], importance: "strict" },
      ],
    });
    const res = solve(s, { timeBudgetMs: 2000, seed: 44 });
    expect(res.stats.unplaced).toBe(0);
    const p1 = res.assignment.filter(c => c.lessonId === "L1").map(c => `${c.day}_${c.period}`).sort();
    const p2 = res.assignment.filter(c => c.lessonId === "L2").map(c => `${c.day}_${c.period}`).sort();
    expect(p1).toHaveLength(3);
    expect(p2).toEqual(p1);
    const violations = checkRelation(s.relations[0], res.assignment, s);
    expect(violations.hard).toHaveLength(0);
    expect(violations.soft).toHaveLength(0);
  });

  it("n_13 (same time in all selected classes): synchronizes both day and period across classes when one class is day-blocked", () => {
    const s = makeBaseSchool({
      classes: [
        { id: "C1", name: "VI A", timeOff: blockDays([0, 1]) },
        { id: "C2", name: "VI B", timeOff: {} },
      ],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L2", classIds: ["C2"], subjectId: "S1", teacherIds: ["T2"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
      relations: [
        { id: "R13", typ: "n_13", subjectids: ["S1"], classids: ["C1", "C2"], importance: "strict" },
      ],
    });
    const res = solve(s, { timeBudgetMs: 2000, seed: 45 });
    expect(res.stats.unplaced).toBe(0);
    const p1 = res.assignment.filter(c => c.lessonId === "L1").map(c => `${c.day}_${c.period}`).sort();
    const p2 = res.assignment.filter(c => c.lessonId === "L2").map(c => `${c.day}_${c.period}`).sort();
    expect(p1).toHaveLength(2);
    expect(p2).toEqual(p1);
    const violations = checkRelation(s.relations[0], res.assignment, s);
    expect(violations.hard).toHaveLength(0);
    expect(violations.soft).toHaveLength(0);
  });
});
