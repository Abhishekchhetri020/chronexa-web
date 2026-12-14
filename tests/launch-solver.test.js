import { checkPlacement } from "../js/solver/constraints.js";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { lessonSpans } from "../js/solver/card_patterns.js";
import { solve, resolveSolverBells } from "../js/solver/csp_solver.js";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { electiveSchool } from "./fixtures/elective_school.mjs";
import { launchSchoolXml } from "./fixtures/launch-school.js";

const json = name => JSON.parse(readFileSync("benchmarks/" + name + ".json", "utf8"));
const xml = file => parseTimetableXml.parseText(readFileSync(file, "utf8"), file);

test.each([
  ["small", () => json("small_school"), 39],
  ["medium", () => json("medium_school"), 300],
  ["large realistic", () => json("large_school_realistic"), 684],
  ["relations", () => json("relations_micro"), 35],
  ["electives", electiveSchool, 40],
  ["parallel subgroups", () => xml("tests/fixtures/parallel-subgroups.xml"), 57],
])("%s places every card without hard conflicts", (_, load, total) => {
  const school = load();
  const result = solve(school, { seed: 7, maxNodes: 20000, timeLimitSec: 30, useIterativeRepair: true });
  expect(result.stats).toMatchObject({ placed: total, unplaced: 0, hardConflicts: 0 });
  expect(Number.isFinite(result.stats.softScore)).toBe(true);
  expect(result.assignment).toHaveLength(total);
  const { bell, bells } = resolveSolverBells(school);
  const teaching = new Map(school.classes.map(cls => {
    const schedule = bells?.find(b => b.id != null && b.id === cls.bellId) || bell;
    return [cls.id, new Set(schedule.periods.filter(p => p.isTeaching !== false).map(p => p.index))];
  }));
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  for (const card of result.assignment) {
    for (const id of lessons.get(card.lessonId).classIds) {
      expect(teaching.get(id).has(card.period), card.lessonId).toBe(true);
    }
  }
  const counts = new Map();
  for (const c of result.assignment) counts.set(c.lessonId, (counts.get(c.lessonId) || 0) + 1);
  for (const l of school.lessons) {
    expect(counts.get(l.id)).toBe(lessonSpans(l).length);
  }
}, 60_000);

test("large stress case has more work for a single teacher than available periods", () => {
  const s = json("large_school");
  const demand = s.teachers.map(t => s.lessons.filter(l => l.teacherIds.includes(t.id))
    .reduce((total, l) => total + l.periodsPerWeek, 0));
  expect(Math.max(...demand)).toBeGreaterThan(s.daysPerWeek * s.periodsPerDay);
});

test("the 2,800-card reference timetable has no class or teacher collisions", () => {
  const s = parseTimetableXml.parseText(launchSchoolXml(), "launch.xml");
  expect(s.classes).toHaveLength(60);
  expect(s.teachers).toHaveLength(120);
  expect(s.daysPerWeek).toBe(6);
  expect(s.bell.periods).toHaveLength(8);
  expect(s.cards).toHaveLength(2800);
  for (const key of ["classIds", "teacherIds"]) {
    const slots = s.cards.map(c => [s._idx.lessonById[c.lessonId][key][0], c.day, c.period].join("|"));
    expect(new Set(slots).size).toBe(2800);
  }
});

test("verification resolves a named legacy bell without changing the source or opening breaks", () => {
  const school = json("small_school");
  const lesson = school.lessons[0];
  school.bells[0].periods[1].label = "Break";
  expect(checkPlacement(school, lesson.id, 0, 1).hard).toEqual([]);
  expect(checkPlacement(school, lesson.id, 0, 2).hard.join()).toMatch(/non-teaching/);
  expect(checkPlacement(school, lesson.id, 0, 7).hard.join()).toMatch(/no period 7/);
  expect(school.bell).toBe("default");
  expect(school.bells[0].periods[0].index).toBeUndefined();
});
