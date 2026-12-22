import { describe, it, expect } from "vitest";
import { solve } from "../csp_solver.js";
import { findRow, enforcedBy, enforcementHelp } from "../constraint_keys.js";

const BELL = [1, 2, 3, 4].map((n) => ({
  period: n,
  name: String(n),
  short: String(n),
  starttime: `${7 + n}:00`,
  endtime: `${7 + n}:45`,
}));

function makeTentativeSchool({ teacherTimeOff = null, teacherConstraints = {}, classTimeOff = null, classConstraints = {}, lessons }) {
  return {
    schoolName: "P404 Tentative Cap Test",
    daysPerWeek: 3,
    periodsPerDay: 4,
    bell: { periods: BELL },
    bells: [BELL],
    teachers: [
      { id: "t1", name: "T1", short: "T1", timeOff: teacherTimeOff, constraints: teacherConstraints },
      { id: "t2", name: "T2", short: "T2", constraints: {} },
    ],
    classes: [
      { id: "c1", name: "C1", short: "C1", timeOff: classTimeOff, constraints: classConstraints },
    ],
    subjects: [
      { id: "s1", name: "Math", short: "MAT", constraints: {} },
      { id: "s2", name: "Sci", short: "SCI", constraints: {} },
      { id: "s3", name: "Eng", short: "ENG", constraints: {} },
    ],
    classrooms: [{ id: "r1", name: "R1", short: "R1" }],
    groups: [{ id: "g1", name: "Entire class", classId: "c1", entireClass: true }],
    lessons,
    relations: [],
    cards: [],
  };
}

describe("p404: teacher & class maxquestionmarked / maxOnConditional on tentative (?) slots", () => {
  it("constraint_keys promotes teacher.maxOnConditional, teacher.maxquestionmarked, class.maxquestionmarked to all 3 engines", () => {
    for (const [entity, key] of [
      ["teacher", "maxOnConditional"],
      ["teacher", "maxquestionmarked"],
      ["class", "maxquestionmarked"],
    ]) {
      const row = findRow(entity, key);
      expect(row).toBeTruthy();
      expect(enforcedBy(row)).toEqual(["js", "wasm", "cloud"]);
      expect(enforcementHelp(entity, key)).toBeNull();
    }
  });

  it("JS CSP enforces teacher.constraints.maxOnConditional = 0 on tentative (?) timeOff slots", () => {
    // Day 0: P1-P4 tentative (1); Days 1-2: P1-P4 available (0).
    // 4 lessons across 3 subjects (2+1+1) must land on days 1-2 (0 on day 0).
    const tOff = { "0_1": 1, "0_2": 1, "0_3": 1, "0_4": 1 };
    const school = makeTentativeSchool({
      teacherTimeOff: tOff,
      teacherConstraints: { maxOnConditional: 0 },
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 2, periodsPerCard: 1, lessonLength: 1 },
        { id: "l2", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s2", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
        { id: "l3", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s3", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeLimitSec: 3, seed: 42, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    expect(placed.length).toBe(4);
    const inTentative = placed.filter((a) => tOff[`${a.day}_${a.period}`] === 1).length;
    expect(inTentative).toBe(0);
  });

  it("JS CSP enforces teacher.constraints.maxquestionmarked = 1 (aSc alias) on tentative (?) slots", () => {
    // Only 3 non-tentative slots exist (day 0 P1-P3); all others tentative (1).
    // 3 distinct subjects (2+1+1 = 4 lessons) with cap = 1 -> at most 1 lesson in tentative slots.
    const tOff = {};
    for (let d = 0; d < 3; d++) {
      for (let p = 1; p <= 4; p++) {
        tOff[`${d}_${p}`] = (d === 0 && p <= 3) ? 0 : 1;
      }
    }
    const school = makeTentativeSchool({
      teacherTimeOff: tOff,
      teacherConstraints: { maxquestionmarked: 1 },
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 2, periodsPerCard: 1, lessonLength: 1 },
        { id: "l2", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s2", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
        { id: "l3", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s3", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeLimitSec: 3, seed: 42, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    expect(placed.length).toBe(4);
    const inTentative = placed.filter((a) => tOff[`${a.day}_${a.period}`] === 1).length;
    expect(inTentative).toBeLessThanOrEqual(1);
  });

  it("JS CSP enforces teacher.constraints.maxOnConditional = 1 with conditionalScope = 'day'", () => {
    // All slots tentative (1); 3 lessons across 3 days with daily cap = 1 -> max 1 per day.
    const tOff = {};
    for (let d = 0; d < 3; d++) {
      for (let p = 1; p <= 4; p++) tOff[`${d}_${p}`] = 1;
    }
    const school = makeTentativeSchool({
      teacherTimeOff: tOff,
      teacherConstraints: { maxOnConditional: 1, conditionalScope: "day" },
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
        { id: "l2", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s2", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
        { id: "l3", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s3", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeLimitSec: 3, seed: 42, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    expect(placed.length).toBe(3);
    const perDay = [0, 0, 0];
    for (const a of placed) perDay[a.day]++;
    expect(Math.max(...perDay)).toBeLessThanOrEqual(1);
  });

  it("JS CSP enforces class.constraints.maxquestionmarked = 0 on tentative (?) timeOff slots", () => {
    // Class c1 marks all of day 0 as tentative (1); days 1-2 are available (0).
    // 4 lessons (2+1+1) for c1 with maxquestionmarked = 0 must avoid day 0 completely.
    const cOff = { "0_1": 1, "0_2": 1, "0_3": 1, "0_4": 1 };
    const school = makeTentativeSchool({
      classTimeOff: cOff,
      classConstraints: { maxquestionmarked: 0 },
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 2, periodsPerCard: 1, lessonLength: 1 },
        { id: "l2", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s2", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
        { id: "l3", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s3", periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeLimitSec: 3, seed: 42, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    expect(placed.length).toBe(4);
    const inTentative = placed.filter((a) => cOff[`${a.day}_${a.period}`] === 1).length;
    expect(inTentative).toBe(0);
  });
});
