// A lesson is fully placed when its periods are, however its doubles are stored.
import { expect, it } from "vitest";
import "../js/ui/components/verification_panel_pro.js";

const missing = (periodsPerWeek, cards, extra = {}) => {
  const school = {
    daysPerWeek: 5, bell: { periods: [1, 2, 3, 4].map(index => ({ index })) }, relations: [], teachers: [{ id: "T", name: "T" }],
    classes: [{ id: "C", name: "I A", ...extra }], subjects: [{ id: "S", name: "Lab" }], classrooms: [],
    lessons: [{ id: "L", subjectId: "S", classIds: ["C"], teacherIds: ["T"], periodsPerWeek, periodsPerCard: 2, lessonLength: 2, isLabDouble: true }],
    cards: cards.map(([day, period, span]) => ({ lessonId: "L", day, period, ...(span ? { span } : {}) })),
  };
  return window.VerificationPro.collectViolations(school).filter(v => ["coverage", "class teacher"].includes(v.type)).map(v => v.message);
};

it.each([
  ["one row per period (imported)", 4, [[0, 1], [0, 2], [2, 3], [2, 4]]],
  ["one row per block (generated)", 4, [[0, 1], [2, 3]]],
  ["rows with their own length", 4, [[0, 1, 2], [2, 3, 2]]],
  ["two doubles side by side", 4, [[0, 1], [0, 2], [0, 3], [0, 4]]],
])("accepts complete doubles: %s", (_name, perWeek, cards) => {
  expect(missing(perWeek, cards)).toEqual([]);
});

it("still reports lessons that are missing or placed too often", () => {
  expect(missing(4, [[0, 1], [0, 2]])).toEqual([expect.stringContaining("1 of 2 sessions")]);
  expect(missing(4, [])).toEqual([expect.stringContaining("0 of 2 sessions")]);
  expect(missing(2, [[0, 1], [2, 3]])).toEqual([expect.stringContaining("2 of 1 sessions")]);
});

it("does not count a double's second row as the period after it", () => {
  const teacher = { teacherId: "T", constraints: { classTeacherPos: [[["0110", "0000", "0000", "0000", "0000"]]] } };
  expect(missing(2, [[0, 1], [0, 2]], teacher)).toEqual([expect.stringContaining("period 3")]);
});
