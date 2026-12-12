// Tier-2/3 relation fixtures: a_63/a_64 curriculum pacing locks, a_28
// (Israel gaps), a_61 max sections, a_86 min free days per all weeks.
// Each case checks the CSP scorer AND advancedViolations agree.
import { describe, it, expect } from "vitest";
import { __test_internals } from "../csp_solver.js";
import { advancedViolations } from "../advanced_violations.js";
const { buildModel, makeState, advancedRelationPenalty } = __test_internals;

const BELL = {
  id: "b5", name: "5-period",
  periods: [1, 2, 3, 4, 5].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function fixtureSchool(relations, extra = {}) {
  return {
    schoolName: "Tier2/3 fixture",
    daysPerWeek: 5, periodsPerDay: 5, bell: BELL, bells: [BELL],
    subjects: [{ id: "mat", name: "Maths" }, { id: "geo", name: "Geom" }],
    teachers: [
      { id: "t1", name: "T1", subjects: ["mat"], timeOff: {} },
      { id: "t2", name: "T2", subjects: ["mat"], timeOff: {} },
    ],
    classes: [
      { id: "c1", name: "5A", grade: "5", bellId: "b5" },
      { id: "c2", name: "5B", grade: "5", bellId: "b5" },
    ],
    classrooms: [{ id: "r1", name: "R1", tags: [] }],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L2", subjectId: "geo", teacherIds: ["t1"], classIds: ["c2"], periodsPerWeek: 1 },
      { id: "L3", subjectId: "mat", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L4", subjectId: "mat", teacherIds: ["t2"], classIds: ["c2"], periodsPerWeek: 1 },
    ],
    relations, cards: [], ...extra,
  };
}

const IDS = ["L1", "L2", "L3", "L4"];
function setup(school, placements) {
  // placements: [lessonIdx, day, period][]
  const m = buildModel(school), st = makeState(m);
  const cards = [];
  for (const [li, d, p] of placements) {
    st.lessonAssigned[li] = 1;
    st.lessonAssignedSlot[li] = d * m.periodsPerDay + p;
    st.lessonAssignedRoom[li] = 0;
    cards.push({ lessonId: IDS[li], day: d, period: p + 1, classroomId: "r1" });
  }
  st._scoreDirty = true;
  school.cards = cards;
  return { m, st };
}

const pen = (school, placements) => {
  const { m, st } = setup(school, placements);
  return advancedRelationPenalty(m, st);
};
const viol = (school) => advancedViolations(school).map((v) => v.typ);

describe("Tier-2/3 relations", () => {
  it("a_28 caps weekly internal gaps per bucket (like a_5)", () => {
    const rel = (p1) => [{ typ: "a_28", subjectids: ["mat"], classids: ["c1"], param1: p1 }];
    const placed = [[0, 0, 0], [2, 0, 3]]; // P1 and P4 -> 2 internal gaps
    expect(pen(fixtureSchool(rel(1)), placed)).toBeGreaterThan(0);
    expect(pen(fixtureSchool(rel(2)), placed)).toBe(0);
    const s = fixtureSchool(rel(1));
    pen(s, placed);
    expect(viol(s)).toContain("a_28");
    const s2 = fixtureSchool(rel(2));
    pen(s2, placed);
    expect(viol(s2)).not.toContain("a_28");
  });

  it("a_61 caps distinct sections per subject", () => {
    const rel = (p1) => [{ typ: "a_61", subjectids: ["mat"], param1: p1 }];
    const placed = [[0, 0, 0], [3, 0, 0]]; // mat in c1 and c2
    expect(pen(fixtureSchool(rel(1)), placed)).toBeGreaterThan(0);
    expect(pen(fixtureSchool(rel(2)), placed)).toBe(0);
    const s = fixtureSchool(rel(1));
    pen(s, placed);
    expect(viol(s)).toContain("a_61");
  });

  it("a_63 pacing lock at week end (param1 = allowed lead)", () => {
    const rel = (p1) => [{ typ: "a_63", subjectids: ["mat"], classids: ["c1", "c2"], param1: p1 }];
    const ahead = [[0, 0, 0], [2, 1, 0], [3, 2, 0]]; // c1:2, c2:1 by week end
    expect(pen(fixtureSchool(rel(0)), ahead)).toBeGreaterThan(0);
    expect(pen(fixtureSchool(rel(1)), ahead)).toBe(0);
    const even = [[0, 0, 0], [3, 2, 0]]; // 1 vs 1
    expect(pen(fixtureSchool(rel(0)), even)).toBe(0);
    const s = fixtureSchool(rel(0));
    pen(s, ahead);
    expect(viol(s)).toContain("a_63");
  });

  it("a_64 pacing lock at each day end is stricter than a_63", () => {
    const placed = [[0, 0, 0], [2, 0, 1], [3, 1, 0]]; // day0 end: c1=2, c2=0; week end: 2 vs 1
    const rel63 = [{ typ: "a_63", subjectids: ["mat"], classids: ["c1", "c2"], param1: 1 }];
    const rel64 = [{ typ: "a_64", subjectids: ["mat"], classids: ["c1", "c2"], param1: 1 }];
    expect(pen(fixtureSchool(rel63), placed)).toBe(0);
    expect(pen(fixtureSchool(rel64), placed)).toBeGreaterThan(0);
    const s = fixtureSchool(rel64);
    pen(s, placed);
    expect(viol(s)).toContain("a_64");
  });

  it("a_86 min free days across week boundaries (multi-week twin of a_77)", () => {
    const mk = (p1) => fixtureSchool(
      [{ typ: "a_86", subjectids: ["mat"], classids: ["c1"], param1: p1 }],
      {
        weeks: [{ id: "0", name: "Week A" }, { id: "1", name: "Week B" }],
        weeksDefs: [
          { id: "WA", name: "Week A", bits: "10" },
          { id: "WB", name: "Week B", bits: "01" },
        ],
        lessons: [
          { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, weeksDefId: "WA" },
          { id: "L2", subjectId: "geo", teacherIds: ["t1"], classIds: ["c2"], periodsPerWeek: 1 },
          { id: "L3", subjectId: "mat", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1, weeksDefId: "WB" },
          { id: "L4", subjectId: "mat", teacherIds: ["t2"], classIds: ["c2"], periodsPerWeek: 1 },
        ],
      });
    const tight = [[0, 4, 0], [2, 0, 0]]; // Fri weekA (t=4) -> Mon weekB (t=5): 0 free days
    const loose = [[0, 4, 0], [2, 3, 0]]; // -> Thu weekB (t=8): 3 free days
    expect(pen(mk(2), tight)).toBeGreaterThan(0);
    expect(pen(mk(2), loose)).toBe(0);
    const s = mk(2);
    pen(s, tight);
    expect(viol(s)).toContain("a_86");
    const s2 = mk(2);
    pen(s2, loose);
    expect(viol(s2)).not.toContain("a_86");
  });
});
