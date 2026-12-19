import { describe, it, expect, beforeEach } from "vitest";
import "../js/solver/improve_mode.js";
import "../js/ui/components/ai_copilot.js";

function makeSchoolWithGaps() {
  const lessons = [
    { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"] },
    { id: "L2", subjectId: "S2", classIds: ["C2"], teacherIds: ["T1"] },
    { id: "L3", subjectId: "S1", classIds: ["C1"], teacherIds: ["T2"] },
  ];
  return {
    daysPerWeek: 5,
    bell: { periods: [1, 2, 3, 4, 5].map(index => ({ index, isTeaching: true })) },
    classes: [{ id: "C1", name: "6A" }, { id: "C2", name: "6B" }],
    teachers: [{ id: "T1", name: "Ms. Rao" }, { id: "T2", name: "Mr. Das" }],
    subjects: [{ id: "S1", name: "Math" }, { id: "S2", name: "Science" }],
    lessons,
    // T1 teaches Mon P1 and Mon P4 -> 2 idle gaps (P2, P3)
    cards: [
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L2", day: 0, period: 4 },
      { lessonId: "L3", day: 1, period: 2 },
    ],
  };
}

describe("Phase 4 ImproveMode & AICopilot", () => {
  beforeEach(() => {
    window.SolverConstraints = { checkPlacement: () => ({ hard: [], soft: [] }) };
    window.RelationEnforcer = { check: () => ({ hard: [], soft: [] }) };
  });

  it("counts teacher gaps accurately and closes them via single-card relocation", () => {
    const school = makeSchoolWithGaps();
    expect(window.ImproveMode.countTeacherGaps(school)).toBe(2);

    const res = window.ImproveMode.run(school, { timeLimitSec: 2, maxSwapsTried: 500 });
    expect(res.status).toBe("IMPROVED");
    expect(res.gapsBefore).toBe(2);
    expect(res.gapsAfter).toBe(0);
    expect(res.relocations).toBeGreaterThanOrEqual(1);
    expect(res.after).toBeLessThan(res.before);
  });

  it("AICopilot analyzes teacher gaps, parses day/period, and lists free teachers", () => {
    const school = makeSchoolWithGaps();
    const gapReport = window.AICopilot.analyzeTeacherGaps(school);
    expect(gapReport.totalGaps).toBe(2);
    expect(gapReport.teachers[0].name).toBe("Ms. Rao");

    expect(window.AICopilot.parseDayPeriod("free teachers Mon P1")).toEqual({ day: 0, period: 1 });
    expect(window.AICopilot.parseDayPeriod("who is free tuesday period 2")).toEqual({ day: 1, period: 2 });

    const freeMonP1 = window.AICopilot.findFreeTeachers(school, 0, 1);
    expect(freeMonP1.map(t => t.name)).toEqual(["Mr. Das"]);
  });

  it("knows a generated double keeps its teacher busy for both periods", () => {
    const school = makeSchoolWithGaps();
    Object.assign(school.lessons[0], { periodsPerCard: 2, lessonLength: 2, isLabDouble: true });
    const free = (period) => window.AICopilot.findFreeTeachers(school, 0, period).map(t => t.id);
    expect(free(2)).toEqual(["T2"]);              // one row for the whole block
    expect(window.ImproveMode.countTeacherGaps(school)).toBe(1);
    expect(window.AICopilot.analyzeTeacherGaps(school).totalGaps).toBe(1);

    school.cards.push({ lessonId: "L1", day: 0, period: 2 }); // one row per period
    expect(free(2)).toEqual(["T2"]);
    expect(free(3)).toEqual(["T1", "T2"]);
    expect(window.ImproveMode.countTeacherGaps(school)).toBe(1);
  });

  it("does not offer teachers who are off or on duty, or periods that do not exist", () => {
    const school = makeSchoolWithGaps();
    school.teachers[0].timeOff = { "0_2": "unavailable" };
    school.classroomsupervisions = [{ teacherid: "T2", day: 0, period: 2 }];
    expect(window.AICopilot.findFreeTeachers(school, 0, 2)).toEqual([]);
    expect(window.AICopilot.findFreeTeachers(school, 0, 9)).toBeNull();
  });

  it("closes gaps on a full week by swapping, without touching locked cards", () => {
    // One class, every slot full: T1 teaches P1 (locked) and P4, so the only
    // way to close the gap is to swap P4 with P2.
    const order = ["T1", "T2", "T3", "T1"];
    const school = {
      daysPerWeek: 1, bell: { periods: [1, 2, 3, 4].map(index => ({ index })) },
      classes: [{ id: "C1" }], teachers: [], subjects: [],
      lessons: order.map((tid, i) => ({ id: `L${i}`, subjectId: `S${i}`, classIds: ["C1"], teacherIds: [tid], periodsPerWeek: 1 })),
      cards: order.map((_, i) => ({ lessonId: `L${i}`, day: 0, period: i + 1, ...(i ? {} : { locked: true }) })),
    };
    const result = window.ImproveMode.run(school);
    expect(result).toMatchObject({ status: "IMPROVED", gapsBefore: 2, gapsAfter: 0, swaps: 1, relocations: 0 });
    expect(school.cards.map(c => c.period)).toEqual([1, 4, 3, 2]);
  });

  it("keeps a special day special and a day off free", () => {
    // T4 has a gap on the activity day (day 1). Only C1's Leisure can move, and
    // only to day 0, which shares no subject with it, or to day 2, a day off.
    const rows = [
      ["Maths", "C1", "T1", 0, 1], ["English", "C1", "T2", 0, 2], ["Hindi", "C1", "T3", 0, 3],
      ["Leisure", "C1", "T4", 1, 1], ["Club", "C1", "T5", 1, 2, true], ["Yoga", "C1", "T6", 1, 3, true],
      ["Art", "C2", "T4", 1, 3, true],
    ];
    const school = {
      daysPerWeek: 3, bell: { periods: [1, 2, 3].map(index => ({ index })) },
      classes: [{ id: "C1" }, { id: "C2" }], teachers: [], subjects: [],
      lessons: rows.map(([subjectId, cid, tid]) => ({ id: subjectId, subjectId, classIds: [cid], teacherIds: [tid], periodsPerWeek: 1 })),
      cards: rows.map(([lessonId, , , day, period, locked]) => ({ lessonId, day, period, ...(locked ? { locked } : {}) })),
    };
    expect(window.ImproveMode.countTeacherGaps(school)).toBe(1);
    window.ImproveMode.run(school);
    expect(school.cards.map(c => c.day)).toEqual(rows.map(row => row[3]));
  });

  it("never closes a gap by repeating a subject on one day", () => {
    // T1 has a gap on Monday. Swapping Monday's Science with Tuesday's Maths
    // closes it, but C1 already has Maths on Monday.
    const lesson = (id, subjectId, tid) => ({ id, subjectId, classIds: ["C1"], teacherIds: [tid], periodsPerWeek: 1 });
    const school = {
      daysPerWeek: 2, bell: { periods: [1, 2, 3].map(index => ({ index })) },
      classes: [{ id: "C1" }], teachers: [], subjects: [],
      lessons: [lesson("M1", "Maths", "T1"), lesson("E1", "English", "T2"), lesson("X1", "Science", "T1"),
        lesson("M2", "Maths", "T4"), lesson("E2", "English", "T3"), lesson("X2", "Art", "T5")],
      cards: [["M1", 0, 1, true], ["E1", 0, 2, true], ["X1", 0, 3], ["M2", 1, 1], ["E2", 1, 2, true], ["X2", 1, 3, true]]
        .map(([lessonId, day, period, locked]) => ({ lessonId, day, period, ...(locked ? { locked } : {}) })),
    };
    expect(window.ImproveMode.countTeacherGaps(school)).toBe(1);
    expect(window.ImproveMode.run(school).swaps).toBe(0);
    expect(window.ImproveMode.countSubjectStacking(school)).toBe(0);
  });

  it("keeps a class teacher in their own period", () => {
    // T1 teaches C1 in P1 and P3. Swapping P1 with P2 would close the gap.
    const build = (constraints) => ({
      daysPerWeek: 1, bell: { periods: [1, 2, 3].map(index => ({ index })) }, teachers: [], subjects: [],
      classes: [{ id: "C1", teacherId: "T1", constraints }],
      lessons: ["T1", "T2", "T1"].map((tid, i) => ({ id: `L${i}`, subjectId: `S${i}`, classIds: ["C1"], teacherIds: [tid], periodsPerWeek: 1 })),
      cards: [1, 2, 3].map((period, i) => ({ lessonId: `L${i}`, day: 0, period, ...(i === 2 ? { locked: true } : {}) })),
    });
    const classTeacherPos = [[["1000000"]]];
    const periodsAfter = (constraints) => {
      const school = build(constraints);
      window.ImproveMode.run(school);
      return school.cards.map(c => c.period);
    };
    expect(periodsAfter({ classTeacherPos, teacherPositionMode: "mandatory" })).toEqual([1, 2, 3]);
    expect(periodsAfter({ classTeacherPos })).toEqual([1, 2, 3]);
    expect(periodsAfter({ classTeacherPos, teacherPositionMode: "disabled" })).toEqual([2, 1, 3]);
    expect(periodsAfter()).toEqual([2, 1, 3]);
  });

  it("does not open a gap in a class's own day", () => {
    // Moving T1's P2 lesson to P4 would close T1's gap but leave C1 idle in P2.
    const rows = [["A", "C1", "T2", 1, true], ["B", "C1", "T1", 2], ["C", "C1", "T3", 3, true], ["D", "C2", "T1", 5, true]];
    const school = {
      daysPerWeek: 1, bell: { periods: [1, 2, 3, 4, 5].map(index => ({ index })) },
      classes: [{ id: "C1" }, { id: "C2" }], teachers: [], subjects: [],
      lessons: rows.map(([id, cid, tid]) => ({ id, subjectId: id, classIds: [cid], teacherIds: [tid], periodsPerWeek: 1 })),
      cards: rows.map(([lessonId, , , period, locked]) => ({ lessonId, day: 0, period, ...(locked ? { locked } : {}) })),
    };
    window.ImproveMode.run(school);
    expect(school.cards.map(c => c.period)).toEqual([1, 2, 3, 5]);
  });

  it("puts everything back when the timetable would end up worse", () => {
    const school = makeSchoolWithGaps();
    const before = structuredClone(school.cards);
    // L3 breaks as soon as L1 or L2 moves, which no check on those two reveals.
    window.RelationEnforcer = { check: (_s, id) =>
      ({ hard: id === "L3" && (school.cards[0].period !== 1 || school.cards[1].period !== 4) ? ["broken"] : [], soft: [] }) };
    expect(window.ImproveMode.run(school).status).toBe("NO_IMPROVEMENT");
    expect(school.cards).toEqual(before);
  });
});
