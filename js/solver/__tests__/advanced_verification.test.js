// Advanced (a_*) relations in Verification: advanced_violations.js must
// report each violated relation in plain English with affected
// lessons/class/teacher/day, mirroring the CSP scorer semantics
// (advancedRelationPenalty in csp_solver.js, incl. PR #18 fixes).
import { describe, it, expect, beforeEach } from "vitest";
import { advancedViolations } from "../advanced_violations.js";
import "../relation_enforcer.js";
import { checkPlacement } from "../constraints.js";
import "../../ui/components/verification_panel_pro.js";

const BELL = {
  periods: [1, 2, 3, 4, 5, 6].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function school({ lessons, cards, relations }) {
  return {
    bell: BELL, bells: [BELL], daysPerWeek: 6, periodsPerDay: 6,
    subjects: [{ id: "sA", name: "PE" }, { id: "sB", name: "Maths" }],
    teachers: [{ id: "t1", name: "Ms. Teach" }, { id: "t2", name: "Mr. Two" }],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    classrooms: [{ id: "r1", name: "MP Hall" }],
    lessons, cards, relations, groups: [],
  };
}
const L = (id, subjectId, teacherIds, classIds) =>
  ({ id, subjectId, teacherIds, classIds, periodsPerWeek: 1, groupIds: [] });
const C = (lessonId, day, period) => ({ lessonId, day, period });
const byTyp = (vs, typ) => vs.filter(v => v.typ === typ);

describe("advancedViolations — required types", () => {
  it("a_0 Max days per week: flags a class running on too many days", () => {
    const s = school({
      lessons: [L("L1", "sA", ["t1"], ["c1"])],
      cards: [C("L1", 0, 1), C("L1", 1, 1)],
      relations: [{ typ: "a_0", subjectids: ["sA"], classids: ["c1"], param1: 1 }],
    });
    const vs = byTyp(advancedViolations(s), "a_0");
    expect(vs).toHaveLength(1);
    expect(vs[0].message).toMatch(/Max days per week/);
    expect(vs[0].message).toMatch(/VI A/);
    expect(vs[0].classIds).toEqual(["c1"]);
    expect(vs[0].lessonIds).toEqual(["L1"]);
  });

  it("a_7 Max days on same period: flags the overused period", () => {
    const s = school({
      lessons: [L("L1", "sA", ["t1"], ["c1"])],
      cards: [C("L1", 0, 1), C("L1", 1, 1), C("L1", 2, 1)],
      relations: [{ typ: "a_7", subjectids: ["sA"], classids: ["c1"], param1: 2 }],
    });
    const vs = byTyp(advancedViolations(s), "a_7");
    expect(vs).toHaveLength(1);
    expect(vs[0].message).toMatch(/3 days/);
    expect(vs[0].period).toBe(0);
  });

  it("a_22 cannot follow: B immediately after A is flagged, B before A is clean", () => {
    const mk = (aPeriod, bPeriod) => school({
      lessons: [L("LA", "sA", ["t1"], ["c1"]), L("LB", "sB", ["t2"], ["c1"])],
      cards: [C("LA", 0, aPeriod), C("LB", 0, bPeriod)],
      relations: [{ typ: "a_22", subjectids: ["sA"], subject2ids: ["sB"], classids: ["c1"], param1: 0 }],
    });
    const bad = byTyp(advancedViolations(mk(1, 2)), "a_22");
    expect(bad).toHaveLength(1);
    expect(bad[0].message).toMatch(/Cards can not follow/);
    expect(bad[0].day).toBe(0);
    expect(byTyp(advancedViolations(mk(2, 1)), "a_22")).toEqual([]);
  });

  it("a_36 Min cards on one period: flags when nothing reaches the minimum together", () => {
    const bad = school({
      lessons: [L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t2"], ["c2"])],
      cards: [C("L1", 0, 1), C("L2", 0, 2)],
      relations: [{ typ: "a_36", subjectids: ["sA"], classids: [], param1: 2 }],
    });
    const vs = byTyp(advancedViolations(bad), "a_36");
    expect(vs).toHaveLength(1);
    expect(vs[0].message).toMatch(/Min cards on one period/);

    const good = school({
      lessons: [L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t2"], ["c2"])],
      cards: [C("L1", 0, 1), C("L2", 0, 1)],
      relations: [{ typ: "a_36", subjectids: ["sA"], classids: [], param1: 2 }],
    });
    expect(byTyp(advancedViolations(good), "a_36")).toEqual([]);
  });

  it("a_84 extended consecutive: flags a teacher run across classes, names the teacher", () => {
    const s = school({
      lessons: [
        L("L1", "sA", ["t1"], ["c1"]), L("L2", "sA", ["t1"], ["c2"]), L("L3", "sA", ["t1"], ["c1"]),
      ],
      cards: [C("L1", 0, 1), C("L2", 0, 2), C("L3", 0, 3)],
      relations: [{ typ: "a_84", subjectids: ["sA"], classids: [], param1: 2 }],
    });
    const vs = byTyp(advancedViolations(s), "a_84");
    expect(vs).toHaveLength(1);
    expect(vs[0].message).toMatch(/Ms\. Teach/);
    expect(vs[0].message).toMatch(/run of 3/);
    expect(vs[0].teacherIds).toEqual(["t1"]);
  });

  it("a_71/a_72 room-tier relations: emergency cap and optimal minimum per class", () => {
    const mk = (roomId, typ, param1) => {
      const s = school({
        lessons: [{ id: "L1", subjectId: "sA", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2, groupIds: [], _lessonRoomIds: ["r_opt", "r_emg"], roomTiers: { r_opt: "optimal", r_emg: "emergency" } }],
        cards: [
          { lessonId: "L1", day: 0, period: 1, classroomId: roomId },
          { lessonId: "L1", day: 1, period: 1, classroomId: roomId },
        ],
        relations: [{ typ, subjectids: ["sA"], classids: ["c1"], param1 }],
      });
      s.classrooms = [{ id: "r_opt", name: "Smart" }, { id: "r_emg", name: "Hall" }];
      return s;
    };
    // Two emergency periods against a cap of 1.
    const over = byTyp(advancedViolations(mk("r_emg", "a_71", 1)), "a_71");
    expect(over).toHaveLength(1);
    expect(over[0].message).toMatch(/emergency classrooms/);
    // Same placements in the optimal room satisfy a_71=1 and a_72=2.
    expect(byTyp(advancedViolations(mk("r_opt", "a_71", 1)), "a_71")).toEqual([]);
    expect(byTyp(advancedViolations(mk("r_opt", "a_72", 2)), "a_72")).toEqual([]);
    // Emergency placements leave the optimal minimum unmet.
    const under = byTyp(advancedViolations(mk("r_emg", "a_72", 2)), "a_72");
    expect(under).toHaveLength(1);
    expect(under[0].message).toMatch(/optimal classrooms/);
  });

  it("clean case: a school satisfying its advanced relations reports nothing", () => {
    const s = school({
      lessons: [L("LA", "sA", ["t1"], ["c1"]), L("LB", "sB", ["t2"], ["c1"])],
      cards: [C("LB", 0, 1), C("LA", 0, 3)],
      relations: [
        { typ: "a_0", subjectids: ["sA", "sB"], classids: ["c1"], param1: 5 },
        { typ: "a_7", subjectids: ["sA", "sB"], classids: ["c1"], param1: 5 },
        { typ: "a_22", subjectids: ["sA"], subject2ids: ["sB"], classids: ["c1"], param1: 0 },
        { typ: "a_84", subjectids: ["sA", "sB"], classids: [], param1: 3 },
      ],
    });
    expect(advancedViolations(s)).toEqual([]);
  });

  it("no relations / no advanced types yields no violations", () => {
    const s = school({
      lessons: [L("L1", "sA", ["t1"], ["c1"])],
      cards: [C("L1", 0, 1)],
      relations: [{ typ: "n_1", subjectids: ["sA"], classids: ["c1"] }],
    });
    expect(advancedViolations(s)).toEqual([]);
    expect(advancedViolations(null)).toEqual([]);
  });
});

describe("VerificationPro surfaces advanced violations", () => {
  beforeEach(() => {
    window.SolverConstraints = { checkPlacement };
    window._chrxNotify = () => {};
  });

  it("collectViolations includes one hard row per violated a_* relation", () => {
    const s = school({
      lessons: [L("L1", "sA", ["t1"], ["c1"])],
      cards: [C("L1", 0, 1), C("L1", 1, 1)],
      relations: [{ typ: "a_0", subjectids: ["sA"], classids: ["c1"], param1: 1 }],
    });
    const rows = window.VerificationPro.collectViolations(s)
      .filter(r => r.advTyp === "a_0");
    expect(rows).toHaveLength(1);
    expect(rows[0].severity).toBe("hard");
    expect(rows[0].message).toMatch(/Max days per week/);
    expect(rows[0].entity).toMatch(/VI A/);
    expect(window.VerificationPro.countHardConflicts(s)).toBeGreaterThanOrEqual(1);
  });

  it("RelationEnforcer namespace exposes advancedViolations", () => {
    expect(typeof window.RelationEnforcer.advancedViolations).toBe("function");
  });
});
