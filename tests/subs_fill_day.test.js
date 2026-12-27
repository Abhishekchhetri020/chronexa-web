import { describe, it, expect } from "vitest";
import {
  STATUS, buildSmartPlan, buildSmartPlanOneByOne, isFilled, pendingGroups,
  rankCandidatesForGroup, needsReschedule, policyFor, extraCoverCost, coverLoad,
} from "../js/ui/substitution/planner_model.js";

const DAY = "2026-09-07";

/* Seeded random numbers: the same seed always builds the same school. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomSchool(seed) {
  const r = rng(seed);
  const int = (n) => Math.floor(r() * n);
  const pick = (list) => list[int(list.length)];
  const nTeachers = 5 + int(6);       // 5..10
  const nClasses = 3 + int(3);        // 3..5
  const nSubjects = 2 + int(2);       // 2..3
  const nPeriods = 4 + int(3);        // 4..6
  const subjects = Array.from({ length: nSubjects }, (_, i) => ({ id: `s${i}`, name: `Subject ${i}` }));
  const classes = Array.from({ length: nClasses }, (_, i) => ({
    id: `c${i}`, name: `Class ${i}`,
    ...(r() < 0.4 ? { classTeacherId: `t${int(nTeachers)}` } : {}),
  }));
  const teachers = Array.from({ length: nTeachers }, (_, i) => ({
    id: `t${i}`, name: `Teacher ${i}`, abbr: `T${i}`,
    subjectIds: r() < 0.8 ? [pick(subjects).id] : [],
    classIds: r() < 0.3 ? [pick(classes).id] : [],
    ...(r() < 0.15 ? { timeOff: { [`0_${1 + int(nPeriods)}`]: "unavailable" } } : {}),
  }));
  const lessons = [];
  const cards = [];
  for (const cls of classes) {
    for (let p = 1; p <= nPeriods; p++) {
      const subject = pick(subjects);
      const candidates = teachers.filter((t) => t.subjectIds.includes(subject.id));
      const teacher = candidates.length ? pick(candidates) : pick(teachers);
      const lessonId = `l_${cls.id}_${p}`;
      lessons.push({ id: lessonId, subjectId: subject.id, teacherIds: [teacher.id], classIds: [cls.id], periodsPerWeek: 1 });
      cards.push({ id: `card_${cls.id}_${p}`, lessonId, day: 0, period: p, ...(r() < 0.5 ? { classroomId: `r${int(4)}` } : {}) });
    }
  }
  const coverRules = { teachers: {}, keep: [] };
  for (const t of teachers) {
    const rule = {};
    if (r() < 0.15) rule.never = true;
    if (r() < 0.25) rule.maxDay = 1 + int(3);
    if (r() < 0.25) rule.maxWeek = 2 + int(5);
    if (Object.keys(rule).length) coverRules.teachers[t.id] = rule;
  }
  if (r() < 0.25) coverRules.keep = [{ classId: pick(classes).id, why: "exam" }];
  if (r() < 0.2) {
    const w = {};
    for (const key of ["sameSubjectBonus", "sameClassBonus", "dutyPoolBonus", "todayAssignmentPenalty", "minimumScore"]) {
      if (r() < 0.4) w[key] = int(120);
    }
    if (Object.keys(w).length) coverRules._weights = w;
  }
  const substitutions = [];
  for (let i = 0; i < int(4); i++) {
    substitutions.push({ date: DAY, period: 1 + int(nPeriods), substituteTeacherId: `t${int(nTeachers)}`, status: STATUS.FILLED });
  }
  const absents = [];
  const pool = teachers.map((t) => t.id);
  const count = 1 + int(3);
  while (absents.length < count && pool.length) {
    const at = int(pool.length);
    absents.push(pool.splice(at, 1)[0]);
  }
  const plan = {
    date: DAY, day: 0, absent: absents, absentTypes: {}, absentPeriods: {}, absentReasons: {},
    dutyPool: r() < 0.5 ? [`t${int(nTeachers)}`] : [], slots: [], actingCT: {},
  };
  for (const card of cards) {
    const lesson = lessons.find((l) => l.id === card.lessonId);
    const teacherId = lesson.teacherIds[0];
    if (!absents.includes(teacherId)) continue;
    const cls = classes.find((c) => c.id === lesson.classIds[0]);
    plan.slots.push({
      slotKey: `${card.id}::${teacherId}`, cardId: card.id, period: card.period, day: 0,
      classId: cls.id, classIds: [cls.id], classSection: cls.name,
      subjectId: lesson.subjectId, subject: subjects.find((s) => s.id === lesson.subjectId)?.name || "",
      absentTeacherId: teacherId, absentTeacher: teachers.find((t) => t.id === teacherId)?.name || teacherId,
      teacherIds: lesson.teacherIds.slice(), classroomId: card.classroomId || undefined,
      lessonId: lesson.id, status: STATUS.PENDING, type: "SUB",
      substituteTeacherId: null, substituteTeacher: "", mergedWithKey: null, movedFrom: null, note: "",
    });
  }
  // Sometimes join two slots of the same period into a merged pair.
  const byPeriod = new Map();
  for (const slot of plan.slots) {
    if (!byPeriod.has(slot.period)) byPeriod.set(slot.period, []);
    byPeriod.get(slot.period).push(slot);
  }
  for (const list of byPeriod.values()) {
    if (list.length >= 2 && r() < 0.2) {
      const [a, b] = list;
      a.mergedWithKey = b.slotKey;
      b.mergedWithKey = a.slotKey;
    }
  }
  const school = {
    schoolName: `Random ${seed}`,
    subjects, teachers, classes, classrooms: Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, name: `Room ${i}` })),
    lessons, cards, substitutions, coverRules: { teachers: coverRules.teachers, keep: coverRules.keep },
    ...(coverRules._weights ? { substitutionWeights: coverRules._weights } : {}),
  };
  school._idx = {
    lessonById: Object.fromEntries(lessons.map((l) => [l.id, l])),
    subjectById: Object.fromEntries(subjects.map((s) => [s.id, s])),
    teacherById: Object.fromEntries(teachers.map((t) => [t.id, t])),
    classById: Object.fromEntries(classes.map((c) => [c.id, c])),
  };
  return { school, plan };
}

/** The groups of the untouched plan, with each group's base candidate points. */
function baseGroups(school, plan) {
  const groups = [];
  const periods = [...new Set(plan.slots.map((s) => Number(s.period)))];
  for (const period of periods) {
    for (const members of pendingGroups(plan, period)) {
      if (members.some((s) => needsReschedule(school, s) || s.mustReschedule)) continue;
      groups.push({ members, candidates: rankCandidatesForGroup(school, plan, members) });
    }
  }
  return groups;
}

function evaluate(base, resultPlan, load, P = policyFor({})) {
  const had = load.day;
  const taken = {};
  const result = new Map(resultPlan.slots.map((s) => [s.slotKey, s]));
  let filled = 0;
  let score = 0;
  for (const group of base) {
    const covered = group.members.filter((m) => isFilled(result.get(m.slotKey)));
    filled += covered.length;
    if (!covered.length) continue;
    const chosen = group.candidates.find((c) => c.teacherId === result.get(covered[0].slotKey).substituteTeacherId);
    if (!chosen) continue;
    // Asking the same teacher again costs more each time.
    const id = chosen.teacherId;
    // A period already counted for them today is not one more cover.
    if (load.dayPeriods[id]?.has(Number(group.members[0].period))) { score += chosen.score; continue; }
    score += chosen.score - extraCoverCost(P, had[id] || 0, taken[id] || 0);
    taken[id] = (taken[id] || 0) + 1;
  }
  return { filled, score };
}

describe("fill the day as one assignment", () => {
  it("each further cover in a day costs a teacher more than the one before", () => {
    const P = policyFor({});
    for (const had of [0, 1, 3]) {
      const step = n => extraCoverCost(P, had, n + 1) - extraCoverCost(P, had, n);
      expect(extraCoverCost(P, had, 0)).toBe(0);
      for (let n = 0; n < 6; n++) expect(step(n + 1)).toBeGreaterThanOrEqual(step(n));
    }
  });

  it("never covers fewer or scores lower than the one-by-one fill on 300 seeded random schools", () => {
    let checked = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const { school, plan } = randomSchool(seed);
      if (!plan.slots.length) continue;
      const base = baseGroups(school, plan);
      const oldWay = buildSmartPlanOneByOne(school, plan);
      const newWay = buildSmartPlan(school, plan);
      const had = coverLoad(school, plan);
      const oldDone = evaluate(base, oldWay.plan, had);
      const newDone = evaluate(base, newWay.plan, had);
      // First more lessons covered; at the same coverage, never a lower score.
      expect(newDone.filled, `seed ${seed} covered`).toBeGreaterThanOrEqual(oldDone.filled);
      if (newDone.filled === oldDone.filled) {
        expect(newDone.score, `seed ${seed} score`).toBeGreaterThanOrEqual(oldDone.score);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(250);
  });

  it("leaves no lesson open while somebody free may be asked, however often they covered lately", () => {
    for (let seed = 1; seed <= 120; seed++) {
      const { school, plan } = randomSchool(seed);
      delete school.substitutionWeights;
      const done = buildSmartPlan(school, plan).plan;
      for (const slot of done.slots) {
        if (slot.status !== STATUS.PENDING || slot.mergedWithKey) continue;
        const free = rankCandidatesForGroup(school, done, [slot]);
        expect(free.map((c) => c.teacherId), `seed ${seed} period ${slot.period}`).toEqual([]);
      }
    }
  });

  it("gives the same result for the same input", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const { school, plan } = randomSchool(seed * 17);
      const a = buildSmartPlan(school, plan);
      const b = buildSmartPlan(school, plan);
      const pick = (res) => res.plan.slots.map((s) => [s.slotKey, s.status, s.substituteTeacherId, s.smartScore]);
      expect(pick(a)).toEqual(pick(b));
      expect(a.gaps.length).toBe(b.gaps.length);
    }
  });

  it("stays inside hard rules and limits and keeps names chosen by hand", () => {
    const { school, plan } = randomSchool(42);
    school.substitutions = [];
    // One slot is chosen by hand with a teacher the auto fill may not pick.
    const manual = plan.slots.find((s) => s.status === STATUS.PENDING);
    if (manual) {
      manual.status = STATUS.FILLED;
      manual.substituteTeacherId = school.teachers.at(-1).id;
      manual.substituteTeacher = school.teachers.at(-1).name;
      manual.smartScore = 7;
    }
    const res = buildSmartPlan(school, plan);
    if (manual) {
      const kept = res.plan.slots.find((s) => s.slotKey === manual.slotKey);
      expect(kept.substituteTeacherId).toBe(manual.substituteTeacherId);
      expect(kept.smartScore).toBe(7);
    }
    for (const slot of res.plan.slots) {
      if (!isFilled(slot)) continue;
      if (plan.absent.includes(slot.substituteTeacherId)) throw new Error("an absent teacher was chosen");
      const rule = school.coverRules.teachers[slot.substituteTeacherId];
      expect(rule?.never).toBeFalsy();
    }
    // No teacher goes over their day or week limit through the new choices.
    for (const teacher of school.teachers) {
      const rule = school.coverRules.teachers[teacher.id];
      if (!rule) continue;
      const periods = new Set(res.plan.slots
        .filter((s) => isFilled(s) && s.substituteTeacherId === teacher.id && !(manual && s.slotKey === manual.slotKey))
        .map((s) => s.period));
      if (rule.maxDay != null) expect(periods.size, `${teacher.id} maxDay`).toBeLessThanOrEqual(rule.maxDay);
      if (rule.maxWeek != null) expect(periods.size, `${teacher.id} maxWeek`).toBeLessThanOrEqual(rule.maxWeek);
    }
  });

  it("fills 30 absent teachers in a 100 teacher school in under 150 ms", () => {
    const teachers = Array.from({ length: 100 }, (_, i) => ({ id: `t${i}`, name: `Teacher ${i}`, abbr: `T${i}` }));
    const classes = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}`, name: `Class ${i}` }));
    const subjects = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: `Subject ${i}` }));
    const lessons = [];
    const cards = [];
    for (const cls of classes) {
      for (let p = 1; p <= 8; p++) {
        const n = Number(cls.id.slice(1)) * 8 + p;
        const teacher = teachers[n % 30 === 0 ? n % 30 : (n * 7) % 100];   // spread over all 100
        const lessonId = `l_${cls.id}_${p}`;
        lessons.push({ id: lessonId, subjectId: subjects[n % 5].id, teacherIds: [teacher.id], classIds: [cls.id], periodsPerWeek: 1 });
        cards.push({ id: `card_${cls.id}_${p}`, lessonId, day: 0, period: p });
      }
    }
    const absent = teachers.slice(0, 30).map((t) => t.id);
    const slots = [];
    for (const card of cards) {
      const lesson = lessons.find((l) => l.id === card.lessonId);
      if (!absent.includes(lesson.teacherIds[0])) continue;
      const cls = classes.find((c) => c.id === lesson.classIds[0]);
      slots.push({
        slotKey: `${card.id}::${lesson.teacherIds[0]}`, cardId: card.id, period: card.period, day: 0,
        classId: cls.id, classIds: [cls.id], classSection: cls.name, subjectId: lesson.subjectId, subject: "",
        absentTeacherId: lesson.teacherIds[0], absentTeacher: lesson.teacherIds[0],
        teacherIds: lesson.teacherIds.slice(), lessonId: lesson.id,
        status: STATUS.PENDING, type: "SUB", substituteTeacherId: null, substituteTeacher: "",
        mergedWithKey: null, movedFrom: null, note: "",
      });
    }
    expect(slots.length).toBeGreaterThan(50);
    const school = {
      schoolName: "Big School", teachers, classes, subjects, lessons, cards,
      substitutions: [], coverRules: { teachers: {}, keep: [] },
      _idx: {
        lessonById: Object.fromEntries(lessons.map((l) => [l.id, l])),
        subjectById: Object.fromEntries(subjects.map((s) => [s.id, s])),
        teacherById: Object.fromEntries(teachers.map((t) => [t.id, t])),
        classById: Object.fromEntries(classes.map((c) => [c.id, c])),
      },
    };
    const plan = { date: DAY, day: 0, absent, absentTypes: {}, absentPeriods: {}, absentReasons: {}, dutyPool: [], slots, actingCT: {} };
    const start = performance.now();
    const res = buildSmartPlan(school, plan);
    const elapsed = performance.now() - start;
    expect(res.plan.slots.filter(isFilled).length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(150);
  });
});
