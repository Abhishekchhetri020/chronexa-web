// Group D rows 60/61: class education block / lunch / finish-together
// (CSP scorers + verification) and supervision duty assignment.
import { describe, it, expect } from "vitest";
import { __test_internals, solve } from "../csp_solver.js";
import { classEducationViolations } from "../constraints.js";
import { assignSupervisions } from "../supervision_assign.js";
const { buildModel, makeState, softScore } = __test_internals;

const BELL = {
  id: "b8", name: "8-period",
  periods: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function eduSchool(classCons = {}) {
  return {
    schoolName: "Edu fixture",
    daysPerWeek: 5, periodsPerDay: 8, bell: BELL, bells: [BELL],
    subjects: [{ id: "mat", name: "Maths" }],
    teachers: [
      { id: "t1", name: "T1", subjects: ["mat"], timeOff: {} },
      { id: "t2", name: "T2", subjects: ["mat"], timeOff: {} },
    ],
    classes: [{ id: "c1", name: "5A", grade: "5", bellId: "b8", constraints: classCons }],
    classrooms: [{ id: "r1", name: "R1", tags: [] }],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L2", subjectId: "mat", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L3", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
    ],
    relations: [], cards: [],
  };
}

function placedScore(school, placements) {
  const m = buildModel(school), st = makeState(m);
  const cards = [];
  for (const [li, d, p] of placements) {
    st.lessonAssigned[li] = 1;
    st.lessonAssignedSlot[li] = d * m.periodsPerDay + p;
    st.lessonAssignedRoom[li] = 0;
    cards.push({ lessonId: school.lessons[li].id, day: d, period: p + 1, classroomId: "r1" });
  }
  st._scoreDirty = true;
  school.cards = cards;
  return softScore(m, st);
}

describe("Group D: education block / lunch / finish-together", () => {
  it("manual education block penalises internal gaps (gapless)", () => {
    const cons = { m_nManualnyBlok: 2 };
    const gapped = placedScore(eduSchool(cons), [[0, 0, 0], [1, 0, 3]]);
    const gapless = placedScore(eduSchool(cons), [[0, 0, 0], [1, 0, 1]]);
    // softScore is a positive penalty sum: gapped must score worse (higher).
    expect(gapped).toBeGreaterThan(gapless);
    const s = eduSchool(cons);
    placedScore(s, [[0, 0, 0], [1, 0, 3]]);
    const vs = classEducationViolations(s);
    expect(vs.some(v => v.typ === "education-block")).toBe(true);
  });

  it("lunch window penalises lessons inside it; stranded-after-lunch flagged", () => {
    const cons = { lunch_periodfrom: 4, lunch_periodto: 4 };
    const inLunch = placedScore(eduSchool(cons), [[0, 0, 3]]); // P4 = lunch
    const clear = placedScore(eduSchool(cons), [[0, 0, 1]]);
    expect(inLunch).toBeGreaterThan(clear);
    const s = eduSchool(cons);
    placedScore(s, [[0, 0, 3]]);
    expect(classEducationViolations(s).some(v => v.typ === "lunch")).toBe(true);
    const s2 = eduSchool(cons);
    placedScore(s2, [[0, 0, 6]]); // single lesson two periods after lunch end
    expect(classEducationViolations(s2).some(v => v.typ === "after-lunch")).toBe(true);
  });

  it("finish-together (koncitNaraz) flags varying last periods", () => {
    const cons = { m_bKoncitNaraz: true };
    const s = eduSchool(cons);
    placedScore(s, [[0, 0, 0], [1, 1, 2]]);
    expect(classEducationViolations(s).some(v => v.typ === "finish-together")).toBe(true);
    const s2 = eduSchool(cons);
    placedScore(s2, [[0, 0, 0], [1, 1, 0]]);
    expect(classEducationViolations(s2).some(v => v.typ === "finish-together")).toBe(false);
  });

  it("second-hours (arrival P2) penalises P1 starts + verification", () => {
    const cons = { m_bDruheHodiny: true };
    const atFirst = placedScore(eduSchool(cons), [[0, 0, 0]]);
    const later = placedScore(eduSchool(cons), [[0, 0, 1]]);
    expect(atFirst).toBeGreaterThan(later);
    const s = eduSchool(cons);
    placedScore(s, [[0, 0, 0]]);
    expect(classEducationViolations(s).some(v => v.typ === "second-hours")).toBe(true);
  });
});

function floorDutySchool(extraTeachers = {}) {
  const periods = [
    { index: 1, label: "P1", start: "8:00", end: "8:45", isTeaching: true },
    { index: 2, label: "P2", start: "8:45", end: "9:30", isTeaching: true },
    { index: 3, label: "Break1", start: "9:30", end: "9:45", isTeaching: false },
    { index: 4, label: "P4", start: "9:45", end: "10:30", isTeaching: true },
    { index: 5, label: "P5", start: "10:30", end: "11:15", isTeaching: true },
    { index: 6, label: "Break2", start: "11:15", end: "11:30", isTeaching: false },
    { index: 7, label: "P7", start: "11:30", end: "12:15", isTeaching: true },
  ];
  return {
    schoolName: "Floor duty fixture",
    daysPerWeek: 2, periodsPerDay: 7,
    bell: { id: "bf", periods }, bells: [{ id: "bf", periods }],
    subjects: [{ id: "mat", name: "Maths" }],
    teachers: [
      { id: "t1", name: "T1", subjects: ["mat"], supervisionMinCount: 2, supervisionMaxCount: 3, timeOff: {} },
      { id: "t2", name: "T2", subjects: ["mat"], supervisionMaxCount: 1, timeOff: { "0_3": "unavailable" } },
      { id: "t3", name: "T3", subjects: ["mat"], timeOff: {} },
      { id: "t4", name: "T4", subjects: ["mat"], timeOff: {}, ...extraTeachers },
    ],
    classes: [{ id: "c1", name: "5A", bellId: "bf" }],
    classrooms: [
      { id: "floor1", name: "Floor 1 Corridor", needsSupervision: true },
      { id: "yard", name: "Yard", needsSupervision: true },
      { id: "r1", name: "Room 1" },
    ],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t3"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L2", subjectId: "mat", teacherIds: ["t4"], classIds: ["c1"], periodsPerWeek: 1 },
    ],
    relations: [], cards: [],
    settings: { supervisionCriteria: { avoidAdjacentLessons: true } },
    classroomsupervisions: [],
  };
}

describe("Group D: supervision duty assignment", () => {
  it("assigns every supervised break slot respecting maxes, absence, adjacency", () => {
    const school = floorDutySchool();
    // t3 teaches P2 on day0 (adjacent to Break1 P3); t2 unavailable Break1 day0.
    const assignment = [
      { lessonId: "L1", day: 0, period: 2, classroomId: "r1" },
      { lessonId: "L2", day: 0, period: 4, classroomId: "r1" },
    ];
    const { rows, unfilled, perTeacher } = assignSupervisions(school, assignment);
    // demand: 2 rooms x 2 breaks x 2 days = 8 slots
    expect(rows.length + unfilled.length).toBe(8);
    // t2 max 1 and never on day0 break1 (unavailable)
    expect(perTeacher.t2.count).toBeLessThanOrEqual(1);
    expect(rows.some(r => r.teacherid === "t2" && r.day === 0 && r.period === 3)).toBe(false);
    // t1 min 2 met if capacity allows (max 3, demand 8 across 4 teachers)
    expect(perTeacher.t1.count).toBeGreaterThanOrEqual(2);
    // no teacher double-booked in same slot; nobody assigned while teaching
    const seen = new Set();
    for (const r of rows) {
      const k = `${r.teacherid}|${r.day}|${r.period}`;
      expect(seen.has(k)).toBe(false);
      seen.add(k);
    }
    expect(rows.some(r => r.teacherid === "t3" && r.day === 0 && r.period === 3)).toBe(false); // adjacent lesson P2
    // minutes counted from bell times (15m breaks)
    expect(perTeacher.t1.minutes).toBe(perTeacher.t1.count * 15);
  });

  it("pre-entered duties count toward totals and block re-booking", () => {
    const school = floorDutySchool();
    school.classroomsupervisions = [
      { id: "pre1", classroomid: "floor1", teacherid: "t1", day: 0, period: 3 },
    ];
    const { rows, perTeacher } = assignSupervisions(school, []);
    expect(perTeacher.t1.count).toBeGreaterThanOrEqual(1);
    expect(rows.some(r => r.teacherid === "t1" && r.day === 0 && r.period === 3)).toBe(false);
  });

  it("solve() attaches generated supervisions to the result", () => {
    const school = floorDutySchool();
    const res = solve(school, { timeLimitSec: 10, seed: 3 });
    expect(res.assignment.length).toBeGreaterThan(0);
    expect(res.supervisions?.length).toBeGreaterThan(0);
    expect(res.stats.supervisionAssigned).toBe(res.supervisions.length);
    for (const r of res.supervisions) {
      expect(r.day).toBeGreaterThanOrEqual(0);
      expect([3, 6]).toContain(r.period); // break periods only
    }
  });

  it("no supervised rooms or no breaks -> no rows", () => {
    const school = floorDutySchool();
    school.classrooms.forEach(r => { r.needsSupervision = false; });
    expect(assignSupervisions(school, []).rows).toHaveLength(0);
  });
});
