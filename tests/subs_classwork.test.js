import { describe, it, expect } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace, schoolOn } from "../js/subs/core/store.js";
import { listClassWork, classWorkFor, setClassWork } from "../js/subs/core/classwork.js";
import { publicationContent, messageData } from "../js/ui/substitution/lifecycle_model.js";

const MON = "2026-09-07";

function school() {
  const s = {
    schoolName: "Work Test School",
    teachers: [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bala Iyer" }],
    classes: [{ id: "c1", name: "VI A" }],
    subjects: [{ id: "s1", name: "Maths" }],
    lessons: [{ id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 }],
    cards: [
      { id: "card1", lessonId: "l1", day: 0, period: 1 },
      { id: "card2", lessonId: "l1", day: 0, period: 2 },
    ],
    absences: [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }],
    substitutions: [],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("work for the class", () => {
  it("keeps one text per lesson and date and saves it with the workspace", () => {
    const s = school();
    expect(setClassWork(s, { date: MON, cardId: "card1", text: "  Do exercises 5 to 10  " }))
      .toEqual({ date: MON, cardId: "card1", text: "Do exercises 5 to 10" });
    expect(classWorkFor(s, MON, "card1")).toBe("Do exercises 5 to 10");
    expect(classWorkFor(s, MON, "card2")).toBe("");
    expect(listClassWork(s)).toEqual([{ date: MON, cardId: "card1", text: "Do exercises 5 to 10" }]);
    // The same lesson and date is replaced, another date is separate.
    setClassWork(s, { date: MON, cardId: "card1", text: "Read page 8" });
    setClassWork(s, { date: "2026-09-08", cardId: "card1", text: "Read page 9" });
    expect(listClassWork(s, MON)).toEqual([{ date: MON, cardId: "card1", text: "Read page 8" }]);
    expect(listClassWork(s)).toHaveLength(2);
    // Empty text takes it back.
    expect(setClassWork(s, { date: "2026-09-08", cardId: "card1", text: "   " })).toBeNull();
    expect(listClassWork(s)).toHaveLength(1);
    expect(() => setClassWork(s, { date: "07-09-2026", cardId: "card1", text: "x" })).toThrow(/valid date/);
    expect(() => setClassWork(s, { date: MON, cardId: "", text: "x" })).toThrow(/lesson/);

    const ws = makeWorkspace(s, { name: "Work Test School" });
    expect(ws.cover.classWork).toHaveLength(1);
    expect(schoolOn(ws, MON).classWork).toHaveLength(1);
  });

  it("ignores damaged saved work safely", () => {
    const s = school();
    s.classWork = [null, "broken", { date: "soon", cardId: "card1", text: "x" },
      { date: MON, cardId: "", text: "x" }, { date: MON, cardId: "card2", text: "   " },
      { date: MON, cardId: "card1", text: "Bring the book" }];
    expect(listClassWork(s)).toEqual([{ date: MON, cardId: "card1", text: "Bring the book" }]);
    expect(classWorkFor(s, MON, "card1")).toBe("Bring the book");
    expect(classWorkFor(s, MON, "card2")).toBe("");
  });

  it("is in plan rows, notice data and message data", () => {
    const S = window.Substitution;
    const s = school();
    window.APP.school = s;
    setClassWork(s, { date: MON, cardId: "card1", text: "Do exercises 5 to 10" });
    const plan = S.buildPlan(s, MON);
    const slot = plan.slots.find((x) => x.cardId === "card1");
    expect(slot.classWork).toBe("Do exercises 5 to 10");
    expect(plan.slots.find((x) => x.cardId === "card2").classWork).toBe("");

    S.setSubstitute(plan, slot.slotKey, "t2");
    plan.assignments = S.projectAssignments(s, plan);
    const rows = plan.assignments;
    expect(rows.find((r) => r.cardId === "card1").classWork).toBe("Do exercises 5 to 10");
    expect(rows.find((r) => r.cardId === "card2").classWork).toBe("");

    const notice = publicationContent(s, plan);
    expect(notice.rows.find((r) => r.className === "VI A" && /^P1$/.test(r.period)).classWork).toBe("Do exercises 5 to 10");
    expect(notice.rows.find((r) => r.className === "VI A" && /^P2$/.test(r.period)).classWork).toBe("");

    const messages = messageData(s, plan);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ teacherId: "t2", teacher: "Bala Iyer" });
    expect(messages[0].rows[0]).toMatchObject({
      period: 1, classSection: "VI A", subject: "Maths", originalTeacher: "Asha Rao",
      action: "Bala Iyer", classWork: "Do exercises 5 to 10", own: false,
    });
  });

  it("also works for an extra lesson", () => {
    const S = window.Substitution;
    const s = school();
    const plan = S.buildPlan(s, MON);
    const added = S.addExtraLesson(s, plan, { classIds: ["c1"], subjectId: "s1", teacherId: "t2", period: 4, note: "" });
    expect(added.ok).toBe(true);
    const extraCardId = added.slot.cardId;
    window.APP.school = s;
    S.persistPlan(s, plan, "Add an extra lesson");
    setClassWork(s, { date: MON, cardId: extraCardId, text: "Read chapter 2" });
    const again = S.buildPlan(s, MON);
    const extra = again.slots.find((x) => x.extra);
    expect(extra.classWork).toBe("Read chapter 2");
    expect(S.projectAssignments(s, again).find((r) => r.extra).classWork).toBe("Read chapter 2");
  });
});
