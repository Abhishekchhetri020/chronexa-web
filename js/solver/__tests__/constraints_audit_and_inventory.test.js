import { describe, expect, it } from "vitest";
import { syncConstraintAliases, findRow, isEnforced } from "../constraint_keys.js";
import { checkPlacement, statedSubjectDailyCap, roomMaxConcurrentLessons, roomMaxStudents } from "../constraints.js";
import { solve } from "../csp_solver.js";

function baseSchool() {
  return {
    daysPerWeek: 5,
    periodsPerDay: 4,
    bell: {
      periods: [
        { index: 1, starttime: "08:00", endtime: "08:45", isTeaching: true },
        { index: 2, starttime: "08:45", endtime: "09:30", isTeaching: true },
        { index: 3, starttime: "09:30", endtime: "10:15", isTeaching: true },
        { index: 4, starttime: "10:15", endtime: "11:00", isTeaching: true },
      ],
    },
    classes: [{ id: "C1", name: "IX A", studentCount: 25 }],
    teachers: [{ id: "T1", name: "Alice" }],
    subjects: [{ id: "S1", name: "Math" }],
    classrooms: [{ id: "R1", name: "Room 101" }],
    lessons: [],
    cards: [],
    relations: [],
  };
}

describe("Batch 7 — constraints aliases, subject daily cap, and shared-room capacity", () => {
  it("syncConstraintAliases keeps top-level and constraints.* in sync and clears stale XML aliases", () => {
    const teacher = { id: "T1", maxPerDay: 4, maxGapsPerDay: 1, constraints: { lessonsPerDayMax: "*", teachers_maxgapsday: 2 } };
    syncConstraintAliases(teacher, "teacher");
    expect(teacher.maxPerDay).toBeUndefined();
    expect(teacher.maxGapsPerDay).toBe(2);

    const cls = { id: "C1", maxPerDay: 6, constraints: { maxperiodsday: 5, minperiodsday: "*" } };
    syncConstraintAliases(cls, "class");
    expect(cls.maxPerDay).toBe(5);
    expect(cls.minPerDay).toBeUndefined();

    const room = { id: "R1", capacity: undefined, maxConcurrentLessons: undefined, constraints: { maxCardsPos: 3, maxStudentsPos: 60 } };
    syncConstraintAliases(room, "classroom");
    expect(room.constraints).toBeUndefined();
    expect(roomMaxConcurrentLessons(room)).toBe(1);
    expect(roomMaxStudents(room)).toBe(0);

    const subj = { id: "S1", maxPerDay: 3, constraints: { maxPerDay: "", maxParallel: 2 } };
    syncConstraintAliases(subj, "subject");
    expect(subj.maxPerDay).toBeUndefined();
    expect(subj.maxParallel).toBe(2);
  });

  it("statedSubjectDailyCap respects precedence: class-subject > subject.maxPerDay > globals.constraints.subjectDailyLimit", () => {
    const s = baseSchool();
    s.globals = { constraints: { subjectDailyLimit: 3 } };
    expect(statedSubjectDailyCap(s, "C1", "S1", 1)).toBe(3);

    s.subjects[0].constraints = { maxPerDay: "1" };
    expect(statedSubjectDailyCap(s, "C1", "S1", 1)).toBe(1);

    s.subjectDailyLimit = { C1: { S1: 2 } };
    expect(statedSubjectDailyCap(s, "C1", "S1", 1)).toBe(2);

    s.subjectDailyLimit = { C1: { S1: "*" } };
    expect(statedSubjectDailyCap(s, "C1", "S1", 1)).toBeNull();
  });

  it("checkPlacement and JS CSP enforce subject.constraints.maxPerDay = 1 as a hard cap", () => {
    expect(isEnforced("subject", "maxPerDay")).toBe(true);
    expect(findRow("subject", "maxPerDay")?.weight).toBe("hard");

    const s = baseSchool();
    s.subjects[0].constraints = { maxPerDay: "1" };
    s.lessons = [
      { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
    ];
    s.cards = [
      { id: "K1", lessonId: "L1", day: 0, period: 1 },
      { id: "K2", lessonId: "L1", day: 0, period: 2 },
    ];

    const check = checkPlacement(s, "L1", 0, 2, null, s.cards[1]);
    expect(check.hard.some(msg => /limit 1/i.test(msg))).toBe(true);

    // JS CSP solver spreads 3 periods across 3 distinct days
    s.cards = [];
    const jsRes = solve(s, { timeLimitSec: 2, seed: 7, maxNodes: 10000 });
    expect(jsRes.assignment.length).toBe(3);
    expect(new Set(jsRes.assignment.map(c => c.day)).size).toBe(3);
  });

  it("shared classroom capacity (maxConcurrentLessons + student capacity) survives post-solve scrub", () => {
    expect(findRow("classroom", "maxCardsPos")?.solvers?.wasm).toBe("roomMaxLessons");
    const s = baseSchool();
    s.daysPerWeek = 1;
    s.periodsPerDay = 1;
    s.bell.periods = [{ index: 1, starttime: "08:00", endtime: "08:45", isTeaching: true }];
    s.classes.push({ id: "C2", name: "IX B", studentCount: 20 });
    s.teachers.push({ id: "T2", name: "Bob" });
    s.classrooms = [{ id: "R_GYM", name: "Gym", isShared: true, capacity: 50, maxConcurrentLessons: 2, constraints: { maxCardsPos: 2, maxStudentsPos: 50 } }];
    s.lessons = [
      { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], preferredRoomId: "R_GYM", allowedRoomIds: ["R_GYM"], periodsPerWeek: 1, periodsPerCard: 1 },
      { id: "L2", subjectId: "S1", classIds: ["C2"], teacherIds: ["T2"], preferredRoomId: "R_GYM", allowedRoomIds: ["R_GYM"], periodsPerWeek: 1, periodsPerCard: 1 },
    ];

    // 25 + 20 = 45 <= 50 and 2 <= 2 -> BOTH placed and NOT scrubbed!
    const jsRes = solve(s, { timeLimitSec: 2, seed: 3, maxNodes: 10000 });
    expect(jsRes.stats.scrubbedConflicts).toBe(0);
    expect(jsRes.assignment.length).toBe(2);
    expect(jsRes.assignment.every(c => c.classroomId === "R_GYM")).toBe(true);

    // Lower room capacity to 40 -> 25 + 20 = 45 > 40 -> at most 1 lesson may occupy R_GYM
    s.classrooms[0].capacity = 40;
    s.classrooms[0].constraints.maxStudentsPos = 40;
    const tightRes = solve(s, { timeLimitSec: 2, seed: 3, maxNodes: 10000 });
    expect(tightRes.assignment.filter(c => c.classroomId === "R_GYM").length).toBe(1);
  });

  it("a daily limit of 1 still places a double period, once a day", () => {
    for (const where of ["subject", "school"]) {
      const s = baseSchool();
      if (where === "subject") s.subjects[0].constraints = { maxPerDay: "1" };
      else s.globals = { constraints: { subjectDailyLimit: 1 } };
      s.lessons = [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 4, periodsPerCard: 2, lessonLength: 2 },
      ];
      const res = solve(s, { timeLimitSec: 2, seed: 7, maxNodes: 10000 });
      expect(new Set(res.assignment.map(c => c.day)).size, where).toBe(2);
    }
  });

  it("writing one limit leaves an imported teacher's and class's other limits alone", () => {
    const teacher = { id: "T1", maxPerDay: 4, constraints: { lessonsPerDayMax: "*", teachers_maxgapsday: 2 } };
    syncConstraintAliases(teacher, "teacher", "teachers_maxgapsday");
    expect(teacher).toMatchObject({ maxPerDay: 4, maxGapsPerDay: 2 });
    const cls = { id: "C1", maxPerDay: 6, constraints: { maxperiodsday: "*", minperiodsday: 3 } };
    syncConstraintAliases(cls, "class", "minperiodsday");
    expect(cls).toMatchObject({ maxPerDay: 6, minPerDay: 3 });
  });
});
