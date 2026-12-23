import { describe, expect, it } from "vitest";
import { checkPlacement, checkTogether } from "../constraints.js";

// 8 classes, 6 days, 7 periods; every fifth lesson is a double. Cards land by a
// fixed random sequence, so teachers, rooms and classes clash in many places.
function school(extra) {
  let seed = 7;
  const rnd = n => (seed = (seed * 16807) % 2147483647) % n;
  const row = (id, more) => ({ id, name: id, ...more });
  const s = {
    bell: { periods: [1, 2, 3, 4, 5, 6, 7].map(index => ({ index, isTeaching: true })) },
    classes: Array.from({ length: 8 }, (_, i) => row("c" + i, { classTeacherId: "t" + i })),
    teachers: Array.from({ length: 10 }, (_, i) => row("t" + i, { maxPerDay: 3 })),
    subjects: Array.from({ length: 6 }, (_, i) => row("s" + i)),
    classrooms: Array.from({ length: 4 }, (_, i) => row("r" + i, { buildingId: "b" + (i % 2) })),
    lessons: Array.from({ length: 48 }, (_, i) => ({
      id: "l" + i, classIds: ["c" + (i % 8)], teacherIds: ["t" + rnd(10)], subjectId: "s" + (i % 6),
      periodsPerWeek: 4, lessonLength: i % 5 ? 1 : 2,
    })),
    cards: [],
  };
  if (extra) {
    s.weeks = [row("w1"), row("w2")];
    s.weeksDefs = [{ id: "odd", bits: "10" }, { id: "even", bits: "01" }];
    s.lessons.forEach((l, i) => { if (i % 4 === 0) l.weeksDefId = i % 8 ? "odd" : "even"; });
    s.settings = { classInOneBuildingPerDay: true };
  }
  for (const l of s.lessons) for (let n = 0; n < 4; n++) {
    const card = { id: l.id + n, lessonId: l.id, day: rnd(6), period: 1 + rnd(7), classroomId: rnd(2) ? "r" + rnd(4) : null };
    s.cards.push(card);
    if (l.lessonLength === 2 && n % 2) s.cards.push({ ...card, id: card.id + "b", period: card.period + 1 });
  }
  return s;
}

describe("checking a whole timetable in one pass", () => {
  for (const extra of [false, true]) it(`gives the same answers as one check at a time (${extra ? "two weeks, two buildings" : "plain"})`, () => {
    const s = school(extra);
    const all = () => s.cards.flatMap(c => [
      checkPlacement(s, c.lessonId, c.day, c.period, c.classroomId, c),
      checkPlacement(s, c.lessonId, (c.day + 1) % 6, c.period, c.classroomId),
    ]);
    const alone = all();
    expect(alone.filter(r => r.hard.length).length).toBeGreaterThan(100);
    expect(checkTogether(s, all)).toEqual(alone);
  });

  it("sees a change made after the pass, and never mixes up two schools", () => {
    const s = school(false), [a] = s.cards;
    const ask = x => checkPlacement(x, a.lessonId, a.day, a.period, a.classroomId, a);
    const empty = { ...s, cards: [a] };
    const [crowded, inside] = checkTogether(s, () => [ask(s), ask(empty)]);
    expect(crowded.hard.length).toBeGreaterThan(0);
    expect(inside).toEqual(ask(empty));
    s.cards.length = 1;
    expect(checkTogether(s, () => ask(s))).toEqual(ask(empty));
    expect(() => checkTogether(s, () => { throw new Error("stop"); })).toThrow("stop");
    s.cards.push({ ...a, id: "again", lessonId: "l8", period: a.period });
    expect(ask(s).hard).not.toEqual(ask(empty).hard);
  });
});
