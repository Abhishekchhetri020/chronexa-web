import { describe, it, expect } from "vitest";
import { solve, __test_internals } from "../csp_solver.js";
const { buildModel } = __test_internals;
import { findRow, enforcedBy } from "../constraint_keys.js";

function baseSchool({ classConstraints = {}, subjectConstraints = {}, lessons }) {
  return {
    days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    periods: [
      { index: 1, name: "1" },
      { index: 2, name: "2" },
      { index: 3, name: "3" },
      { index: 4, name: "4" },
    ],
    subjects: [
      { id: "s1", name: "Math", constraints: subjectConstraints },
      { id: "s2", name: "Science", constraints: {} },
    ],
    teachers: [
      { id: "t1", name: "T1" },
      { id: "t2", name: "T2" },
    ],
    classes: [
      { id: "c1", name: "I A", constraints: classConstraints },
    ],
    classrooms: [{ id: "r1", name: "Room 1" }],
    lessons,
    relations: [],
  };
}

describe("p403: class.maxdaysweek & subject.cardDistribution across solvers", () => {
  it("constraint_keys registers both class.maxdaysweek and subject.cardDistribution as enforced across js, wasm, and cloud", () => {
    const rMax = findRow("class", "maxdaysweek");
    expect(rMax).toBeTruthy();
    expect(rMax.uiOnly).toBeUndefined();
    expect(enforcedBy(rMax)).toEqual(["js", "wasm", "cloud"]);

    const rDist = findRow("subject", "cardDistribution");
    expect(rDist).toBeTruthy();
    expect(rDist.uiOnly).toBeUndefined();
    expect(enforcedBy(rDist)).toEqual(["js", "wasm", "cloud"]);
  });

  it("JS CSP enforces class.constraints.maxdaysweek (concentrates a 6-period class into <= 2 days)", () => {
    const school = baseSchool({
      classConstraints: { maxdaysweek: 2 },
      subjectConstraints: { cardDistribution: "none" },
      lessons: [
        { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 3, duration: 1 },
        { id: "l2", subjectId: "s2", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 3, duration: 1 },
      ],
    });
    // Allow s2 to stack on 2 days too
    school.subjects[1].constraints = { cardDistribution: "none" };
    const model = buildModel(school);
    expect(model.classMaxDaysWeek[0]).toBe(2);

    const out = solve(school, { maxSeconds: 3 });
    expect(out.assignment.length).toBe(6);
    const activeDays = new Set(out.assignment.map((a) => a.day));
    expect(activeDays.size).toBeLessThanOrEqual(2);
  });

  it("JS CSP subject.constraints.cardDistribution='ideal+' avoids adjacent days for a 2/wk subject", () => {
    const school = baseSchool({
      subjectConstraints: { cardDistribution: "ideal+" },
      lessons: [
        { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2, duration: 1 },
      ],
    });
    const model = buildModel(school);
    expect(model.subjectCardDistMode[0]).toBe(4);
    expect(model.subjectCardDistWeight[0]).toBe(2.0);

    const out = solve(school, { maxSeconds: 3 });
    expect(out.assignment.length).toBe(2);
    const days = out.assignment.map((a) => a.day).sort((a, b) => a - b);
    expect(days[1] - days[0]).toBeGreaterThanOrEqual(2);
  });

  it("JS CSP subject.constraints.cardDistribution='none' removes soft spread penalty and auto-genesis cap", () => {
    const school = baseSchool({
      subjectConstraints: { cardDistribution: "none" },
      lessons: [
        { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 4, duration: 1 },
      ],
    });
    const model = buildModel(school);
    expect(model.subjectCardDistMode[0]).toBe(0);
    expect(model.subjectCardDistWeight[0]).toBe(0.0);
    const out = solve(school, { maxSeconds: 2 });
    expect(out.assignment.length).toBe(4);
    expect(out.violations?.subjectDistribution || 0).toBe(0);
  });
});
