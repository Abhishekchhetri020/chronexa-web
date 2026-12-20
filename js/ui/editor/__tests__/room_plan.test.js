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
