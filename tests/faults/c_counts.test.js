// @vitest-environment jsdom
// Counts: placed + unplaced = total, doubles and groups counted the same way,
// no NaN, no "undefined", no negative number, tiny and odd schools.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../../js/ui/state.js";
import "../../js/ui/editor/grid_canvas.js";
import "../../js/ui/wizard/create_new.js";
import { rng, makeRandomSchool } from "./random.js";
import { expectedCardCount, unplacedCardCount, cardsByLesson, lessonSpans, remainingCardSpans } from "../../js/solver/card_patterns.js";
import { placementSummary, computeUnplacedCountsByClass } from "../../js/ui/editor/unplaced_counts.js";
import { StatisticsPanel } from "../../js/ui/components/statistics_panel.js";
import { buildModel } from "../../js/ui/pages/model.js";
import { runAndApply } from "../../js/ui/solver_ui/run_and_apply.js";

const plainNumber = (n, where) => {
  expect(typeof n, where).toBe("number");
  expect(Number.isFinite(n), where + " is " + n).toBe(true);
  expect(n, where).toBeGreaterThanOrEqual(0);
};

/** What each lesson should show: a pattern that fits its cards, else its spans. */
function expectedFor(school, lesson, cards) {
  const pattern = lesson.cardPatterns?.find((spans) => remainingCardSpans(spans, cards) !== null);
  return (pattern || lessonSpans(lesson)).length;
}

describe("counts of periods and cards", () => {
  it("placed + unplaced = the expected total, with doubles and groups, on 40 seeded schools", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed * 131 + 7);
      const s = makeRandomSchool(seed, { days: 1 + r.int(6), periods: 1 + r.int(12), teachers: r.int(5), classes: r.int(4), subjects: r.int(4), rooms: r.int(3), lessons: r.int(6) });
      const byLesson = cardsByLesson(s.cards);
      let expected = 0, missing = 0;
      for (const l of s.lessons) {
        const cards = byLesson.get(l.id) || [];
        const want = expectedFor(s, l, cards);
        const short = unplacedCardCount(l, cards);
        plainNumber(want, "expected seed " + seed + " " + l.id);
        plainNumber(short, "unplaced seed " + seed + " " + l.id);
        expect(short, `lesson ${l.id} seed ${seed} cannot miss more than it needs`).toBeLessThanOrEqual(want);
        expect(want - short, `cards of ${l.id} seed ${seed}`).toBeGreaterThanOrEqual(0);
        expected += want;
        missing += short;
      }
      expect(expectedCardCount(s), "expectedCardCount seed " + seed).toBe(expected);
      const summary = placementSummary(s);
      plainNumber(summary.expected, "summary expected");
      plainNumber(summary.placed, "summary placed");
      expect(summary.expected, "seed " + seed).toBe(expected);
      expect(summary.placed + missing, "placed + unplaced seed " + seed).toBe(expected);

      const perClass = computeUnplacedCountsByClass(s);
      const classIds = new Set(s.classes.map((c) => c.id));
      const byClass = {};
      for (const l of s.lessons) {
        const cards = byLesson.get(l.id) || [];
        const short = unplacedCardCount(l, cards);
        if (!short) continue;
        for (const cid of l.classIds || []) if (classIds.has(cid)) byClass[cid] = (byClass[cid] || 0) + short;
      }
      expect(perClass).toEqual(byClass);
      for (const n of Object.values(perClass)) plainNumber(n, "unplaced per class");
    }
  });

  it("survives a school with no lessons, no rooms, one day and twelve periods", () => {
    for (const opts of [
      { lessons: 0, rooms: 0, days: 1, periods: 12 },
      { lessons: 0, rooms: 0, days: 1, periods: 1, teachers: 0, classes: 0, subjects: 0 },
      { lessons: 2, rooms: 0, days: 1, periods: 12 },
    ]) {
      const s = makeRandomSchool(99, opts);
      expect(expectedCardCount(s)).toBeGreaterThanOrEqual(0);
      const sum = placementSummary(s);
      plainNumber(sum.expected, "expected");
      plainNumber(sum.placed, "placed");
      expect(sum.placed).toBeLessThanOrEqual(sum.expected);
      for (const n of Object.values(computeUnplacedCountsByClass(s))) plainNumber(n, "by class");
    }
  });
});

describe("the reports and pages", () => {
  it("keeps every number finite and honest on 30 seeded schools", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = rng(seed * 613 + 3);
      const s = makeRandomSchool(seed, { days: 1 + r.int(6), periods: 1 + r.int(12), teachers: r.int(5), classes: r.int(4), subjects: r.int(4), rooms: r.int(3), lessons: r.int(6) });
      s._idx = window.CreateNew.buildIndex(s);
      const stats = StatisticsPanel.compute(s);
      plainNumber(stats.school.totalCards, "totalCards seed " + seed);
      plainNumber(stats.school.expectedCards, "expectedCards seed " + seed);
      plainNumber(stats.school.completionPct, "completionPct seed " + seed);
      expect(stats.school.completionPct).toBeLessThanOrEqual(100);
      expect(stats.school.totalCards).toBeLessThanOrEqual(stats.school.expectedCards);
      expect(stats.school.totalCards + (stats.school.expectedCards - stats.school.totalCards)).toBe(stats.school.expectedCards);
      for (const row of [...stats.teachers, ...stats.classes, ...stats.rooms, ...stats.exhaustionTable]) {
        for (const v of Object.values(row)) if (typeof v === "number") plainNumber(v, "report number seed " + seed + " " + JSON.stringify(row && row.id));
      }
      const m = buildModel(s);
      plainNumber(m.capacity, "capacity seed " + seed);
      for (const c of s.classes) plainNumber(m.filled("classes", c.id), "class filled seed " + seed);
      for (const t of s.teachers) plainNumber(m.load("teachers", t.id), "teacher load seed " + seed);
      for (const x of s.subjects) plainNumber(m.load("subjects", x.id), "subject load seed " + seed);
      for (const room of s.classrooms) plainNumber(m.filled("classrooms", room.id), "room filled seed " + seed);
    }
  });
});

describe("Generate counts doubles like the editor", () => {
  it("says placed of total in cards, not periods, when a lesson is a double", async () => {
    const school = {
      lessons: [
        { id: "double", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 2, periodsPerCard: 2 },
        { id: "single", subjectId: "s2", classIds: ["c1"], teacherIds: ["t2"], periodsPerWeek: 1, periodsPerCard: 1 },
      ],
      cards: [],
    };
    const app0 = window.APP, create0 = window.CreateNew, solver0 = window.SolverUI;
    try {
      window.APP = { mutate: (label, fn) => fn(window.APP.school), school };
      window.CreateNew = { refreshIndex: () => {} };
      window.SolverUI = {
        run: () => ({ subscribe: (cb) => cb({ type: "done", result: { assignment: [
          { lessonId: "double", day: 1, period: 2 },
          { lessonId: "single", day: 2, period: 3 },
        ] } }) }),
      };
      const res = await runAndApply(school, { timeLimitSec: 5 });
      // One double block and one single card: two cards placed of two needed.
      expect(res).toMatchObject({ placed: 2, total: 2, status: "ok" });
    } finally {
      window.APP = app0; window.CreateNew = create0; window.SolverUI = solver0;
    }
  });
});

describe("the editor's own counters", () => {
  let origGetContext;
  beforeEach(() => {
    document.body.innerHTML = `<div id="editor-unplaced-count"></div><div id="editor-root"></div><div id="chrx-tray-stats"></div>`;
    window.APP.editor = { perspective: "class", viewMode: "overview", zoom: "mid", colorBy: "subject" };
    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () {
      return { font: "700 11.5px sans-serif", measureText(t) { return { width: String(t || "").length * 6 }; } };
    };
  });
  afterEach(() => { HTMLCanvasElement.prototype.getContext = origGetContext; });

  it("shows placed + unplaced = total, never NaN, undefined or a negative, on 20 seeded schools", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const r = rng(seed * 389 + 5);
      const s = makeRandomSchool(seed, { days: 1 + r.int(6), periods: 1 + r.int(8), teachers: 1 + r.int(4), classes: 1 + r.int(3), subjects: 1 + r.int(3), rooms: r.int(3), lessons: r.int(5) });
      s._idx = window.CreateNew.buildIndex(s);
      window.APP.school = s;
      const root = document.getElementById("editor-root");
      window.Editor.render(root);
      const text = root.querySelector("#chrx-ob-stats")?.textContent || "";
      expect(text, "seed " + seed).not.toMatch(/NaN|undefined/);
      const nums = [...root.querySelectorAll("#chrx-ob-stats .chrx-ob-stat")].map((b) => Number(b.querySelector("b").textContent));
      for (const n of nums) plainNumber(n, "stat seed " + seed);
      const labels = [...root.querySelectorAll("#chrx-ob-stats .chrx-ob-stat")].map((b) => b.querySelector("span").textContent);
      const placed = nums[labels.indexOf("placed")];
      const unplaced = nums[labels.indexOf("unplaced")];
      expect(typeof placed, "placed shown, seed " + seed).toBe("number");
      expect(typeof unplaced, "unplaced shown, seed " + seed).toBe("number");
      expect(placed + unplaced, "placed + unplaced = total, seed " + seed).toBe(expectedCardCount(s));
      const tray = document.getElementById("chrx-tray-stats")?.textContent || "";
      expect(tray, "tray seed " + seed).not.toMatch(/NaN|undefined/);
      expect(tray, "tray placed seed " + seed).toContain(String(placed) + "placed");
    }
  });
});
