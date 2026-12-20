// Bulk grid transforms (gaps #6/#7): pure-function fixtures for bulk_ops.js.
import { describe, it, expect } from "vitest";
import {
  groupBlocks, moveBlocksByOffset, swapDays, shiftDayPeriods, swapPeriods, expandParallelSets,
} from "../bulk_ops.js";

function school(over = {}) {
  return {
    daysPerWeek: 3,
    bell: { periods: [1, 2, 3, 4, 5].map((i) => ({ index: i, isTeaching: true })) },
    subjects: [{ id: "mat" }, { id: "geo" }],
    teachers: [{ id: "t1" }, { id: "t2" }],
    classes: [{ id: "c1" }, { id: "c2" }],
    classrooms: [{ id: "r1" }],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2 },
      { id: "L2", subjectId: "geo", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 2, periodsPerCard: 2, isLabDouble: true },
      { id: "L3", subjectId: "mat", teacherIds: ["t2"], classIds: ["c2"], periodsPerWeek: 1 },
    ],
    relations: [], cards: [],
    ...over,
  };
}
const key = (c) => `${c.lessonId}|${c.day}|${c.period}`;
const byId = (s) => new Map(s.lessons.map((l) => [l.id, l]));

describe("bulk_ops", () => {
  it("groupBlocks keeps a double together", () => {
    const s = school();
    const cards = [
      { lessonId: "L2", day: 0, period: 2, classroomId: "r1" },
      { lessonId: "L2", day: 0, period: 3, classroomId: "r1" },
      { lessonId: "L1", day: 0, period: 1, classroomId: "r1" },
    ];
    const blocks = groupBlocks(cards, byId(s));
    expect(blocks).toHaveLength(2);
    expect(blocks.find(b => b.lessonId === "L2").span).toBe(2);
  });

  it("move by period moves the whole double and respects locks", () => {
    const s = school();
    const cards = [
      { lessonId: "L2", day: 0, period: 2, classroomId: "r1" },
      { lessonId: "L2", day: 0, period: 3, classroomId: "r1" },
      { lessonId: "L1", day: 1, period: 1, classroomId: "r1", locked: true },
    ];
    const res = moveBlocksByOffset(s, cards, [key(cards[0]), key(cards[2])], { dPeriod: 1 });
    expect(res.moved).toBe(1);
    expect(res.skipped).toEqual([{ key: "L1|1|1", reason: "locked" }]);
    const moved = res.cards.filter(c => c.lessonId === "L2").map(c => c.period).sort();
    expect(moved).toEqual([3, 4]);
  });

  it("move skips conflicts and holidays", () => {
    const s = school({ holidays: [{ id: "h1", day: 2 }] });
    const cards = [
      { lessonId: "L1", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "L3", day: 0, period: 4, classroomId: "r1" }, // t2,c2 at P4 — shift target
      { lessonId: "L2", day: 0, period: 2, classroomId: "r1" }, // t2,c1 double P2-3 -> +1 hits L3 at P4
      { lessonId: "L2", day: 0, period: 3, classroomId: "r1" },
    ];
    const res = moveBlocksByOffset(s, cards, [key(cards[2])], { dDay: 2 });
    expect(res.moved).toBe(0);
    expect(res.skipped[0].reason).toBe("holiday");
    const res2 = moveBlocksByOffset(s, cards, [key(cards[2])], { dPeriod: 1 });
    expect(res2.moved).toBe(0);
    expect(res2.skipped[0].reason).toBe("conflict");
  });

  it("swapDays swaps whole blocks between two days", () => {
    const s = school();
    const cards = [
      { lessonId: "L1", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "L3", day: 1, period: 2, classroomId: "r1" },
    ];
    const res = swapDays(s, cards, cards.map(key), 0, 1);
    expect(res.moved).toBe(2);
    expect(res.cards.find(c => c.lessonId === "L1").day).toBe(1);
    expect(res.cards.find(c => c.lessonId === "L3").day).toBe(0);
  });

  it("shiftDayPeriods only shifts the chosen day and respects bounds", () => {
    const s = school();
    const cards = [
      { lessonId: "L1", day: 0, period: 5, classroomId: "r1" },
      { lessonId: "L3", day: 1, period: 1, classroomId: "r1" },
    ];
    const res = shiftDayPeriods(s, cards, cards.map(key), 0, 1);
    expect(res.moved).toBe(0); // P5+1 out of bell
    const res2 = shiftDayPeriods(s, cards, cards.map(key), 0, -1);
    expect(res2.moved).toBe(1);
    expect(res2.cards.find(c => c.lessonId === "L3").period).toBe(1);
  });

  it("swapPeriods leaves a double spanning both periods in place", () => {
    const s = school();
    const cards = [
      { lessonId: "L2", day: 0, period: 2, classroomId: "r1" },
      { lessonId: "L2", day: 0, period: 3, classroomId: "r1" },
      { lessonId: "L1", day: 0, period: 5, classroomId: "r1" },
    ];
    const res = swapPeriods(s, cards, cards.map(key), 2, 5);
    const l2 = res.cards.filter(c => c.lessonId === "L2").map(c => c.period).sort();
    expect(l2).toEqual([2, 3]); // spanning block unchanged
    // It still holds period 2, so the same class's L1 cannot move there.
    expect(res.cards.find(c => c.lessonId === "L1").period).toBe(5);
    expect(res.moved).toBe(0);
  });

  it("n_18 parallel siblings expand with the selection", () => {
    const s = school({
      relations: [{ typ: "n_18", classids: ["c1"], lessonids: ["L1", "L3"] }],
    });
    const cards = [
      { lessonId: "L1", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "L3", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "L2", day: 0, period: 4, classroomId: "r1" },
      { lessonId: "L2", day: 0, period: 5, classroomId: "r1" },
    ];
    const expanded = expandParallelSets(s, cards, [key(cards[0])]);
    expect(expanded.has(key(cards[1]))).toBe(true);
    expect(expanded.has(key(cards[2]))).toBe(false);
  });

  it("bulk moves never land a teacher on their supervision duty slot", () => {
    const s = school({
      classroomsupervisions: [{ id: "d1", teacherid: "t1", classroomid: "r1", day: 0, period: 3 }],
    });
    const cards = [{ lessonId: "L1", day: 0, period: 1, classroomId: "r1" }];
    const res = moveBlocksByOffset(s, cards, cards.map(key), { dPeriod: 2 });
    expect(res.moved).toBe(0);
    expect(res.skipped).toEqual([{ key: "L1|0|1", reason: "conflict" }]);
    expect(res.cards[0].period).toBe(1);
  });
});
