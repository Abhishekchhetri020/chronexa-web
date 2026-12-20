import { expect, test } from "vitest";
import "../../state.js";
import "../../entities/dialog_shell.js";
import { planRooms } from "../room_plan.js";

// Two classes need the only lab in the same period.
function school() {
  const lesson = (id, cls, teacher) => ({ id, subjectId: "s", classIds: [cls], teacherIds: [teacher], requiredRoomIds: ["lab"], periodsPerWeek: 1, periodsPerCard: 1 });
  return {
    daysPerWeek: 1, bell: { periods: [1, 2, 3].map(index => ({ index })) },
    subjects: [{ id: "s", name: "Science" }], teachers: [{ id: "t1" }, { id: "t2" }],
    classes: [{ id: "c1", name: "1" }, { id: "c2", name: "2" }], classrooms: [{ id: "lab", name: "Lab" }], groups: [], relations: [],
    lessons: [lesson("a", "c1", "t1"), lesson("b", "c2", "t2")],
    cards: [{ lessonId: "a", day: 0, period: 1 }, { lessonId: "b", day: 0, period: 1 }],
  };
}

// Both lessons already claim their only room, so neither can be given it.
test("adding rooms keeps every lesson at its time and reports the clash", () => {
  const s = school(), before = JSON.stringify(s);
  const plan = planRooms(s, "add");
  expect(plan.changes).toHaveLength(0);
  expect(plan.failed).toHaveLength(2);
  expect(plan.cards.map(c => c.period)).toEqual([1, 1]);
  expect(JSON.stringify(s)).toBe(before);
});

test("improving moves only the lesson that has no room, into a free slot", () => {
  const s = school(), before = JSON.stringify(s);
  const plan = planRooms(s, "move");
  expect(plan.failed).toHaveLength(0);
  expect(plan.cards.every(c => c.classroomId === "lab")).toBe(true);
  expect(new Set(plan.cards.map(c => c.period)).size).toBe(2);
  expect(plan.cards.filter(c => c.period === 1)).toHaveLength(1);
  expect(JSON.stringify(s)).toBe(before);
});

test("a lesson stays put when it is locked, fixed, or its teacher has no free slot", () => {
  const locked = school();
  locked.cards[0].locked = locked.cards[1].locked = true;
  expect(planRooms(locked, "move").changes).toHaveLength(0);
  const fixed = school();
  for (const l of fixed.lessons) l.fixedPeriod = 1;
  expect(planRooms(fixed, "move").changes).toHaveLength(0);
  const full = school();
  for (const period of [2, 3]) {
    full.lessons.push({ id: "x" + period, subjectId: "s", classIds: ["c1", "c2"], teacherIds: ["t1", "t2"], periodsPerWeek: 1, periodsPerCard: 1 });
    full.cards.push({ lessonId: "x" + period, day: 0, period });
  }
  const plan = planRooms(full, "move");
  expect(plan.failed).toHaveLength(2);
  expect(plan.cards.map(c => c.period)).toEqual([1, 1, 2, 3]);
});

// Class 2 is full, so its lab lesson can only change places with another of its own.
function fullClass() {
  const s = school();
  s.teachers.push({ id: "t3" });
  s.subjects.push({ id: "m", name: "Maths" });
  s.cards[0].locked = true;
  for (const period of [2, 3]) {
    s.lessons.push({ id: "m" + period, subjectId: "m", classIds: ["c2"], teacherIds: ["t3"], periodsPerWeek: 1, periodsPerCard: 1 });
    s.cards.push({ lessonId: "m" + period, day: 0, period });
  }
  return s;
}

test("a full class swaps two of its own lessons to reach a free room", () => {
  const s = fullClass(), before = JSON.stringify(s);
  const plan = planRooms(s, "move");
  expect(plan.failed.map(c => c.lessonId)).not.toContain("b");
  expect(plan.changes).toHaveLength(2);
  expect(plan.cards[0]).toMatchObject({ lessonId: "a", period: 1 });
  expect(plan.cards[1]).toMatchObject({ lessonId: "b", classroomId: "lab" });
  // The class still has one lesson in each period.
  expect(plan.cards.slice(1).map(c => c.period).sort()).toEqual([1, 2, 3]);
  expect(JSON.stringify(s)).toBe(before);
});

test("a swap never uses a locked lesson or one whose teacher is busy at the other time", () => {
  const locked = fullClass();
  locked.cards[2].locked = locked.cards[3].locked = true;
  expect(planRooms(locked, "move").changes).toHaveLength(0);
  const busy = fullClass();
  busy.lessons.push({ id: "x", subjectId: "m", classIds: ["c1"], teacherIds: ["t3"], periodsPerWeek: 1, periodsPerCard: 1 });
  busy.cards.push({ lessonId: "x", day: 0, period: 1, locked: true });
  expect(planRooms(busy, "move").changes).toHaveLength(0);
});
