import { describe, it, expect } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import {
  cannotAskAt, standingDutyAt, listCannotAsk, recordCannotAsk, removeCannotAsk,
  listStandingDuty, recordStandingDuty, removeStandingDuty,
} from "../js/subs/core/staff_rules.js";
import { rankCandidates, rankCandidatesForGroup, buildSmartPlan, STATUS } from "../js/ui/substitution/planner_model.js";

const MON = "2026-09-07";

function school() {
  const s = {
    schoolName: "Times Test School",
    periodsPerDay: 8,
    teachers: [
      { id: "t1", name: "Asha Rao", subjectIds: ["s1"] },
      { id: "t2", name: "Bala Iyer", subjectIds: ["s1"] },
      { id: "t3", name: "Chetan Das", subjectIds: ["s2"] },
      { id: "t4", name: "Dolly Sen", subjectIds: ["s2"] },
    ],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }],
    lessons: [
      { id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 },
      { id: "l2", teacherIds: ["t2"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 },
    ],
    cards: [
      { id: "card1", lessonId: "l1", day: 0, period: 1 },
      { id: "card2", lessonId: "l1", day: 0, period: 2 },
      { id: "card3", lessonId: "l2", day: 0, period: 3 },
    ],
    absences: [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }],
    coverRules: { teachers: {}, keep: [] },
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

const byId = (list) => Object.fromEntries(list.map((c) => [c.teacherId, c]));

describe("cannot be asked at a weekday and period", () => {
  it("lists the time by hand with the reason and never picks it automatically", () => {
    const s = school();
    recordCannotAsk(s, { teacherId: "t2", day: 0, period: 1 });
    const plan = window.Substitution.buildPlan(s, MON);
    const p1 = plan.slots.find((x) => x.period === 1);
    const p2 = plan.slots.find((x) => x.period === 2);

    const manual = byId(rankCandidates(s, plan, p1)).t2;
    expect(manual).toBeDefined();
    expect(manual.cannotAsk).toBe(true);
    expect(manual.warnings).toContain("cannot be asked at this time");
    expect(manual.isOnDuty).toBe(false);

    expect(byId(rankCandidates(s, plan, p1, { forAuto: true })).t2).toBeUndefined();
    expect(rankCandidatesForGroup(s, plan, [p1]).some((c) => c.teacherId === "t2")).toBe(false);
    // The next period is a different time, so t2 can be asked there.
    expect(byId(rankCandidates(s, plan, p2, { forAuto: true })).t2).toBeDefined();
    expect(byId(rankCandidates(s, plan, p2)).t2).not.toHaveProperty("cannotAsk");

    const filled = buildSmartPlan(s, plan);
    const first = filled.plan.slots.find((x) => x.period === 1);
    expect(first.substituteTeacherId).not.toBe("t2");
    expect(filled.plan.slots.find((x) => x.period === 2)).toMatchObject({ status: STATUS.FILLED, substituteTeacherId: "t2" });
  });

  it("does not apply on another weekday", () => {
    const s = school();
    recordCannotAsk(s, { teacherId: "t2", day: 0, period: 1 });
    const plan = window.Substitution.buildPlan(s, MON);
    plan.day = 1;
    const p1 = plan.slots.find((x) => x.period === 1);
    expect(byId(rankCandidates(s, plan, p1, { forAuto: true })).t2).toBeDefined();
  });
});

describe("standing duty times", () => {
  it("gives the duty bonus only at that weekday and period and picks that teacher first", () => {
    const s = school();
    recordStandingDuty(s, { day: 0, period: 2, teacherIds: ["t4"] });
    const plan = window.Substitution.buildPlan(s, MON);
    const p1 = plan.slots.find((x) => x.period === 1);
    const p2 = plan.slots.find((x) => x.period === 2);

    const p2t4 = byId(rankCandidates(s, plan, p2, { forAuto: true })).t4;
    expect(p2t4).toBeDefined();
    expect(p2t4.isOnDuty).toBe(true);
    expect(p2t4.why).toContain("on duty");
    expect(p2t4.score).toBeGreaterThan(byId(rankCandidates(s, plan, p2, { forAuto: true })).t2.score);
    expect(byId(rankCandidates(s, plan, p1, { forAuto: true })).t4.isOnDuty).toBe(false);

    const filled = buildSmartPlan(s, plan);
    expect(filled.plan.slots.find((x) => x.period === 2).substituteTeacherId).toBe("t4");
    // P1 has no standing duty: the Maths teacher wins there.
    expect(filled.plan.slots.find((x) => x.period === 1).substituteTeacherId).toBe("t2");
  });
});

describe("the saved staff rules", () => {
  it("records, lists and removes ask times without touching other rules", () => {
    const s = school();
    s.coverRules = { teachers: { t3: { never: true } }, keep: [{ classId: "c1", why: "exam" }] };
    recordCannotAsk(s, { teacherId: "t2", day: 0, period: 1 });
    recordCannotAsk(s, { teacherId: "t2", day: 0, period: 1 });
    recordCannotAsk(s, { teacherId: "t2", day: 0, period: 2 });
    expect(listCannotAsk(s)).toEqual([
      { teacherId: "t2", day: 0, period: 1 }, { teacherId: "t2", day: 0, period: 2 },
    ]);
    expect(cannotAskAt(s, "t2", 0, 1)).toBe(true);
    expect(cannotAskAt(s, "t2", 0, 3)).toBe(false);
    expect(s.coverRules.keep).toEqual([{ classId: "c1", why: "exam" }]);
    expect(s.coverRules.teachers.t3).toEqual({ never: true });
    expect(removeCannotAsk(s, { teacherId: "t2", day: 0, period: 1 })).toBe(1);
    expect(cannotAskAt(s, "t2", 0, 1)).toBe(false);
    expect(removeCannotAsk(s, { teacherId: "t2", day: 0, period: 1 })).toBe(0);
    expect(() => recordCannotAsk(s, { teacherId: "", day: 0, period: 1 })).toThrow(/teacher/);
    expect(() => recordCannotAsk(s, { teacherId: "t2", day: 8, period: 1 })).toThrow(/weekday/);
    expect(() => recordCannotAsk(s, { teacherId: "t2", day: 0, period: 0 })).toThrow(/period/);
  });

  it("records standing duty by weekday and period", () => {
    const s = school();
    recordStandingDuty(s, { day: 0, period: 2, teacherIds: ["t4", "t3", "t4"] });
    expect(standingDutyAt(s, 0, 2)).toEqual(["t4", "t3"]);
    expect(standingDutyAt(s, 0, 1)).toEqual([]);
    recordStandingDuty(s, { day: 0, period: 2, teacherIds: ["t4"] });
    expect(listStandingDuty(s)).toEqual([{ day: 0, period: 2, teacherIds: ["t4"] }]);
    expect(removeStandingDuty(s, { day: 0, period: 2 })).toBe(1);
    expect(listStandingDuty(s)).toEqual([]);
    // Empty teacherIds clears the time.
    recordStandingDuty(s, { day: 0, period: 2, teacherIds: ["t4"] });
    expect(recordStandingDuty(s, { day: 0, period: 2, teacherIds: [] })).toBeNull();
    expect(standingDutyAt(s, 0, 2)).toEqual([]);
    expect(() => recordStandingDuty(s, { day: 7, period: 1, teacherIds: ["t4"] })).toThrow(/weekday/);
  });

  it("ignores damaged saved times safely", () => {
    const s = school();
    s.coverRules = {
      teachers: { t2: { cannotAsk: [null, { day: 9, period: 1 }, { day: "x", period: 2 }, { day: 0, period: 3 }] } },
      duty: [{ day: 0, period: 1, teacherIds: ["t4", 7] }, { day: 0, period: 9, teacherIds: ["t3"] }, null, "bad"],
    };
    expect(listCannotAsk(s)).toEqual([{ teacherId: "t2", day: 0, period: 3 }]);
    expect(cannotAskAt(s, "t2", 0, 3)).toBe(true);
    expect(cannotAskAt(s, "t2", 0, 1)).toBe(false);
    expect(listStandingDuty(s)).toEqual([{ day: 0, period: 1, teacherIds: ["t4"] }]);
    expect(standingDutyAt(s, 0, 1)).toEqual(["t4"]);
    expect(standingDutyAt(s, 0, 9)).toEqual([]);
    s.coverRules = { duty: "broken" };
    expect(standingDutyAt(s, 0, 1)).toEqual([]);
  });
});
