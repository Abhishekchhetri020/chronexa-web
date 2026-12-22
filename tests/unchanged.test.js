import { describe, expect, it } from "vitest";
import { whileUnchanged } from "../js/ui/editor/unchanged.js";

const school = () => {
  const s = { teachers: [{ id: "t", timeOff: [["1"]] }], cards: [{ lessonId: "l", day: 0, period: 1 }], lessons: [{ id: "l" }] };
  s._idx = { lessonById: { l: s.lessons[0] } };
  return s;
};

describe("whileUnchanged", () => {
  const counter = () => { let n = 0; return () => ++n; };

  it("keeps the result while the timetable stays the same", () => {
    const kept = whileUnchanged(), make = counter(), s = school();
    expect([kept.get(s, make), kept.get(s, make), kept.get(s, make)]).toEqual([1, 1, 1]);
  });

  it.each([
    ["a card moves", s => { s.cards[0].period = 2; }],
    ["a deep value changes without any notice", s => { s.teachers[0].timeOff[0][0] = "0"; }],
    ["a card is removed", s => { s.cards.pop(); }],
    ["a rule is added", s => { s.relations = [{ typ: "n_1" }]; }],
    ["the index is rebuilt", s => { s._idx = { ...s._idx }; }],
    ["only the lesson index is rebuilt", s => { s._idx.lessonById = { ...s._idx.lessonById }; }],
  ])("makes it again when %s", (_name, change) => {
    const kept = whileUnchanged(), make = counter(), s = school();
    kept.get(s, make); change(s);
    expect(kept.get(s, make)).toBe(2);
    expect(kept.get(s, make)).toBe(2);
  });

  it("never mixes up two timetables with the same content", () => {
    const kept = whileUnchanged(), make = counter();
    kept.get(school(), make);
    expect(kept.get(school(), make)).toBe(2);
  });

  it("does not remember anything about a timetable it cannot read", () => {
    const kept = whileUnchanged(), make = counter(), s = school(); s.self = s;
    expect([kept.get(s, make), kept.get(s, make)]).toEqual([1, 2]);
  });

  it("starts again after forget()", () => {
    const kept = whileUnchanged(), make = counter(), s = school();
    kept.get(s, make); kept.forget();
    expect(kept.get(s, make)).toBe(2);
  });
});
