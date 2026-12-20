import { expect, test, describe } from "vitest";
import { check, followSideMatchers, relationLessonMatcher } from "../relation_enforcer.js";
import { advancedViolations } from "../advanced_violations.js";
import { EXAMPLE_TYPES, PERIODS, relationExample } from "../../ui/entities/relation_examples.js";

function broken(rel, cells, rowMode) {
  const byClass = rowMode === "class";
  const byWeek = rowMode === "week";
  const subjects = ["A", "B", "C", "D", "E", "F"].map(id => ({
    id,
    roomTiers: id === "A" ? { Opt: "optimal", Emg: "emergency" } : undefined,
  }));
  const buildings = Array.from({ length: 6 }, (_, i) => ({ id: "B" + (i + 1), name: "B" + (i + 1) }));
  const classrooms = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: "R" + (i + 1), buildingId: "B1" })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: "r_B" + (i + 1), buildingId: "B" + (i + 1) })),
    { id: "Opt", buildingId: "B1" },
    { id: "Emg", buildingId: "B1" },
  ];
  const weeksDefs = Array.from({ length: 5 }, (_, i) => ({
    id: "w" + i,
    weeks: Array.from({ length: 5 }, (_, j) => (j === i ? "1" : "0")).join(""),
  }));
  const teachers = Array.from({ length: 6 }, (_, i) => ({ id: "t" + i }));
  const classes = Array.from({ length: 6 }, (_, i) => ({ id: "c" + i }));

  const roomForMark = mark => {
    if (/^R\d+$/.test(mark) || mark === "Opt" || mark === "Emg") return mark;
    if (/^B\d+$/.test(mark)) return "r_" + mark;
    return undefined;
  };
  const subjForMark = mark => (["A", "B", "C", "D", "E", "F"].includes(mark) ? mark : "A");

  const school = {
    daysPerWeek: 5,
    bell: { periods: Array.from({ length: PERIODS }, (_, i) => ({ index: i + 1 })) },
    subjects,
    classes,
    teachers,
    buildings,
    classrooms,
    weeksDefs: byWeek ? weeksDefs : undefined,
    groups: [],
    lessons: cells.map(([row, , mark], i) => ({
      id: "l" + i,
      subjectId: subjForMark(mark),
      classIds: [byClass ? "c" + row : "c0"],
      teacherIds: rel.typ === "a_43" ? ["t" + row] : [],
      weeksDefId: byWeek ? "w" + row : undefined,
      periodsPerWeek: 1,
      periodsPerCard: 1,
    })),
    cards: cells.map(([row, period, mark], i) => ({
      lessonId: "l" + i,
      day: byClass || byWeek ? 0 : row,
      period,
      classroomId: roomForMark(mark),
    })),
    relations: [rel],
  };
  if (rel.typ.startsWith("a_")) return advancedViolations(school).length > 0;
  return school.cards.some(c => {
    const r = check(school, c.lessonId, c.day, c.period, c);
    return r.hard.length + r.soft.length > 0;
  });
}

for (const typ of EXAMPLE_TYPES) test("the pictures for " + typ + " match the rule engine", () => {
  let seen = 0;
  for (const param1 of [undefined, 0, 1, 2, 3, 4, 5, 8]) for (const positions of typ === "n_16" ? ["first", "last"] : [undefined]) {
    const ex = relationExample({ typ, param1, positions });
    if (!ex) continue;
    seen++;
    const pair = /^(n_[5689]|a_(1|11|14|21|22|30|34|37|40|41|42|49|76|82|83))$/.test(typ);
    const multiSubj = ["a_54", "a_56"].includes(typ);
    const rel = {
      typ,
      param1: param1 ?? 0,
      positions,
      importance: "strict",
      classids: [],
      classroomids: ["a_50", "a_51"].includes(typ) ? ["R1"] : [],
      subjectids: pair ? ["A"] : ["n_0", "n_1"].includes(typ) ? ["A", "B"] : multiSubj ? ["A", "B", "C", "D", "E", "F"] : ["A"],
      subject2ids: pair ? ["B"] : [],
      applyto: ["a_14", "a_21", "a_15", "a_16", "a_36", "a_39", "a_43", "a_63", "a_64"].includes(typ)
        ? "global"
        : typ.startsWith("a_") ? "classes" : undefined,
    };
    const rowMode = ex.rows[0] === "Class 1" ? "class" : ex.rows[0] === "Week 1" ? "week" : "day";
    expect(broken(rel, ex.ok, rowMode), "allowed picture, limit " + param1).toBe(false);
    expect(broken(rel, ex.no, rowMode), "forbidden picture, limit " + param1).toBe(true);
  }
  expect(seen).toBeGreaterThan(0);
});

describe("Separate B-side filters for follow rules (n_5 / n_6)", () => {
  const school = {
    daysPerWeek: 5,
    bell: { periods: Array.from({ length: 6 }, (_, i) => ({ index: i + 1 })) },
    subjects: [{ id: "A", name: "Math" }, { id: "B", name: "Lab" }],
    classes: [{ id: "c1", name: "X A" }, { id: "c2", name: "X B" }],
    teachers: [{ id: "t1", name: "Ms. A" }, { id: "t2", name: "Mr. B" }, { id: "t3", name: "Ms. C" }],
    classrooms: [{ id: "r1", name: "Room 1" }, { id: "r2", name: "Lab 1" }],
    groups: [],
    lessons: [
      { id: "lA", subjectId: "A", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1, periodsPerCard: 1 },
      { id: "lB_match", subjectId: "B", classIds: ["c1"], teacherIds: ["t2"], requiredRoomIds: ["r2"], periodsPerWeek: 1, periodsPerCard: 1 },
      { id: "lB_other", subjectId: "B", classIds: ["c1"], teacherIds: ["t3"], requiredRoomIds: ["r1"], periodsPerWeek: 1, periodsPerCard: 1 },
    ],
    cards: [
      { lessonId: "lA", day: 0, period: 1 },
      { lessonId: "lB_match", day: 0, period: 4 },
      { lessonId: "lB_other", day: 0, period: 2 },
    ],
    relations: [],
  };

  test("followSideMatchers and relationLessonMatcher narrow side B by teacher2ids/classroom2ids independently of side A", () => {
    const rel = {
      typ: "n_6",
      subjectids: ["A"],
      subject2ids: ["B"],
      classids: ["c1"],
      teacherids: ["t1"],
      teacher2ids: ["t2"],
      classroom2ids: ["r2"],
    };
    const { isA, isB, hasBFilters } = followSideMatchers(rel, school);
    expect(hasBFilters).toBe(true);
    expect(school.lessons.filter(isA).map(l => l.id)).toEqual(["lA"]);
    expect(school.lessons.filter(isB).map(l => l.id)).toEqual(["lB_match"]);
    expect(school.lessons.filter(relationLessonMatcher(rel, school)).map(l => l.id)).toEqual(["lA", "lB_match"]);
  });

  test("n_6 check() enforces against B-side filtered partner (ignores non-matching B teacher even if adjacent)", () => {
    const rel = {
      typ: "n_6",
      subjectids: ["A"],
      subject2ids: ["B"],
      classids: ["c1"],
      teacherids: ["t1"],
      teacher2ids: ["t2"],
    };
    const sBad = { ...school, relations: [rel] };
    // lB_other (t3) is at period 2, but B filter requires t2 (at period 4) -> violation!
    const resBad = check(sBad, "lA", 0, 1);
    expect(resBad.hard.length + resBad.soft.length).toBeGreaterThan(0);

    // Move lB_match (t2) to period 2 (immediately after lA at period 1) -> allowed!
    const sOk = {
      ...school,
      cards: [
        { lessonId: "lA", day: 0, period: 1 },
        { lessonId: "lB_match", day: 0, period: 2 },
        { lessonId: "lB_other", day: 0, period: 4 },
      ],
      relations: [rel],
    };
    const resOk = check(sOk, "lA", 0, 1);
    expect(resOk.hard.length + resOk.soft.length).toBe(0);
  });
});
