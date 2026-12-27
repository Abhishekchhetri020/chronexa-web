import { describe, it, expect } from "vitest";
import "../js/ui/state.js";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace, schoolOn } from "../js/subs/core/store.js";
import {
  absenceRegister, dayTotals, openLessons, registerSheets,
} from "../js/subs/core/register.js";

const MON = "2026-09-07";
const S = window.Substitution;

/** One double lesson: stored as a single card with span 2. */
function doubleSchool() {
  const s = {
    schoolName: "Double school",
    teachers: [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bala Iyer" }],
    classes: [{ id: "a", name: "VI A" }],
    subjects: [{ id: "m", name: "Maths" }],
    lessons: [{ id: "double", teacherIds: ["t1"], classIds: ["a"], subjectId: "m", periodsPerWeek: 2, periodsPerCard: 2, lessonLength: 2 }],
    cards: [{ lessonId: "double", day: 0, period: 1, span: 2 }],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("register: a double lesson spans two periods", () => {
  it("counts both periods of the double lesson, like the day board does", () => {
    const school = doubleSchool();
    window.APP.school = school;
    S.recordAbsence(school, { date: MON, teacherId: "t1" });
    const plan = S.buildPlan(school, MON);
    expect(plan.slots.map((s) => s.period)).toEqual([1, 2]);      // day board: two periods

    const ws = makeWorkspace(school, { name: "Double school" });
    const schoolDay = schoolOn(ws, MON);
    expect(schoolDay.absences).toHaveLength(1);

    const rows = absenceRegister(ws, MON, MON);
    expect(rows[0].dates[0].lessons).toBe(2);
    expect(dayTotals(ws, MON, MON)[0].lessons).toBe(2);
    expect(openLessons(ws, MON, MON).map((o) => o.period)).toEqual([1, 2]);
  });

  it("the spreadsheet and the lists agree with the day board", () => {
    const school = doubleSchool();
    window.APP.school = school;
    S.recordAbsence(school, { date: MON, teacherId: "t1" });
    S.persistPlan(school, S.buildPlan(school, MON));
    const ws = makeWorkspace(school, { name: "Double school" });

    const totals = dayTotals(ws, MON, MON)[0];
    expect(totals).toMatchObject({ lessons: 2, covered: 0, cancelled: 0, open: 2 });

    const sheets = registerSheets(ws, MON, MON);
    const absentRow = sheets.Absences[1];
    expect(absentRow[4]).toBe("all");        // periods
    expect(absentRow[5]).toBe(2);            // lessons
    expect(absentRow[6]).toBe(0);            // covered
    expect(absentRow[7]).toBe(1);            // one day away
    expect(sheets["Lessons with no cover"].slice(1).map((r) => r[1])).toEqual([1, 2]);
  });

  it("an absence for part of the day is the share of the expanded periods", () => {
    const school = doubleSchool();
    school.lessons.push({ id: "single", teacherIds: ["t1"], classIds: ["a"], subjectId: "m", periodsPerWeek: 1 });
    school.cards.push({ lessonId: "single", day: 0, period: 4 });
    school._idx = window.CreateNew.buildIndex(school);
    window.APP.school = school;
    S.recordAbsence(school, { date: MON, teacherId: "t1", periods: "1-1" });
    const ws = makeWorkspace(school, { name: "Double school" });
    const row = absenceRegister(ws, MON, MON)[0];
    expect(row.dates[0].lessons).toBe(1);     // only the first period of the double
    expect(row.days).toBeCloseTo(1 / 3, 3);    // 1 of 3 periods (double counts twice + single once)
  });
});
