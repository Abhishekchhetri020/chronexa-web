// Advanced-relation meta controls (ADV_META_CONTROLS_SPEC §7D fixtures):
// Apply-to scopes, 2D Time Maps A/B, Options A lengths, Importance weights.
import { describe, it, expect } from "vitest";
import { __test_internals } from "../csp_solver.js";
const { buildModel, makeState, advancedRelationPenalty, canPlace, softScore } = __test_internals;

const BELL = {
  id: "b7", name: "7-period",
  periods: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function fixtureSchool(relations, extra = {}) {
  return {
    schoolName: "Meta controls fixture",
    daysPerWeek: 6, periodsPerDay: 7, bell: BELL, bells: [BELL],
    subjects: [{ id: "mat", name: "Maths" }, { id: "geo", name: "Geom" }, { id: "sci", name: "Science" }],
    teachers: [
      { id: "t1", name: "T1", subjects: ["mat", "geo", "sci"], timeOff: {} },
      { id: "t2", name: "T2", subjects: ["mat", "sci"], timeOff: {} },
    ],
    classes: [
      { id: "c1", name: "5A", grade: "5", bellId: "b7" },
      { id: "c2", name: "5B", grade: "5", bellId: "b7" },
    ],
    classrooms: [
      { id: "r1", name: "R1", buildingId: "b1", tags: [] },
      { id: "r2", name: "R2", buildingId: "b2", tags: [] },
    ],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L2", subjectId: "geo", teacherIds: ["t1"], classIds: ["c2"], periodsPerWeek: 1 },
      { id: "L3", subjectId: "mat", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L4", subjectId: "sci", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2, periodsPerCard: 2, isLabDouble: true },
    ],
    relations, cards: [], ...extra,
  };
}

function put(m, st, lessonIdx, day, period, roomIdx = 0) {
  st.lessonAssigned[lessonIdx] = 1;
  st.lessonAssignedSlot[lessonIdx] = day * m.periodsPerDay + period;
  st.lessonAssignedRoom[lessonIdx] = roomIdx;
  st._scoreDirty = true;
}

describe("a_* shared meta controls", () => {
  it("1. applyto='teachers' vs 'classes' on a_10 with subjectids=[] (All subjects)", () => {
    const relTeacher = [{ typ: "a_10", applyto: "teachers", param1: 1, subjectids: [], classids: [], teacherids: ["t1"] }];
    const relClass   = [{ typ: "a_10", applyto: "classes",  param1: 1, subjectids: [], classids: [] }];
    const mT = buildModel(fixtureSchool(relTeacher)), sT = makeState(mT);
    put(mT, sT, 0, 0, 0); put(mT, sT, 1, 0, 1);
    expect(advancedRelationPenalty(mT, sT)).toBeGreaterThan(0);

    const mC = buildModel(fixtureSchool(relClass)), sC = makeState(mC);
    put(mC, sC, 0, 0, 0); put(mC, sC, 1, 0, 1);
    expect(advancedRelationPenalty(mC, sC)).toBe(0);
  });

  it("2. applyto='teachers_classes' vs 'teachers' (t1160 worked example)", () => {
    const relTC = [{ typ: "a_10", applyto: "teachers_classes", param1: 1, subjectids: [], teacherids: ["t1"] }];
    const m = buildModel(fixtureSchool(relTC)), st = makeState(m);
    put(m, st, 0, 0, 0); put(m, st, 1, 0, 1);
    expect(advancedRelationPenalty(m, st)).toBe(0);
  });

  it("3. applyto='subjects_classes' vs 'classes' on a_10 (t973 worked example)", () => {
    const relSC = [{ typ: "a_10", applyto: "subjects_classes", param1: 1, subjectids: ["mat", "geo"], classids: ["c1"] }];
    const m = buildModel(fixtureSchool(relSC)), st = makeState(m);
    put(m, st, 0, 0, 0); put(m, st, 2, 0, 1);
    expect(advancedRelationPenalty(m, st)).toBeGreaterThan(0);
  });

  it("4. 2D Time Map A & B on a_0 (afternoon limit t975) and a_11 (P7 tonight -> P1 tomorrow)", () => {
    const afternoonRow = "0000011";
    const relA0 = [{ typ: "a_0", applyto: "teachers", param1: 1, positions: afternoonRow.repeat(6), teacherids: ["t1"] }];
    const m0 = buildModel(fixtureSchool(relA0)), s0 = makeState(m0);
    put(m0, s0, 0, 0, 0);
    put(m0, s0, 1, 1, 5);
    expect(advancedRelationPenalty(m0, s0)).toBe(0);
    put(m0, s0, 0, 0, 6);
    expect(advancedRelationPenalty(m0, s0)).toBeGreaterThan(0);

    const p7Map = "0000001".repeat(6), p1Map = "1000000".repeat(6);
    const relA11 = [{ typ: "a_11", applyto: "teachers", positions: p7Map, positions2: p1Map, teacherids: ["t1"] }];
    const m11 = buildModel(fixtureSchool(relA11)), s11 = makeState(m11);
    put(m11, s11, 0, 0, 5); put(m11, s11, 1, 1, 0);
    expect(advancedRelationPenalty(m11, s11)).toBe(0);
    put(m11, s11, 0, 0, 6); put(m11, s11, 1, 1, 0);
    expect(advancedRelationPenalty(m11, s11)).toBeGreaterThan(0);
  });

  it("5. optionsA.lengths = [2] (doubles only on Monday, t1156)", () => {
    const monOnly = "1111111" + "0000000".repeat(5);
    const relDbl = [{ typ: "a_10", applyto: "classes", param1: 0, positions: monOnly, optionsA: { lengths: [2] } }];
    const m = buildModel(fixtureSchool(relDbl)), st = makeState(m);
    put(m, st, 0, 0, 0);
    expect(advancedRelationPenalty(m, st)).toBe(0);
    put(m, st, 3, 0, 1);
    expect(advancedRelationPenalty(m, st)).toBeGreaterThan(0);
  });

  it("6. Importance ordering: high/strict > normal > low > optimize", () => {
    const makeRel = (importance) => [{ typ: "a_10", applyto: "classes", param1: 0, importance, subjectids: ["mat"], classids: ["c1"] }];
    const run = (imp) => {
      const m = buildModel(fixtureSchool(makeRel(imp))), st = makeState(m);
      put(m, st, 0, 0, 0);
      return softScore(m, st);
    };
    expect(run("strict")).toBeGreaterThan(run("high"));
    expect(run("high")).toBeGreaterThan(run("normal"));
    expect(run("normal")).toBeGreaterThan(run("low"));
    expect(run("low")).toBeGreaterThan(run("optimize"));
  });

  it("7. a_60 2D time map restricts placements per day", () => {
    // Mon P6-P7 only (1-based periods 6-7 => 0-based 5,6 on day 0).
    const monLate = "0000011" + "0000000".repeat(5);
    const s = fixtureSchool([{ typ: "a_60", applyto: "classes", subjectids: ["mat"], classids: ["c1"], positions: monLate }]);
    const m = buildModel(s), st = makeState(m);
    expect(canPlace(m, st, 0, 0 * 7 + 5, 0)).toBeNull();       // Mon P6 allowed
    expect(canPlace(m, st, 0, 1 * 7 + 5, 0)).not.toBeNull();   // Tue P6 banned (map is Mon-only)
    expect(canPlace(m, st, 0, 0 * 7 + 0, 0)).not.toBeNull();   // Mon P1 banned
  });
});
