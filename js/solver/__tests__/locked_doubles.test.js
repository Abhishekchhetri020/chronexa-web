// @vitest-environment node
import { describe, expect, it } from "vitest";
import { solve } from "../csp_solver.js";
import { blockSchool } from "../card_patterns.js";
import { verifiedComplete } from "../../ui/solver_ui/result_checks.js";

/** Lesson D: two doubles a week, at Monday P3-P4 and Wednesday P5-P6, stored as an aSc file stores them. */
const school = (locks, spans = false) => {
  const rows = [[0, 3], [0, 4], [2, 5], [2, 6]].map(([day, period], i) =>
    ({ lessonId: "D", day, period, classroomId: "r", ...(locks.includes(i) ? { locked: true } : {}) }));
  return {
    daysPerWeek: 5,
    bell: { periods: Array.from({ length: 7 }, (_, i) => ({ index: i + 1, startMin: 480 + i * 40, endMin: 515 + i * 40, isTeaching: true })) },
    teachers: ["t", "u"].map((id) => ({ id, name: id, timeOff: {} })),
    classes: [{ id: "c", name: "C", timeOff: {} }],
    subjects: ["s", "q"].map((id) => ({ id, name: id })),
    classrooms: [{ id: "r", name: "R" }],
    groups: [],
    lessons: [
      { id: "D", subjectId: "s", teacherIds: ["t"], classIds: ["c"], periodsPerWeek: 4, lessonLength: 2, periodsPerCard: 2, preferredRoomId: "r" },
      { id: "Q", subjectId: "q", teacherIds: ["u"], classIds: ["c"], periodsPerWeek: 10, lessonLength: 1, periodsPerCard: 1 },
    ],
    cards: spans ? [{ ...rows[0], span: 2 }, { ...rows[2], span: 2 }] : rows,
  };
};
const starts = (result) => result.assignment.filter((a) => a.lessonId.startsWith("D")).map((a) => `${a.day}|${a.period}`).sort();

describe("locked doubles stored as one row per period", () => {
  it.each([
    ["every row", [0, 1, 2, 3]], ["only the first rows", [0, 2]], ["only the second rows", [1, 3]],
  ])("stay in place when %s is locked", (_name, locks) => {
    const result = solve(school(locks), { timeLimitMs: 3000, timeLimitSec: 3, seed: 1 });
    expect(starts(result)).toEqual(["0|3", "2|5"]);
    expect(result.stats.unplaced).toBe(0);
  }, 60_000);

  it("stay in place when Generate stored them as one row", () => {
    expect(starts(solve(school([0, 2], true), { timeLimitMs: 3000, timeLimitSec: 3, seed: 1 }))).toEqual(["0|3", "2|5"]);
  }, 60_000);

  it.each(["add_unplaced_only", "improve_only"])("%s keeps what is placed", (mode) => {
    const result = solve(school([]), { mode, timeLimitMs: 3000, timeLimitSec: 3, seed: 1 });
    expect(starts(result)).toHaveLength(2);
    if (mode === "add_unplaced_only") expect(starts(result)).toEqual(["0|3", "2|5"]);
  }, 60_000);

  it("count once when a result is checked against its locks", () => {
    const s = blockSchool(school([0, 1, 2, 3]));
    expect(s.cards.map((c) => [c.day, c.period, c.locked])).toEqual([[0, 3, true], [2, 5, true]]);
    const result = solve(school([0, 1, 2, 3]), { timeLimitMs: 3000, timeLimitSec: 3, seed: 1 });
    expect(verifiedComplete(school([0, 1, 2, 3]), result, { collectViolations: () => [] })).toBe(true);
  }, 60_000);

  it("leaves single lessons and separate doubles alone", () => {
    const s = school([]);
    s.cards = [{ lessonId: "Q", day: 0, period: 1 }, { lessonId: "Q", day: 0, period: 2 }, { lessonId: "D", day: 1, period: 1, span: 2 }];
    expect(blockSchool(s)).toBe(s);
    s.cards = [1, 2, 3, 4].map((period) => ({ lessonId: "D", day: 0, period }));
    expect(blockSchool(s).cards.map((c) => c.period)).toEqual([1, 3]);
  });
});
