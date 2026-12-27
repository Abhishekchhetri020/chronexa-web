import { describe, it, expect, vi } from "vitest";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace } from "../js/subs/core/store.js";
import {
  absenceRegister, coverRegister, openLessons, dayTotals, fairness, registerSheets,
} from "../js/subs/core/register.js";

const MON = "2026-09-07", TUE = "2026-09-08", WED = "2026-09-09", SUN = "2026-09-13";

function registerSchool() {
  return {
    schoolName: "Register Test School",
    teachers: [
      { id: "t1", name: "Asha Rao" },
      { id: "t2", name: "Bala Iyer" },
      { id: "t3", name: "Chetan Das" },
      { id: "t4", name: "Dolly Sen" },
    ],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "+English" }],
    lessons: [
      { id: "L1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 3 },
      { id: "L2", teacherIds: ["t1"], classIds: ["c2"], subjectId: "s2", periodsPerWeek: 3 },
      { id: "L3", teacherIds: ["t2"], classIds: ["c1"], subjectId: "s2", periodsPerWeek: 1 },
      { id: "L4", teacherIds: ["t3"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 },
    ],
    cards: [
      // Monday (day 0): t1 has four lessons; t2 and t3 one each.
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L2", day: 0, period: 2 },
      { lessonId: "L1", day: 0, period: 3 },
      { lessonId: "L2", day: 0, period: 4 },
      { lessonId: "L3", day: 0, period: 1 },
      { lessonId: "L4", day: 0, period: 2 },
      // Tuesday (day 1): t1 has two lessons.
      { lessonId: "L1", day: 1, period: 1 },
      { lessonId: "L2", day: 1, period: 2 },
      // Wednesday has no lessons at all; Saturday/Sunday have none either.
    ],
    absences: [
      { id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "-note" },
      { id: "a2", date: TUE, teacherId: "t1", type: "Leave", periods: "2-2", reason: "@home" },
      { id: "a3", date: MON, teacherId: "t2", type: "Training", periods: "all", reason: "=SUM(A1:A2)" },
      { id: "a4", date: WED, teacherId: "t3", type: "Sick", periods: "all", reason: "Holiday" },
      { id: "a5", date: MON, teacherId: "t4", type: "Sick", periods: "all", reason: "No lessons" },
      { id: "a6", date: SUN, teacherId: "t2", type: "Sick", periods: "all", reason: "Sunday" },
    ],
    substitutions: [
      { id: "s1", date: MON, period: 1, cardId: "placed_L1_0_1", absentTeacherId: "t1", classId: "c1", subjectId: "s1", substituteTeacherId: "t4", status: "FILLED", type: "SUB" },
      { id: "s2", date: MON, period: 2, cardId: "placed_L2_0_2", absentTeacherId: "t1", classId: "c2", subjectId: "s2", substituteTeacherId: "t4", status: "FILLED", type: "SUB" },
      { id: "s3", date: MON, period: 3, cardId: "placed_L1_0_3", absentTeacherId: "t1", classId: "c1", subjectId: "s1", substituteTeacherId: null, status: "CANCELLED", cancellationReason: "Exam" },
      // Tuesday: a merged pair (two classes) covered by t4 as a supervision, counting once.
      { id: "s4", date: TUE, period: 2, cardId: "placed_L2_1_2", absentTeacherId: "t1", classId: "c1", subjectId: "s1", substituteTeacherId: "t4", status: "SUPERVISED", type: "SUPERVISION", slotKey: "m1", mergedWithKey: "m2" },
      { id: "s5", date: TUE, period: 2, cardId: "placed_L2_1_2", absentTeacherId: "t1", classId: "c2", subjectId: "s2", substituteTeacherId: "t4", status: "SUPERVISED", type: "SUPERVISION", slotKey: "m2", mergedWithKey: "m1" },
    ],
    holidays: [{ startDate: WED, endDate: WED, name: "Founders Day" }],
    coverRules: {
      teachers: { t4: { maxWeek: 5 }, t3: { never: true, maxWeek: 3 } },
      keep: [],
    },
  };
}

const ws = () => makeWorkspace(registerSchool(), { name: "Register Test School" });

describe("absenceRegister", () => {
  it("counts a full day as 1 and a part day as the fraction of the teacher's own lessons, only on school days", () => {
    const rows = absenceRegister(ws(), MON, SUN);
    expect(rows.map((r) => r.teacherId)).toEqual(["t1", "t2", "t4"]); // sorted by days, most first
    expect(rows[2]).toMatchObject({ days: 1, dates: [{ lessons: 0 }] }); // away without lessons is still away
    const t1 = rows[0];
    expect(t1.name).toBe("Asha Rao");
    expect(t1.days).toBe(1.5);
    expect(t1.byReason).toEqual({ Sick: 1, Leave: 0.5 });
    expect(t1.dates).toEqual([
      { date: MON, type: "Sick", reason: "-note", periods: "all", lessons: 4, covered: 2 },
      { date: TUE, type: "Leave", reason: "@home", periods: "2-2", lessons: 1, covered: 1 },
    ]);
    // t2 was absent on a school day with one lesson; t3's day is a holiday;
    // Sunday has no lessons.
    const t2 = rows[1];
    expect(t2.days).toBe(1);
    expect(t2.byReason).toEqual({ Training: 1 });
    expect(t2.dates).toEqual([
      { date: MON, type: "Training", reason: "=SUM(A1:A2)", periods: "all", lessons: 1, covered: 0 },
    ]);
    expect(rows.some((r) => r.teacherId === "t3")).toBe(false);
    // A part day that touches none of the teacher's lessons counts 0, not 1.
    const w = ws();
    w.cover.absences = [{ id: "x", date: MON, teacherId: "t1", type: "Sick", periods: "7-8", reason: "" }];
    const none = absenceRegister(w, MON, MON);
    expect(none[0].days).toBe(0);
    expect(none[0].dates[0]).toMatchObject({ lessons: 0, covered: 0 });
  });

  it("splits reasons separately", () => {
    const rows = absenceRegister(ws(), MON, SUN);
    expect(rows[0].byReason.Sick).toBe(1);
    expect(rows[0].byReason.Leave).toBe(0.5);
  });
});

describe("coverRegister", () => {
  it("has a row for every teacher in the latest timetable, zeros included, merged pair once", () => {
    const rows = coverRegister(ws(), MON, SUN);
    expect(rows.map((r) => r.teacherId)).toEqual(["t1", "t2", "t3", "t4"]);
    const t4 = rows.find((r) => r.teacherId === "t4");
    // Four records name t4 (s1, s2, and the merged pair s4+s5): 2 on Monday +
    // 1 on Tuesday because the merged pair counts once.
    expect(registerSchool().substitutions.filter((r) => r.substituteTeacherId === "t4").length).toBe(4);
    expect(t4.covered).toBe(3);
    expect(t4.supervised).toBe(1);
    expect(t4.byDate).toEqual({ [MON]: 2, [TUE]: 1 });
    expect(t4.regular).toBe(0);
    expect(t4.limit).toBe(5);
    const t1 = rows.find((r) => r.teacherId === "t1");
    expect(t1).toMatchObject({ covered: 0, supervised: 0, byDate: {}, regular: 6, limit: null, never: false });
    const t3 = rows.find((r) => r.teacherId === "t3");
    expect(t3).toMatchObject({ covered: 0, regular: 1, limit: 3, never: true });
  });
});

describe("openLessons", () => {
  it("lists the lessons that ended with nobody, not the covered or cancelled ones", () => {
    const rows = openLessons(ws(), MON, SUN);
    expect(rows).toEqual([
      { date: MON, period: 1, teacherId: "t2", teacher: "Bala Iyer", classId: "c1", className: "VI A", classIds: ["c1"], subjectId: "s2", subject: "+English", cardId: "placed_L3_0_1" },
      { date: MON, period: 4, teacherId: "t1", teacher: "Asha Rao", classId: "c2", className: "VI B", classIds: ["c2"], subjectId: "s2", subject: "+English", cardId: "placed_L2_0_4" },
    ]);
  });
});

describe("dayTotals", () => {
  it("gives a row for every calendar date with away, lessons, covered, cancelled and open", () => {
    const rows = dayTotals(ws(), MON, SUN);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual({ date: MON, away: 3, lessons: 5, covered: 2, cancelled: 1, open: 2 });
    expect(rows[1]).toEqual({ date: TUE, away: 1, lessons: 1, covered: 1, cancelled: 0, open: 0 });
    expect(rows[2]).toEqual({ date: WED, away: 0, lessons: 0, covered: 0, cancelled: 0, open: 0, off: true });
    expect(rows[6]).toEqual({ date: SUN, away: 0, lessons: 0, covered: 0, cancelled: 0, open: 0, off: true });
  });
});

describe("coverRegister, someone who left", () => {
  it("still counts what they covered", () => {
    const w = ws(), before = coverRegister(w, MON, SUN).find((r) => r.teacherId === "t4").covered;
    const later = structuredClone(w.timetables.at(-1));
    later.from = "2027-01-04"; later.school.teachers = later.school.teachers.filter((t) => t.id !== "t4");
    w.timetables.push(later);
    expect(before).toBeGreaterThan(0);
    expect(coverRegister(w, MON, SUN).find((r) => r.teacherId === "t4")).toMatchObject({ covered: before, never: true });
  });
});

describe("fairness", () => {
  it("compares only teachers who may be asked (never excluded)", () => {
    const rows = coverRegister(ws(), MON, SUN);
    const f = fairness(rows);
    expect(f.average).toBe(1);       // (0 + 0 + 3) / 3; t3 is marked never
    expect(f.most).toBe(3);
    expect(f.least).toBe(0);
    expect(f.above.map((r) => r.teacherId)).toEqual(["t4"]);
    expect(f.below.map((r) => r.teacherId).sort()).toEqual(["t1", "t2"]);
    expect(f.above.concat(f.below).some((r) => r.teacherId === "t3")).toBe(false);
  });
});

describe("registerSheets", () => {
  it("returns three sheets of plain rows with headings", () => {
    const sheets = registerSheets(ws(), MON, SUN);
    expect(Object.keys(sheets)).toEqual(["Absences", "Cover done", "Lessons with no cover"]);
    expect(sheets.Absences[0]).toEqual(["Date", "Teacher", "Type", "Reason", "Periods", "Lessons", "Covered", "Days"]);
    expect(sheets.Absences).toHaveLength(5);
    expect(sheets.Absences[1]).toEqual([MON, "Asha Rao", "Sick", "'-note", "all", 4, 2, 1]);
    expect(sheets.Absences[3]).toEqual([MON, "Bala Iyer", "Training", "'=SUM(A1:A2)", "all", 1, 0, 1]);

    expect(sheets["Cover done"][0]).toEqual(["Teacher", "Covered", "Supervised", "Lessons per week", "Limit"]);
    expect(sheets["Cover done"]).toHaveLength(5);
    expect(sheets["Cover done"][4]).toEqual(["Dolly Sen", 3, 1, 0, 5]);

    expect(sheets["Lessons with no cover"][0]).toEqual(["Date", "Period", "Class", "Subject", "Teacher"]);
    expect(sheets["Lessons with no cover"][1]).toEqual([MON, 1, "VI A", "'+English", "Bala Iyer"]);
  });

  it("keeps every cell starting = + - or @ from being read as a formula", () => {
    const sheets = registerSheets(ws(), MON, SUN);
    const cells = sheets.Absences.flat().concat(sheets["Cover done"].flat(), sheets["Lessons with no cover"].flat());
    const strings = cells.filter((c) => typeof c === "string");
    for (const c of strings) expect(c.startsWith("=") || c.startsWith("+") || c.startsWith("-") || c.startsWith("@")).toBe(false);
    expect(sheets.Absences.flat()).toContain("'-note");
    expect(sheets.Absences.flat()).toContain("'@home");
    expect(sheets.Absences.flat()).toContain("'=SUM(A1:A2)");
    expect(sheets["Lessons with no cover"].flat()).toContain("'+English");
  });
});

describe("using the timetable in use on each date honestly", () => {
  it("reads a second timetable for dates from its start and the first one before", () => {
    const w = ws();
    const second = registerSchool();
    second.cards = [
      // Thursday (day 3) only: t1 has two lessons there.
      { lessonId: "L1", day: 3, period: 1 },
      { lessonId: "L2", day: 3, period: 2 },
    ];
    second.absences = [];
    second.substitutions = [];
    w.timetables.push({ from: "2026-09-10", addedAt: 1, fileName: "second.xml", school: structuredClone(second) });
    w.cover.absences.push({ id: "a7", date: "2026-09-10", teacherId: "t1", type: "Sick", periods: "all", reason: "" });
    const rows = absenceRegister(w, MON, "2026-09-13");
    const t1 = rows.find((r) => r.teacherId === "t1");
    expect(t1.dates.map((d) => d.date)).toEqual([MON, TUE, "2026-09-10"]);
    // Monday still uses the first timetable (4 lessons); Thursday uses the second (2).
    expect(t1.dates.find((d) => d.date === MON).lessons).toBe(4);
    expect(t1.dates.find((d) => d.date === "2026-09-10").lessons).toBe(2);
  });

  it("uses schoolOn once per timetable for each function over the whole month", () => {
    const spy = vi.spyOn(window.CreateNew, "buildIndex");
    for (const fn of [absenceRegister, coverRegister, openLessons, dayTotals]) {
      spy.mockClear();
      fn(ws(), MON, SUN);
      expect(spy).toHaveBeenCalledTimes(1);
    }
    spy.mockClear();
    registerSheets(ws(), MON, SUN);   // three internal passes, one schoolOn each
    expect(spy).toHaveBeenCalledTimes(3);
    spy.mockRestore();
  });
});

describe("a month is quick", () => {
  it("all the register functions over a month take well under 200 ms", () => {
    const big = {
      schoolName: "Big Test School",
      teachers: Array.from({ length: 36 }, (_, i) => ({ id: `t${i + 1}`, name: `Teacher ${i + 1}` })),
      classes: Array.from({ length: 12 }, (_, i) => ({ id: `c${i + 1}`, name: `Class ${i + 1}` })),
      subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }],
      lessons: [],
      cards: [],
      absences: [],
      substitutions: [],
    };
    let l = 1;
    for (let day = 0; day < 5; day++) {
      for (let period = 1; period <= 6; period++) {
        for (let c = 1; c <= 10; c++) {
          const teacher = `t${((day * 6 + period + c) % 36) + 1}`;
          const lessonId = `L${l++}`;
          big.lessons.push({ id: lessonId, teacherIds: [teacher], classIds: [`c${c}`], subjectId: c % 2 ? "s1" : "s2" });
          big.cards.push({ lessonId, day, period });
        }
      }
    }
    for (let i = 0; i < 24; i++) {
      const date = `2026-09-${String(1 + (i % 24)).padStart(2, "0")}`;
      const teacherId = `t${(i % 36) + 1}`;
      big.absences.push({ id: `ab${i}`, date, teacherId, type: "Sick", periods: "all", reason: "" });
      big.substitutions.push({
        id: `su${i}`, date, period: 1 + (i % 6), absentTeacherId: teacherId,
        substituteTeacherId: `t${((i + 5) % 36) + 1}`, status: "FILLED", cardId: `placed_L${i + 1}_0_1`,
      });
    }
    const w = makeWorkspace(big, { name: "Big Test School" });
    const started = performance.now();
    absenceRegister(w, "2026-09-01", "2026-09-30");
    coverRegister(w, "2026-09-01", "2026-09-30");
    openLessons(w, "2026-09-01", "2026-09-30");
    dayTotals(w, "2026-09-01", "2026-09-30");
    registerSheets(w, "2026-09-01", "2026-09-30");
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(200);
  });
});
