import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { solve } from "../csp_solver.js";
import { check as checkRelation } from "../relation_enforcer.js";

function makeMultiClassSchool(relations, { pA = 3, pB = 3 } = {}) {
  return {
    daysPerWeek: 6,
    periodsPerDay: 6,
    bell: { periods: Array.from({ length: 6 }, (_, i) => ({ index: i + 1, isTeaching: true })) },
    classes: [
      { id: "C1", name: "VI A" },
      { id: "C2", name: "VI B" },
    ],
    subjects: [
      { id: "S1", name: "Physics" },
      { id: "S2", name: "Physics Lab" },
      { id: "S3", name: "English" },
    ],
    teachers: [
      { id: "T1", name: "Mr. P1" },
      { id: "T2", name: "Mr. L1" },
      { id: "T3", name: "Mr. P2" },
      { id: "T4", name: "Mr. L2" },
      { id: "T5", name: "Ms. E1" },
    ],
    classrooms: [],
    groups: [],
    lessons: [
      { id: "L_C1_A", classIds: ["C1"], subjectId: "S1", teacherIds: ["T1"], periodsPerWeek: pA, periodsPerCard: 1 },
      { id: "L_C1_B", classIds: ["C1"], subjectId: "S2", teacherIds: ["T2"], periodsPerWeek: pB, periodsPerCard: 1 },
      { id: "L_C2_A", classIds: ["C2"], subjectId: "S1", teacherIds: ["T3"], periodsPerWeek: pA, periodsPerCard: 1 },
      { id: "L_C2_B", classIds: ["C2"], subjectId: "S2", teacherIds: ["T4"], periodsPerWeek: pB, periodsPerCard: 1 },
      { id: "L_C1_E", classIds: ["C1"], subjectId: "S3", teacherIds: ["T5"], periodsPerWeek: 2, periodsPerCard: 1 },
    ],
    cards: [],
    relations,
  };
}

describe("p394 — Multi-occurrence & multi-class card relations (n_5, n_6, n_8, n_9) + Verification drawer cleanup", () => {
  it("n_8 (same day): 3/wk + 3/wk across 2 classes places all 14 cards with 3 paired days per class", () => {
    const s = makeMultiClassSchool([{ typ: "n_8", subjectids: ["S1"], subject2ids: ["S2"] }]);
    const res = solve(s, { timeBudgetMs: 1500, seed: 42 });
    expect(res.stats.unplaced).toBe(0);
    for (const cid of ["C1", "C2"]) {
      const aDays = res.assignment.filter(c => c.lessonId === `L_${cid}_A`).map(c => c.day).sort();
      const bDays = res.assignment.filter(c => c.lessonId === `L_${cid}_B`).map(c => c.day).sort();
      expect(aDays).toHaveLength(3);
      expect(bDays).toEqual(aDays);
    }
  });

  it("n_5 (must follow, either order): 3/wk + 3/wk across 2 classes places all 14 cards adjacent per class", () => {
    const s = makeMultiClassSchool([{ typ: "n_5", subjectids: ["S1"], subject2ids: ["S2"] }]);
    const res = solve(s, { timeBudgetMs: 1500, seed: 43 });
    expect(res.stats.unplaced).toBe(0);
    for (const cid of ["C1", "C2"]) {
      const aCards = res.assignment.filter(c => c.lessonId === `L_${cid}_A`);
      const bCards = res.assignment.filter(c => c.lessonId === `L_${cid}_B`);
      expect(aCards).toHaveLength(3);
      for (const a of aCards) {
        const match = bCards.find(b => b.day === a.day && Math.abs(b.period - a.period) === 1);
        expect(match).toBeTruthy();
      }
    }
  });

  it("n_6 (strict order A -> B): 3/wk + 3/wk across 2 classes places B immediately after A on each paired day", () => {
    const s = makeMultiClassSchool([{ typ: "n_6", subjectids: ["S1"], subject2ids: ["S2"] }]);
    const res = solve(s, { timeBudgetMs: 1500, seed: 44 });
    expect(res.stats.unplaced).toBe(0);
    for (const cid of ["C1", "C2"]) {
      const aCards = res.assignment.filter(c => c.lessonId === `L_${cid}_A`);
      const bCards = res.assignment.filter(c => c.lessonId === `L_${cid}_B`);
      expect(aCards).toHaveLength(3);
      for (const a of aCards) {
        const match = bCards.find(b => b.day === a.day && b.period === a.period + 1);
        expect(match).toBeTruthy();
      }
    }
  });

  it("n_9 (same day in order A before B): 3/wk + 3/wk across 2 classes places A before B on each paired day", () => {
    const s = makeMultiClassSchool([{ typ: "n_9", subjectids: ["S1", "S2"] }]);
    const res = solve(s, { timeBudgetMs: 1500, seed: 45 });
    expect(res.stats.unplaced).toBe(0);
    for (const cid of ["C1", "C2"]) {
      const aCards = res.assignment.filter(c => c.lessonId === `L_${cid}_A`);
      const bCards = res.assignment.filter(c => c.lessonId === `L_${cid}_B`);
      expect(aCards).toHaveLength(3);
      for (const a of aCards) {
        const match = bCards.find(b => b.day === a.day && b.period > a.period);
        expect(match).toBeTruthy();
      }
    }
  });

  it("n_6 with asymmetric counts (3/wk S1 + 2/wk S2) places all cards and pairs both S2 occurrences", () => {
    const s = makeMultiClassSchool([{ typ: "n_6", subjectids: ["S1"], subject2ids: ["S2"] }], { pA: 3, pB: 2 });
    const res = solve(s, { timeBudgetMs: 1500, seed: 46 });
    expect(res.stats.unplaced).toBe(0);
    for (const cid of ["C1", "C2"]) {
      const aCards = res.assignment.filter(c => c.lessonId === `L_${cid}_A`);
      const bCards = res.assignment.filter(c => c.lessonId === `L_${cid}_B`);
      expect(aCards).toHaveLength(3);
      expect(bCards).toHaveLength(2);
      for (const b of bCards) {
        const match = aCards.find(a => a.day === b.day && b.period === a.period + 1);
        expect(match).toBeTruthy();
      }
    }
  });

  it("verification_panel_pro.js closes Verification drawer on app:close", () => {
    const src = fs.readFileSync(path.resolve("js/ui/components/verification_panel_pro.js"), "utf8");
    expect(src).toContain('addEventListener("app:close", onAppClose)');
    expect(src).toContain('removeEventListener("app:close", onAppClose)');
  });

  it("solver + relation_enforcer verifier parity: 0 violations on solved multi-occurrence n_5, n_6, n_8, n_9", () => {
    const rels = [
      { typ: "n_5", subjectids: ["S1"], subject2ids: ["S2"] },
      { typ: "n_6", subjectids: ["S1"], subject2ids: ["S2"] },
      { typ: "n_8", subjectids: ["S1"], subject2ids: ["S2"] },
      { typ: "n_9", subjectids: ["S1", "S2"] },
    ];
    for (const rel of rels) {
      const s = makeMultiClassSchool([rel]);
      const res = solve(s, { timeBudgetMs: 1500, seed: 42 });
      expect(res.stats.unplaced).toBe(0);
      s.cards = res.assignment;
      for (const c of s.cards) {
        const v = checkRelation(s, c.lessonId, c.day, c.period);
        expect(v.hard).toEqual([]);
        expect(v.soft).toEqual([]);
      }
    }
  });
});
