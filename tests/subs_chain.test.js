import { describe, it, expect } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import { chainOptions } from "../js/subs/core/chain.js";
import { effectiveDayRows } from "../js/ui/substitution/planner_model.js";

const MON = "2026-09-07";

function chainSchool() {
  const s = {
    schoolName: "Chain Test School",
    teachers: [
      { id: "t1", name: "Asha Rao" },
      { id: "t2", name: "Bala Iyer" },
      { id: "t3", name: "Chetan Das" },
      { id: "t4", name: "Dolly Sen" },
    ],
    classes: [
      { id: "c1", name: "IX A", classTeacherId: "t2" },
      { id: "c2", name: "IX B" },
    ],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }],
    lessons: [
      { id: "lA", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 },
      { id: "lB", teacherIds: ["t2"], classIds: ["c2"], subjectId: "s2", periodsPerWeek: 1 },
      { id: "lB2", teacherIds: ["t2"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 },
      { id: "lD", teacherIds: ["t4"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 },
      { id: "lC", teacherIds: ["t3"], classIds: ["c2"], subjectId: "s2", periodsPerWeek: 1 },
    ],
    cards: [
      { id: "cardA", lessonId: "lA", day: 0, period: 1 },
      { id: "cardB", lessonId: "lB", day: 0, period: 1 },
      { id: "cardB2", lessonId: "lB2", day: 0, period: 3 },
      { id: "cardD", lessonId: "lD", day: 0, period: 4 },
      { id: "cardC", lessonId: "lC", day: 0, period: 2 },
    ],
    absences: [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

const slotOf = (plan, cardId) => plan.slots.find((s) => s.cardId === cardId);

describe("chainOptions", () => {
  it("offers B and C when B knows the class or subject and beats the direct choice", () => {
    const S = window.Substitution;
    const s = chainSchool();
    const plan = S.buildPlan(s, MON);
    const aSlot = slotOf(plan, "cardA");
    const options = chainOptions(s, plan, aSlot);
    expect(options).toHaveLength(1);
    expect(options.length).toBeLessThanOrEqual(5);
    const option = options[0];
    expect(option).toMatchObject({
      teacherId: "t2", teacher: "Bala Iyer",
      otherTeacherId: "t3", otherTeacher: "Chetan Das",
      period: 1,
      directScore: 130,
      bScore: 155,
      cScore: 145,
      score: 300,
    });
    expect(option.lesson).toMatchObject({ cardId: "cardB", classId: "c2", subjectId: "s2" });
    expect(option.why.join(" ")).toMatch(/knows this class/);
    expect(option.why.join(" ")).toMatch(/Chetan Das is free in period 1/);
  });

  it("is not offered when the direct choice is better", () => {
    const S = window.Substitution;
    const s = chainSchool();
    const plan = S.buildPlan(s, MON);
    plan.dutyPool = ["t4"];   // the direct choice gets the on-duty bonus
    expect(chainOptions(s, plan, slotOf(plan, "cardA"))).toEqual([]);
  });

  it("is not offered when B does not know the class or subject, or C is not free", () => {
    const S = window.Substitution;
    const s = chainSchool();
    // B no longer teaches IX A or Maths.
    s.lessons = s.lessons.filter((l) => l.id !== "lB2");
    s._idx = window.CreateNew.buildIndex(s);
    let plan = S.buildPlan(s, MON);
    expect(chainOptions(s, plan, slotOf(plan, "cardA"))).toEqual([]);

    // C is busy at period 1 in another class.
    const s2 = chainSchool();
    s2.classes.push({ id: "c3", name: "IX C" });
    s2.lessons.push({ id: "lC1", teacherIds: ["t3"], classIds: ["c3"], subjectId: "s2", periodsPerWeek: 1 });
    s2.cards.push({ id: "cardC1", lessonId: "lC1", day: 0, period: 1 });
    s2._idx = window.CreateNew.buildIndex(s2);
    plan = S.buildPlan(s2, MON);
    expect(chainOptions(s2, plan, slotOf(plan, "cardA"))).toEqual([]);
  });

  it("ignores a slot that is already filled or cancelled", () => {
    const S = window.Substitution;
    const s = chainSchool();
    const plan = S.buildPlan(s, MON);
    const aSlot = slotOf(plan, "cardA");
    aSlot.status = "CANCELLED";
    expect(chainOptions(s, plan, aSlot)).toEqual([]);
  });
});

describe("applyChain and undoChain", () => {
  it("applies both halves together, saves them, and undoes both", () => {
    const S = window.Substitution;
    const s = chainSchool();
    const plan = S.buildPlan(s, MON);
    const aSlot = slotOf(plan, "cardA");
    const option = chainOptions(s, plan, aSlot)[0];
    const done = S.applyChain(s, plan, aSlot.slotKey, option);
    expect(done.ok).toBe(true);
    expect(aSlot).toMatchObject({ substituteTeacherId: "t2", status: "FILLED", chain: true, chainTo: "cardB::t2" });
    const bSlot = slotOf(plan, "cardB");
    expect(bSlot).toMatchObject({
      absentTeacherId: "t2", substituteTeacherId: "t3", status: "FILLED", chain: true,
      chainFrom: aSlot.slotKey, chainTeacherId: "t1",
    });
    // The day's effective lessons now show B in front of IX A and C in front of IX B.
    const rows = effectiveDayRows(s, plan);
    expect(rows.find((r) => r.card.cardId === "cardA").teacherIds).toEqual(["t2"]);
    expect(rows.find((r) => r.card.cardId === "cardB").teacherIds).toEqual(["t3"]);

    window.APP.school = s;
    S.persistPlan(s, plan, "Chain cover");
    const again = S.buildPlan(s, MON);
    expect(slotOf(again, "cardA")).toMatchObject({ substituteTeacherId: "t2", chain: true, chainTo: "cardB::t2" });
    expect(slotOf(again, "cardB")).toMatchObject({ absentTeacherId: "t2", substituteTeacherId: "t3", chain: true, chainTeacherId: "t1" });

    const undone = S.buildPlan(s, MON);
    expect(S.undoChain(undone, slotOf(undone, "cardA").slotKey)).toBe(true);
    expect(slotOf(undone, "cardA").substituteTeacherId).toBeNull();
    expect(slotOf(undone, "cardB")).toBeUndefined();
    window.APP.school = s;
    S.persistPlan(s, undone, "Undo the chain");
    const after = S.buildPlan(s, MON);
    expect(slotOf(after, "cardA").substituteTeacherId).toBeNull();
    expect(slotOf(after, "cardB")).toBeUndefined();
  });

  it("removing A's absence removes both halves", () => {
    const S = window.Substitution;
    const s = chainSchool();
    window.APP.school = s;
    const plan = S.buildPlan(s, MON);
    const aSlot = slotOf(plan, "cardA");
    S.applyChain(s, plan, aSlot.slotKey, chainOptions(s, plan, aSlot)[0]);
    S.persistPlan(s, plan, "Chain cover");
    expect(s.substitutions.filter((x) => x.chain)).toHaveLength(2);
    S.removeAbsence(s, { date: MON, teacherId: "t1" });
    expect(s.absences).toEqual([]);
    expect(s.substitutions.filter((x) => x.date === MON && x.chain)).toEqual([]);
    expect(S.buildPlan(s, MON).slots).toEqual([]);
  });
});
