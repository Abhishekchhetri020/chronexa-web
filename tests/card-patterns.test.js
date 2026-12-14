import { cloudSessionResult, coversAllLessons } from "../js/ui/solver_ui/result_checks.js";
import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { __test_internals, solve } from "../js/solver/csp_solver.js";
import { checkPlacement } from "../js/solver/constraints.js";
import { advancedViolations } from "../js/solver/relation_enforcer.js";
import { expectedCardCount, parseCardPatterns, reconcileCardPatternEdit } from "../js/solver/card_patterns.js";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../js/xml/write_timetable_xml.js";
import { alternatePatternWarmStart, infeasiblePatternLockSchool, oneDouble, parallelPatternSchool, patternSchool, twoDoubles } from "./fixtures/card-patterns.js";

const cases = [["fixed", twoDoubles], ["two-doubles", twoDoubles], ["one-double", oneDouble]];

describe("mixed card lengths", () => {
  it.each(cases)("JS CSP chooses a feasible whole pattern for %s", (kind, expected) => {
    const school = patternSchool(kind);
    const result = solve(school, { timeLimitSec: 1, maxNodes: 1000 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.map(c => c.span).sort()).toEqual(expected);
    school.cards = result.assignment;
    for (const c of school.cards) {
      expect(checkPlacement(school, c.lessonId, c.day, c.period, c.classroomId, c).hard).toEqual([]);
    }
    expect(advancedViolations(school)).toEqual([]);
    if (kind === "two-doubles") expect(school.cards.find(c => c.span === 1)).toMatchObject({ day: 0, period: 1 });
  });

  it("parallel lesson rows use a shared alternative and start together", () => {
    const school = parallelPatternSchool();
    const result = solve(school, { timeLimitSec: 1, maxNodes: 1000 });
    expect(result.stats.unplaced).toBe(0);
    const starts = lessonId => result.assignment.filter(c => c.lessonId === lessonId)
      .map(({ day, period, span }) => [day, period, span]).sort();
    expect(starts("l")).toEqual(starts("l2"));
    expect(starts("l").map(start => start[2]).sort()).toEqual(twoDoubles);
  });

  it("keeps a locked double and detects lengths outside every alternative", () => {
    const school = patternSchool("fixed");
    const locked = { lessonId: "l", day: 1, period: 2, span: 2, locked: true };
    school.cards = [locked];
    expect(solve(school, { maxNodes: 1000, timeLimitSec: 1 }).assignment)
      .toContainEqual(expect.objectContaining({ lessonId: "l", day: 1, period: 2, span: 2 }));
    school.cards.push({ lessonId: "l", day: 1, period: 3, span: 1 }, { lessonId: "l", day: 2, period: 1, span: 3 });
    expect(checkPlacement(school, "l", 1, 2, null, locked).hard.join(" ")).toMatch(/card lengths do not match.*already teaches/);
  });

  it("restores explicit card lengths when Improve only rolls back", () => {
    const school = patternSchool("fixed");
    const { assignment } = solve(school, { timeLimitSec: 1, maxNodes: 1000 });
    school.cards = assignment;
    const result = solve(school, {
      generatorMode: "improve_only", timeLimitSec: 1, maxNodes: 1000, _forceWorsePlacement: true,
    });
    expect(result.status).toBe("NO_IMPROVEMENT");
    expect(result.assignment.map(card => card.span).sort()).toEqual(twoDoubles);
  });

  it.each(["out of bounds", "overlap"])("JS keeps feasible locks when a second lock is %s", conflict => {
    const result = solve(infeasiblePatternLockSchool(conflict), { timeLimitSec: 1, maxNodes: 1000 });
    assertPartialLocks(result, conflict);
  });

  it("retains the canonical legacy span when both scalar length fields are present", () => {
    const school = patternSchool("fixed");
    school.lessons[0] = {
      ...school.lessons[0], cardPatterns: undefined, periodsPerWeek: 4, lessonLength: 2, periodsPerCard: 1,
    };
    const result = solve(school, { timeLimitSec: 1, maxNodes: 1000 });
    expect(expectedCardCount(school)).toBe(2);
    expect(result.stats).toMatchObject({ placed: 2, unplaced: 0 });
    expect(checkPlacement(school, "l", 0, 3, null).hard).toEqual([expect.stringContaining("no period 4")]);
  });

  it("removes starts whose teaching block spans a hole, including teacher-only rows", () => {
    const school = patternSchool("fixed");
    school.bell.periods = [1, 2, 3, 4, 5].map(index => ({ index, isTeaching: index !== 2 }));
    school.bell.periods = school.bell.periods.filter(p => p.index !== 4);
    school.lessons[0].classIds = [];
    const model = __test_internals.buildModel(school);
    expect(Array.from(model.lessonCandidateCount)).toEqual([9, 0, 0]);
    const result = solve(school, { timeLimitSec: 1, maxNodes: 1000 });
    expect(result.assignment.map(card => card.span)).toEqual([1]);
    expect(result.stats.unplaced).toBe(2);
  });

  it("keeps compatible starts, prefers locked ones and refuses incompatible lock changes", () => {
    const school = patternSchool("fixed");
    const before = school.lessons[0];
    const after = { ...before, cardPatterns: [[1, 1, 2]], periodsPerWeek: 4 };
    const [single, double, lockedDouble] = [
      { day: 0, period: 1, span: 1 },
      { day: 1, period: 1, span: 2 },
      { day: 2, period: 1, span: 2, locked: true },
    ];
    const edit = reconcileCardPatternEdit(before, after, [single, double, lockedDouble]);
    expect(edit.removed).toBe(1);
    expect([...edit.keep.entries()]).toEqual([[single, 1], [lockedDouble, 2]]);
    expect(reconcileCardPatternEdit(before, after, [single, { ...double, locked: true }, lockedDouble])).toBeNull();
  });

  it("uses the placed alternative and reports the active branch total during search", () => {
    expect(expectedCardCount(alternatePatternWarmStart())).toBe(4);
    const progress = [];
    const school = patternSchool("one-double");
    const result = solve(school, { timeLimitSec: 1, maxNodes: 1000, onProgress: event => progress.push(event) });
    expect(result.stats).toMatchObject({ placed: 4, unplaced: 0 });
    expect(progress.find(event => event.placed === 4)?.totalCards).toBe(4);
  });

  it("degrades only malformed XML length patterns and reports the lesson with a warning", () => {
    const school = parseTimetableXml.parseText(`<timetable><classes><class id="c" name="IX A"/></classes>
      <subjects><subject id="s" name="Math"/></subjects>
      <lessons><lesson id="bad" classids="c" subjectid="s" periodsperweek="5" periodspercard="1+2"/>
      <lesson id="valid" classids="c" subjectid="s" periodsperweek="3" periodspercard="1+2"/></lessons>
      <cards><card lessonid="bad" days="100" period="1" periodspercard="2"/></cards></timetable>`);
    expect(school.lessons[0]).toMatchObject({ id: "bad", periodsPerWeek: 5, periodsPerCard: 1 });
    expect(school.lessons[0].cardPatterns).toBeUndefined();
    expect(school.cards[0].span).toBe(1);
    expect(school.lessons[1].cardPatterns).toEqual([[1, 2]]);
    expect(school._meta.warnings).toEqual([expect.stringMatching(/bad.*single-period.*add up/)]);
  });

  it("infers parallel sets for XML starts using the selected alternative and each slot's span", () => {
    const lessons = ["a", "b", "c"];
    const xml = `<timetable><classes><class id="class" name="IX A"/></classes>
      <subjects><subject id="s" name="Math"/></subjects><groups>
      ${lessons.map(id => `<group id="g${id}" classid="class" divisiontag="2"/>`).join("")}
      </groups><lessons>
      ${lessons.map(id => `<lesson id="${id}" classids="class" subjectid="s" groupids="g${id}" periodsperweek="5" periodspercard="1+2+2 | 1+1+1+2"/>`).join("")}
      </lessons><cards>
      ${lessons.flatMap(id => [[1, 1], [2, 1], [4, id === "c" ? 2 : 1], [6, id === "c" ? 1 : 2]]
        .map(([period, span]) => `<card lessonid="${id}" days="100" period="${period}" durationperiods="${span}"/>`)).join("")}
      </cards></timetable>`;
    const school = parseTimetableXml.parseText(xml);
    expect(school.relations.filter(relation => relation.typ === "n_18"))
      .toEqual([expect.objectContaining({ lessonids: ["a", "b"], classids: ["class"] })]);
  });

  it("requires each alternative to match the demand", () => {
    expect(parseCardPatterns("2 + 2 + 1 or 1+1+1+2", 5)).toEqual([twoDoubles, oneDouble]);
    expect(() => parseCardPatterns("1+2+2 | 1+2", 5)).toThrow(/add up/);
    expect(() => parseCardPatterns("0+5", 5)).toThrow(/between/);
  });

  it.each(["durationperiods", "periodspercard"])("round-trips XML %s patterns and placed durations", key => {
    const source = `<timetable><classes><class id="c" name="IX A"/></classes>
      <subjects><subject id="s" name="Math"/></subjects><teachers><teacher id="t" name="Teacher"/></teachers>
      <lessons><lesson id="l" classids="c" subjectid="s" teacherids="t" periodsperweek="5" ${key}="1+2+2 | 1+1+1+2"/>
      <lesson id="old" classids="c" subjectid="s" teacherids="t" periodsperweek="2" ${key}="2"/></lessons>
      <cards><card lessonid="l" days="100" period="1" durationperiods="1" locked="1"/>
      <card lessonid="l" days="010" period="1" periodspercard="2"/>
      <card lessonid="l" days="001" period="2" durationperiods="2"/></cards></timetable>`;
    const original = parseTimetableXml.parseText(source);
    expect(original.lessons[0].cardPatterns).toEqual([twoDoubles, oneDouble]);
    expect(original.lessons[1].periodsPerCard).toBe(2);
    for (const template of [source, undefined]) {
      const written = writeTimetableXml(original, template);
      const again = parseTimetableXml.parseText(written);
      expect(again.lessons[0].cardPatterns).toEqual([twoDoubles, oneDouble]);
      expect(again.lessons[1].periodsPerCard).toBe(2);
      expect(again.cards.map(c => [c.day, c.period, c.span, c.locked])).toEqual([
        [0, 1, 1, true], [1, 1, 2, undefined], [2, 2, 2, undefined],
      ]);
    }
  });
});

function assertPartialLocks(result, conflict) {
  expect(result.stats).toMatchObject({ placed: 3, unplaced: 1 });
  expect(result.assignment).toContainEqual(expect.objectContaining({ lessonId: "independent" }));
  const doubles = result.assignment.filter(card => card.lessonId === "l" && card.span === 2);
  expect(doubles).toHaveLength(1);
  expect(doubles[0].day).toBe(0);
  expect(conflict === "overlap" ? [1, 2] : [1]).toContain(doubles[0].period);
}

const python = process.env.CHRONEXA_TEST_PYTHON || "python3";
const hasOrTools = spawnSync(python, ["-c", "import ortools"]).status === 0;

function solveWithPython(school) {
  const script = `
import json, sys
from backend.solver_cpsat import build_and_solve
school = json.load(sys.stdin)
print(json.dumps(build_and_solve(school, time_limit_sec=2, num_workers=1, seed=9881, soft=False)))
`;
  return JSON.parse(execFileSync(python, ["-c", script], {
    input: JSON.stringify(school), encoding: "utf8", timeout: 45_000,
  }));
}

describe.skipIf(!hasOrTools)("Python CP-SAT mixed card lengths", () => {
  it("maps Python period rows to one editor card per legacy double", () => {
    const school = patternSchool("fixed");
    delete school.lessons[0].cardPatterns;
    Object.assign(school.lessons[0], { periodsPerWeek: 4, periodsPerCard: 2 });
    const result = cloudSessionResult(school, solveWithPython(school));
    expect(result.stats).toMatchObject({ placed: 2, unplaced: 0 });
    expect(result.assignment).toHaveLength(2);
    expect(coversAllLessons(school, result.assignment)).toBe(true);
  });

  it.each(["out of bounds", "overlap"])("cloud engine partially solves a lock which is %s", conflict => {
    const result = solveWithPython(infeasiblePatternLockSchool(conflict));
    expect(["FEASIBLE", "OPTIMAL"]).toContain(result.stats.cpStatus);
    assertPartialLocks(result, conflict);
  });

  it("keeps the exact starts marked by Add unplaced only", () => {
    const school = alternatePatternWarmStart();
    school.cards = school.cards.map(card => ({ ...card, locked: true, _mppHardLock: true }));
    const result = solveWithPython(school);
    expect(result.stats).toMatchObject({ placed: 4, unplaced: 0 });
    for (const { day, period, span } of school.cards) {
      expect(result.assignment).toContainEqual(expect.objectContaining({ day, period, span }));
    }
  });

  it.each(cases)("cloud engine chooses a feasible whole pattern for %s", (kind, expected) => {
    const school = patternSchool(kind);
    const result = solveWithPython(school);
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.map(c => c.span).sort()).toEqual(expected);
    school.cards = result.assignment;
    for (const c of school.cards) {
      expect(checkPlacement(school, c.lessonId, c.day, c.period, c.classroomId, c).hard).toEqual([]);
    }
    expect(advancedViolations(school)).toEqual([]);
  });
});
