// @vitest-environment jsdom
// Undo and redo after a random mix of edits, on many small seeded schools.
import { describe, it, expect, beforeEach } from "vitest";
import "../../js/ui/state.js";
import { rng, makeRandomSchool } from "./random.js";

const APP = window.APP;
const plain = (v) => {
  const copy = {};
  for (const key of Object.keys(v || {})) if (key !== "_idx") copy[key] = structuredClone(v[key]);
  return copy;
};

function edits(r, school) {
  const ops = [];
  for (let i = 0; i < 18; i++) {
    const kind = r.int(14);
    const tag = "op" + i;
    if (kind === 0) ops.push({ label: "Add teacher " + i, fn: (s) => { s.teachers.push({ id: "nt_" + tag, name: "New Teacher " + i }); } });
    else if (kind === 1) ops.push({ label: "Rename teacher " + i, fn: (s) => { if (s.teachers.length) s.teachers[r.int(s.teachers.length)].name += "!"; } });
    else if (kind === 2) ops.push({ label: "Move card " + i, fn: (s) => {
      if (!s.cards.length) return;
      const c = s.cards[r.int(s.cards.length)];
      c.day = r.int(Math.max(1, s.daysPerWeek));
      c.period = 1 + r.int(Math.max(1, s.bell.periods.length));
    } });
    else if (kind === 3) ops.push({ label: "Lock card " + i, fn: (s) => {
      if (!s.cards.length) return;
      const c = s.cards[r.int(s.cards.length)];
      c.locked = !c.locked;
    } });
    else if (kind === 4) ops.push({ label: "Unplace card " + i, fn: (s) => { if (s.cards.length) s.cards.splice(r.int(s.cards.length), 1); } });
    else if (kind === 5) ops.push({ label: "Delete lesson " + i, fn: (s) => {
      if (!s.lessons.length) return;
      const l = s.lessons.splice(r.int(s.lessons.length), 1)[0];
      s.cards = s.cards.filter((c) => c.lessonId !== l.id);
    } });
    else if (kind === 6) ops.push({ label: "Length " + i, fn: (s) => {
      if (!s.lessons.length) return;
      const l = s.lessons[r.int(s.lessons.length)];
      l.periodsPerCard = 1 + r.int(2);
      l.periodsPerWeek = 1 + r.int(4);
    } });
    else if (kind === 7) ops.push({ label: "Add class " + i, fn: (s) => { s.classes.push({ id: "nc_" + tag, name: "9" + String.fromCharCode(65 + (i % 26)) }); } });
    else if (kind === 8) ops.push({ label: "Reverse cards " + i, fn: (s) => { s.cards.reverse(); } });
    else if (kind === 9) ops.push({ label: "Add card " + i, fn: (s) => {
      if (!s.lessons.length) return;
      const l = s.lessons[r.int(s.lessons.length)];
      s.cards.push({ lessonId: l.id, day: 0, period: 1 });
    } });
    else if (kind === 10) ops.push({ label: "Teacher at head " + i, fn: (s) => { s.teachers.unshift({ id: "hd_" + tag, name: "Head Teacher " + i }); } });
    else if (kind === 11) ops.push({ label: "Teacher in middle " + i, fn: (s) => {
      if (!s.teachers.length) return;
      s.teachers.splice(r.int(s.teachers.length), 1);
    } });
    else if (kind === 12) ops.push({ label: "Swap card in place " + i, fn: (s) => {
      if (s.cards.length < 2) return;
      const a = r.int(s.cards.length), b = r.int(s.cards.length);
      [s.cards[a], s.cards[b]] = [s.cards[b], s.cards[a]];
    } });
    else ops.push({ label: "Lesson classes " + i, fn: (s) => {
      if (!s.lessons.length) return;
      const l = s.lessons[r.int(s.lessons.length)];
      l.classIds = r.shuffle(s.classes.map((c) => c.id)).slice(0, 1 + r.int(Math.max(1, s.classes.length)));
      if (r.chance(0.4)) delete l.groupIds;
    } });
  }
  return ops;
}

describe("undo / redo", () => {
  beforeEach(() => {
    APP.history.clear();
    window.APP.school = null;
  });

  it("returns to the first state after undo-all and the last after redo-all, on 25 seeded schools", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const r = rng(seed * 977 + 13);
      const seedSchool = makeRandomSchool(seed, { days: 1 + r.int(6), periods: 1 + r.int(8), teachers: 1 + r.int(4), classes: 1 + r.int(3), subjects: 1 + r.int(4), rooms: r.int(3), lessons: 1 + r.int(5) });
      APP.school = seedSchool;
      window.APP.history.clear();
      const first = plain(APP.school);
      const steps = [first];
      for (const op of edits(r, seedSchool)) {
        const before = APP.history._state.undo.length;
        APP.mutate(op.label, (s) => op.fn(s));
        // A mutation that changed nothing keeps no undo step (by design).
        if (APP.history._state.undo.length === before) expect(plain(APP.school)).toEqual(steps.at(-1));
        else steps.push(plain(APP.school));
      }
      const last = plain(APP.school);
      for (let i = steps.length - 2; i >= 0; i--) {
        expect(APP.undo(), `undo seed ${seed} at ${i}`).toBe(true);
        expect(plain(APP.school), `state after undo to ${i} (seed ${seed})`).toEqual(steps[i]);
      }
      expect(APP.undo()).toBe(false);
      for (let i = 1; i < steps.length; i++) {
        expect(APP.redo(), `redo seed ${seed} at ${i}`).toBe(true);
        expect(plain(APP.school), `state after redo to ${i} (seed ${seed})`).toEqual(steps[i]);
      }
      expect(APP.redo()).toBe(false);
      expect(plain(APP.school)).toEqual(last);
    }
  });

  it("keeps no shared object between a saved step and the live school", () => {
    APP.school = makeRandomSchool(42);
    APP.history.clear();
    const first = plain(APP.school);
    APP.mutate("Rename", (s) => { s.teachers[0].name = "Changed"; });
    // Poking the live object must not reach the step kept for undo.
    APP.school.teachers[0].name = "Poked";
    APP.undo();
    expect(plain(APP.school)).toEqual(first);
    // Neither the undo step nor the live school may share an object.
    const kept = APP.history._state.redo[0].patches;
    for (const p of kept) for (const v of [p.oldValue, p.newValue]) if (v && typeof v === "object") {
      for (const key of Object.keys(APP.school)) if (APP.school[key] === v) throw new Error("shared with the live school");
    }
  });
});
