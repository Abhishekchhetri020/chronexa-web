import { expect, test } from "vitest";
import { testRelations } from "../relation_test.js";

function schoolFor(relations) {
  return {
    daysPerWeek: 2,
    bell: { periods: [1, 2, 3].map(index => ({ index })) },
    teachers: [{ id:"ta" }, { id:"tb" }],
    classes: [{ id:"ca" }, { id:"cb" }],
    classrooms: [{ id:"r1" }],
    subjects: [{ id:"a" }, { id:"b" }],
    lessons: [
      { id:"A", subjectId:"a", teacherIds:["ta"], classIds:["ca"], periodsPerWeek:1 },
      { id:"B", subjectId:"b", teacherIds:["tb"], classIds:["cb"], periodsPerWeek:1 },
    ],
    relations,
  };
}

const order = { id:"order", typ:"n_6", subjectids:["a"], subject2ids:["b"] };
const together = { id:"same-time", typ:"n_13", subjectids:["a", "b"] };
const first = { id:"first", typ:"n_16", subjectids:["a"], positions:"first" };
const last = { id:"last", typ:"n_16", subjectids:["a"], positions:"last" };

test("places a compatible selection and ignores unselected rules, cards and lessons", () => {
  const school = schoolFor([order, first, last]);
  school.lessons.push({ ...school.lessons[0], id:"Outside", subjectId:"outside", fixedDay:0, fixedPeriod:1 });
  school.cards = [{ lessonId:"A", day:0, period:3 }, { lessonId:"B", day:1, period:1 }];
  school.teachers[0].maxPerDay = 0;
  const snapshot = structuredClone(school);
  expect(testRelations(school, ["order", "first"])).toEqual({ ok:true, conflicts:[] });
  expect(school).toEqual(snapshot);
});

test.each([
  ["teacher", (a, b) => { b.teacherIds = a.teacherIds; }],
  ["class", (a, b) => { b.classIds = a.classIds; }],
  ["room", (a, b) => { a.preferredRoomId = b.preferredRoomId = "r1"; }],
])("proves a simultaneous relationship impossible when its lessons share a %s", (_, share) => {
  const school = schoolFor([together]);
  share(...school.lessons);
  const result = testRelations(school, ["same-time"]);
  expect(result.ok).toBe(false);
  expect(result.conflicts).toMatchObject([{ relationId:"same-time", lessonIds:["A", "B"] }]);
});

test("finds a pair that only fails together and omits an unrelated selected rule", () => {
  const harmless = { ...first, id:"harmless", subjectids:["b"] };
  const school = schoolFor([first, last, harmless]);
  expect(testRelations(school, ["first"]).ok).toBe(true);
  expect(testRelations(school, ["last"]).ok).toBe(true);
  const result = testRelations(school, ["first", "last", "harmless"]);
  expect(result.ok).toBe(false);
  expect(result.conflicts).toMatchObject([
    { relationId:"first", lessonIds:["A"] },
    { relationId:"last", lessonIds:["A"] },
  ]);
});

test.each(["teachers", "classes", "subjects", "classrooms"])("respects %s time-off", part => {
  const school = schoolFor([first]);
  school.lessons[0].preferredRoomId = "r1";
  school[part][0].timeOff = { "0_1":"blocked", "1_1":"unavailable" };
  expect(testRelations(school, ["first"])).toMatchObject({
    ok:false, conflicts:[{ relationId:"first", lessonIds:["A"] }],
  });
});

test("distinguishes an unrelated availability problem from a relationship conflict", () => {
  const school = schoolFor([first]);
  school.teachers[0].timeOff = [[2, 2, 2], [2, 2, 2]];
  expect(testRelations(school, ["first"])).toMatchObject({
    ok:false,
    conflicts:[{ relationId:null, lessonIds:["A"], reason:expect.stringContaining("even without") }],
  });
});

test("honours a locked position while allowing unlocked cards to move", () => {
  const school = schoolFor([first]);
  school.cards = [{ lessonId:"A", day:0, period:2, locked:true }];
  expect(testRelations(school, ["first"])).toMatchObject({
    ok:false, conflicts:[{ relationId:"first", lessonIds:["A"] }],
  });
});

test("uses a stable snapshot key for a legacy relationship with no ID", () => {
  const school = schoolFor([{ typ:"n_16", subjectids:["a"], positions:"first" }]);
  expect(testRelations(school, ["legacy-relation-1"]).ok).toBe(true);
  expect(school.relations[0]).not.toHaveProperty("id");
});

test("reports unsupported constraints and oversized selections as inconclusive", () => {
  const school = schoolFor([first, { id:"advanced", typ:"a_6", subjectids:["a"], param1:2 }]);
  expect(testRelations(school, ["first", "advanced"])).toMatchObject({
    ok:null, conflicts:[{ relationId:"advanced", lessonIds:["A"], reason:expect.stringContaining("not supported") }],
  });
  school.lessons[0].periodsPerWeek = 600;
  expect(testRelations(school, ["first"])).toMatchObject({
    ok:null, conflicts:[{ reason:expect.stringContaining("too many cards") }],
  });
});

test("reports a search that exhausts its budget as inconclusive", () => {
  const school = schoolFor([{ id:"separate", typ:"n_2", subjectids:["a"] }]);
  school.daysPerWeek = 1;
  school.bell.periods = Array.from({ length:10 }, (_, i) => ({ index:i + 1 }));
  school.lessons[0].periodsPerWeek = 11;
  expect(testRelations(school, ["separate"])).toMatchObject({
    ok:null,
    conflicts:[{ reason:expect.stringContaining("The search reached its limit") }],
  });
});
