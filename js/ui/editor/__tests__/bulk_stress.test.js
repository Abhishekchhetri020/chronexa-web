import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import "../../state.js";
import "../../entities/dialog_shell.js";
import { parseTimetableXml } from "../../../xml/parse_timetable_xml.js";
import { scopedMove } from "../scoped_moves.js";
import { planRooms } from "../room_plan.js";

const sample = () => parseTimetableXml.parseText(readFileSync("docs/demo_sample-school.xml", "utf8"), "sample.xml");
// Repeatable pseudo-random numbers, so a failure can be reproduced.
const random = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

// Counts clashes straight from the cards, without any of the app's own checks.
function clashes(school, cards) {
  const lessons = new Map(school.lessons.map(l => [l.id, l])), whole = new Set(school.groups.filter(g => g.entireClass).map(g => g.id));
  const seen = new Map();
  let teacher = 0, cls = 0, room = 0;
  for (const c of cards) {
    const l = lessons.get(c.lessonId), at = c.day + "|" + c.period;
    const divided = (l.groupIds || []).some(id => !whole.has(id));
    for (const id of l.teacherIds) { const k = "t" + id + at; if (seen.has(k)) teacher++; seen.set(k, 1); }
    if (c.classroomId) { const k = "r" + c.classroomId + at; if (seen.has(k)) room++; seen.set(k, 1); }
    // Groups of one class may run in parallel; two whole-class lessons may not.
    for (const id of l.classIds) { const k = "c" + id + at; if (seen.has(k) && !(divided && seen.get(k) === "divided")) cls++; seen.set(k, divided ? "divided" : "whole"); }
  }
  return { teacher, cls, room };
}
const perLesson = cards => JSON.stringify(Object.entries(cards.reduce((n, c) => (n[c.lessonId] = (n[c.lessonId] || 0) + 1, n), {})).sort());

test("three hundred random swaps and shifts never add a clash, lose a card or touch a lock", () => {
  const school = sample(), next = random(20261220), pick = n => Math.floor(next() * n);
  const base = clashes(school, school.cards), counts = perLesson(school.cards), ids = school.classes.map(c => c.id);
  let accepted = 0, refused = 0;
  for (let i = 0; i < 300; i++) {
    const s = { ...school, cards: school.cards.map(c => ({ ...c, ...(next() < 0.02 ? { locked: true } : {}) })) };
    const before = JSON.stringify(s.cards), count = [1, 2, ids.length][pick(3)];
    const mode = ["shift", "days", "slots"][pick(3)];
    const chosen = count === ids.length ? new Set(ids) : new Set(Array.from({ length: count }, () => ids[pick(ids.length)]));
    // Make room for shifts now and then: an empty last period lets them apply.
    if (mode === "shift") s.cards = s.cards.filter(c => c.period < 7);
    const given = JSON.stringify(s.cards), start = clashes(s, s.cards), amount = perLesson(s.cards);
    const plan = scopedMove(s, { mode, a: pick(6), b: pick(6), start: 1 + pick(7), end: 1 + pick(7), length: 1 + pick(2), delta: next() < 0.8 ? 1 : -1, ids: chosen, lockPolicy: next() < 0.5 ? "skip" : "block" });
    expect(JSON.stringify(s.cards), "previewing must not change the timetable").toBe(given);
    if (plan.errors.length || !plan.moves.length) { refused++; continue; }
    accepted++;
    const after = clashes(s, plan.cards), label = `run ${i} ${mode}`;
    expect(after.teacher, label + " teachers").toBeLessThanOrEqual(start.teacher);
    expect(after.cls, label + " classes").toBeLessThanOrEqual(start.cls);
    expect(after.room, label + " rooms").toBeLessThanOrEqual(start.room);
    expect(perLesson(plan.cards), label + " cards").toBe(amount);
    s.cards.forEach((c, n) => { if (c.locked) expect(plan.cards[n], label + " lock").toMatchObject({ day: c.day, period: c.period }); });
    expect(before.length).toBeGreaterThan(0);
  }
  expect(perLesson(school.cards)).toBe(counts);
  expect(clashes(school, school.cards)).toEqual(base);
  // The test proves nothing if every move was refused, or none was.
  expect(accepted).toBeGreaterThan(10);
  expect(refused).toBeGreaterThan(10);
});

test("room planning on the full school never adds a clash, whatever is locked or missing", () => {
  const school = sample(), next = random(7);
  for (const mode of ["add", "optimize", "move"]) for (let i = 0; i < 4; i++) {
    const s = { ...school, cards: school.cards.map(c => {
      const r = next();
      return { ...c, ...(r < 0.1 ? { locked: true } : r < 0.5 ? { classroomId: null } : {}) };
    }) };
    const given = JSON.stringify(s.cards), start = clashes(s, s.cards);
    const plan = planRooms(s, mode), after = clashes(s, plan.cards), label = `${mode} ${i}`;
    expect(JSON.stringify(s.cards), label).toBe(given);
    expect(after.teacher, label).toBeLessThanOrEqual(start.teacher);
    expect(after.cls, label).toBeLessThanOrEqual(start.cls);
    expect(after.room, label).toBeLessThanOrEqual(start.room);
    expect(perLesson(plan.cards), label).toBe(perLesson(s.cards));
    plan.cards.forEach((c, n) => {
      const old = s.cards[n];
      if (old.locked) expect(c, label + " lock").toEqual(old);
      if (mode !== "move") expect([c.day, c.period], label + " time").toEqual([old.day, old.period]);
    });
  }
});
