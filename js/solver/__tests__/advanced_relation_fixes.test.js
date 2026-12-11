// Advanced-relation fixes from ASC_RELATIONS_CATALOGUE.md (Exec Summary
// findings 3-4): a_22 comparison, a_85 label, a_81/a_85 per-class counters,
// a_84 per-teacher scoring, multi-week a_8/a_74/a_78/a_80, empty
// subjectids = All subjects, and the 7 catalogue-missing types wired in
// the solver (a_15/a_16/a_32/a_33 scored here; a_48/a_57/a_73 already were).
import { describe, it, expect, beforeAll } from "vitest";
import { __test_internals } from "../csp_solver.js";

const { buildModel, makeState, advancedRelationPenalty } = __test_internals;

const BELL6 = {
  id: "b6", name: "6-period day",
  periods: [1, 2, 3, 4, 5, 6].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function advSchool(extra = {}) {
  return {
    schoolName: "Adv fixes",
    daysPerWeek: 6, periodsPerDay: 6, bell: BELL6, bells: [BELL6],
    subjects: [{ id: "sA", name: "PE" }, { id: "sB", name: "Maths" }],
    teachers: [
      { id: "t1", name: "T1" }, { id: "t2", name: "T2" }, { id: "t3", name: "T3" },
    ],
    classes: [
      { id: "c1", name: "VI A", bellId: "b6" },
      { id: "c2", name: "VI B", bellId: "b6" },
    ],
    classrooms: [{ id: "r1", name: "R1" }, { id: "r2", name: "R2" }],
    lessons: [], cards: [], relations: [], groups: [],
    ...extra,
  };
}

const L = (id, subjectId, teacherIds, classIds, extra = {}) =>
  ({ id, subjectId, teacherIds, classIds, periodsPerWeek: 1, groupIds: [], ...extra });

function place(model, state, lessonIdx, day, period, roomIdx = -1) {
  state.lessonAssigned[lessonIdx] = 1;
  state.lessonAssignedSlot[lessonIdx] = day * model.periodsPerDay + period;
  if (state.lessonAssignedRoom) state.lessonAssignedRoom[lessonIdx] = roomIdx;
}

const penaltyOf = (school) => {
  const model = buildModel(school);
  const state = makeState(model);
  return { model, state, pen: () => advancedRelationPenalty(model, state) };
};

describe("fix 1 — a_22 cannot-follow comparison (aSc #22)", () => {
  const school = () => advSchool({
    lessons: [L("LA", "sA", ["t1"], ["c1"]), L("LB", "sB", ["t2"], ["c1"])],
    relations: [{ typ: "a_22", subjectids: ["sA"], subject2ids: ["sB"], classids: ["c1"], param1: 0 }],
  });

  it("param1=0 forbids B immediately after A", () => {
    const { model, state, pen } = penaltyOf(school());
    place(model, state, 0, 0, 0); // A at P1
    place(model, state, 1, 0, 1); // B at P2 — immediate follow
    expect(pen()).toBeGreaterThan(0);
  });

  it("B before A is allowed (specified order only)", () => {
    const { model, state, pen } = penaltyOf(school());
    place(model, state, 1, 0, 0); // B at P1
    place(model, state, 0, 0, 1); // A at P2
    expect(pen()).toBe(0);
  });
});

describe("fix 3 — a_81/a_85 counters are per class-day, not global", () => {
  const mk = (typ) => advSchool({
    buildings: [{ id: "b1" }, { id: "b2" }],
    classrooms: [
      { id: "r1", name: "R1", buildingId: "b1" },
      { id: "r2", name: "R2", buildingId: "b2" },
    ],
    lessons: [
      L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t2"], ["c1"]),
      L("L3", "sA", ["t3"], ["c2"]), L("L4", "sA", ["t1"], ["c2"]),
    ],
    relations: [{ typ, subjectids: ["sA"], classids: [], param1: 0 }],
  });

  function setup(typ) {
    const { model, state, pen } = penaltyOf(mk(typ));
    const r1 = model.roomIds.indexOf("r1"), r2 = model.roomIds.indexOf("r2");
    place(model, state, 0, 0, 0, r1); // c1 P1 r1
    place(model, state, 1, 0, 1, r2); // c1 P2 r2 — one change (room + building)
    place(model, state, 2, 0, 0, r1); // c2 P1 r1
    place(model, state, 3, 0, 1, r1); // c2 P2 r1 — no change
    return pen;
  }

  it("a_81 counts exactly the one classroom change (c1 only)", () => {
    expect(setup("a_81")()).toBe(1);
  });

  it("a_85 counts exactly the one building change (c1 only)", () => {
    expect(setup("a_85")()).toBe(1);
  });
});

describe("fix 4 — a_84 is scored per teacher, not per class", () => {
  it("a teacher's run across classes counts; class-local runs do not", () => {
    const school = advSchool({
      lessons: [
        L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t1"], ["c2"]), L("L3", "sA", ["t1"], ["c1"]),
      ],
      relations: [{ typ: "a_84", subjectids: ["sA"], classids: [], param1: 2 }],
    });
    const { model, state, pen } = penaltyOf(school);
    place(model, state, 0, 0, 0);
    place(model, state, 1, 0, 1);
    place(model, state, 2, 0, 2);
    // Per-class runs are 1 and 2 (never >2); per-teacher run is 3.
    expect(pen()).toBe(1);
  });

  it("param2 threshold exempts lightly-loaded teacher-days", () => {
    const school = advSchool({
      lessons: [L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t1"], ["c1"]), L("L3", "sA", ["t1"], ["c1"])],
      relations: [{ typ: "a_84", subjectids: ["sA"], classids: [], param1: 2, param2: 4 }],
    });
    const { model, state, pen } = penaltyOf(school);
    place(model, state, 0, 0, 0);
    place(model, state, 1, 0, 1);
    place(model, state, 2, 0, 2);
    expect(pen()).toBe(0);
  });
});

describe("fix 5 — multi-week types count across all weeks", () => {
  const weeksDefs = [
    { id: "wA", bits: "10" }, { id: "wB", bits: "01" }, { id: "wAll", bits: "11" },
  ];

  it("a_8 counts distinct (week, day) on one period across weeks", () => {
    const school = advSchool({
      weeksDefs,
      lessons: [L("L1", "sA", ["t1"], ["c1"], { weeksDefId: "wAll" })],
      relations: [{ typ: "a_8", subjectids: ["sA"], classids: ["c1"], param1: 1 }],
    });
    const { model, state, pen } = penaltyOf(school);
    place(model, state, 0, 0, 0);
    // One placement in a both-weeks lesson occupies (w0,Mon) and (w1,Mon): 2 > 1.
    expect(pen()).toBe(1);
  });

  it("a_74 counts (week, day) pairs; a_78 counts weekday names", () => {
    const mk = (typ) => advSchool({
      weeksDefs,
      lessons: [
        L("LA", "sA", ["t1"], ["c1"], { weeksDefId: "wA" }),
        L("LB", "sA", ["t2"], ["c1"], { weeksDefId: "wB" }),
      ],
      relations: [{ typ, subjectids: ["sA"], classids: ["c1"], param1: 1 }],
    });
    for (const typ of ["a_74", "a_78"]) {
      const { model, state, pen } = penaltyOf(mk(typ));
      place(model, state, 0, 0, 0); // Mon in week A
      place(model, state, 1, 0, 1); // Mon in week B
      // a_74: {(A,Mon),(B,Mon)} = 2 > 1. a_78: {Mon} = 1, within cap.
      expect(pen(), typ).toBe(typ === "a_74" ? 1 : 0);
    }
  });

  it("a_80 counts distinct rooms per class across all weeks", () => {
    const school = advSchool({
      weeksDefs,
      lessons: [
        L("LA", "sA", ["t1"], ["c1"], { weeksDefId: "wA" }),
        L("LB", "sA", ["t2"], ["c1"], { weeksDefId: "wB" }),
        L("LC", "sA", ["t1"], ["c2"], { weeksDefId: "wAll" }),
      ],
      relations: [{ typ: "a_80", subjectids: ["sA"], classids: [], param1: 1 }],
    });
    const { model, state, pen } = penaltyOf(school);
    const r1 = model.roomIds.indexOf("r1"), r2 = model.roomIds.indexOf("r2");
    place(model, state, 0, 0, 0, r1); // c1 week A in r1
    place(model, state, 1, 0, 1, r2); // c1 week B in r2 — c1 uses 2 rooms all-cycle
    place(model, state, 2, 0, 0, r1); // c2 only r1
    expect(pen()).toBe(1);
  });
});

describe("fix 6 — empty subjectids means All subjects (single-sided types)", () => {
  it("a_10 with no subjectids watches every subject", () => {
    const school = advSchool({
      lessons: [L("L1", "sA", ["t1"], ["c1"]), L("L2", "sB", ["t2"], ["c1"])],
      relations: [{ typ: "a_10", subjectids: [], classids: ["c1"], param1: 1 }],
    });
    const { model, state, pen } = penaltyOf(school);
    expect(model.advRels).toHaveLength(1);
    place(model, state, 0, 0, 0);
    place(model, state, 1, 0, 1); // 2 periods on day 0 > cap 1
    expect(pen()).toBeGreaterThan(0);
  });

  it("pair types keep empty-means-absent (a_22 with no A side stays inert)", () => {
    const school = advSchool({
      lessons: [L("LB", "sB", ["t2"], ["c1"])],
      relations: [{ typ: "a_22", subjectids: [], subject2ids: ["sB"], classids: ["c1"], param1: 0 }],
    });
    const { model, state, pen } = penaltyOf(school);
    place(model, state, 0, 0, 0);
    expect(pen()).toBe(0);
  });
});

describe("fix 7 — a_15/a_16/a_32/a_33 are scored as relations", () => {
  it("a_15 caps cards sharing one slot", () => {
    const school = advSchool({
      lessons: [
        L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t2"], ["c2"]), L("L3", "sA", ["t3"], ["c1"]),
      ],
      relations: [{ typ: "a_15", subjectids: ["sA"], classids: [], param1: 2 }],
    });
    const { model, state, pen } = penaltyOf(school);
    place(model, state, 0, 0, 0);
    place(model, state, 1, 0, 0);
    place(model, state, 2, 0, 0);
    expect(pen()).toBe(1);
  });

  it("a_32 penalises starts on banned positions beyond param1 exceptions", () => {
    const mk = (period) => {
      const school = advSchool({
        lessons: [L("L1", "sA", ["t1"], ["c1"])],
        relations: [{ typ: "a_32", subjectids: ["sA"], classids: ["c1"], param1: 0, positions: [2] }],
      });
      const ctx = penaltyOf(school);
      place(ctx.model, ctx.state, 0, 0, period);
      return ctx.pen();
    };
    expect(mk(1)).toBeGreaterThan(0); // starts at period 2 (1-based) — banned
    expect(mk(0)).toBe(0);            // starts at period 1 — allowed
  });
});

describe("fix 2+7 — relations catalogue labels and missing types", () => {
  beforeAll(async () => {
    window.EntityDialog = window.EntityDialog || {
      el: (tag, attrs, ...kids) => {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs || {})) {
          if (k === "class") node.className = v;
          else if (k.startsWith("on") && typeof v === "function") node[k] = v;
          else if (v != null) node.setAttribute(k, v);
        }
        kids.flat().forEach((k) => node.append(k && k.nodeType ? k : String(k)));
        return node;
      },
      buildField: (label, control) => {
        const w = document.createElement("label");
        w.append(String(label), control);
        return w;
      },
      uid: (p) => p + Math.random().toString(36).slice(2, 8),
    };
    window.APP = window.APP || { school: {} };
    await import("../../ui/entities/relations.js");
  });

  const entry = (code) => window.EntityRelations.catalogue.find(t => t.code === code);

  it("a_85 is labelled Max building changes per day (a_81 keeps classroom)", () => {
    expect(entry("a_85")?.label).toBe("Max building changes per day");
    expect(entry("a_81")?.label).toBe("Max classroom changes per day");
  });

  it("catalogue offers a_15, a_16, a_32, a_33, a_48, a_57, a_73 with param1", () => {
    for (const code of ["a_15", "a_16", "a_32", "a_33", "a_48", "a_57", "a_73"]) {
      const e = entry(code);
      expect(e, code).toBeTruthy();
      expect(e.param1, code).toBeTruthy();
      expect(e.param1.min).toBeLessThanOrEqual(e.param1.def);
      expect(e.param1.def).toBeLessThanOrEqual(e.param1.max);
      expect(e.help, code).toBeTruthy();
    }
  });
});
