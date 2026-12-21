import { describe, it, expect } from "vitest";
import { solve } from "../csp_solver.js";

function makeBell(n = 6) {
  return { periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, isTeaching: true })) };
}

describe("p399 — Class minperiodsday polish & maxneedspreparation (homeworkPrepRequired)", () => {
  it("rebalances a class with minperiodsday=3 and 14 lessons across 5 days to 0 under-loaded days", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [{ id: "C1", name: "X A", timeOff: {}, constraints: { minperiodsday: "3", maxperiodsday: "4" } }],
      teachers: ["T1", "T2", "T3", "T4", "T5"].map((id) => ({ id, name: id, timeOff: {} })),
      subjects: ["S1", "S2", "S3", "S4", "S5"].map((id) => ({ id, name: id })),
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L3", classIds: ["C1"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L4", classIds: ["C1"], subjectId: "S4", teacherIds: ["T4"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L5", classIds: ["C1"], subjectId: "S5", teacherIds: ["T5"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
    };

    for (const seed of [1, 2, 3]) {
      const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed });
      expect(res.stats.unplaced).toBe(0);
      const perDay = [0, 0, 0, 0, 0];
      for (const c of res.assignment) perDay[c.day]++;
      for (const count of perDay) {
        expect(count === 0 || count >= 3).toBe(true);
        expect(count).toBeLessThanOrEqual(4);
      }
    }
  });

  it("caps homework-prep subjects per day when class.constraints.maxneedspreparation=2", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [{ id: "C1", name: "X A", timeOff: {}, constraints: { maxneedspreparation: "2" } }],
      teachers: ["T1", "T2", "T3", "T4", "T5"].map((id) => ({ id, name: id, timeOff: {} })),
      subjects: [
        { id: "S1", name: "Math", constraints: { homeworkPrepRequired: true } },
        { id: "S2", name: "Physics", constraints: { homeworkPrepRequired: true } },
        { id: "S3", name: "Chemistry", constraints: { homeworkPrepRequired: true } },
        { id: "S4", name: "Biology", constraints: { homeworkPrepRequired: true } },
        { id: "S5", name: "Art", constraints: { homeworkPrepRequired: false } },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L3", classIds: ["C1"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L4", classIds: ["C1"], subjectId: "S4", teacherIds: ["T4"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L5", classIds: ["C1"], subjectId: "S5", teacherIds: ["T5"], periodsPerWeek: 4, periodsPerCard: 1 },
      ],
    };

    const prepSubjects = new Set(["S1", "S2", "S3", "S4"]);
    const lessonById = new Map(s.lessons.map((l) => [l.id, l]));

    for (const seed of [1, 2, 3]) {
      const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed });
      expect(res.stats.unplaced).toBe(0);
      const prepPerDay = [0, 0, 0, 0, 0];
      for (const c of res.assignment) {
        if (prepSubjects.has(lessonById.get(c.lessonId).subjectId)) {
          prepPerDay[c.day]++;
        }
      }
      for (const count of prepPerDay) {
        expect(count).toBeLessThanOrEqual(2);
      }
    }
  });

  it("caps homework-prep subjects to <= 1/day when maxneedspreparation=1", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [{ id: "C1", name: "IX A", timeOff: {}, constraints: { maxneedspreparation: "1" } }],
      teachers: ["T1", "T2", "T3", "T4", "T5"].map((id) => ({ id, name: id, timeOff: {} })),
      subjects: [
        { id: "S1", name: "Math", constraints: { homeworkPrepRequired: true } },
        { id: "S2", name: "Physics", constraints: { homeworkPrepRequired: true } },
        { id: "S3", name: "Chemistry", constraints: { homeworkPrepRequired: true } },
        { id: "S4", name: "Biology", constraints: { homeworkPrepRequired: true } },
        { id: "S5", name: "PE", constraints: { homeworkPrepRequired: false } },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 1, periodsPerCard: 1 },
        { id: "L2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 1, periodsPerCard: 1 },
        { id: "L3", classIds: ["C1"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 1, periodsPerCard: 1 },
        { id: "L4", classIds: ["C1"], subjectId: "S4", teacherIds: ["T4"], periodsPerWeek: 1, periodsPerCard: 1 },
        { id: "L5", classIds: ["C1"], subjectId: "S5", teacherIds: ["T5"], periodsPerWeek: 5, periodsPerCard: 1 },
      ],
    };

    const prepSubjects = new Set(["S1", "S2", "S3", "S4"]);
    const lessonById = new Map(s.lessons.map((l) => [l.id, l]));
    const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed: 7 });
    expect(res.stats.unplaced).toBe(0);
    const prepPerDay = [0, 0, 0, 0, 0];
    for (const c of res.assignment) {
      if (prepSubjects.has(lessonById.get(c.lessonId).subjectId)) prepPerDay[c.day]++;
    }
    for (const count of prepPerDay) {
      expect(count).toBeLessThanOrEqual(1);
    }
  });
});
