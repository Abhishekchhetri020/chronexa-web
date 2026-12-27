import { describe, it, expect } from "vitest";
import "../js/ui/state.js";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace } from "../js/subs/core/store.js";
import {
  absenceRegister, dayTotals, openLessons, registerSheets,
} from "../js/subs/core/register.js";

const MON = "2026-09-07";
const S = window.Substitution;

function base() {
  const s = {
    schoolName: "Shift school",
    teachers: [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bala Iyer" }],
    classes: [{ id: "a", name: "VI A" }],
    subjects: [{ id: "m", name: "Maths" }],
    lessons: [{ id: "L1", teacherIds: ["t1"], classIds: ["a"], subjectId: "m", periodsPerWeek: 2 }],
    cards: [{ id: "c1", lessonId: "L1", day: 0, period: 1 }, { id: "c2", lessonId: "L1", day: 0, period: 4 }],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("register: a moved (SHIFTED) lesson is not 'nobody took it'", () => {
  it("a lesson moved to a period the teacher is present for is not listed as open", () => {
    const school = window.APP.school = base();
    S.recordAbsence(school, { date: MON, teacherId: "t1", periods: "1-1" });
    const plan = S.buildPlan(school, MON);
    const slot = plan.slots.find((s) => s.period === 1);
    expect(slot).toBeTruthy();
    expect(S.movePeriod(school, plan, slot, 5)).toBe(true);   // moved where the teacher is present
    S.persistPlan(school, plan);

    const reopened = S.buildPlan(school, MON);
    expect(reopened.slots.find((s) => s.cardId === "c1").status).toBe("SHIFTED");
    // The day board says nothing needs cover any more.
    expect(reopened.slots.filter((s) => s.status === "PENDING" || s.status === "RESCHEDULE")).toHaveLength(0);

    const ws = makeWorkspace(school, { name: "Shift school" });
    expect(dayTotals(ws, MON, MON)[0].open).toBe(0);
    expect(openLessons(ws, MON, MON)).toEqual([]);
  });

  it("a moved lesson is not counted as covered by anyone else either", () => {
    const school = window.APP.school = base();
    S.recordAbsence(school, { date: MON, teacherId: "t1", periods: "1-1" });
    const plan = S.buildPlan(school, MON);
    const slot = plan.slots.find((s) => s.period === 1);
    S.movePeriod(school, plan, slot, 5);
    S.persistPlan(school, plan);
    const ws = makeWorkspace(school, { name: "Shift school" });

    const totals = dayTotals(ws, MON, MON)[0];
    expect(totals).toMatchObject({ lessons: 1, covered: 0, cancelled: 0, open: 0 });
    const row = absenceRegister(ws, MON, MON)[0];
    expect(row.dates[0]).toMatchObject({ lessons: 1, covered: 0 });
    const sheets = registerSheets(ws, MON, MON);
    expect(sheets["Lessons with no cover"].slice(1)).toEqual([]);
  });
});
