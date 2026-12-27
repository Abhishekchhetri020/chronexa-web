import { describe, it, expect } from "vitest";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace, schoolOn, timetableOn, setTimetableUntil } from "../js/subs/core/store.js";
import { dateToDay, dayOf, recordDayRun, removeDayRun, listDayRuns } from "../js/ui/substitution/date_rules.js";
import { coverDates } from "../js/ui/substitution/lifecycle_model.js";
import { isSchoolDay } from "../js/subs/core/kit.js";
import { absenceRegister, openLessons } from "../js/subs/core/register.js";
import "../js/ui/substitution/main.js";

const SAT = "2026-09-12";   // a Saturday
const MON = "2026-09-07";

function smallSchool() {
  return {
    schoolName: "Date Test School",
    teachers: [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bala Iyer" }],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    subjects: [{ id: "s1", name: "Maths" }],
    lessons: [{ id: "L1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 }],
    cards: [
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L1", day: 0, period: 2 },
    ],
  };
}

const index = (school) => {
  school._idx = {
    teacherById: Object.fromEntries(school.teachers.map((t) => [t.id, t])),
    classById: Object.fromEntries(school.classes.map((c) => [c.id, c])),
    subjectById: Object.fromEntries(school.subjects.map((s) => [s.id, s])),
    lessonById: Object.fromEntries(school.lessons.map((l) => [l.id, l])),
  };
  return school;
};

describe("dayOf: one helper for a date's weekday", () => {
  it("is the calendar weekday, then a dayRuns record, and bad records are ignored", () => {
    expect(dateToDay("2026-09-07")).toBe(0);
    expect(dateToDay(SAT)).toBe(5);
    const school = { dayRuns: [{ date: SAT, day: 0 }] };
    expect(dayOf(school, SAT)).toBe(0);
    expect(dayOf(school, MON)).toBe(0);
    expect(dayOf({ dayRuns: [{ date: SAT, day: 9 }, { date: SAT, day: "Monday" }] }, SAT)).toBe(5);
    expect(dayOf({ dayRuns: "broken" }, SAT)).toBe(5);
    expect(dayOf(null, SAT)).toBe(5);
  });

  it("records, lists and removes a day that runs as another weekday", () => {
    const school = { dayRuns: [{ date: SAT, day: 0 }, { date: "not a date", day: 1 }] };
    expect(listDayRuns(school)).toEqual([{ date: SAT, day: 0 }]);
    expect(recordDayRun(school, { date: SAT, day: 5 })).toBeNull();   // same as its calendar day: cleared
    expect(school.dayRuns).toEqual([]);
    expect(recordDayRun(school, { date: SAT, day: 0 })).toEqual({ date: SAT, day: 0 });
    expect(removeDayRun(school, { date: SAT })).toBe(1);
    expect(() => recordDayRun(school, { date: "12-09-2026", day: 0 })).toThrow(/valid date/);
    expect(() => recordDayRun(school, { date: SAT, day: 7 })).toThrow(/weekday/);
  });
});

describe("a date that runs as another weekday", () => {
  it("is a school day and its lessons are the other weekday's lessons", () => {
    const school = smallSchool();
    expect(isSchoolDay(school, SAT)).toBe(false);
    school.dayRuns = [{ date: SAT, day: 0 }];
    expect(isSchoolDay(school, SAT)).toBe(true);
    expect(coverDates(school, SAT, SAT)).toEqual([SAT]);
  });

  it("buildPlan uses the weekday the date runs as", () => {
    const S = window.Substitution;
    const school = index(smallSchool());
    school.absences = [{ id: "a1", date: SAT, teacherId: "t1", type: "Sick", periods: "all", reason: "" }];
    school.dayRuns = [{ date: SAT, day: 0 }];
    const plan = S.buildPlan(school, SAT);
    expect(plan.day).toBe(0);
    expect(plan.slots.map((s) => s.period)).toEqual([1, 2]);
    expect(plan.slots.every((s) => s.absentTeacherId === "t1")).toBe(true);
  });

  it("the register counts an absence on that date against the other weekday's lessons", () => {
    const school = smallSchool();
    school.dayRuns = [{ date: SAT, day: 0 }];
    school.absences = [{ id: "a1", date: SAT, teacherId: "t1", type: "Sick", periods: "all", reason: "" }];
    const ws = makeWorkspace(school, { name: "Date Test School" });
    const rows = absenceRegister(ws, SAT, SAT);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ teacherId: "t1", days: 1, dates: [{ date: SAT, lessons: 2, covered: 0 }] });
    const open = openLessons(ws, SAT, SAT);
    expect(open.map((o) => o.period)).toEqual([1, 2]);
  });
});

describe("a timetable used from a date until a date", () => {
  function twoTimetables() {
    const first = smallSchool();
    first.schoolName = "First timetable";
    const second = { ...smallSchool(), schoolName: "Second timetable" };
    second.cards = [{ lessonId: "L1", day: 3, period: 1 }];   // Thursday
    second.absences = [];
    const ws = makeWorkspace(first, { name: "Date Test School" });
    ws.timetables.push({ from: "2026-09-10", until: "2026-09-30", addedAt: 1, fileName: "second.xml", school: second });
    ws.cover.absences = [{ id: "a2", date: "2026-10-05", teacherId: "t1", type: "Sick", periods: "all", reason: "" }];
    return ws;
  }

  it("uses the later timetable inside its range and the earlier one returns after it", () => {
    const ws = twoTimetables();
    expect(schoolOn(ws, "2026-09-10").schoolName).toBe("Second timetable");
    expect(schoolOn(ws, "2026-09-30").schoolName).toBe("Second timetable");
    expect(schoolOn(ws, "2026-10-01").schoolName).toBe("First timetable");
    expect(timetableOn(ws, "2026-09-09").school.schoolName).toBe("First timetable");
    expect(timetableOn(ws, "2026-10-01").school.schoolName).toBe("First timetable");
    // The register reads the same timetable for the same date.
    const rows = absenceRegister(ws, "2026-10-05", "2026-10-05");
    expect(rows[0].dates[0].lessons).toBe(2);   // Monday lessons of the first timetable
  });

  it("ignores a damaged until, sets and clears one, and refuses a bad range", () => {
    const ws = twoTimetables();
    ws.timetables[1].until = "soon";
    expect(schoolOn(ws, "2026-10-01").schoolName).toBe("Second timetable");   // damaged until is ignored
    expect(setTimetableUntil(ws, "2026-09-10", "2026-09-20").until).toBe("2026-09-20");
    expect(schoolOn(ws, "2026-09-25").schoolName).toBe("First timetable");
    setTimetableUntil(ws, "2026-09-10", null);
    expect(ws.timetables[1].until).toBeUndefined();
    expect(schoolOn(ws, "2026-10-01").schoolName).toBe("Second timetable");
    expect(() => setTimetableUntil(ws, "2026-09-10", "2026-09-01")).toThrow(/before the first/);
    expect(() => setTimetableUntil(ws, "2027-01-01", "2027-02-01")).toThrow(/no timetable/);
  });
});
