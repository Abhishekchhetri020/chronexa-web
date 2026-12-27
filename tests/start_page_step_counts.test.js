// The Start page setup guide quotes one length for its step list everywhere.
import { describe, it, expect } from "vitest";
import { startPage, forgetStart } from "../js/ui/pages/start_page.js";

function makeModel() {
  const classes = [{ id: "c1", name: "I A" }, { id: "c2", name: "I B" }];
  const S = {
    schoolName: "Test school", daysPerWeek: 6,
    bell: { periods: [{ index: 1, isTeaching: true }] },
    subjects: [], teachers: [], classes, classrooms: [], lessons: [], cards: [],
  };
  return {
    S,
    map: { classes: new Map(classes.map(c => [c.id, c])) },
    lessonsOf: () => [],
    capacity: 6,
    nDays: 6, nPeriods: 1, days: ["Mon"],
    filled: () => 0, week: () => [],
  };
}

describe("Start page setup guide step counts", () => {
  it("uses the same list length for 'core steps ready', 'Step N of' and 'ticked'", () => {
    forgetStart();
    const html = startPage(makeModel(), {}, { is: () => false, render() {}, fire() {}, close() {} }).main;
    expect(html).toContain("2 of 7 core steps ready");
    expect(html).toContain("Step 2 of 7");
    expect(html).toContain("2 of 7 ticked");
    expect(html).not.toContain("of 6");
  });
});
