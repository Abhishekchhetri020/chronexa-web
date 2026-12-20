import { describe, expect, it } from "vitest";
import { fitPlacedCards } from "../card_patterns.js";

const lesson = (extra) => ({ id: "L", periodsPerWeek: 5, periodsPerCard: 1, lessonLength: 1, ...extra });
const card = (day, period, extra) => ({ lessonId: "L", day, period, ...extra });
const length = (n) => ({ periodsPerCard: n, lessonLength: n, isLabDouble: n >= 2 || undefined });
const kept = (fit) => [...fit.keep.keys()].map((c) => `${c.day}:${c.period}`).sort();

describe("placed cards after a lesson changes", () => {
  const five = [0, 1, 2, 3, 4].map((d) => card(d, 1));
  it("does nothing when neither count nor length changes, or when the count grows", () => {
    expect(fitPlacedCards(lesson(), { periodsPerWeek: 5 }, five)).toBeUndefined();
    expect(fitPlacedCards(lesson(), { periodsPerWeek: 7 }, five)).toMatchObject({ removed: 0 });
  });
  it("keeps locked cards first when the count drops", () => {
    const cards = five.map((c) => (c.day === 4 ? { ...c, locked: true } : c));
    const fit = fitPlacedCards(lesson(), { periodsPerWeek: 2 }, cards);
    expect([kept(fit), fit.removed]).toEqual([["0:1", "4:1"], 3]);
  });
  it("refuses when more cards are locked than the new count allows", () => {
    expect(fitPlacedCards(lesson(), { periodsPerWeek: 1 }, five.map((c) => ({ ...c, locked: c.day < 2 })))).toBeNull();
  });
  it("takes singles off when the lesson becomes a double, and marks one that still fits", () => {
    const fit = fitPlacedCards(lesson(), length(2), five);
    expect([...fit.keep.values()].every((span) => span === 1)).toBe(true);
    expect(fit.keep.size + fit.removed).toBe(5);
    expect(fitPlacedCards(lesson({ periodsPerWeek: 4 }), length(2), five.slice(0, 4)).keep.size).toBe(0);
  });
  it("counts an imported double stored as two rows as one lesson", () => {
    const double = lesson({ periodsPerWeek: 4, ...length(2) });
    const rows = [card(0, 1), card(0, 2), card(1, 3), card(1, 4)];
    const fit = fitPlacedCards(double, { periodsPerWeek: 2 }, rows);
    expect([kept(fit), fit.removed]).toEqual([["0:1", "0:2"], 1]);
  });
  it("leaves other lessons and unplaced cards out of it", () => {
    const fit = fitPlacedCards(lesson(), { periodsPerWeek: 1 }, [...five, { lessonId: "X", day: 0, period: 1 }, card(null, null)]);
    expect([fit.keep.size, fit.removed]).toEqual([1, 4]);
  });
});
