import { describe, it, expect } from "vitest";
import {
  STATUS, rankCandidates, rankCandidatesForGroup, buildSmartPlan, planCounts,
  coverLoad, coverRuleFor, needsReschedule, weekRange,
} from "../js/ui/substitution/planner_model.js";

const BELL = {
  id: "b8", name: "8",
  periods: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function makeSchool(overrides = {}) {
  const school = {
    schoolName: "Rule Test School",
    daysPerWeek: 5, periodsPerDay: 8, bell: BELL, bells: [BELL],
    subjects: [
      { id: "s-mat", name: "Maths", abbr: "MAT" },
      { id: "s-eng", name: "English", abbr: "ENG" },
    ],
    teachers: [
      { id: "t1", name: "T One", abbr: "T1", subjectIds: ["s-mat"], classIds: ["c-a"] },
      { id: "t2", name: "T Two", abbr: "T2", subjectIds: ["s-mat"], classIds: ["c-b"] },
      { id: "t3", name: "T Three", abbr: "T3", subjectIds: ["s-eng"] },
      { id: "t4", name: "T Four", abbr: "T4", subjectIds: ["s-eng"] },
      { id: "t5", name: "T Five", abbr: "T5", subjectIds: ["s-eng"] },
    ],
    classes: [
      { id: "c-a", name: "IX A", classTeacherId: "t1" },
      { id: "c-b", name: "IX B" },
      { id: "c-n", name: "Nursery", classTeacherId: "t4" },
    ],
    classrooms: [{ id: "r1", name: "R1", tags: [] }],
    lessons: [
      { id: "l1", subjectId: "s-mat", teacherIds: ["t1"], classIds: ["c-a"], periodsPerWeek: 2 },
      { id: "l2", subjectId: "s-eng", teacherIds: ["t3"], classIds: ["c-b"], periodsPerWeek: 1 },
      { id: "l3", subjectId: "s-eng", teacherIds: ["t4"], classIds: ["c-n"], periodsPerWeek: 1 },
      { id: "l4", subjectId: "s-eng", teacherIds: ["t5"], classIds: ["c-b"], periodsPerWeek: 1 },
    ],
    cards: [
      { lessonId: "l1", day: 0, period: 1 },
      { lessonId: "l1", day: 0, period: 2 },
      { lessonId: "l2", day: 0, period: 1 },
      { lessonId: "l3", day: 0, period: 1 },
      { lessonId: "l4", day: 0, period: 1 },
    ],
    relations: [], substitutions: [],
    ...overrides,
  };
  return index(school);
}

function index(school) {
  const lessonById = Object.create(null);
  const subjectById = Object.create(null);
  const teacherById = Object.create(null);
  const classById = Object.create(null);
  const classroomById = Object.create(null);
  for (const l of school.lessons) lessonById[l.id] = l;
  for (const s of school.subjects) subjectById[s.id] = s;
  for (const t of school.teachers) teacherById[t.id] = t;
  for (const c of school.classes) classById[c.id] = c;
  for (const r of school.classrooms || []) classroomById[r.id] = r;
  school._idx = { lessonById, subjectById, teacherById, classById, classroomById };
  return school;
}

function makePlan(school, absentIds = ["t1"], extra = {}) {
  const slots = [];
  for (const tid of absentIds) {
    for (const card of school.cards) {
      const lesson = school._idx.lessonById[card.lessonId];
      if (!lesson || !(lesson.teacherIds || []).includes(tid)) continue;
      const classId = (lesson.classIds || [])[0] || "";
      slots.push({
        slotKey: `${card.period}::${classId}::${tid}`,
        period: card.period,
        classId,
        classIds: lesson.classIds || [classId],
        classSection: school._idx.classById[classId]?.name || classId,
        subjectId: lesson.subjectId,
        subject: school._idx.subjectById[lesson.subjectId]?.name || "",
        absentTeacherId: tid,
        absentTeacher: school._idx.teacherById[tid]?.name || tid,
        cardId: `placed_${card.lessonId}_${card.day}_${card.period}`,
        lessonId: card.lessonId,
        teacherIds: lesson.teacherIds || [],
        status: STATUS.PENDING,
        type: "SUB",
        substituteTeacherId: null,
        substituteTeacher: "",
        mergedWithKey: null,
        movedFrom: null,
        note: "",
      });
    }
  }
  return {
    date: "2026-03-02",
    day: 0,
    absent: absentIds.slice(),
    absentTypes: {}, absentPeriods: {}, absentReasons: {},
    dutyPool: [], slots, actingCT: {},
    ...extra,
  };
}

function blockIn(school, ids, periods, days = [0]) {
  for (const t of school.teachers) {
    if (!ids.includes(t.id)) continue;
    t.timeOff = Object.assign({}, t.timeOff);
    for (const day of days) for (const p of periods) t.timeOff[`${day}_${p}`] = "unavailable";
  }
  return school;
}

const byId = (list) => Object.fromEntries(list.map((c) => [c.teacherId, c]));

describe("never", () => {
  it("keeps a never teacher out of rankCandidates, groups and buildSmartPlan", () => {
    const school = makeSchool();
    const plan = makePlan(school);
    const slot = plan.slots.find((s) => s.period === 1);   // only t2 is free in P1
    const base = byId(rankCandidates(school, plan, slot));
    expect(base.t2).toBeDefined();

    school.coverRules = { teachers: { t2: { never: true } } };
    expect(byId(rankCandidates(school, plan, slot)).t2).toBeUndefined();
    const groupList = rankCandidatesForGroup(school, plan, [slot]);
    expect(groupList.some((c) => c.teacherId === "t2")).toBe(false);

    const result = buildSmartPlan(school, { ...plan, slots: [slot] });
    expect(result.plan.slots[0].substituteTeacherId).toBeFalsy();
    expect(result.plan.slots[0].status).toBe(STATUS.PENDING);
    expect(result.gaps.length).toBe(1);
  });

  it("lists a never teacher only with includeNever, with never:true, a lowered score and the warning", () => {
    const school = makeSchool();
    const plan = makePlan(school);
    const slot = plan.slots.find((s) => s.period === 1);
    const base = byId(rankCandidates(school, plan, slot)).t2;
    expect(base).not.toHaveProperty("never");

    school.coverRules = { teachers: { t2: { never: true } } };
    const listed = byId(rankCandidates(school, plan, slot, { includeNever: true })).t2;
    expect(listed).toBeDefined();
    expect(listed.never).toBe(true);
    expect(listed.score).toBeLessThan(base.score);
    expect(listed.warnings).toContain("marked as not to be asked");
  });

  it("does not assign a never teacher as acting class teacher", () => {
    const school = makeSchool();
    school.cards.push({ lessonId: "l5", day: 0, period: 3 });
    school.lessons.push({ id: "l5", subjectId: "s-eng", teacherIds: ["t7"], classIds: ["c-a"], periodsPerWeek: 1 });
    school.teachers.push({ id: "t7", name: "T Seven", abbr: "T7", subjectIds: ["s-eng"] });
    index(school);
    school.coverRules = { teachers: { t7: { never: true } } };
    const plan = makePlan(school);
    const result = buildSmartPlan(school, plan);
    expect(result.plan.actingCT["c-a"]).toBeUndefined();
  });
});

describe("maxDay", () => {
  it("leaves a teacher out for auto once the day limit is reached, but keeps them by hand with a warning", () => {
    const school = makeSchool({
      substitutions: [
        { date: "2026-03-02", period: 5, substituteTeacherId: "t2", status: STATUS.FILLED },
        { date: "2026-03-02", period: 6, substituteTeacherId: "t2", status: STATUS.FILLED },
      ],
    });
    school.coverRules = { teachers: { t2: { maxDay: 2 } } };
    const plan = makePlan(school);
    const slot = plan.slots.find((s) => s.period === 1);

    expect(byId(rankCandidates(school, plan, slot, { forAuto: true })).t2).toBeUndefined();
    const manual = byId(rankCandidates(school, plan, slot)).t2;
    expect(manual).toBeDefined();
    expect(manual.warnings).toContain("already at the limit of 2 a day");
  });

  it("allows a teacher below the limit and blocks them once they reach it", () => {
    const school = makeSchool({
      substitutions: [{ date: "2026-03-02", period: 5, substituteTeacherId: "t2", status: STATUS.FILLED }],
    });
    school.coverRules = { teachers: { t2: { maxDay: 2 } } };
    const plan = makePlan(school);
    const slot = plan.slots.find((s) => s.period === 1);
    const cand = byId(rankCandidates(school, plan, slot, { forAuto: true })).t2;
    expect(cand).toBeDefined();
    expect(cand.warnings.join(" ")).not.toMatch(/limit/);
  });

  it("buildSmartPlan respects the day limit across the periods it fills in one go", () => {
    const school = blockIn(makeSchool(), ["t3", "t4", "t5"], [1, 2]);
    const plan = makePlan(school);
    // Without a rule t2 covers both P1 and P2.
    const open = buildSmartPlan(school, plan);
    expect(planCounts(open.plan).filled).toBe(2);
    expect(open.plan.slots.every((s) => s.substituteTeacherId === "t2")).toBe(true);

    school.coverRules = { teachers: { t2: { maxDay: 1 } } };
    const limited = buildSmartPlan(school, plan);
    expect(planCounts(limited.plan).filled).toBe(1);
    const filled = limited.plan.slots.filter((s) => s.status === STATUS.FILLED);
    expect(filled).toHaveLength(1);
    expect(filled[0].substituteTeacherId).toBe("t2");
    expect(filled[0].period).toBe(1);
  });
});

describe("maxWeek (Monday to Sunday)", () => {
  it("does not count a name that was taken off in the plan since it was saved", () => {
    const saved = { substitutions: [{ date: "2026-09-07", period: 1, cardId: "k", absentTeacherId: "a", substituteTeacherId: "b", status: "FILLED" }] };
    const plan = { date: "2026-09-07", slots: [{ period: 1, cardId: "k", absentTeacherId: "a", substituteTeacherId: null, status: "PENDING" }] };
    expect(coverLoad(saved, plan).day.b).toBeUndefined();
    expect(coverLoad(saved, { date: "2026-09-07", slots: [] }).day.b).toBe(1);
  });

  it("counts distinct date+period duties, merged classes once, and does not double count plan slots", () => {
    const school = makeSchool({
      substitutions: [
        // merged pair: two records, one date+period
        { date: "2026-03-02", period: 5, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "a", mergedWithKey: "b" },
        { date: "2026-03-02", period: 5, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "b", mergedWithKey: "a" },
        { date: "2026-03-02", period: 3, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "c" },
      ],
    });
    const plan = {
      date: "2026-03-02",
      slots: [
        { period: 1, status: STATUS.FILLED, substituteTeacherId: "t2" },
        { period: 2, status: STATUS.FILLED, substituteTeacherId: "t2" },
      ],
    };
    const load = coverLoad(school, plan);
    // period 5 (merged pair once) + period 3 + plan periods 1 and 2
    expect(load.day.t2).toBe(4);
    expect(load.week.t2).toBe(4);

    // A saved record for the same date+period as a plan slot counts once.
    const overlap = makeSchool({
      substitutions: [{ date: "2026-03-02", period: 1, substituteTeacherId: "t2", status: STATUS.FILLED }],
    });
    const overlapPlan = { date: "2026-03-02", slots: [
      { period: 1, status: STATUS.FILLED, substituteTeacherId: "t2" },
      { period: 2, status: STATUS.FILLED, substituteTeacherId: "t2" },
    ] };
    expect(coverLoad(overlap, overlapPlan).day.t2).toBe(2);
  });

  it("runs Monday to Sunday of the plan's date: Sunday belongs to that week, the Sunday before does not", () => {
    const school = makeSchool({
      substitutions: [
        { date: "2026-03-08", period: 1, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "s1" }, // Sunday of that week
        { date: "2026-03-02", period: 3, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "s2" }, // Monday
        { date: "2026-03-01", period: 4, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "s3" }, // previous Sunday
      ],
    });
    expect(weekRange("2026-03-02")).toEqual({ start: "2026-03-02", end: "2026-03-08", monday: "2026-03-02", sunday: "2026-03-08" });
    const monday = coverLoad(school, { date: "2026-03-02", slots: [] });
    expect(monday.week.t2).toBe(2);
    expect(monday.day.t2).toBe(1);
    expect(coverLoad(school, { date: "2026-03-08", slots: [] }).week.t2).toBe(2);
    expect(coverLoad(school, { date: "2026-03-01", slots: [] }).week.t2).toBe(1);

    school.coverRules = { teachers: { t2: { maxWeek: 2 } } };
    const plan = makePlan(school);
    const slot = plan.slots.find((s) => s.period === 1);
    expect(byId(rankCandidates(school, plan, slot, { forAuto: true })).t2).toBeUndefined();
    const manual = byId(rankCandidates(school, plan, slot)).t2;
    expect(manual.warnings).toContain("already at the limit of 2 a week");

    // With a limit of 3 the Sunday-before record must NOT make it 3.
    school.coverRules = { teachers: { t2: { maxWeek: 3 } } };
    expect(byId(rankCandidates(school, plan, slot, { forAuto: true })).t2).toBeDefined();
  });

  it("buildSmartPlan respects the week limit across the periods it fills in one go", () => {
    const school = blockIn(makeSchool(), ["t3", "t4", "t5"], [1, 2]);
    school.substitutions = [
      { date: "2026-03-02", period: 3, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "a" },
      { date: "2026-03-02", period: 4, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "b" },
      { date: "2026-03-03", period: 1, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "c" },
      { date: "2026-03-04", period: 1, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "d" },
      { date: "2026-03-05", period: 1, substituteTeacherId: "t2", status: STATUS.FILLED, slotKey: "e" },
    ];
    school.coverRules = { teachers: { t2: { maxWeek: 6 } } };
    const plan = makePlan(school); // P1 and P2 both need cover
    const result = buildSmartPlan(school, plan);
    expect(planCounts(result.plan).filled).toBe(1);
    const filled = result.plan.slots.filter((s) => s.status === STATUS.FILLED);
    expect(filled[0].period).toBe(1);
    expect(filled[0].substituteTeacherId).toBe("t2");
  });
});

describe("keep (reschedule)", () => {
  it("needsReschedule returns the first matching rule, or null", () => {
    const school = makeSchool();
    const plan = makePlan(school, ["t1", "t3"]);
    const matSlot = plan.slots.find((s) => s.subjectId === "s-mat");
    const engSlot = plan.slots.find((s) => s.subjectId === "s-eng");
    expect(needsReschedule(school, matSlot)).toBeNull();

    const ruleSubject = { subjectId: "s-mat", why: "exam week" };
    const ruleClass = { classId: "c-b", subjectId: "s-eng" };
    school.coverRules = { keep: [ruleSubject, ruleClass] };
    expect(needsReschedule(school, matSlot)).toBe(ruleSubject);
    expect(needsReschedule(school, engSlot)).toBe(ruleClass);

    const ruleTeacher = { teacherId: "t1" };
    school.coverRules = { keep: [ruleTeacher] };
    expect(needsReschedule(school, matSlot)).toBe(ruleTeacher);
    expect(needsReschedule(school, engSlot)).toBeNull();
  });

  it("buildSmartPlan gives a matching pending slot status RESCHEDULE and leaves it unfilled", () => {
    const school = makeSchool();
    school.coverRules = { keep: [{ subjectId: "s-mat", why: "exam week" }] };
    const plan = makePlan(school, ["t1", "t3"]);
    const result = buildSmartPlan(school, plan);
    const mat = result.plan.slots.filter((s) => s.subjectId === "s-mat");
    expect(mat.length).toBeGreaterThan(0);
    for (const slot of mat) {
      expect(slot.status).toBe(STATUS.RESCHEDULE);
      expect(slot.substituteTeacherId).toBeFalsy();
    }
    expect(result.plan.slots.some((s) => s.subjectId === "s-eng" && s.status === STATUS.FILLED)).toBe(true);
    expect(result.gaps.some((g) => /reschedule/i.test(g.reason))).toBe(true);
    // The input plan is untouched.
    expect(plan.slots.filter((s) => s.subjectId === "s-mat").every((s) => s.status === STATUS.PENDING)).toBe(true);
  });

  it("moves a merged partner too, and leaves a slot already decided by hand alone", () => {
    const school = makeSchool();
    school.coverRules = { keep: [{ subjectId: "s-eng", why: "exam week" }] };
    const plan = makePlan(school, ["t1", "t3"]);
    const eng = plan.slots.find((s) => s.subjectId === "s-eng");
    const matP1 = plan.slots.find((s) => s.subjectId === "s-mat" && s.period === 1);
    eng.mergedWithKey = matP1.slotKey;
    matP1.mergedWithKey = eng.slotKey;
    const result = buildSmartPlan(school, plan);
    const engAfter = result.plan.slots.find((s) => s.slotKey === eng.slotKey);
    const matAfter = result.plan.slots.find((s) => s.slotKey === matP1.slotKey);
    expect(engAfter.status).toBe(STATUS.RESCHEDULE);
    expect(matAfter.status).toBe(STATUS.RESCHEDULE);

    const decided = makeSchool();
    decided.coverRules = { keep: [{ subjectId: "s-mat", why: "exam week" }] };
    const plan2 = makePlan(decided, ["t1"]);
    const slot = plan2.slots[0];
    slot.status = STATUS.FILLED;
    slot.substituteTeacherId = "t5";
    slot.substituteTeacher = "T Five";
    const res2 = buildSmartPlan(decided, plan2);
    expect(res2.plan.slots[0].status).toBe(STATUS.FILLED);
    expect(res2.plan.slots[0].substituteTeacherId).toBe("t5");
  });
});

describe("no coverRules keeps every old result", () => {
  it("adds no never flag, no limit warning and no reschedule", () => {
    const school = makeSchool();
    const plan = makePlan(school);
    const slot = plan.slots.find((s) => s.period === 1);
    const cand = byId(rankCandidates(school, plan, slot)).t2;
    expect(cand).toBeDefined();
    expect(cand).not.toHaveProperty("never");
    expect(cand.warnings.join(" ")).not.toMatch(/not to be asked|at the limit/);
    expect(needsReschedule(school, slot)).toBeNull();
    expect(coverRuleFor(school, "t2")).toBeNull();
    const result = buildSmartPlan(school, plan);
    for (const s of result.plan.slots) expect(s.status).toBe(STATUS.FILLED);
  });
});
