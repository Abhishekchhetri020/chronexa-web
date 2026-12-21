import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import { solve } from "../csp_solver.js";
import { roomCapacityViolations } from "../constraints.js";
import "../relation_enforcer.js";

function makeSchool({ days = 6, periods = 7, classes, teachers, subjects, classrooms = [], lessons, relations = [] }) {
  return {
    schoolName: "Audit School",
    daysPerWeek: days,
    periodsPerDay: periods,
    bell: { periods: Array.from({ length: periods }, (_, i) => ({ index: i + 1, isTeaching: true })) },
    classes,
    teachers,
    subjects,
    classrooms,
    groups: [],
    relations,
    cards: [],
    lessons,
  };
}

function p1Grid(days, periods) {
  return [[Array.from({ length: days }, () => "1" + "0".repeat(periods - 1))]];
}

describe("Solver Constraints & Relations Full Audit", () => {
  it("1A. Class teacher on 1st period (mandatory, 6/6 days): places ALL 6 class-teacher cards in P1", () => {
    const school = makeSchool({
      classes: [{ id: "C1", name: "VI A", teacherId: "T1", constraints: { teacherPositionMode: "mandatory", classTeacherPos: p1Grid(6, 7) } }],
      teachers: [
        { id: "T1", name: "Class Teacher" },
        { id: "T2", name: "Maths Teacher" },
        { id: "T3", name: "Sci Teacher" },
      ],
      subjects: [
        { id: "S1", name: "English" },
        { id: "S2", name: "Maths" },
        { id: "S3", name: "Science" },
      ],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 6, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 6, periodsPerCard: 1, lessonLength: 1 },
        { id: "L3", subjectId: "S3", classIds: ["C1"], teacherIds: ["T3"], periodsPerWeek: 6, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 1500, seed: 1 });
    expect(res.stats.unplaced).toBe(0);
    const ctCards = res.assignment.filter(c => c.lessonId === "L1");
    expect(ctCards.length).toBe(6);
    const ctInP1 = ctCards.filter(c => c.period === 1).length;
    expect(ctInP1).toBe(6);
  });

  it("1B. Class teacher on 1st period (mandatory, partial 4 lessons across 6 days): places ALL 4 cards in P1", () => {
    const school = makeSchool({
      classes: [{ id: "C1", name: "VI A", teacherId: "T1", constraints: { teacherPositionMode: "mandatory", classTeacherPos: p1Grid(6, 7) } }],
      teachers: [
        { id: "T1", name: "Class Teacher" },
        { id: "T2", name: "Maths Teacher" },
      ],
      subjects: [
        { id: "S1", name: "English" },
        { id: "S2", name: "Maths" },
      ],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 4, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 6, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 1500, seed: 2 });
    expect(res.stats.unplaced).toBe(0);
    const ctCards = res.assignment.filter(c => c.lessonId === "L1");
    const ctInP1 = ctCards.filter(c => c.period === 1).length;
    expect(ctInP1).toBe(4);
  });

  it("1C. Class teacher on 1st period (preferred/soft, partial 4 lessons): places all 4 cards in P1 when feasible", () => {
    const school = makeSchool({
      classes: [{ id: "C1", name: "VI A", teacherId: "T1", constraints: { teacherPositionMode: "preferred", classTeacherPos: p1Grid(6, 7) } }],
      teachers: [
        { id: "T1", name: "Class Teacher" },
        { id: "T2", name: "Maths Teacher" },
      ],
      subjects: [
        { id: "S1", name: "English" },
        { id: "S2", name: "Maths" },
      ],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 4, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 6, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 1500, seed: 2 });
    expect(res.stats.unplaced).toBe(0);
    const ctCards = res.assignment.filter(c => c.lessonId === "L1");
    const ctInP1 = ctCards.filter(c => c.period === 1).length;
    expect(ctInP1).toBe(4);
  });

  it("2. Teacher full day off (Monday blocked): 0 cards on Monday", () => {
    const timeOff = {};
    for (let p = 1; p <= 7; p++) timeOff[`0_${p}`] = "unavailable";
    const school = makeSchool({
      classes: [{ id: "C1", name: "VI A" }, { id: "C2", name: "VI B" }],
      teachers: [{ id: "T1", name: "Ms. OffMon", timeOff }],
      subjects: [{ id: "S1", name: "Maths" }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S1", classIds: ["C2"], teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 1500, seed: 3 });
    expect(res.stats.unplaced).toBe(0);
    expect(res.assignment.filter(c => c.day === 0).length).toBe(0);
  });

  it("3. Teacher partial time-off + conditional (?) maxQuestionMarked=1", () => {
    const timeOff = {};
    for (let d = 0; d < 6; d++) {
      timeOff[`${d}_1`] = "unavailable";
      timeOff[`${d}_2`] = "unavailable";
      timeOff[`${d}_7`] = "preferred";
    }
    const school = makeSchool({
      classes: [{ id: "C1", name: "VI A" }, { id: "C2", name: "VI B" }],
      teachers: [{ id: "T1", name: "Ms. Cond", timeOff, maxQuestionMarked: 1 }],
      subjects: [{ id: "S1", name: "Science" }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S1", classIds: ["C2"], teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 1500, seed: 4 });
    expect(res.stats.unplaced).toBe(0);
    expect(res.assignment.filter(c => c.period === 1 || c.period === 2).length).toBe(0);
    expect(res.assignment.filter(c => c.period === 7).length).toBeLessThanOrEqual(1);
  });

  it("4. Class day off (Saturday blocked): 0 cards on Saturday", () => {
    const timeOff = {};
    for (let p = 1; p <= 7; p++) timeOff[`5_${p}`] = "unavailable";
    const school = makeSchool({
      classes: [{ id: "C1", name: "Nursery", timeOff }],
      teachers: [{ id: "T1", name: "T1" }, { id: "T2", name: "T2" }, { id: "T3", name: "T3" }, { id: "T4", name: "T4" }],
      subjects: [{ id: "S1", name: "Eng" }, { id: "S2", name: "Maths" }, { id: "S3", name: "EVS" }, { id: "S4", name: "Art" }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
        { id: "L3", subjectId: "S3", classIds: ["C1"], teacherIds: ["T3"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
        { id: "L4", subjectId: "S4", classIds: ["C1"], teacherIds: ["T4"], periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 1500, seed: 5 });
    expect(res.stats.unplaced).toBe(0);
    expect(res.assignment.filter(c => c.day === 5).length).toBe(0);
  });

  it("5. Teacher workload limits: maxConsecutive=3, maxPerDay=4, constraints.maxDaysPerWeek=4", () => {
    const school = makeSchool({
      classes: [{ id: "C1", name: "VI A" }, { id: "C2", name: "VI B" }, { id: "C3", name: "VI C" }],
      teachers: [{ id: "T1", name: "T1", maxConsecutive: 3, maxPerDay: 4, constraints: { maxDaysPerWeek: 4 } }],
      subjects: [{ id: "S1", name: "Maths" }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 4, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S1", classIds: ["C2"], teacherIds: ["T1"], periodsPerWeek: 4, periodsPerCard: 1, lessonLength: 1 },
        { id: "L3", subjectId: "S1", classIds: ["C3"], teacherIds: ["T1"], periodsPerWeek: 4, periodsPerCard: 1, lessonLength: 1 },
      ],
    });
    const res = solve(school, { timeBudgetMs: 2000, seed: 6 });
    expect(res.stats.unplaced).toBe(0);
    const byDay = new Map();
    for (const c of res.assignment) {
      if (!byDay.has(c.day)) byDay.set(c.day, []);
      byDay.get(c.day).push(c.period);
    }
    let maxDaily = 0, maxConsec = 0;
    for (const ps of byDay.values()) {
      ps.sort((a, b) => a - b);
      maxDaily = Math.max(maxDaily, ps.length);
      let run = 1;
      for (let i = 1; i < ps.length; i++) {
        run = ps[i] === ps[i - 1] + 1 ? run + 1 : 1;
        maxConsec = Math.max(maxConsec, run);
      }
      maxConsec = Math.max(maxConsec, run);
    }
    expect(byDay.size).toBeLessThanOrEqual(4);
    expect(maxDaily).toBeLessThanOrEqual(4);
    expect(maxConsec).toBeLessThanOrEqual(3);
  });

  it("6. Relations: n_0 (not consecutive), n_1 (not same day), n_2 (not same period across classes), n_5 (must follow), n_6 (strict order A->B), n_8 (must same day)", () => {
    const baseLessons = () => [
      { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
      { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1 },
    ];
    const mk = (relations) => makeSchool({
      days: 5, periods: 6,
      classes: [{ id: "C1", name: "VII A" }],
      teachers: [{ id: "T1", name: "T1" }, { id: "T2", name: "T2" }],
      subjects: [{ id: "S1", name: "SubA" }, { id: "S2", name: "SubB" }],
      lessons: baseLessons(),
      relations,
    });

    // n_0: cannot follow consecutively on the same day
    const r0 = solve(mk([{ typ: "n_0", subjectids: ["S1", "S2"] }]), { timeBudgetMs: 1000, seed: 9 });
    expect(r0.stats.unplaced).toBe(0);
    const c0a = r0.assignment.filter(c => c.lessonId === "L1");
    const c0b = r0.assignment.filter(c => c.lessonId === "L2");
    expect(c0a.some(a => c0b.some(b => b.day === a.day && Math.abs(b.period - a.period) === 1))).toBe(false);

    // n_1: not same day
    const r1 = solve(mk([{ typ: "n_1", subjectids: ["S1", "S2"] }]), { timeBudgetMs: 1000, seed: 10 });
    expect(r1.stats.unplaced).toBe(0);
    const s1Days1 = new Set(r1.assignment.filter(c => c.lessonId === "L1").map(c => c.day));
    const s2Days1 = new Set(r1.assignment.filter(c => c.lessonId === "L2").map(c => c.day));
    expect([...s1Days1].filter(d => s2Days1.has(d)).length).toBe(0);

    // n_2: must not be at the same period across two different classes
    const schoolN2 = makeSchool({
      days: 3, periods: 3,
      classes: [{ id: "C1", name: "VII A" }, { id: "C2", name: "VII B" }],
      teachers: [{ id: "T1", name: "T1" }, { id: "T2", name: "T2" }],
      subjects: [{ id: "S1", name: "LabSub" }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1, lessonLength: 1 },
        { id: "L2", subjectId: "S1", classIds: ["C2"], teacherIds: ["T2"], periodsPerWeek: 3, periodsPerCard: 1, lessonLength: 1 },
      ],
      relations: [{ typ: "n_2", subjectids: ["S1"] }],
    });
    const r2 = solve(schoolN2, { timeBudgetMs: 1000, seed: 11 });
    expect(r2.stats.unplaced).toBe(0);
    const c2a = r2.assignment.filter(c => c.lessonId === "L1");
    const c2b = r2.assignment.filter(c => c.lessonId === "L2");
    expect(c2a.some(a => c2b.some(b => b.day === a.day && b.period === a.period))).toBe(false);

    // n_5: must follow consecutively (either order)
    const r5 = solve(mk([{ typ: "n_5", subjectids: ["S1"], subject2ids: ["S2"] }]), { timeBudgetMs: 1000, seed: 13 });
    expect(r5.stats.unplaced).toBe(0);
    const c5a = r5.assignment.filter(c => c.lessonId === "L1");
    const c5b = r5.assignment.filter(c => c.lessonId === "L2");
    expect(c5a.every(a => c5b.some(b => b.day === a.day && Math.abs(b.period - a.period) === 1))).toBe(true);

    // n_6: strict order S1 immediately before S2
    const r6 = solve(mk([{ typ: "n_6", subjectids: ["S1"], subject2ids: ["S2"] }]), { timeBudgetMs: 1000, seed: 12 });
    expect(r6.stats.unplaced).toBe(0);
    const c1s = r6.assignment.filter(c => c.lessonId === "L1");
    const c2s = r6.assignment.filter(c => c.lessonId === "L2");
    expect(c1s.every(a => c2s.some(b => b.day === a.day && b.period === a.period + 1))).toBe(true);

    // n_8: must be on same day
    const r8 = solve(mk([{ typ: "n_8", subjectids: ["S1"], subject2ids: ["S2"] }]), { timeBudgetMs: 1000, seed: 14 });
    expect(r8.stats.unplaced).toBe(0);
    const s1Days8 = new Set(r8.assignment.filter(c => c.lessonId === "L1").map(c => c.day));
    const s2Days8 = new Set(r8.assignment.filter(c => c.lessonId === "L2").map(c => c.day));
    expect([...s1Days8].every(d => s2Days8.has(d)) && [...s2Days8].every(d => s1Days8.has(d))).toBe(true);
  });

  it("7. Demo school XML audit: inspect current room conflicts", () => {
    const demoXml = readFileSync("docs/demo_sample-school.xml", "utf8");
    const school = parseTimetableXml.parseText(demoXml, "demo_sample-school.xml");
    const roomViols = roomCapacityViolations(school);
    expect(roomViols.length).toBe(2);
  });
});
