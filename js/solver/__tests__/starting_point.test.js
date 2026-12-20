// @vitest-environment node
import { describe, expect, it } from "vitest";
import { startingPoint } from "../../ui/solver_ui/result_checks.js";

const lesson = (id, lessonLength = 1) => ({ id, lessonLength, periodsPerWeek: lessonLength });
const at = (lessonId, day, period, more = {}) => ({ lessonId, day, period, classroomId: null, ...more });

describe("where the second solver starts", () => {
  const school = { lessons: [lesson("A"), lesson("B"), lesson("D", 2)], cards: [at("A", 0, 1, { locked: true }), at("B", 0, 2), at("D", 1, 1), at("D", 1, 2)] };

  it("uses the timetable on screen when it places more, one start for each double and no locks", () => {
    expect(startingPoint(school, { assignment: [at("A", 2, 1), at("B", 2, 2)] })).toEqual([at("A", 0, 1), at("B", 0, 2), at("D", 1, 1)]);
    expect(startingPoint(school, null)).toHaveLength(3);
  });
  it("keeps the draft when it places as much or more", () => {
    const full = [at("A", 2, 1), at("B", 2, 2), at("D", 2, 3)];
    expect(startingPoint(school, { assignment: full })).toBe(full);
    expect(startingPoint({ ...school, cards: [] }, { assignment: full.slice(0, 1) })).toEqual(full.slice(0, 1));
    expect(startingPoint({ lessons: [], cards: [] }, null)).toEqual([]);
  });
  it("ignores unplaced cards and cards of deleted lessons", () => {
    const cards = [at("A", 0, 1), { lessonId: "B" }, at("gone", 0, 3)];
    expect(startingPoint({ ...school, cards }, { assignment: [] })).toEqual([at("A", 0, 1)]);
  });
});
