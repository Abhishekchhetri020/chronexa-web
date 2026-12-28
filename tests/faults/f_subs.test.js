// @vitest-environment jsdom
// Substitution engine: nobody absent, busy or already covering is chosen;
// the register totals add up; undo works; a part-day absence is treated right.
import { describe, it, expect, beforeEach } from "vitest";
import "../../js/ui/wizard/create_new.js";
import "../../js/ui/substitution/main.js";
import { SmartPlanner } from "../../js/ui/substitution/planner_model.js";
import { rng, makeRandomSchool } from "./random.js";
import { makeWorkspace } from "../../js/subs/core/store.js";
import { absenceRegister, coverRegister, openLessons, dayTotals, registerSheets } from "../../js/subs/core/register.js";

const S = window.Substitution;
const MON = "2026-09-07";
const DAY = "2026-09-07";

/** A clean timetable for one weekday: every class has a lesson in every period. */
function plannedSchool(seed) {
  const r = rng(seed * 577 + 1);
  const periods = 4;
  const subjects = [{ id: "s1", name: "Maths" }, { id: "s2", name: "English" }, { id: "s3", name: "Art" }];
  const nT = 5 + r.int(3), nC = 2 + r.int(2);
  const teachers = Array.from({ length: nT }, (_, i) => ({
    id: "t" + (i + 1), name: "Teacher " + (i + 1), abbr: "T" + (i + 1),
    ...(r.chance(0.25) ? { timeOff: { [`0_${1 + r.int(periods)}`]: "unavailable" } } : {}),
  }));
  const classes = Array.from({ length: nC }, (_, i) => ({ id: "c" + (i + 1), name: "Class " + (i + 1) }));
  const lessons = [], cards = [];
  const slots = [];
  for (let p = 1; p <= periods; p++) for (const c of classes) {
    const busy = new Set(slots.filter((s) => s.p === p).map((s) => s.t));
    const free = r.shuffle(teachers.filter((t) => !busy.has(t.id)));
    if (!free.length) continue;
    const t = free[0];
    slots.push({ p, t: t.id, c: c.id });
    const lid = `l_${c.id}_${p}`;
    lessons.push({ id: lid, subjectId: r.pick(subjects).id, teacherIds: [t.id], classIds: [c.id], periodsPerWeek: 1 });
    cards.push({ id: `card_${c.id}_${p}`, lessonId: lid, day: 0, period: p, classroomId: r.chance(0.5) ? "r1" : undefined });
  }
  const school = {
    schoolName: "Subs " + seed, daysPerWeek: 3, bell: { periods: Array.from({ length: periods }, (_, i) => ({ index: i + 1, label: "P" + (i + 1), startMin: 480 + i * 45, endMin: 520 + i * 45, isTeaching: true })) },
    subjects, teachers, classes, classrooms: [{ id: "r1", name: "Room 1" }], lessons, cards,
    absences: [], substitutions: [], coverRules: { teachers: {}, keep: [] }, holidays: [],
  };
  // cover rules: never, maxDay, maxWeek on a few teachers
  for (const t of teachers) {
    if (r.chance(0.2)) school.coverRules.teachers[t.id] = { ...(school.coverRules.teachers[t.id] || {}), never: true };
    else if (r.chance(0.2)) school.coverRules.teachers[t.id] = { maxDay: 1 + r.int(2) };
  }
  // 1-2 absent teachers, some only part of the day
  const pool = teachers.map((t) => t.id);
  const absent = [];
  for (let k = 0; k < 1 + r.int(2) && pool.length; k++) absent.push(pool.splice(r.int(pool.length), 1)[0]);
  const absentPeriods = {};
  for (const tid of absent) {
    const partial = r.chance(0.5);
    const a = 1 + r.int(periods), b = Math.min(periods, a + r.int(2));
    const periodsText = partial ? (a === b ? `${a}-${a}` : `${a}-${b}`) : "all";
    absentPeriods[tid] = periodsText;
    school.absences.push({ id: "a_" + tid, date: DAY, teacherId: tid, type: "Sick", periods: periodsText, reason: "" });
  }
  school._idx = window.CreateNew.buildIndex(school);
  return { school, absent, absentPeriods };
}

const periodOfRange = (text) => {
  if (!text || text === "all") return null;
  const m = /^(\d+)-(\d+)$/.exec(text);
  return m ? [Number(m[1]), Number(m[2])] : null;
};
const absentAt = (plan, tid, p) => {
  if (!plan.absent.includes(tid)) return false;
  const range = periodOfRange(plan.absentPeriods?.[tid]);
  return !range || (p >= range[0] && p <= range[1]);
};

describe("plans and auto fill", () => {
  it("builds slots only for the periods an absent teacher is away, on 30 seeded schools", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { school, absentPeriods } = plannedSchool(seed);
      const plan = S.buildPlan(school, MON);
      for (const slot of plan.slots) {
        const tid = slot.absentTeacherId;
        expect(tid, "a slot has an absent teacher, seed " + seed).toBeTruthy();
        const range = periodOfRange(absentPeriods[tid]);
        if (range) expect(slot.period >= range[0] && slot.period <= range[1], `part day seed ${seed} ${slot.period} not in ${range}`).toBe(true);
      }
      // every lesson of an absent teacher in their away periods has a slot
      const expected = school.cards.filter((c) => {
        const lesson = school._idx.lessonById[c.lessonId];
        return c.day === 0 && (lesson.teacherIds || []).some((tid) => absentAt(plan, tid, c.period));
      }).length;
      expect(plan.slots.length, "slot count seed " + seed).toBe(expected);
    }
  });

  it("never chooses anyone absent, busy, already covering, off or not to be asked", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const { school } = plannedSchool(seed);
      const plan = S.buildPlan(school, MON);
      const done = SmartPlanner.buildSmartPlan(school, plan).plan;
      const dayCards = school.cards.filter((c) => c.day === 0).map((c) => ({ ...c, lesson: school._idx.lessonById[c.lessonId] }));
      const busy = new Map();
      for (const c of dayCards) for (const tid of c.lesson.teacherIds || []) {
        if (!busy.has(tid + "|" + c.period)) busy.set(tid + "|" + c.period, true);
      }
      const covering = new Map(); // teacher|period -> slotKey (one per merged group)
      const groupOf = new Map();
      const findGroup = (slot) => {
        if (groupOf.has(slot.slotKey)) return groupOf.get(slot.slotKey);
        let root = slot.slotKey;
        if (slot.mergedWithKey) root = slot.mergedWithKey;
        groupOf.set(slot.slotKey, root);
        if (slot.mergedWithKey) groupOf.set(slot.mergedWithKey, root);
        return root;
      };
      for (const slot of done.slots) {
        if (!SmartPlanner.isFilled(slot)) continue;
        const tid = slot.substituteTeacherId;
        const where = `seed ${seed} ${slot.slotKey} -> ${tid}`;
        expect(absentAt(done, tid, slot.period), where + " is absent").toBe(false);
        expect(busy.get(tid + "|" + slot.period), where + " is busy").toBeUndefined();
        const key = tid + "|" + slot.period;
        const group = findGroup(slot);
        if (covering.has(key)) expect(covering.get(key), where + " covers two places").toBe(group);
        else covering.set(key, group);
        const teacher = school.teachers.find((t) => t.id === tid);
        const off = teacher?.timeOff?.[`0_${slot.period}`];
        expect(off, where + " is off").not.toBe("unavailable");
        expect(school.coverRules.teachers[tid]?.never, where + " never asked").not.toBe(true);
      }
      perTeacher: for (const t of school.teachers) {
        const rule = school.coverRules.teachers[t.id];
        if (!rule || rule.maxDay == null) continue;
        const count = done.slots.filter((s) => SmartPlanner.isFilled(s) && s.substituteTeacherId === t.id
          && !(s.status === "SUPERVISED" || s.type === "SUPERVISION")).length;
        // same period is one cover; a merged pair names the same slot group
        const slots = new Set(done.slots.filter((s) => SmartPlanner.isFilled(s) && s.substituteTeacherId === t.id).map((s) => s.period));
        expect(slots.size, `maxDay seed ${seed} ${t.id} (raw count ${count})`).toBeLessThanOrEqual(rule.maxDay);
      }
    }
  });

  it("lets a teacher who is away only part of the day cover outside those periods", () => {
    const school = {
      schoolName: "Part day", daysPerWeek: 3, bell: { periods: [1, 2, 3, 4].map((i) => ({ index: i, isTeaching: true })) },
      subjects: [{ id: "s1", name: "Maths" }],
      teachers: [{ id: "t1", name: "Away" }, { id: "t2", name: "Gone" }],
      classes: [{ id: "c1", name: "C1" }, { id: "c2", name: "C2" }],
      lessons: [
        { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
        { id: "l2", subjectId: "s1", teacherIds: ["t2"], classIds: ["c2"], periodsPerWeek: 1 },
      ],
      cards: [
        { lessonId: "l1", day: 0, period: 2 },
        { lessonId: "l2", day: 0, period: 1 },
      ],
      absences: [
        { id: "a2", date: DAY, teacherId: "t2", type: "Sick", periods: "all" },
        { id: "a1", date: DAY, teacherId: "t1", type: "Sick", periods: "1-2" },
      ],
      substitutions: [], coverRules: { teachers: {}, keep: [] },
    };
    school._idx = window.CreateNew.buildIndex(school);
    const plan = S.buildPlan(school, DAY);
    expect(plan.slots.map((s) => [s.absentTeacherId, s.period]).sort()).toEqual([["t1", 2], ["t2", 1]]);
    const done = SmartPlanner.buildSmartPlan(school, plan).plan;
    // t1 is away P1-2: never chosen for the P1 slot (they are the only other teacher).
    expect(done.slots.find((s) => s.period === 1).substituteTeacherId ?? null).toBeNull();
    // now t1 is away only P1; at P2 t1 is present and free, so may cover t2's P2 lesson
    const s2 = structuredClone(school);
    s2.absences = [
      { id: "a2", date: DAY, teacherId: "t2", type: "Sick", periods: "2-2" },
      { id: "a1", date: DAY, teacherId: "t1", type: "Sick", periods: "1-1" },
    ];
    s2.cards[0].period = 3; // t1's own lesson is P3, so free at P2
    s2.cards[1].period = 2; // t2's lesson at P2 is the one to cover
    s2._idx = window.CreateNew.buildIndex(s2);
    const plan2 = S.buildPlan(s2, DAY);
    const done2 = SmartPlanner.buildSmartPlan(s2, plan2).plan;
    const part = done2.slots.find((s) => s.absentTeacherId === "t2" && s.period === 2);
    expect(part?.substituteTeacherId).toBe("t1");
  });
});


describe("the register and undo", () => {
  const range = { from: "2026-09-07", to: "2026-09-13" };

  function workspaceFor(seed) {
    const { school } = plannedSchool(seed);
    const app0 = window.APP.school, hist0 = window.APP.history?._state;
    window.APP.school = school;
    window.APP.history?.clear?.();
    try {
      const plan = S.buildPlan(school, MON);
      const done = SmartPlanner.buildSmartPlan(school, plan).plan;
      S.persistPlan(school, done, "Fill the day");
      return makeWorkspace(structuredClone({ ...school, _idx: undefined }), { name: "Subs " + seed });
    } finally {
      window.APP.school = app0;
    }
  }

  it("adds up: the days column equals the days, byDate sums to covered, open matches dayTotals, on 20 seeded schools", () => {
    let withAbsences = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const ws = workspaceFor(seed);
      const absences = absenceRegister(ws, range.from, range.to);
      const cover = coverRegister(ws, range.from, range.to);
      const open = openLessons(ws, range.from, range.to);
      const days = dayTotals(ws, range.from, range.to);
      const sheets = registerSheets(ws, range.from, range.to);
      if (absences.length) withAbsences++;
      for (const row of cover) {
        const sum = Object.values(row.byDate).reduce((n, v) => n + v, 0);
        expect(sum, `byDate seed ${seed} ${row.teacherId}`).toBe(row.covered);
        expect(row.supervised, `supervised seed ${seed}`).toBeLessThanOrEqual(row.covered);
        for (const n of [row.covered, row.supervised, row.regular]) {
          expect(Number.isFinite(n) && n >= 0, `number seed ${seed} ${row.teacherId} = ${n}`).toBe(true);
        }
      }
      for (const row of absences) {
        const reasons = Object.values(row.byReason).reduce((n, v) => n + v, 0);
        expect(Math.round(reasons * 1000) / 1000, `byReason seed ${seed} ${row.teacherId}`).toBe(row.days);
        expect(row.days).toBeGreaterThanOrEqual(0);
      }
      // the Days column in the register sheet is the days, added up
      const sheetRows = sheets.Absences.slice(1);
      const sheetDays = Math.round(sheetRows.reduce((n, r) => n + Number(r[7] || 0), 0) * 1000) / 1000;
      const totalDays = Math.round(absences.reduce((n, r) => n + r.days, 0) * 1000) / 1000;
      expect(sheetDays, `Days column seed ${seed}`).toBe(totalDays);
      // open lessons and day totals agree
      for (const d of days) {
        const openHere = open.filter((o) => o.date === d.date).length;
        expect(d.open, `open seed ${seed} ${d.date}`).toBe(openHere);
        if (!d.off) expect(d.lessons, `lessons = covered + cancelled + open seed ${seed} ${d.date}`)
          .toBeGreaterThanOrEqual(d.covered + d.cancelled + d.open);
        for (const n of Object.values(d)) if (typeof n === "number") expect(Number.isFinite(n) && n >= 0, `day total seed ${seed} ${d.date}`).toBe(true);
      }
      // who covered: the sheet's Covered equals the register's covered
      for (const row of cover) {
        const line = sheets["Cover done"].find((r) => r[0] === row.name);
        expect(line, `cover sheet line seed ${seed} ${row.name}`).toBeTruthy();
        if (line) expect(line[1], `covered sheet seed ${seed} ${row.name}`).toBe(row.covered);
      }
      expect(sheets["Lessons with no cover"].length - 1, `open sheet seed ${seed}`).toBe(open.length);
      // done days away shown in the calendar add up to distinct teacher-days away (whole day) or the head count
      const awayTotal = absences.reduce((n, r) => n + r.days, 0);
      const calendarAway = days.reduce((n, d) => n + d.away, 0);
      if (absences.every((r) => r.dates.every((x) => !x.periods || x.periods === "all"))) {
        expect(calendarAway, `away total seed ${seed}`).toBe(Math.round(awayTotal * 1000) / 1000);
      }
    }
    expect(withAbsences).toBeGreaterThan(10);
  });

  it("undo and redo take a filled day back and return it", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { school } = plannedSchool(seed);
      const app0 = window.APP.school;
      window.APP.school = school;
      window.APP.history?.clear?.();
      try {
        const before = S.buildPlan(school, MON);
        const filled = SmartPlanner.buildSmartPlan(school, before).plan;
        if (!filled.slots.some((s) => SmartPlanner.isFilled(s))) continue;
        const filledCount = filled.slots.filter((s) => SmartPlanner.isFilled(s)).length;
        S.persistPlan(school, filled, "Fill the day");
        const after = S.buildPlan(school, MON);
        expect(after.slots.filter((s) => SmartPlanner.isFilled(s)).length, `persisted seed ${seed}`).toBe(filledCount);
        expect(window.APP.undo(), `undo seed ${seed}`).toBe(true);
        const back = S.buildPlan(school, MON);
        expect(back.slots.length, `undone slots seed ${seed}`).toBe(before.slots.length);
        expect(back.slots.every((s) => s.status === "PENDING" && !s.substituteTeacherId), `undone seed ${seed}`).toBe(true);
        expect(window.APP.redo(), `redo seed ${seed}`).toBe(true);
        const again = S.buildPlan(school, MON);
        expect(again.slots.filter((s) => SmartPlanner.isFilled(s)).length, `redo seed ${seed}`).toBe(filledCount);
      } finally {
        window.APP.school = app0;
      }
    }
  });
});
