import { describe, it, expect } from "vitest";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace } from "../js/subs/core/store.js";
import { absencePatterns, lostLessonPatterns, coverSharePattern } from "../js/subs/core/register.js";

const MON = "2026-09-07", TUE = "2026-09-08", OCT = "2026-10-05";

function patternSchool() {
  return {
    schoolName: "Pattern Test School",
    periodsPerDay: 3,
    teachers: [
      { id: "t1", name: "Asha Rao" },
      { id: "t2", name: "Bala Iyer" },
      { id: "t3", name: "Chetan Das" },
      { id: "t4", name: "Dolly Sen" },
    ],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }],
    lessons: [
      { id: "L1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 },
      { id: "L2", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s2", periodsPerWeek: 2 },
      { id: "L3", teacherIds: ["t2"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 },
      { id: "L4", teacherIds: ["t1"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 },
    ],
    cards: [
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L2", day: 0, period: 2 },
      { lessonId: "L4", day: 0, period: 3 },
      { lessonId: "L3", day: 0, period: 1 },
      { lessonId: "L1", day: 1, period: 1 },
      { lessonId: "L2", day: 1, period: 2 },
    ],
    absences: [
      { id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" },
      { id: "a2", date: TUE, teacherId: "t1", type: "Leave", periods: "1-1", reason: "" },
    ],
    substitutions: [
      { id: "sub1", date: MON, period: 1, cardId: "placed_L1_0_1", absentTeacherId: "t1", classId: "c1", subjectId: "s1", substituteTeacherId: "t3", status: "FILLED", slotKey: "placed_L1_0_1::t1" },
      { id: "sub2", date: MON, period: 1, cardId: "placed_L3_0_1", classId: "c1", classIds: ["c1"], subjectId: "s1", status: "CANCELLED", cancellationReason: "Trip", slotKey: "placed_L3_0_1::" },
    ],
    coverRules: { teachers: {}, keep: [] },
  };
}

const ws = () => makeWorkspace(patternSchool(), { name: "Pattern Test School" });

describe("absencePatterns", () => {
  it("counts absences by weekday and month, a part day as its fraction", () => {
    const result = absencePatterns(ws(), MON, TUE);
    expect(result.total).toBe(1.5);
    expect(result.weekdays).toHaveLength(7);
    expect(result.weekdays[0]).toEqual({ day: 0, name: "Monday", days: 1 });
    expect(result.weekdays[1]).toEqual({ day: 1, name: "Tuesday", days: 0.5 });
    expect(result.weekdays[2]).toEqual({ day: 2, name: "Wednesday", days: 0 });
    expect(result.months).toEqual([{ month: "2026-09", days: 1.5 }]);
  });

  it("splits months in a range that crosses one", () => {
    const w = ws();
    w.cover.absences.push({ id: "a3", date: OCT, teacherId: "t2", type: "Sick", periods: "all", reason: "" });
    const result = absencePatterns(w, MON, OCT);
    expect(result.total).toBe(2.5);
    expect(result.months).toEqual([{ month: "2026-09", days: 1.5 }, { month: "2026-10", days: 1 }]);
    expect(result.weekdays[0].days).toBe(2);
  });
});

describe("lostLessonPatterns", () => {
  it("counts lessons lost with nobody and cancelled lessons, by class and by subject", () => {
    const result = lostLessonPatterns(ws(), MON, TUE);
    expect(result.total).toBe(4);
    expect(result.byClass).toEqual([
      { classId: "c1", className: "VI A", lessons: 3, open: 2, cancelled: 1 },
      { classId: "c2", className: "VI B", lessons: 1, open: 1, cancelled: 0 },
    ]);
    expect(result.bySubject).toEqual([
      { subjectId: "s1", subject: "Maths", lessons: 3, open: 2, cancelled: 1 },
      { subjectId: "s2", subject: "English", lessons: 1, open: 1, cancelled: 0 },
    ]);
  });

  it("returns empty lists when nothing is lost", () => {
    const w = ws();
    w.cover.absences = [];
    w.cover.substitutions = [];
    const result = lostLessonPatterns(w, MON, TUE);
    expect(result).toEqual({ total: 0, byClass: [], bySubject: [] });
  });
});

describe("coverSharePattern", () => {
  it("compares covers with the share expected from free periods", () => {
    const result = coverSharePattern(ws(), MON, MON);
    expect(result.totalCovers).toBe(1);
    expect(result.totalFreePeriods).toBe(8);   // t1 0, t2 3 (their lesson is cancelled), t3 2, t4 3
    const byId = Object.fromEntries(result.teachers.map((t) => [t.teacherId, t]));
    expect(byId.t1).toEqual({ teacherId: "t1", name: "Asha Rao", covered: 0, freePeriods: 0, expected: 0, difference: 0 });
    expect(byId.t2).toMatchObject({ covered: 0, freePeriods: 3, expected: 0.375, difference: -0.375 });
    expect(byId.t3).toMatchObject({ covered: 1, freePeriods: 2, expected: 0.25, difference: 0.75 });
    expect(byId.t4).toMatchObject({ covered: 0, freePeriods: 3, expected: 0.375, difference: -0.375 });
  });

  it("leaves never and cannot-ask times out of the free periods and the expected share", () => {
    const w = ws();
    w.cover.coverRules = { teachers: { t4: { never: true } }, keep: [] };
    let result = coverSharePattern(w, MON, MON);
    const byId = Object.fromEntries(result.teachers.map((t) => [t.teacherId, t]));
    expect(result.totalFreePeriods).toBe(5);   // t2 3 + t3 2
    expect(byId.t4).toMatchObject({ never: true, freePeriods: 0, expected: 0, difference: 0 });
    expect(byId.t2.expected).toBe(0.6);
    expect(byId.t3.expected).toBe(0.4);

    const w2 = ws();
    w2.cover.coverRules = { teachers: { t2: { cannotAsk: [{ day: 0, period: 2 }] } }, keep: [] };
    result = coverSharePattern(w2, MON, MON);
    const t2 = result.teachers.find((t) => t.teacherId === "t2");
    expect(t2.freePeriods).toBe(2);
    expect(result.totalFreePeriods).toBe(7);   // 0 + 2 + 2 + 3
  });
});
