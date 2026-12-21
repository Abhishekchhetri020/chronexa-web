import { describe, it, expect } from "vitest";
import { solve } from "../csp_solver.js";
import { limitViolations } from "../relaxed_report.js";

function makeBell(n = 6) {
  return { periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, isTeaching: true })) };
}

describe("p398 — Teacher lessonsPerDayMin (teacherMinPerDay) solver enforcement", () => {
  it("clusters a part-time teacher's 6/wk load onto active days with >= 2 lessons/day (0 under-loaded days)", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [
        { id: "C1", name: "VI A", timeOff: {} },
        { id: "C2", name: "VI B", timeOff: {} },
      ],
      subjects: [
        { id: "S1", name: "Math" },
        { id: "S2", name: "Sci" },
      ],
      teachers: [
        {
          id: "T1",
          name: "Mr. Visiting",
          timeOff: {},
          constraints: { lessonsPerDayMin: 2, lessonsPerDayMax: 3 },
        },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L2", classIds: ["C2"], subjectId: "S2", teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
      ],
    };

    const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed: 42 });
    expect(res.stats.unplaced).toBe(0);
    const byDay = {};
    for (const c of res.assignment) byDay[c.day] = (byDay[c.day] || 0) + 1;
    for (const count of Object.values(byDay)) {
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(3);
    }
    const relaxed = limitViolations({ ...s, cards: res.assignment });
    const minViol = (relaxed || []).filter(v => /Min lessons per day/i.test(v.label || v.rule || ""));
    expect(minViol).toHaveLength(0);
  });

  it("supports top-level teacher.minPerDay override with 0 single-period days", () => {
    const s = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [
        { id: "C1", name: "VI A", timeOff: {} },
        { id: "C2", name: "VI B", timeOff: {} },
        { id: "C3", name: "VI C", timeOff: {} },
      ],
      subjects: [
        { id: "S1", name: "Art" },
        { id: "S2", name: "Music" },
      ],
      teachers: [
        { id: "T1", name: "Ms. Art", minPerDay: 2, maxPerDay: 4, timeOff: {} },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L2", classIds: ["C2"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L3", classIds: ["C3"], subjectId: "S2", teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
    };

    const res = solve(s, { mode: "generate", timeBudgetMs: 2500, seed: 43 });
    expect(res.stats.unplaced).toBe(0);
    const byDay = {};
    for (const c of res.assignment) byDay[c.day] = (byDay[c.day] || 0) + 1;
    for (const count of Object.values(byDay)) {
      expect(count).toBeGreaterThanOrEqual(2);
    }
  });
});
