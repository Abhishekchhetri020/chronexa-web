import { solve } from "../js/solver/csp_solver.js";
import { it, expect } from "vitest";
import { periodCount, resizePeriods, gridSizeError } from "../js/ui/entities/school_grid.js";

function school() {
  return {
    daysPerWeek: 6, settings: { periodsPerDay: 8 },
    bell: { id: "main", periods: [
      { index: 1, label: "First", startMin: 480, endMin: 520 },
      { index: 2, label: "Second", startMin: 520, endMin: 565 },
    ] },
    bells: [{ id: "short", periods: [{ index: 1 }] }, { id: "main", periods: [] }],
    weekdayBellIds: { 5: "short" },
    breaks: [{ starttime: "09:25", endtime: "09:40" }],
  };
}

it("uses actual periods, preserves the short day and appends after break", () => {
  const s = school();
  expect(periodCount(s)).toBe(2);
  const original = s.bell.periods;
  resizePeriods(s, 3);
  expect(s.bell.periods.slice(0, 2)).toEqual(original);
  expect(s.bell.periods[2]).toMatchObject({ index: 3, startMin: 580, endMin: 625, isTeaching: true });
  expect(s.bells[0].periods).toEqual([{ index: 1 }]);
  expect(s.bells[1].periods[2]).toMatchObject({ starttime: "09:40", endtime: "10:25" });
  expect([s.settings.periodsPerDay, s.periodsPerDay]).toEqual([3, 3]);
});

it("protects occupied days and the second period of a double lesson", () => {
  const s = school();
  s.cards = [{ day: 5, period: 1, lessonId: "double" }];
  s.lessons = [{ id: "double", periodsPerCard: 2 }];
  expect(gridSizeError(s, 5, 2)).toMatch(/Move/);
  expect(gridSizeError(s, 6, 1)).toMatch(/Move/);
  expect(gridSizeError(s, 7, 3)).toBe("");
  s.cards = [];
  expect(gridSizeError(s, 6, 1)).toBe("");
  resizePeriods(s, 1);
  expect(s.bell.periods.map(p => p.label)).toEqual(["First"]);
});

it("protects occupied slots when only the period count exists", () => {
  expect(gridSizeError({ periodsPerDay: 8, cards: [{ day: 0, period: 8 }] }, 6, 7)).toMatch(/Move/);
});

it("lets the JS solver use the new period on the seventh day", () => {
  const s = {
    ...school(), daysPerWeek: 7, cards: [], classrooms: [], groups: [], relations: [],
    classes: [{ id: "c" }], teachers: [{ id: "t" }], subjects: [{ id: "s" }],
    lessons: [{ id: "l", classIds: ["c"], teacherIds: ["t"], subjectId: "s",
      periodsPerWeek: 1, periodsPerCard: 1, fixedDay: 6, fixedPeriod: 3 }],
  };
  resizePeriods(s, 3);
  const result = solve(s, { timeLimitSec: 1, warmStart: false, disableLearning: true });
  expect(result.assignment).toMatchObject([{ lessonId: "l", day: 6, period: 3 }]);
});
