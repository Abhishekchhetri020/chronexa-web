import { execFileSync, spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { solve } from "../js/solver/csp_solver.js";
import { checkPlacement } from "../js/solver/constraints.js";
import { advancedViolations } from "../js/solver/relation_enforcer.js";
import { parseCardPatterns } from "../js/solver/card_patterns.js";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../js/xml/write_timetable_xml.js";
import { oneDouble, parallelPatternSchool, patternSchool, twoDoubles } from "./fixtures/card-patterns.js";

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

const python = process.env.CHRONEXA_TEST_PYTHON || "python3";
const hasOrTools = spawnSync(python, ["-c", "import ortools"]).status === 0;

describe.skipIf(!hasOrTools)("Python CP-SAT mixed card lengths", () => {
  it.each(cases)("cloud engine chooses a feasible whole pattern for %s", (kind, expected) => {
    const school = patternSchool(kind);
    const script = `
import json, sys
from backend.solver_cpsat import build_and_solve
school = json.load(sys.stdin)
print(json.dumps(build_and_solve(school, time_limit_sec=2, num_workers=1, seed=9881, soft=False)))
`;
    const result = JSON.parse(execFileSync(python, ["-c", script], {
      input: JSON.stringify(school), encoding: "utf8", timeout: 20_000,
    }));
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.map(c => c.span).sort()).toEqual(expected);
    school.cards = result.assignment;
    for (const c of school.cards) {
      expect(checkPlacement(school, c.lessonId, c.day, c.period, c.classroomId, c).hard).toEqual([]);
    }
    expect(advancedViolations(school)).toEqual([]);
  });
});
