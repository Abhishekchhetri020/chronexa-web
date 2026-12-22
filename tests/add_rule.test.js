// "Add a rule" must write data the solver really obeys.
// @vitest-environment jsdom
import { it, expect } from "vitest";
import { classTeacherFirst, closedTimes, tooTight } from "../js/ui/components/add_rule.js";
import { solve } from "../js/solver/csp_solver.js";

const school = () => ({
  daysPerWeek: 2, periodsPerDay: 4, relations: [], classrooms: [], cards: [],
  bell: { periods: [1, 2, 3, 4].map(i => ({ index: i, label: String(i), startMin: 440 + i * 40, endMin: 480 + i * 40, isTeaching: true })) },
  subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "Art" }],
  teachers: [{ id: "t1", name: "Asha" }, { id: "t2", name: "Ravi" }],
  classes: [{ id: "c1", name: "VI", teacherId: "t1" }, { id: "c2", name: "VII" }],
  lessons: [
    { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2, periodsPerCard: 1 },
    { id: "l2", subjectId: "s2", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 4, periodsPerCard: 1 },
  ],
});
const run = s => solve(s, { seed: 1, timeLimitSec: 2 }).assignment;

it("keeps a subject inside the periods it is allowed", () => {
  const s = school();
  s.subjects[0].timeOff = closedTimes(s, s.subjects[0], "until", 1, 2);
  expect(s.subjects[0].timeOff).toEqual([[0, 2, 2, 2], [0, 2, 2, 2]]);
  expect(tooTight(s, "subjects", s.subjects[0], s.subjects[0].timeOff)).toBe("");
  const cards = run(s);
  expect(cards).toHaveLength(6);
  expect(cards.filter(c => c.lessonId.startsWith("l1")).map(c => c.period)).toEqual([1, 1]);
});

it("keeps a teacher off a day and keeps older restrictions", () => {
  const s = school();
  s.teachers[0].timeOff = { "1_1": "blocked", "1_2": "conditional" };
  s.teachers[0].timeOff = closedTimes(s, s.teachers[0], "notday", 0, 2);
  expect(s.teachers[0].timeOff).toEqual([[2, 2, 2, 2], [2, 1, 0, 0]]);
  expect(run(s).filter(c => c.lessonId.startsWith("l1")).every(c => c.day === 1)).toBe(true);
});

it("a short day's last period is its own last period", () => {
  const s = school();
  s.bells = [{ id: "short", periods: [{ index: 1 }, { index: 2 }] }];
  s.weekdayBellIds = { 1: "short" };
  expect(closedTimes(s, {}, "notlast", 0, 1)).toEqual([[0, 0, 0, 1], [0, 1, 0, 0]]);
});

it("refuses a rule that leaves too few periods", () => {
  const s = school();
  expect(tooTight(s, "teachers", s.teachers[1], closedTimes(s, s.teachers[1], "until", 1, 2))).toMatch(/4 periods a week.*only 2 open/);
  expect(tooTight(s, "teachers", s.teachers[1], closedTimes(s, s.teachers[1], "until", 1, 1))).toBe("");
});

it("puts the class teacher in period 1 and skips classes without one", () => {
  const s = school();
  expect(classTeacherFirst(s, s.classes, 2)).toBe(1);
  expect(s.classes[0].constraints).toEqual({ classTeacherPos: [[["1000", "1000"]]], teacherPositionMode: "mandatory" });
  expect(s.classes[1].constraints).toBeUndefined();
  expect(run(s).filter(c => c.period === 1).every(c => c.lessonId.startsWith("l1"))).toBe(true);
});
