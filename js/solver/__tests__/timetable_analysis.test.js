import { test, expect } from "vitest";
import { minimize, extendedTests, analyzeGeneration } from "../timetable_analysis.js";

function school() {
  return {
    daysPerWeek: 1,
    bell: { periods: [1, 2, 3].map(index => ({ index, isTeaching: true })) },
    teachers: [{ id: "t" }], classes: [{ id: "c" }], classrooms: [],
    subjects: [{ id: "s" }], settings: {}, cards: [],
    lessons: [{ id: "l", subjectId: "s", teacherIds: ["t"], classIds: ["c"], periodsPerWeek: 1 }],
    relations: ["first", "last"].map(positions => ({ typ: "n_16", positions, subjectids: ["s"] })),
  };
}

test("bisects first, then removes individual rows from a conflict spanning both halves", () => {
  const calls = [];
  expect(minimize([0, 1, 2, 3, 4, 5], group => {
    calls.push(group);
    return group.includes(0) && group.includes(4);
  })).toEqual([0, 4]);
  expect(calls.slice(0, 2)).toEqual([[0, 1, 2], [3, 4, 5]]);
});

test("disabled rows stay disabled, and a failed baseline is not blamed on a relation", () => {
  const s = school();
  s.relations[0].disabled = true;
  expect(extendedTests(s, () => {})).toEqual({ complete: true });
  s.lessons[0].periodsPerWeek = 6;
  expect(extendedTests(s, () => {})).toEqual({ baselineFailed: true });
});

test("counts each teacher once per run and preserves legacy row indices", () => {
  const s = school();
  s.relations.unshift({ disabled: true });
  s.lessons.push({ ...s.lessons[0], id: "other" });
  const before = structuredClone(s);
  const report = analyzeGeneration(s, () => {});
  expect(report.teachers).toEqual([["t", report.runs]]);
  expect(report.lessons).toHaveLength(2);
  expect(report.lessons.flatMap(l => l.blockers)).not.toContain(0);
  expect(s).toEqual(before);
});
