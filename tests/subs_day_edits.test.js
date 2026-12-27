import { describe, it, expect } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import { recordRoomOut } from "../js/subs/core/rooms.js";
import { lessonChangesOn, extraLessonsOn, lessonChangeProblem, extraLessonProblem } from "../js/subs/core/day_edits.js";

const MON = "2026-09-07";

function school() {
  const s = {
    schoolName: "Change Test School",
    teachers: [
      { id: "t1", name: "Asha Rao" },
      { id: "t2", name: "Bala Iyer" },
      { id: "t3", name: "Chetan Das" },
    ],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }],
    classrooms: [
      { id: "r1", name: "Room 101", capacity: 30 },
      { id: "r2", name: "Room 102", capacity: 30 },
      { id: "r3", name: "Lab 1", capacity: 30 },
    ],
    lessons: [
      { id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 },
      { id: "l2", teacherIds: ["t2"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 },
      { id: "l3", teacherIds: ["t3"], classIds: ["c1"], subjectId: "s2", periodsPerWeek: 1 },
    ],
    cards: [
      { id: "card1", lessonId: "l1", day: 0, period: 1, classroomId: "r1" },
      { id: "card2", lessonId: "l2", day: 0, period: 1, classroomId: "r2" },
      { id: "card3", lessonId: "l3", day: 0, period: 2, classroomId: "r1" },
      { id: "card4", lessonId: "l2", day: 0, period: 3, classroomId: "r2" },
    ],
    absences: [],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

const save = (S, s, plan, label = "Change a lesson") => {
  window.APP.school = s;
  S.persistPlan(s, plan, label);
};

describe("change a lesson for one date", () => {
  it("changes the teacher, subject, room, period and note without touching the timetable", () => {
    const S = window.Substitution;
    const s = school();
    const before = JSON.stringify(s.lessons) + JSON.stringify(s.cards);
    const plan = S.buildPlan(s, MON);
    expect(plan.slots).toEqual([]);

    const moved = S.changeLesson(s, plan, "card1", { period: 4, teacherId: "t3", subjectId: "s2", roomId: "r3", note: " Bring the worksheet " });
    expect(moved.ok).toBe(true);
    const slot = moved.slot;
    expect(slot).toMatchObject({
      lessonChange: true, period: 4, subjectId: "s2", classroomId: "r3", note: "Bring the worksheet",
      teacherIds: ["t3"], absentTeacherId: null, absentTeacher: "Asha Rao",
    });
    expect(slot.changed).toEqual({ period: 4, teacherId: "t3", subjectId: "s2", roomId: "r3", note: "Bring the worksheet" });
    expect(slot.original).toMatchObject({ period: 1, classroomId: "r1", subjectId: "s1", teacherIds: ["t1"] });
    expect(slot.changeText).toBe("Teacher changed to Chetan Das, Room changed to Lab 1, Subject changed to English, Moved to period 4, Note: Bring the worksheet");

    save(S, s, plan);
    expect(JSON.stringify(s.lessons) + JSON.stringify(s.cards)).toBe(before);
    expect(lessonChangesOn(s, MON)).toEqual([{
      id: "change_2026-09-07_card1", date: MON, cardId: "card1",
      period: 4, roomId: "r3", subjectId: "s2", teacherId: "t3", note: "Bring the worksheet",
    }]);

    const again = S.buildPlan(s, MON);
    const reloaded = again.slots.find((x) => x.cardId === "card1");
    expect(reloaded).toMatchObject({ lessonChange: true, period: 4, subjectId: "s2", classroomId: "r3", teacherIds: ["t3"] });
    expect(reloaded.changed).toEqual(slot.changed);
    expect(again.assignments.find((a) => a.cardId === "card1")).toMatchObject({
      lessonChange: true,
      changeText: slot.changeText,
      uncovered: false,
    });
  });

  it("checks clashes with plain reasons", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    expect(S.changeLesson(s, plan, "card1", { teacherId: "t2" })).toEqual({ ok: false, reason: "Bala Iyer already teaches in period 1." });
    expect(S.changeLesson(s, plan, "card1", { period: 2 })).toEqual({ ok: false, reason: "VI A already has a lesson in period 2." });
    expect(S.changeLesson(s, plan, "card1", { period: 99 })).toEqual({ ok: false, reason: "Choose a teaching period." });
    expect(S.changeLesson(s, plan, "card1", { roomId: "r2" })).toEqual({ ok: false, reason: "Room 102 is already in use in period 1." });
    recordRoomOut(s, { date: MON, roomId: "r1" });
    // The lesson's own room being out does not block a note or subject change.
    expect(S.changeLesson(s, plan, "card1", { note: "Read page 5" }).ok).toBe(true);
    expect(S.changeLesson(s, plan, "card1", { roomId: "r3" }).ok).toBe(true);
    expect(S.changeLesson(s, plan, "card1", { roomId: "r1" })).toEqual({ ok: false, reason: "Room 101 is out of use in period 1." });
    plan.absent = ["t3"];
    plan.absentPeriods = { t3: "all" };
    expect(S.changeLesson(s, plan, "card3", { teacherId: "t3" })).toEqual({ ok: false, reason: "Chetan Das is absent in period 2." });
    expect(S.changeLesson(s, plan, "missing", { note: "x" })).toEqual({ ok: false, reason: "That lesson is not on this day." });
  });

  it("takes a change back and leaves the lesson as the timetable has it", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    S.changeLesson(s, plan, "card1", { note: "Read page 5" });
    expect(plan.slots).toHaveLength(1);
    expect(S.takeBackLessonChange(s, plan, "card1")).toBe(true);
    expect(plan.slots).toEqual([]);
    save(S, s, plan, "Take back the change");
    expect(lessonChangesOn(s, MON)).toEqual([]);
    expect(S.buildPlan(s, MON).slots).toEqual([]);

    // A change on a lesson whose teacher is away keeps the cover slot.
    const s2 = school();
    s2.absences = [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }];
    const plan2 = S.buildPlan(s2, MON);
    const cover = plan2.slots.find((x) => x.cardId === "card1");
    S.changeLesson(s2, plan2, cover.slotKey, { note: "Read page 5" });
    expect(cover).toMatchObject({ absentTeacherId: "t1", lessonChange: true, note: "Read page 5" });
    S.takeBackLessonChange(s2, plan2, cover.slotKey);
    expect(plan2.slots).toHaveLength(1);
    expect(cover).toMatchObject({ absentTeacherId: "t1", note: "" });
    expect(cover.lessonChange).toBeUndefined();
  });
});

describe("add an extra lesson for one date", () => {
  it("adds it, persists it and takes it back, without touching the timetable", () => {
    const S = window.Substitution;
    const s = school();
    const cards = JSON.stringify(s.cards);
    const plan = S.buildPlan(s, MON);
    const added = S.addExtraLesson(s, plan, { classIds: ["c1", "c2"], subjectId: "s2", teacherId: "t3", roomId: "r3", period: 4, note: "Guest talk" });
    expect(added.ok).toBe(true);
    expect(added.slot).toMatchObject({
      extra: true, period: 4, classIds: ["c1", "c2"], subjectId: "s2", teacherIds: ["t3"], classroomId: "r3", note: "Guest talk",
    });
    expect(added.slot.slotKey).toBe("extra::extra_2026-09-07_1");
    save(S, s, plan, "Add an extra lesson");
    expect(JSON.stringify(s.cards)).toBe(cards);
    expect(extraLessonsOn(s, MON)[0]).toMatchObject({
      id: "extra_2026-09-07_1", period: 4, classIds: ["c1", "c2"], subjectId: "s2", teacherIds: ["t3"], classroomId: "r3", note: "Guest talk",
    });
    const again = S.buildPlan(s, MON);
    const slot = again.slots.find((x) => x.extra);
    expect(slot).toMatchObject({ period: 4, classIds: ["c1", "c2"], teacherIds: ["t3"], classroomId: "r3", subjectId: "s2" });
    expect(again.assignments.find((a) => a.extra)).toMatchObject({ extra: true, teacher: "Chetan Das", uncovered: false });
    expect(S.takeBackExtraLesson(plan, slot.slotKey)).toBe(true);
    // plan came from buildPlan, so the extra slot is there; remove it from both views.
    const plan2 = S.buildPlan(s, MON);
    S.takeBackExtraLesson(plan2, "extra::extra_2026-09-07_1");
    save(S, s, plan2, "Take back the extra lesson");
    expect(extraLessonsOn(s, MON)).toEqual([]);
    expect(S.buildPlan(s, MON).slots).toEqual([]);
  });

  it("checks clashes with plain reasons", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    const base = { classIds: ["c1"], subjectId: "s2", teacherId: "t3", period: 4 };
    expect(S.addExtraLesson(s, plan, { ...base, period: 1 })).toEqual({ ok: false, reason: "VI A already has a lesson in period 1." });
    expect(S.addExtraLesson(s, plan, { ...base, period: 2 })).toEqual({ ok: false, reason: "VI A already has a lesson in period 2." });
    expect(S.addExtraLesson(s, plan, { classIds: ["c1"], subjectId: "s2", teacherId: "t2", period: 3 })).toEqual({ ok: false, reason: "Bala Iyer already teaches in period 3." });
    // t2 is free in P4, so this extra lesson is clear; the next one sees its room taken.
    expect(S.addExtraLesson(s, plan, { ...base, teacherId: "t2", roomId: "r2" }).ok).toBe(true);
    expect(S.addExtraLesson(s, plan, { classIds: ["c2"], subjectId: "s2", teacherId: "t1", period: 4, roomId: "r2" }))
      .toEqual({ ok: false, reason: "Room 102 is already in use in period 4." });
    const plan2 = S.buildPlan(s, MON);
    recordRoomOut(s, { date: MON, periods: "4", roomId: "r3" });
    expect(S.addExtraLesson(s, plan2, { ...base, roomId: "r3" })).toEqual({ ok: false, reason: "Lab 1 is out of use in period 4." });
    expect(S.addExtraLesson(s, plan2, { ...base, period: 0 })).toEqual({ ok: false, reason: "Choose a teaching period." });
    expect(S.addExtraLesson(s, plan2, { ...base, classIds: [] })).toEqual({ ok: false, reason: "Choose a class." });
    expect(S.addExtraLesson(s, plan2, { ...base, subjectId: "" })).toEqual({ ok: false, reason: "Choose a subject." });
    expect(S.addExtraLesson(s, plan2, { ...base, teacherId: "" })).toEqual({ ok: false, reason: "Choose a teacher." });
    plan2.absent = ["t3"]; plan2.absentPeriods = { t3: "all" };
    expect(S.addExtraLesson(s, plan2, base)).toEqual({ ok: false, reason: "Chetan Das is absent in period 4." });
    expect(extraLessonProblem(s, plan2, base)).toBe("Chetan Das is absent in period 4.");
  });

  it("checks every class of a joined extra lesson", () => {
    const S = window.Substitution;
    const s = school();
    // Give VI B a lesson in P4, then ask for a joined extra in P4.
    s.cards.push({ id: "card5", lessonId: "l2", day: 0, period: 4 });
    s._idx = window.CreateNew.buildIndex(s);
    const plan = S.buildPlan(s, MON);
    expect(S.addExtraLesson(s, plan, { classIds: ["c1", "c2"], subjectId: "s2", teacherId: "t1", period: 4 }))
      .toEqual({ ok: false, reason: "VI B already has a lesson in period 4." });
    expect(lessonChangeProblem(s, plan, { cardId: "card1", period: 1, classIds: ["c1"] }, { note: "x" })).toBeNull();
  });
});
