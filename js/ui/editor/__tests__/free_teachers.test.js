// Gap #18 fixtures: available-teachers computation (free = not teaching,
// not on duty, not time-off; optional subject filter).
import { describe, it, expect } from "vitest";
import { computeFreeTeachers, freeTeacherSlotRows, freeTeacherGridRows } from "../../io/free_teachers.js";

const BELL = {
  periods: [
    { index: 1, isTeaching: true },
    { index: 2, isTeaching: true },
    { index: 3, isTeaching: false },
    { index: 4, isTeaching: true },
  ],
};

function school(over = {}) {
  return {
    daysPerWeek: 2,
    bell: BELL,
    subjects: [{ id: "mat", name: "Maths" }, { id: "geo", name: "Geom" }],
    teachers: [
      { id: "t1", name: "Ann", subjects: ["mat"], timeOff: { "0_4": "unavailable" } },
      { id: "t2", name: "Bob", subjects: ["geo"], timeOff: {} },
      { id: "t3", name: "Cat", subjects: ["mat", "geo"], timeOff: {} },
    ],
    classes: [{ id: "c1", name: "5A" }],
    classrooms: [{ id: "r1", name: "R1" }],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L2", subjectId: "geo", teacherIds: ["t3"], classIds: ["c1"], periodsPerWeek: 2, periodsPerCard: 2, isLabDouble: true },
    ],
    cards: [
      { lessonId: "L1", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "L2", day: 1, period: 1, classroomId: "r1" }, // double stored once: occupies P1-P2
    ],
    classroomsupervisions: [
      { id: "s1", classroomid: "r1", teacherid: "t2", day: 0, period: 2 },
    ],
    ...over,
  };
}

describe("computeFreeTeachers (gap #18)", () => {
  it("excludes teaching (span-expanded), duty and time-off teachers", () => {
    const data = computeFreeTeachers(school());
    const slot = (d, p) => data.slots.find(s => s.day === d && s.period === p);
    // Mon P1: t1 teaches -> free = t2,t3
    expect(slot(0, 1).free.map(t => t.id).sort()).toEqual(["t2", "t3"]);
    // Mon P2: t2 on duty -> free = t1,t3
    expect(slot(0, 2).free.map(t => t.id).sort()).toEqual(["t1", "t3"]);
    expect(slot(0, 2).duty.map(t => t.id)).toEqual(["t2"]);
    // Mon P4: t1 time-off -> free = t2,t3
    expect(slot(0, 4).free.map(t => t.id).sort()).toEqual(["t2", "t3"]);
    expect(slot(0, 4).off.map(t => t.id)).toEqual(["t1"]);
    // Tue P2: t3's double spans P1-P2 -> t3 teaching
    expect(slot(1, 2).teaching.map(t => t.id)).toEqual(["t3"]);
    // Break period P3 is not a teaching slot: nobody listed there
    expect(data.periods).toEqual([1, 2, 4]);
  });

  it("subject filter keeps only teachers of that subject", () => {
    const data = computeFreeTeachers(school(), { subjectId: "geo" });
    expect(data.teachers.map(t => t.id).sort()).toEqual(["t2", "t3"]);
    const slot = data.slots.find(s => s.day === 0 && s.period === 1);
    expect(slot.free.map(t => t.id).sort()).toEqual(["t2", "t3"]);
  });

  it("sheet rows render slot lists and the teacher grid", () => {
    const data = computeFreeTeachers(school());
    const slotRows = freeTeacherSlotRows(data);
    expect(slotRows[0]).toEqual(["Day", "Period", "Free teachers", "Count", "On duty", "Time off"]);
    const monP1 = slotRows.find(r => r[0] === "Mon" && r[1] === "P1");
    expect(monP1[2]).toContain("Bob");
    expect(monP1[2]).not.toContain("Ann");
    const grid = freeTeacherGridRows(data);
    const annMon = grid.find(r => r[0] === "Ann" && r[1] === "Mon");
    expect(annMon).toEqual(["Ann", "Mon", "booked", "free", "off"]);
  });
});
