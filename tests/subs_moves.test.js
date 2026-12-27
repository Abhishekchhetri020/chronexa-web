import { describe, it, expect } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import { moveIdeas } from "../js/subs/core/moves.js";
import { recordRoomOut } from "../js/subs/core/rooms.js";

const MON = "2026-09-07";

function school(extra = {}) {
  const s = {
    schoolName: "Move Test School",
    teachers: [
      { id: "t1", name: "Asha Rao" },
      { id: "t2", name: "Bala Iyer" },
      { id: "t3", name: "Chetan Das" },
    ],
    classes: [{ id: "c1", name: "IX A" }, { id: "c2", name: "IX B" }],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }],
    classrooms: [{ id: "r1", name: "Room 101" }, { id: "r2", name: "Room 102" }],
    lessons: [
      { id: "lA", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 },
      { id: "lE", teacherIds: ["t2"], classIds: ["c1"], subjectId: "s2", periodsPerWeek: 1 },
    ],
    cards: [
      { id: "cardA", lessonId: "lA", day: 0, period: 1, classroomId: "r1" },
      { id: "cardE", lessonId: "lE", day: 0, period: 3, classroomId: "r2" },
    ],
    absences: [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }],
    ...extra,
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

const gapOf = (plan) => plan.slots.find((s) => s.cardId === "cardA");

describe("moveIdeas", () => {
  it("brings a later lesson of the same class forward when its teacher and room are free", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    const ideas = moveIdeas(s, plan, gapOf(plan));
    expect(ideas.map((x) => x.kind)).toEqual(["bring", "start"]);
    expect(ideas[0]).toMatchObject({
      kind: "bring", cardId: "cardE", period: 1, fromPeriod: 3, teacherIds: ["t2"],
      teacher: "Bala Iyer", classroomId: "r2", room: "Room 102", subject: "English",
    });
    expect(ideas[0].why).toEqual(["Bala Iyer is free in period 1", "Room 102 is free in period 1"]);
  });

  it("prefers the nearest later lesson and skips when the teacher is busy", () => {
    const S = window.Substitution;
    const s = school();
    // Another English lesson for IX A at P4, same teacher (still free at P1), and
    // one at P2 with a busy teacher.
    s.lessons.push({ id: "lF", teacherIds: ["t3"], classIds: ["c1"], subjectId: "s2", periodsPerWeek: 1 });
    s.lessons.push({ id: "lG", teacherIds: ["t3"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 });
    s.cards.push({ id: "cardF", lessonId: "lF", day: 0, period: 4 });
    s.cards.push({ id: "cardG", lessonId: "lG", day: 0, period: 1 });
    s._idx = window.CreateNew.buildIndex(s);
    const plan = S.buildPlan(s, MON);
    const ideas = moveIdeas(s, plan, gapOf(plan));
    expect(ideas.filter((x) => x.kind === "bring").map((x) => x.cardId)).toEqual(["cardE"]);
  });

  it("skips a teacher busy in the gap, a room out of use, and a busy joined class", () => {
    const S = window.Substitution;
    // Teacher busy in the gap: t2 teaches another class at P1.
    const s = school();
    s.classes.push({ id: "c3", name: "IX C" });
    s.lessons.push({ id: "lT2", teacherIds: ["t2"], classIds: ["c3"], subjectId: "s1", periodsPerWeek: 1 });
    s.cards.push({ id: "cardT2", lessonId: "lT2", day: 0, period: 1, classroomId: "r1" });
    s._idx = window.CreateNew.buildIndex(s);
    let plan = S.buildPlan(s, MON);
    expect(moveIdeas(s, plan, gapOf(plan)).filter((x) => x.kind === "bring")).toEqual([]);

    // Joined class busy at the gap: lE is for c1 and c2, and c2 has a lesson at P1.
    const s2 = school();
    s2.lessons[1].classIds = ["c1", "c2"];
    s2.classes.push({ id: "c3", name: "IX C" });
    s2.lessons.push({ id: "lC2", teacherIds: ["t3"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 });
    s2.cards.push({ id: "cardC2", lessonId: "lC2", day: 0, period: 1 });
    s2._idx = window.CreateNew.buildIndex(s2);
    plan = S.buildPlan(s2, MON);
    expect(moveIdeas(s2, plan, gapOf(plan)).filter((x) => x.kind === "bring")).toEqual([]);

    // Room out of use in the gap.
    const s3 = school();
    recordRoomOut(s3, { date: MON, periods: "1", roomId: "r2" });
    plan = S.buildPlan(s3, MON);
    expect(moveIdeas(s3, plan, gapOf(plan)).filter((x) => x.kind === "bring")).toEqual([]);

    // Room busy in the gap.
    const s4 = school();
    s4.classes.push({ id: "c3", name: "IX C" });
    s4.lessons.push({ id: "lR", teacherIds: ["t3"], classIds: ["c3"], subjectId: "s1", periodsPerWeek: 1 });
    s4.cards.push({ id: "cardR", lessonId: "lR", day: 0, period: 1, classroomId: "r2" });
    s4._idx = window.CreateNew.buildIndex(s4);
    plan = S.buildPlan(s4, MON);
    expect(moveIdeas(s4, plan, gapOf(plan)).filter((x) => x.kind === "bring")).toEqual([]);
  });

  it("lets the class finish early or start late at the edge of the day", () => {
    const S = window.Substitution;
    // Gap at the end of the class's day: add an earlier lesson only.
    const s = school();
    s.cards = [
      { id: "cardA", lessonId: "lA", day: 0, period: 2, classroomId: "r1" },
      { id: "cardEarly", lessonId: "lE", day: 0, period: 1, classroomId: "r2" },
    ];
    s._idx = window.CreateNew.buildIndex(s);
    let plan = S.buildPlan(s, MON);
    let ideas = moveIdeas(s, plan, gapOf(plan));
    expect(ideas).toEqual([{
      kind: "end", period: 2, classIds: ["c1"], classSection: "IX A",
      why: ["IX A has no lessons after period 2"],
    }]);

    // Gap at the start of the class's day: only a later lesson, at P4.
    const s2 = school();
    s2.cards = [
      { id: "cardA", lessonId: "lA", day: 0, period: 2, classroomId: "r1" },
      { id: "cardLater", lessonId: "lE", day: 0, period: 4, classroomId: "r2" },
    ];
    s2._idx = window.CreateNew.buildIndex(s2);
    plan = S.buildPlan(s2, MON);
    ideas = moveIdeas(s2, plan, gapOf(plan));
    expect(ideas.map((x) => x.kind)).toEqual(["bring", "start"]);
    expect(ideas[1]).toMatchObject({ kind: "start", period: 2, why: ["IX A has no lessons before period 2"] });
  });

  it("gives nothing for a filled or cancelled slot", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    const gap = gapOf(plan);
    S.setSubstitute(plan, gap.slotKey, "t2");
    expect(moveIdeas(s, plan, gap)).toEqual([]);
    S.setSubstitute(plan, gap.slotKey, null);
    S.setCancelled(plan, gap.slotKey, true);
    expect(moveIdeas(s, plan, gap)).toEqual([]);
  });
});

describe("applyMove", () => {
  it("brings a lesson forward with the SHIFTED way and cancels the gap lesson", () => {
    const S = window.Substitution;
    const s = school();
    const cards = JSON.stringify(s.cards);
    const plan = S.buildPlan(s, MON);
    const gap = gapOf(plan);
    const idea = moveIdeas(s, plan, gap).find((x) => x.kind === "bring");
    const done = S.applyMove(s, plan, gap.slotKey, idea);
    expect(done.ok).toBe(true);
    expect(gap).toMatchObject({ status: "CANCELLED", cancellationReason: "Lesson moved from period 3" });
    const moved = plan.slots.find((x) => x.cardId === "cardE");
    expect(moved).toMatchObject({ period: 1, movedFrom: 3, status: "SHIFTED", substituteTeacherId: null });

    window.APP.school = s;
    S.persistPlan(s, plan, "Move a lesson forward");
    expect(JSON.stringify(s.cards)).toBe(cards);
    const again = S.buildPlan(s, MON);
    expect(again.slots.find((x) => x.cardId === "cardA")).toMatchObject({ status: "CANCELLED", period: 1 });
    expect(again.slots.find((x) => x.cardId === "cardE")).toMatchObject({ period: 1, movedFrom: 3, status: "SHIFTED" });
  });

  it("cancels the gap lesson when the class finishes early or starts late", () => {
    const S = window.Substitution;
    const s = school();
    s.cards = [
      { id: "cardA", lessonId: "lA", day: 0, period: 2 },
      { id: "cardEarly", lessonId: "lE", day: 0, period: 1 },
    ];
    s._idx = window.CreateNew.buildIndex(s);
    const plan = S.buildPlan(s, MON);
    const gap = gapOf(plan);
    const idea = moveIdeas(s, plan, gap).find((x) => x.kind === "end");
    const done = S.applyMove(s, plan, gap.slotKey, idea);
    expect(done.ok).toBe(true);
    expect(gap).toMatchObject({ status: "CANCELLED", cancellationReason: "The class finishes early" });
    window.APP.school = s;
    S.persistPlan(s, plan, "Finish early");
    expect(S.buildPlan(s, MON).slots.find((x) => x.cardId === "cardA")).toMatchObject({
      status: "CANCELLED", cancellationReason: "The class finishes early",
    });

    const s2 = school();
    s2.cards = [
      { id: "cardA", lessonId: "lA", day: 0, period: 2 },
      { id: "cardLater", lessonId: "lE", day: 0, period: 4 },
    ];
    s2._idx = window.CreateNew.buildIndex(s2);
    const plan2 = S.buildPlan(s2, MON);
    const gap2 = plan2.slots.find((x) => x.cardId === "cardA");
    const idea2 = moveIdeas(s2, plan2, gap2).find((x) => x.kind === "start");
    expect(S.applyMove(s2, plan2, gap2.slotKey, idea2).ok).toBe(true);
    expect(gap2).toMatchObject({ status: "CANCELLED", cancellationReason: "The class starts late" });
  });

  it("refuses a move that no longer fits", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    const gap = gapOf(plan);
    const idea = moveIdeas(s, plan, gap).find((x) => x.kind === "bring");
    S.setSubstitute(plan, gap.slotKey, "t3");
    expect(S.applyMove(s, plan, gap.slotKey, idea).ok).toBe(false);
  });
});
