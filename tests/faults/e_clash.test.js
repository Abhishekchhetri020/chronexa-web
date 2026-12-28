// @vitest-environment jsdom
// The clash check agrees with a very simple checker written here:
// same teacher, class, group or room twice at one time, with weeks and terms.
import { describe, it, expect } from "vitest";
import { checkPlacement } from "../../js/solver/constraints.js";
import { cardPeriods } from "../../js/solver/card_patterns.js";
import { rng, makeRandomSchool } from "./random.js";

const bitsLen = (list, key) => Math.max(1, ...(list || []).map((d) => Math.max(0, ...String(d?.bits ?? d?.[key] ?? "").split(",").map((g) => g.trim().length))));
const allOnes = (n) => Array.from({ length: n }, () => "1").join("");

/** The periods a card covers, the weeks and terms it runs in. */
function occupancy(school) {
  const lessons = new Map((school.lessons || []).map((l) => [l.id, l]));
  const weekCount = bitsLen(school.weeksDefs?.length ? school.weeksDefs : school.weeks, "weeks");
  const termCount = bitsLen(school.termsDefs?.length ? school.termsDefs : school.terms, "terms");
  const defBits = (lesson, kind, defs, key, count) => {
    const id = kind === "week" ? lesson.weeksDefId : lesson.termsDefId;
    const def = (defs || []).find((d) => d && d.id === id);
    if (def) {
      const raw = String(def.bits ?? def[key] ?? "");
      if (raw) return raw;
    }
    return allOnes(count);
  };
  const bitsFor = (lesson, card, kind) => {
    const count = kind === "week" ? weekCount : termCount;
    const own = kind === "week" ? card.weeks : card.terms;
    const valid = own && count > 1 && String(own).length === count && String(own).includes("1");
    if (valid) return String(own);
    const defs = kind === "week" ? (school.weeksDefs?.length ? school.weeksDefs : school.weeks) : (school.termsDefs?.length ? school.termsDefs : school.terms);
    return defBits(lesson, kind, defs, kind === "week" ? "weeks" : "terms", count);
  };
  const slices = (lesson, card) => {
    const w = bitsFor(lesson, card, "week"), t = bitsFor(lesson, card, "term");
    const out = new Set();
    for (let i = 0; i < weekCount; i++) if (w[i] === "1") for (let j = 0; j < termCount; j++) if (t[j] === "1") out.add(i * termCount + j);
    return out;
  };
  return cardPeriods(school.cards, (c) => lessons.get(c.lessonId))
    .filter(({ card }) => card.day != null && card.period != null)
    .map(({ card, lesson }) => ({
      card, lesson, slices: slices(lesson, card),
      room: card.classroomId || lesson.preferredRoomId || lesson.requiredRoomIds?.[0] || null,
    }));
}

/** The rules, in the plainest words: who or what is used twice at one time. */
function simpleClashes(school) {
  const out = new Set(); // "cardIndex:kind:name"
  const groups = school.groups || [];
  const resourcesForClass = (lesson, classId) => {
    const own = groups.filter((g) => (g.classId ?? g.classid) === classId && (lesson.groupIds || []).includes(g.id));
    if (!own.length || own.some((g) => g.entireClass || g.entireclass)) return { whole: true };
    const divisions = new Set(own.map((g) => g.divisionTag ?? 0));
    if (divisions.size > 1) return { whole: true };
    return { whole: false, division: [...divisions][0], ids: own.map((g) => g.id) };
  };
  const classClash = (a, b, classId) => {
    const x = resourcesForClass(a, classId), y = resourcesForClass(b, classId);
    if (x.whole || y.whole) return true;
    if (x.division !== y.division) return true;
    return x.ids.some((id) => y.ids.includes(id));
  };
  const entries = occupancy(school);
  for (let i = 0; i < entries.length; i++) for (let j = i + 1; j < entries.length; j++) {
    const a = entries[i], b = entries[j];
    if (a.card.day !== b.card.day || a.card.period !== b.card.period) continue;
    if (![...a.slices].some((s) => b.slices.has(s))) continue;
    const both = (fn) => (fn(a.lesson) || []).some((id) => (fn(b.lesson) || []).includes(id));
    if (both((l) => l.teacherIds)) { out.add(i + ":teacher"); out.add(j + ":teacher"); }
    for (const cid of a.lesson.classIds || []) {
      if (!(b.lesson.classIds || []).includes(cid)) continue;
      if (classClash(a.lesson, b.lesson, cid)) { out.add(i + ":class"); out.add(j + ":class"); }
    }
    if (both((l) => l.groupIds)) { out.add(i + ":group"); out.add(j + ":group"); }
    if (a.room && a.room === b.room) { out.add(i + ":room"); out.add(j + ":room"); }
  }
  return { out, entries };
}

const CLASH_WORDING = /already teaches|already has .* in this period|is full — |over capacity/;

describe("clash check against a simple checker", () => {
  it("agrees on teacher, class, group and room clashes, with weeks and terms, on 30 seeded schools", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = rng(seed * 811 + 9);
      const s = makeRandomSchool(seed, { days: 2 + r.int(3), periods: 2 + r.int(4), teachers: 1 + r.int(3), classes: 1 + r.int(3), subjects: 1 + r.int(3), rooms: 1 + r.int(2), lessons: 2 + r.int(4) });
      s.weeksDefs = [{ id: "wdA", name: "Week A", short: "A", bits: "10" }, { id: "wdB", name: "Week B", short: "B", bits: "01" }];
      s.termsDefs = [{ id: "td1", name: "Term 1", short: "T1", bits: "10" }, { id: "td2", name: "Term 2", short: "T2", bits: "01" }];
      s.lessons.forEach((l) => { l.weeksDefId = r.pick(["wdA", "wdB"]); l.termsDefId = r.pick(["td1", "td2"]); });
      // some groups in the same and in different divisions
      for (const c of s.classes) {
        s.groups.push({ id: "g_" + c.id + "_1", classId: c.id, name: "Boys", divisionTag: 1, entireClass: false });
        s.groups.push({ id: "g_" + c.id + "_2", classId: c.id, name: "Girls", divisionTag: 1, entireClass: false, studentCount: 5 });
        s.groups.push({ id: "g_" + c.id + "_3", classId: c.id, name: "House", divisionTag: 2, entireClass: false });
      }
      // put cards in the same slots to cause clashes, sometimes in another week
      const slots = [];
      for (let d = 0; d < s.daysPerWeek; d++) for (const p of s.bell.periods) if (p.isTeaching !== false) slots.push([d, p.index]);
      s.cards = [];
      s.lessons.forEach((l, i) => {
        const l2 = l;
        if (i % 3 === 0) l.groupIds = ["g_" + l.classIds[0] + "_1"];
        if (i % 3 === 1) l.groupIds = ["g_" + l.classIds[0] + "_2"];
        const [d, p] = slots[(i * 2) % slots.length];
        l2.periodsPerWeek = 1;
        l2.periodsPerCard = 1; delete l2.cardPatterns; delete l2.isLabDouble;
        const card = { lessonId: l.id, day: d, period: p };
        if (r.chance(0.5)) card.weeks = r.pick(["10", "01"]);
        if (r.chance(0.3)) card.terms = r.pick(["10", "01"]);
        s.cards.push(card);
      });
      // every card of the school is placed once; add the preferred room where set
      s._idx = null;

      const { out, entries } = simpleClashes(s);
      for (let i = 0; i < entries.length; i++) {
        const { card, lesson, room } = entries[i];
        const checked = checkPlacement(s, lesson.id, card.day, card.period, room, card);
        const said = (checked.hard || []).filter((m) => CLASH_WORDING.test(m));
        const wantTeacher = out.has(i + ":teacher");
        const wantClass = out.has(i + ":class") || out.has(i + ":group");
        const wantRoom = out.has(i + ":room");
        const gotTeacher = said.filter((m) => /already teaches/.test(m)).length > 0;
        const gotClass = said.filter((m) => /already has .* in this period/.test(m) || /already teaches/.test(m) === false && /Class /.test(m)).length > 0;
        const gotRoom = said.filter((m) => /is full — |over capacity/.test(m)).length > 0;
        // teacher clashes may be reported on either side
        if (wantTeacher) expect(gotTeacher, `teacher seed ${seed} card ${i}`).toBe(true);
        if (!wantTeacher) expect(said.some((m) => /already teaches/.test(m)), `teacher (none) seed ${seed} card ${i}: ${said}`).toBe(false);
        if (wantClass && !wantTeacher) expect(gotClass, `class seed ${seed} card ${i}: ${said}`).toBe(true);
        if (!wantClass && !wantTeacher) expect(said.some((m) => /already has|already teaches/.test(m)), `class (none) seed ${seed} card ${i}: ${said}`).toBe(false);
        if (wantRoom) expect(gotRoom, `room seed ${seed} card ${i}: ${said}`).toBe(true);
        if (!wantRoom) expect(said.some((m) => /is full|over capacity/.test(m)), `room (none) seed ${seed} card ${i}: ${said}`).toBe(false);
      }
    }
  });

  it("knows a clash in Week A is not one in Week B, or in another term", () => {
    const base = {
      daysPerWeek: 2, bell: { periods: [{ index: 1, label: "P1", startMin: 480, endMin: 520, isTeaching: true }] },
      teachers: [{ id: "t1", name: "A" }], classes: [{ id: "c1", name: "C1" }, { id: "c2", name: "C2" }],
      subjects: [{ id: "s1", name: "S" }], classrooms: [{ id: "r1", name: "R" }],
      weeksDefs: [{ id: "wA", name: "Week A", bits: "10" }, { id: "wB", name: "Week B", bits: "01" }],
      termsDefs: [{ id: "t1", name: "Term 1", bits: "10" }, { id: "t2", name: "Term 2", bits: "01" }],
      lessons: [
        { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, weeksDefId: "wA", termsDefId: "t1" },
        { id: "l2", subjectId: "s1", teacherIds: ["t1"], classIds: ["c2"], periodsPerWeek: 1, weeksDefId: "wB", termsDefId: "t1" },
      ],
      groups: [],
    };
    const cards = [{ lessonId: "l1", day: 0, period: 1 }, { lessonId: "l2", day: 0, period: 1 }];
    const s = { ...base, cards };
    expect(checkPlacement(s, "l2", 0, 1, null, cards[1]).hard.join(" ")).not.toMatch(/already teaches/);
    s.lessons[1].weeksDefId = "wA";
    expect(checkPlacement(s, "l2", 0, 1, null, cards[1]).hard.join(" ")).toMatch(/already teaches/);
    s.lessons[1].weeksDefId = "wB";
    s.lessons[1].termsDefId = "t2";
    expect(checkPlacement(s, "l2", 0, 1, null, cards[1]).hard.join(" ")).not.toMatch(/already teaches/);
    s.lessons[1].termsDefId = "t1";
    // a card's own weeks are narrower than its lesson's
    s.lessons[1].weeksDefId = "wA";
    cards[1].weeks = "01";
    expect(checkPlacement(s, "l2", 0, 1, null, cards[1]).hard.join(" ")).not.toMatch(/already teaches/);
    cards[1].weeks = "10";
    expect(checkPlacement(s, "l2", 0, 1, null, cards[1]).hard.join(" ")).toMatch(/already teaches/);
  });

  it("lets two groups of one class share a period, but not the whole class", () => {
    const s = {
      daysPerWeek: 2, bell: { periods: [{ index: 1, label: "P1", startMin: 480, endMin: 520, isTeaching: true }] },
      teachers: [{ id: "t1", name: "A" }, { id: "t2", name: "B" }], classes: [{ id: "c1", name: "C1" }],
      subjects: [{ id: "s1", name: "S" }], classrooms: [],
      groups: [
        { id: "boys", classId: "c1", name: "Boys", divisionTag: 1 },
        { id: "girls", classId: "c1", name: "Girls", divisionTag: 1 },
        { id: "house", classId: "c1", name: "House", divisionTag: 2 },
      ],
      lessons: [
        { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], groupIds: ["boys"], periodsPerWeek: 1 },
        { id: "l2", subjectId: "s1", teacherIds: ["t2"], classIds: ["c1"], groupIds: ["girls"], periodsPerWeek: 1 },
      ],
      cards: [{ lessonId: "l1", day: 0, period: 1 }, { lessonId: "l2", day: 0, period: 1 }],
    };
    expect(checkPlacement(s, "l2", 0, 1, null, s.cards[1]).hard.join(" ")).not.toMatch(/already has/);
    s.lessons[1].groupIds = ["house"]; // another division: same children, so a clash
    expect(checkPlacement(s, "l2", 0, 1, null, s.cards[1]).hard.join(" ")).toMatch(/already has/);
    s.lessons[1].groupIds = ["boys"]; // same group
    expect(checkPlacement(s, "l2", 0, 1, null, s.cards[1]).hard.join(" ")).toMatch(/already has/);
    s.lessons[1].groupIds = []; // whole class
    expect(checkPlacement(s, "l2", 0, 1, null, s.cards[1]).hard.join(" ")).toMatch(/already has/);
  });
});
