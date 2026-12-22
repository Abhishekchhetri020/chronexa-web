import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { solve, __test_internals as solver } from "../csp_solver.js";

function makeBell(n = 7) {
  return { periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, isTeaching: true })) };
}

describe("p402 — Class teacher 1st-period enforcement & cross-engine parity", () => {
  it("JS CSP mandatory mode prunes non-homeroom lessons from marked P1 slots and hits 6/6 even when ctLoad > days", () => {
    const school = {
      daysPerWeek: 6,
      periodsPerDay: 7,
      bell: makeBell(7),
      classes: [{
        id: "C1", name: "VI A", _teacherId: "T1",
        constraints: {
          teacherPositionMode: "mandatory",
          classTeacherPos: [[["1000000", "1000000", "1000000", "1000000", "1000000", "1000000"]]],
        },
      }],
      subjects: [
        { id: "S1", name: "Eng" },
        { id: "S2", name: "GK" },
        { id: "S3", name: "Math" },
        { id: "S4", name: "Sci" },
      ],
      teachers: [
        { id: "T1", name: "Ms. Ankita" },
        { id: "T2", name: "Mr. Math" },
        { id: "T3", name: "Ms. Sci" },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        // Homeroom teacher teaches 9 cards/week (> 6 days) across 2 subjects
        { id: "L_HR1", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 6, periodsPerCard: 1 },
        { id: "L_HR2", classIds: ["C1"], subjectId: "S2", teacherIds: ["T1"], periodsPerWeek: 3, periodsPerCard: 1 },
        { id: "L_M",   classIds: ["C1"], subjectId: "S3", teacherIds: ["T2"], periodsPerWeek: 6, periodsPerCard: 1 },
        { id: "L_S",   classIds: ["C1"], subjectId: "S4", teacherIds: ["T3"], periodsPerWeek: 6, periodsPerCard: 1 },
      ],
    };

    // Candidate pruning check: non-homeroom lessons must have zero P1 candidates
    const model = solver.buildModel(school);
    for (let i = 0; i < model.lessonCount; i++) {
      if (model.lessons[i].srcId === "L_M" || model.lessons[i].srcId === "L_S") {
        const st = model.lessonCandidateStart[i], end = st + model.lessonCandidateCount[i];
        for (let k = st; k < end; k++) {
          expect(model.slotPeriod[model.candidateSlot[k]]).not.toBe(0);
        }
      }
    }

    const res = solve(school, { mode: "generate", maxSeconds: 2, seed: 7 });
    expect(res.stats.unplaced).toBe(0);
    for (let d = 0; d < 6; d++) {
      const p1 = res.assignment.find(c => c.day === d && c.period === 1);
      expect(p1).toBeTruthy();
      expect(["L_HR1", "L_HR2"]).toContain(p1.lessonId);
    }
  });

  it("JS CSP preferred mode honors classTeacherPos even when an unrelated lesson is unplaceable", () => {
    const school = {
      daysPerWeek: 5,
      periodsPerDay: 6,
      bell: makeBell(6),
      classes: [
        {
          id: "C1", name: "I A", _teacherId: "T1",
          constraints: {
            teacherPositionMode: "preferred",
            classTeacherPos: [[["100000", "100000", "100000", "100000", "100000"]]],
          },
        },
        { id: "C2", name: "I B" },
      ],
      subjects: [
        { id: "S1", name: "Eng" },
        { id: "S2", name: "Math" },
        { id: "S3", name: "Lab" },
      ],
      teachers: [
        { id: "T1", name: "Ms. HR" },
        { id: "T2", name: "Mr. Math" },
        { id: "T3", name: "Ms. Blocked" },
      ],
      classrooms: [],
      groups: [],
      cards: [],
      relations: [],
      lessons: [
        { id: "L_HR",  classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: 5, periodsPerCard: 1 },
        { id: "L_M",   classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: 5, periodsPerCard: 1 },
        // Unrelated impossible lesson so totalPlaced < lessonCount (balanceComplete skipped)
        { id: "L_IMP", classIds: ["C2"], subjectId: "S3", teacherIds: ["T3"], periodsPerWeek: 1, periodsPerCard: 1, requiredRoomType: "NONEXISTENT_LAB" },
      ],
    };

    const res = solve(school, { mode: "generate", maxSeconds: 1, seed: 11 });
    expect(res.stats.unplaced).toBe(1);
    for (let d = 0; d < 5; d++) {
      const p1 = res.assignment.find(c => c.day === d && c.period === 1 && (c.classIds || []).includes("C1"));
      expect(p1?.lessonId).toBe("L_HR");
    }
  });

  it("UI ClassConstraintsDialog defaults freshly configured imported classes to mandatory and copies mode on Set for more", () => {
    const src = readFileSync("js/ui/components/class_constraints_dialog.js", "utf8");
    expect(src).toContain("const hadPriorCtpos = hasMarkedCtpos(classRow.constraints?.classTeacherPos);");
    expect(src).toContain('c.teacherPositionMode ||= (classRow._teacherId && hadPriorCtpos) ? "preferred" : "mandatory";');
    expect(src).toContain('sfm(ctposBox, "classTeacherPos", () => gridToCtpos(ctposGrid), () => ({ teacherPositionMode: c.teacherPositionMode }))');
  });

  it("WASM CP-SAT & Cloud CP-SAT enforce classTeacherPos with bell-position lookup and unconditional preferred miss vars", () => {
    const wasmSrc = readFileSync("js/solver/wasm/cp_sat_solver.mjs", "utf8");
    expect(wasmSrc).toContain("const pos = _ctBellPos.has(p) ? _ctBellPos.get(p) : (p - 1);");
    // Preferred mode must appear BEFORE `if (!skipExtSoftForMemory)` so large schools never skip it
    const missIdx = wasmSrc.indexOf("ctp_miss_");
    const skipIdx = wasmSrc.indexOf("if (!skipExtSoftForMemory) {", missIdx - 1500);
    expect(missIdx).toBeGreaterThan(0);
    expect(skipIdx).toBeGreaterThan(missIdx);

    const pySrc = readFileSync("backend/solver_cpsat.py", "utf8");
    expect(pySrc).toContain("if isinstance(wire, str):");
  });
});
