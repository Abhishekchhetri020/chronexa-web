// Gap #5 fixtures: holidays + week/term slice clash semantics in the JS CSP
// and verification (constraints.js).
import { describe, it, expect } from "vitest";
import { __test_internals, solve } from "../csp_solver.js";
import { holidayViolations, checkPlacement } from "../constraints.js";
const { buildModel, makeState, canPlace } = __test_internals;

const BELL = {
  id: "b5", name: "5-period",
  periods: [1, 2, 3, 4, 5].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function school(over = {}) {
  return {
    schoolName: "Holidays fixture",
    daysPerWeek: 3, periodsPerDay: 5, bell: BELL, bells: [BELL],
    subjects: [{ id: "mat", name: "Maths" }, { id: "geo", name: "Geom" }],
    teachers: [
      { id: "t1", name: "T1", subjects: ["mat", "geo"], timeOff: {} },
      { id: "t2", name: "T2", subjects: ["mat"], timeOff: {} },
    ],
    classes: [{ id: "c1", name: "5A", grade: "5", bellId: "b5" }],
    classrooms: [{ id: "r1", name: "R1", tags: [] }],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2 },
      { id: "L2", subjectId: "geo", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
    ],
    relations: [], cards: [],
    ...over,
  };
}

describe("holidays (gap #5)", () => {
  it("canPlace rejects holiday weekday for scoped lessons, allows others", () => {
    const s = school({ holidays: [{ id: "h1", name: "Break", day: 1 }] }); // Tue blocked
    const m = buildModel(s), st = makeState(m);
    expect(canPlace(m, st, 0, 0 * 5 + 0, 0)).toBeNull();        // Mon ok
    expect(canPlace(m, st, 0, 1 * 5 + 0, 0)).not.toBeNull();    // Tue blocked
    expect(canPlace(m, st, 0, 2 * 5 + 0, 0)).toBeNull();        // Wed ok
  });

  it("solve() keeps the holiday empty", () => {
    const s = school({ holidays: [{ id: "h1", name: "Break", day: 1 }] });
    const res = solve(s, { timeLimitSec: 10, seed: 5 });
    expect(res.assignment.length).toBeGreaterThan(0);
    expect(res.assignment.some(c => c.day === 1)).toBe(false);
  });

  it("verification flags holiday placements (strict)", () => {
    const s = school({ holidays: [{ id: "h1", name: "Break", day: 1 }] });
    s.cards = [{ lessonId: "L1", day: 1, period: 1, classroomId: "r1" }];
    const vs = holidayViolations(s);
    expect(vs).toHaveLength(1);
    expect(vs[0].importance).toBe("strict");
    const cp = checkPlacement(s, "L1", 1, 1, "r1");
    expect(cp.hard.some(h => /holiday/i.test(h))).toBe(true);
  });

  it("term-scoped holiday blocks only that term's slice", () => {
    const s = school({
      terms: [{ id: "0", name: "Term 1" }, { id: "1", name: "Term 2" }],
      termsDefs: [
        { id: "T1", name: "Term 1", bits: "10" },
        { id: "T2", name: "Term 2", bits: "01" },
        { id: "TALL", name: "All", bits: "11" },
      ],
      holidays: [{ id: "h1", name: "Break", day: 0, termIndex: 0 }],
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, termsDefId: "T1" },
        { id: "L2", subjectId: "geo", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, termsDefId: "T2" },
      ],
    });
    const m = buildModel(s), st = makeState(m);
    expect(canPlace(m, st, 0, 0, 0)).not.toBeNull(); // L1 term1 Mon blocked
    expect(canPlace(m, st, 1, 0, 0)).toBeNull();     // L2 term2 Mon allowed
    expect(canPlace(m, st, 0, 5, 0)).toBeNull();     // L1 Tue allowed
  });
});

describe("week/term slices (gap #5)", () => {
  it("same-teacher same-slot allowed across disjoint weeks, blocked within a week", () => {
    const s = school({
      weeks: [{ id: "0", name: "Week A" }, { id: "1", name: "Week B" }],
      weeksDefs: [
        { id: "WA", name: "Week A", bits: "10" },
        { id: "WB", name: "Week B", bits: "01" },
      ],
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, weeksDefId: "WA" },
        { id: "L2", subjectId: "geo", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, weeksDefId: "WB" },
        { id: "L3", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, weeksDefId: "WA" },
      ],
    });
    const m = buildModel(s), st = makeState(m);
    const { applyPlacement } = __test_internals;
    applyPlacement(m, st, 0, 0, 0, null); // L1 Week A Mon P1
    expect(canPlace(m, st, 1, 0, 0)).toBeNull();       // L2 Week B same slot: disjoint slices, ok
    expect(canPlace(m, st, 2, 0, 0)).not.toBeNull();   // L3 Week A same slot+teacher: clash
  });
});
