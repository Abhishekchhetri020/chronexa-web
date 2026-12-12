import { beforeEach, describe, expect, it } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/io/snapshot.js";
import "../js/xml/parse_timetable_xml.js";
import {
  coverDates, getPublication, publicationContent, publicationIsCurrent, savePublication, saveResponse, shiftConflict,
} from "../js/ui/substitution/lifecycle_model.js";

const monday = "2026-09-07";
const nextMonday = "2026-09-14";

function fixture() {
  const teachers = ["t1", "t2", "t3", "t4"].map((id) => ({ id, name: id }));
  const classes = ["a", "b", "c"].map((id) => ({ id, name: id.toUpperCase() }));
  const subject = { id: "math", name: "Math" };
  const lessons = [
    { id: "move", teacherIds: ["t1"], classIds: ["a"], subjectId: "math" },
    { id: "class", teacherIds: ["t2"], classIds: ["a"], subjectId: "math" },
    { id: "teacher", teacherIds: ["t1"], classIds: ["b"], subjectId: "math" },
    { id: "room", teacherIds: ["t2"], classIds: ["c"], subjectId: "math" },
  ];
  return {
    schoolName: "Test school", teachers, classes, lessons, periodsPerDay: 6,
    holidays: [{ startDate: "2026-09-08" }],
    cards: [
      { id: "move", lessonId: "move", day: 0, period: 1, classroomId: "lab" },
      { id: "class", lessonId: "class", day: 0, period: 2 },
      { id: "teacher", lessonId: "teacher", day: 0, period: 3 },
      { id: "room", lessonId: "room", day: 0, period: 4, classroomId: "lab" },
      { id: "tuesday", lessonId: "move", day: 1, period: 1 },
    ],
    _idx: {
      teacherById: Object.fromEntries(teachers.map((t) => [t.id, t])),
      classById: Object.fromEntries(classes.map((c) => [c.id, c])),
      subjectById: { math: subject },
    },
  };
}

describe("daily substitution lifecycle", () => {
  const S = window.Substitution;
  let school;

  beforeEach(() => {
    school = window.APP.school = fixture();
  });

  it("cancels a scheduled lesson with a reason and leaves the weekly timetable intact", () => {
    const plan = S.buildPlan(school, monday);
    const lesson = S.lessonOptions(school, plan)[0];
    plan.slots.push(lesson);
    S.setCancelled(plan, lesson.slotKey, true, "  School assembly ");
    S.persistPlan(school, plan);
    const reopened = S.buildPlan(school, monday);
    expect(reopened.assignments[0]).toMatchObject({ cancelled: true, cancellationReason: "School assembly" });
    expect(S.buildPlan(school, nextMonday).slots).toEqual([]);
    const copy = publicationContent(school, reopened);
    expect(copy.rows[0].action).toBe("Cancelled — School assembly");
    S.setCancelled(reopened, lesson.slotKey, false);
    S.persistPlan(school, reopened);
    expect(S.buildPlan(school, monday).slots).toEqual([]);
    expect(school.cards[0].period).toBe(1);
  });

  it("blocks class, teacher, room and newly moved lesson clashes, and restores a saved move", () => {
    const plan = S.buildPlan(school, monday);
    const lesson = S.lessonOptions(school, plan)[0];
    plan.slots.push(lesson);
    expect(shiftConflict(school, plan, lesson, 2)).toMatch(/A already has/);
    expect(shiftConflict(school, plan, lesson, 3)).toMatch(/t1 already has/);
    expect(shiftConflict(school, plan, lesson, 4)).toMatch(/classroom is already in use/);
    expect(S.movePeriod(school, plan, lesson, 2)).toBe(false);
    expect(S.movePeriod(school, plan, lesson, 5)).toBe(true);
    S.persistPlan(school, plan);
    const reopened = S.buildPlan(school, monday);
    expect(reopened.slots[0]).toMatchObject({ period: 5, movedFrom: 1, status: "SHIFTED" });
    const second = S.lessonOptions(school, reopened).find((slot) => slot.cardId === "class");
    expect(shiftConflict(school, reopened, second, 5)).toMatch(/A already has/);
    expect(shiftConflict(school, reopened, second, 1)).toBeNull();
    expect(S.movePeriod(school, reopened, reopened.slots[0], 1)).toBe(true);
    S.persistPlan(school, reopened);
    expect(S.buildPlan(school, monday).slots).toEqual([]);
  });

  it("round-trips a shifted open vacancy and still checks the substitute's timetable", () => {
    S.recordAbsence(school, { date: monday, teacherId: "t1" });
    const plan = S.buildPlan(school, monday);
    const slot = plan.slots[0];
    S.setSubstitute(plan, slot.slotKey, "t2");
    expect(shiftConflict(school, plan, slot, 4)).toBeTruthy();
    S.setSubstitute(plan, slot.slotKey, null);
    expect(S.movePeriod(school, plan, slot, 5)).toBe(true);
    S.persistPlan(school, plan);
    expect(S.buildPlan(school, monday).slots.find((s) => s.cardId === "move")).toMatchObject({
      period: 5, movedFrom: 1, status: "PENDING",
    });
  });

  it("generates a two-week range while preserving edited daily assignments and skipping holidays", () => {
    expect(coverDates(school, monday, "2026-09-20")).toEqual([monday, nextMonday, "2026-09-15"]);
    expect(coverDates(school, "2026-02-31", "2026-03-05")).toBeNull();
    expect(S.generateCoverRange(school, { start: monday, end: "2026-09-20", teacherIds: ["t1"], type: "Leave" }))
      .toEqual([monday, nextMonday, "2026-09-15"]);
    expect(school.absences).toHaveLength(3);
    const dayOne = S.buildPlan(school, monday);
    S.setCancelled(dayOne, dayOne.slots[0].slotKey, true, "Exam");
    S.persistPlan(school, dayOne);
    const weekTwo = S.buildPlan(school, nextMonday);
    expect(weekTwo.slots[0].status).not.toBe("CANCELLED");
    S.generateCoverRange(school, { start: monday, end: "2026-09-20", teacherIds: ["t1"] });
    expect(S.buildPlan(school, monday).slots[0].cancellationReason).toBe("Exam");
    expect(school.substitutionCoverRanges).toHaveLength(1);
    expect(school.absences.every((row) => row.type === "Leave")).toBe(true);
  });

  it("keeps an existing move when a later absence needs cover at its new period", () => {
    const plan = S.buildPlan(school, monday);
    const lesson = S.lessonOptions(school, plan)[0];
    plan.slots.push(lesson);
    expect(S.movePeriod(school, plan, lesson, 5)).toBe(true);
    S.persistPlan(school, plan);
    S.generateCoverRange(school, { start: monday, end: nextMonday, teacherIds: ["t1"] });
    const reopened = S.buildPlan(school, monday);
    const moved = reopened.slots.find((slot) => slot.cardId === "move");
    expect(moved).toMatchObject({ absentTeacherId: "t1", period: 5, movedFrom: 1 });
    expect(moved.status).not.toBe("SHIFTED");
    S.removeAbsence(school, { date: monday, teacherId: "t1" });
    expect(S.buildPlan(school, monday).slots[0]).toMatchObject({ status: "SHIFTED", period: 5, movedFrom: 1 });
  });

  it("restores substitution state from JSON that reparses its original XML", () => {
    const raw = '<timetable ascttversion="2026" schoolname="Test school"></timetable>';
    school._meta = { sourceText: raw, sourceFilename: "test.xml" };
    S.generateCoverRange(school, { start: monday, end: nextMonday, teacherIds: ["t1"] });
    const published = S.publishDay(monday, { confirm: true });
    expect(published.confirmedAt).toBeTruthy();
    const restored = window.APP.io.importJson(window.APP.io.exportJson(school));
    expect(restored.substitutionCoverRanges).toEqual(school.substitutionCoverRanges);
    expect(restored.substitutionPublications).toEqual(school.substitutionPublications);
    expect(restored.substitutions).toEqual(school.substitutions);
  });

  it("freezes publication, stores per-teacher responses and invalidates responses when the day changes", () => {
    S.recordAbsence(school, { date: monday, teacherId: "t1" });
    const plan = S.buildPlan(school, monday);
    S.setSubstitute(plan, plan.slots[0].slotKey, "t3");
    S.setSubstitute(plan, plan.slots[1].slotKey, "t4");
    S.persistPlan(school, plan);
    const content = publicationContent(school, S.buildPlan(school, monday));
    const published = savePublication(school, content, "first");
    expect(saveResponse(published, "t3", "confirmed")).toBe(true);
    expect(saveResponse(published, "t4", "declined")).toBe(true);
    expect(saveResponse(published, "missing", "confirmed")).toBe(false);
    expect(savePublication(school, content, "duplicate")).toBe(published);
    const exported = JSON.parse(window.APP.io.exportJson(school));
    expect(getPublication(exported, monday).responses).toEqual({ t3: "confirmed", t4: "declined" });
    S.setCancelled(plan, plan.slots[0].slotKey, true, "Exam");
    S.persistPlan(school, plan);
    const revised = publicationContent(school, S.buildPlan(school, monday));
    expect(publicationIsCurrent(published, revised)).toBe(false);
    expect(S.respondToDay(monday, "t4", "confirmed")).toBe(false);
    expect(published.rows[0].action).toBe("t3");
    expect(savePublication(school, revised, "second").responses).toEqual({});
  });

  it("persists a pending merged pair across persist + reload", () => {
    const pairSchool = {
      schoolName: "Pair", teachers: ["t1", "t2", "t3", "t4"].map((id) => ({ id, name: id })),
      classes: [{ id: "a", name: "A" }, { id: "b", name: "B" }],
      subjects: [{ id: "math", name: "Math" }],
      lessons: [
        { id: "la", teacherIds: ["t1"], classIds: ["a"], subjectId: "math" },
        { id: "lb", teacherIds: ["t1"], classIds: ["b"], subjectId: "math" },
      ],
      periodsPerDay: 6,
      cards: [
        { id: "ca", lessonId: "la", day: 0, period: 2, classroomId: "r1" },
        { id: "cb", lessonId: "lb", day: 0, period: 2, classroomId: "r2" },
      ],
      _idx: {
        teacherById: Object.fromEntries(["t1", "t2", "t3", "t4"].map((id) => [id, { id, name: id }])),
        classById: { a: { id: "a", name: "A" }, b: { id: "b", name: "B" } },
        subjectById: { math: { id: "math", name: "Math" } },
        lessonById: {},
        classroomById: { r1: { id: "r1", name: "R1" }, r2: { id: "r2", name: "R2" } },
      },
    };
    pairSchool._idx.lessonById = Object.fromEntries(pairSchool.lessons.map((l) => [l.id, l]));
    window.APP.school = pairSchool;
    S.recordAbsence(pairSchool, { date: monday, teacherId: "t1" });
    const plan = S.buildPlan(pairSchool, monday);
    const pending = plan.slots.filter((s) => s.status === "PENDING");
    expect(pending).toHaveLength(2);
    expect(S.mergeSlots(plan, pending[0].slotKey, pending[1].slotKey)).toBeTruthy();
    S.persistPlan(pairSchool, plan);
    const reopened = S.buildPlan(pairSchool, monday);
    const a = reopened.slots.find((s) => s.classId === "a");
    expect(a.mergedWithKey).toBeTruthy();
  });

  it("revalidates assignments: a substitute who becomes absent is cleared", () => {
    S.recordAbsence(school, { date: monday, teacherId: "t1" });
    const plan = S.buildPlan(school, monday);
    const slot = plan.slots.find((s) => s.status === "PENDING");
    S.setSubstitute(plan, slot.slotKey, "t3");
    S.persistPlan(school, plan);
    S.recordAbsence(school, { date: monday, teacherId: "t3" });
    const rebuilt = S.buildPlan(school, monday);
    const after = rebuilt.slots.find((s) => s.slotKey === slot.slotKey);
    expect(after.substituteTeacherId).not.toBe("t3");
    expect(after.status).toBe("PENDING");
    // The API also refuses to assign an absent teacher directly.
    expect(S.setSubstitute(rebuilt, slot.slotKey, "t3")).toBeNull();
  });

  it("smart planner keeps partial-day absentees eligible outside their absence", () => {
    S.recordAbsence(school, { date: monday, teacherId: "t2", periods: "4-5" });
    S.recordAbsence(school, { date: monday, teacherId: "t1" });
    const plan = S.buildPlan(school, monday);
    const slot = plan.slots.find((s) => s.absentTeacherId === "t1" && s.period === 1);
    expect(slot).toBeTruthy();
    const candidates = window.SmartPlanner.rankCandidates(school, plan, slot, { forAuto: false });
    expect(candidates.map((c) => c.teacherId)).toContain("t2");
  });

  it("regenerates an absence removed from a previously generated cover range", () => {
    S.generateCoverRange(school, { start: monday, end: "2026-09-11", teacherIds: ["t1"] });
    expect(school.absences.some((a) => a.date === monday && a.teacherId === "t1")).toBe(true);
    S.removeAbsence(school, { date: monday, teacherId: "t1" });
    expect(school.absences.some((a) => a.date === monday && a.teacherId === "t1")).toBe(false);
    S.generateCoverRange(school, { start: monday, end: "2026-09-11", teacherIds: ["t1"] });
    expect(school.absences.some((a) => a.date === monday && a.teacherId === "t1")).toBe(true);
  });

  it("does not load stale acting-CT rows when the class teacher is present", () => {
    school.classes[0].classTeacherId = "t1";
    school.actingCT = [{ date: monday, classId: "a", teacherId: "t2" }];
    const plan = S.buildPlan(school, monday);
    expect(plan.actingCT.a).toBeUndefined();
    S.recordAbsence(school, { date: monday, teacherId: "t1" });
    expect(S.buildPlan(school, monday).actingCT.a).toBe("t2");
  });
});
