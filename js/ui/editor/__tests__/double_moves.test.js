// @vitest-environment node
import { describe, expect, it } from "vitest";
import { moveBlocksByOffset, shiftDayPeriods, swapPeriods } from "../bulk_ops.js";

const bell = { periods: Array.from({ length: 6 }, (_, i) => ({ index: i + 1, isTeaching: true })) };
const entity = (id) => ({ id, timeOff: {} });
/** Double D sits on Monday P3-P4; single Q on Tuesday P4 and Monday P6. */
const make = (rows) => ({
  daysPerWeek: 5, bell, relations: [], groups: [], classrooms: [],
  teachers: ["t", "u"].map(entity), classes: [entity("c")], subjects: [{ id: "s" }],
  lessons: [
    { id: "D", subjectId: "s", teacherIds: ["t"], classIds: ["c"], periodsPerWeek: 2, lessonLength: 2, periodsPerCard: 2 },
    { id: "Q", subjectId: "s", teacherIds: ["u"], classIds: ["c"], periodsPerWeek: 2, lessonLength: 1, periodsPerCard: 1 },
  ],
  cards: [...rows.map((period) => ({ lessonId: "D", day: 0, period })), { lessonId: "Q", day: 1, period: 4 }, { lessonId: "Q", day: 0, period: 6 }],
});

describe.each([["one row per period, as a file stores it", [3, 4]], ["one row, as Generate stores it", [3]]])("a double stored as %s", (_name, rows) => {
  const s = make(rows), keys = rows.map((p) => `D|0|${p}`);
  const start = (r) => r.cards.filter((c) => c.lessonId === "D").map((c) => `${c.day}|${c.period}`)[0];

  it("is not moved where its second period would clash", () => {
    const r = moveBlocksByOffset(s, s.cards, keys, { dDay: 1 });
    expect([r.moved, r.skipped.map((x) => x.reason), start(r)]).toEqual([0, ["conflict"], "0|3"]);
  });
  it("is not moved past the end of the day", () => {
    expect(moveBlocksByOffset(s, s.cards, keys, { dPeriod: 3 }).skipped.map((x) => x.reason)).toEqual(["outside-grid"]);
    expect(swapPeriods(s, s.cards, keys, 3, 6).skipped.map((x) => x.reason)).toEqual(["outside-grid"]);
  });
  it("moves where both periods are free", () => {
    expect(start(moveBlocksByOffset(s, s.cards, keys, { dDay: 2 }))).toBe("2|3");
    expect(start(shiftDayPeriods(s, s.cards, keys, 0, -2))).toBe("0|1");
  });
});
