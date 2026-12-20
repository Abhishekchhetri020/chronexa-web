import { expect,test } from "vitest";
import { scopedMove } from "../scoped_moves.js";
import { staggered } from "../../../../tests/fixtures/staggered-bells.js";

function demo() {
  const school=staggered("teacher",1);
  for(const l of school.lessons) {delete l.fixedDay;delete l.fixedPeriod}
  school.daysPerWeek=2;
  school.cards=[{lessonId:"a",day:0,period:1},{lessonId:"b",day:0,period:1}];
  return school;
}
const options={mode:"shift",ids:new Set(["a"]),a:0,b:1,start:1,end:1,length:1,delta:1};
test("cross-bell teacher collision blocks a shift without editing the input",()=>{
  const s=demo();
  expect(scopedMove(s,options).errors.join(" ")).toContain("overlaps");
  expect(s.cards[0].period).toBe(1);
});
test("refuse a partial double, a locked day, joint scope and edge loss",()=>{
  const s=demo();
  s.cards[0].span=2;
  expect(scopedMove(s,{...options,mode:"slots"}).errors.join(" ")).toContain("split");
  expect(scopedMove(s,options).errors.join(" ")).toContain("leave");
  s.cards[0].locked=true;
  s.lessons[0].classIds.push("b");
  const issues=scopedMove(s,{...options,mode:"days"}).errors.join(" ");
  expect(issues).toMatch(/joined/);
  expect(issues).toMatch(/locked/);
});
test("move intact double across days and reverse",()=>{
  const s=demo();
  s.cards=[{lessonId:"a",day:0,period:1,span:2}];
  const op={...options,mode:"slots",length:2};
  const plan=scopedMove(s,op);
  expect(plan.errors).toEqual([]);
  expect(plan.cards[0]).toMatchObject({day:1,period:1,span:2});
  expect(scopedMove({...s,cards:plan.cards},op).cards).toEqual(s.cards);
});

test("blocks landing on a non-teaching break period or a holiday day", () => {
  const s = demo();
  s.bell = { periods: [{ index: 1, isTeaching: true }, { index: 2, isTeaching: false }, { index: 3, isTeaching: true }] };
  s.cards = [{ lessonId: "a", day: 0, period: 1 }];
  const brk = scopedMove(s, { ...options, mode: "shift", start: 1, delta: 1 });
  expect(brk.errors.join(" ")).toContain("break");

  const s2 = demo();
  s2.holidays = [{ day: 1 }];
  s2.cards = [{ lessonId: "a", day: 0, period: 1 }];
  const hol = scopedMove(s2, { ...options, mode: "days", a: 0, b: 1 });
  expect(hol.errors.join(" ")).toContain("holiday");
});

test("lockPolicy skip keeps locked cards in place while moving unlocked cards, and blocks collisions", () => {
  const s = demo();
  s.lessons.push({ id: "a2", subjectId: "s", classIds: ["a"], teacherIds: ["t2"], periodsPerWeek: 1, periodsPerCard: 1 });
  s.teachers.push({ id: "t2", name: "T2" });
  s.cards = [
    { lessonId: "a", day: 0, period: 1, locked: true },
    { lessonId: "a2", day: 0, period: 2 },
  ];
  const swap = scopedMove(s, { ...options, mode: "days", a: 0, b: 1, lockPolicy: "skip" });
  expect(swap.errors).toEqual([]);
  expect(swap.skippedLocked).toHaveLength(1);
  expect(swap.cards.find(c => c.lessonId === "a")).toMatchObject({ day: 0, period: 1, locked: true });
  expect(swap.cards.find(c => c.lessonId === "a2")).toMatchObject({ day: 1, period: 2 });

  // Shifting a2 earlier onto locked a at P1 must still block on class collision
  const collide = scopedMove(s, { ...options, mode: "shift", a: 0, start: 2, delta: -1, lockPolicy: "skip" });
  expect(collide.errors.length).toBeGreaterThan(0);
});

test("disjoint terms allow shifting onto the same period while same-term lessons block", () => {
  const s = demo();
  s.terms = [{ id: "tm1", name: "T1" }, { id: "tm2", name: "T2" }];
  s.termsDefs = [{ id: "td1", bits: "10" }, { id: "td2", bits: "01" }];
  s.lessons[0].termsDefId = "td1";
  s.lessons.push({ id: "a2", subjectId: "s", classIds: ["a"], teacherIds: ["t2"], termsDefId: "td2", periodsPerWeek: 1, periodsPerCard: 1 });
  s.teachers.push({ id: "t2", name: "T2" });
  s.cards = [
    { lessonId: "a", day: 0, period: 1 },
    { lessonId: "a2", day: 0, period: 2 },
  ];
  const ok = scopedMove(s, { ...options, mode: "shift", a: 0, start: 2, delta: -1 });
  expect(ok.errors).toEqual([]);
  expect(ok.cards.find(c => c.lessonId === "a2").period).toBe(1);

  // Now put both on td1 -> must block
  s.lessons.find(l => l.id === "a2").termsDefId = "td1";
  const bad = scopedMove(s, { ...options, mode: "shift", a: 0, start: 2, delta: -1 });
  expect(bad.errors.length).toBeGreaterThan(0);
});

test("a period of a lesson never lands on another, locked period of the same lesson", () => {
  const school = {
    daysPerWeek: 2, bell: { periods: [{ index: 1 }, { index: 2 }] }, relations: [], groups: [], classrooms: [],
    subjects: [{ id: "s", name: "English" }], teachers: [{ id: "t" }], classes: [{ id: "c", name: "I A" }],
    lessons: [{ id: "l", subjectId: "s", classIds: ["c"], teacherIds: ["t"], periodsPerWeek: 2, periodsPerCard: 1 }],
    cards: [{ lessonId: "l", day: 0, period: 1 }, { lessonId: "l", day: 1, period: 1, locked: true }],
  };
  const plan = scopedMove(school, { mode: "days", a: 0, b: 1, ids: new Set(["c"]), lockPolicy: "skip" });
  expect(plan.skippedLocked).toHaveLength(1);
  expect(plan.errors.join()).toContain("already has a card there");
});
