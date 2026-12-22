// "Class teacher in period 1": the solver, the checker and the early warning
// must agree on what can be filled.
import { describe, expect, it } from "vitest";
import "../js/ui/components/verification_panel_pro.js";
import { classTeacherLoad, classTeacherShortfall } from "../js/solver/class_teacher_rule.js";
import * as constraints from "../js/solver/constraints.js";
import { conflictGroups } from "../js/ui/solver_ui/conflict_groups.js";
import { __test_internals as engine, solve } from "../js/solver/csp_solver.js";

window.SolverConstraints = constraints;
const DAYS = 6, PERIODS = 3;
const firstOff = Array.from({ length: DAYS }, () => [2, 0, 0]);
function makeSchool({ hindi = 5, sportsOff = true, mode = "mandatory" } = {}) {
  const lesson = (id, subjectId, teacherId, periodsPerWeek, groupIds = []) =>
    ({ id, subjectId, classIds: ["c"], teacherIds: [teacherId], groupIds, periodsPerWeek, periodsPerCard: 1, lessonLength: 1 });
  return {
    daysPerWeek: DAYS, periodsPerDay: PERIODS, cards: [], classrooms: [],
    bell: { periods: [1, 2, 3].map(index => ({ index, isTeaching: true })) },
    teachers: [{ id: "ct", name: "Mr. Nikhil" }, { id: "urdu", name: "Urdu T" }, { id: "x", name: "Maths T" }],
    classes: [{ id: "c", name: "IX A", _teacherId: "ct",
      constraints: { teacherPositionMode: mode, classTeacherPos: [[Array(DAYS).fill("100")]] } },
    { id: "floor", name: "1st Floor", constraints: { teacherPositionMode: mode, classTeacherPos: [[Array(DAYS).fill("100")]] } }],
    subjects: [{ id: "hi", name: "HINDI" }, { id: "ur", name: "URDU" }, { id: "ma", name: "MATHS" },
      { id: "sp", name: "SPORTS", ...(sportsOff ? { timeOff: firstOff } : {}) }],
    groups: [{ id: "g1", classId: "c", divisionTag: 1 }, { id: "g2", classId: "c", divisionTag: 1 }],
    lessons: [lesson("H", "hi", "ct", hindi, ["g1"]), lesson("U", "ur", "urdu", hindi, ["g2"]),
      lesson("S", "sp", "ct", 2), lesson("M", "ma", "x", DAYS * PERIODS - hindi - 2)],
    relations: [{ id: "r", typ: "n_18", lessonids: ["H", "U"], classids: ["c"] }],
  };
}
const check = school => window.VerificationPro.collectViolations(school);
const mornings = n => Array.from({ length: n }, (_, day) => ["H", "U"].map(lessonId => ({ lessonId, day, period: 1 }))).flat();

describe("class teacher periods", () => {
  it("counts only lessons that may use the marked period", () => {
    const school = makeSchool();
    expect(classTeacherLoad(school, school.classes[0])).toMatchObject({ lessons: 5, fillable: 5 });
    expect(classTeacherShortfall(school, school.classes[0])).toContain("Mr. Nikhil has 5 lessons");
    const open = makeSchool({ sportsOff: false });
    expect(classTeacherShortfall(open, open.classes[0])).toBeNull();
    open.teachers[0].timeOff = Array.from({ length: DAYS }, (_, d) => [d === 3 ? 2 : 0, 0, 0]);
    expect(classTeacherLoad(open, open.classes[0])).toMatchObject({ fillable: 5, dead: [{ day: 3, period: 1 }] });
  });

  it("does not flag the group taught beside the class teacher, or a row without one", () => {
    const school = makeSchool({ hindi: 6 });
    school.cards = mornings(6);
    expect(check(school).filter(v => /class teacher/i.test(v.message))).toEqual([]);
    // Even before the class teacher's half is placed, Urdu belongs there.
    school.cards = [];
    expect(window.SolverConstraints.checkPlacement(school, "U", 0, 1, null).hard).toEqual([]);
    expect(window.SolverConstraints.checkPlacement(school, "M", 0, 1, null).hard).toHaveLength(1);
  });

  it("counts a missed morning once", () => {
    const school = makeSchool({ hindi: 6 });
    school.cards = [...mornings(5), { lessonId: "M", day: 5, period: 1 }];
    const hits = check(school).filter(v => /class teacher/i.test(v.message));
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ severity: "hard", entity: "IX A" });
  });

  it("notes a morning nobody can fill, and still reports the ones that could be", () => {
    const school = makeSchool();
    school.cards = [...mornings(5), { lessonId: "M", day: 5, period: 1 }];
    let groups = conflictGroups(check(school));
    expect(groups.conflicts).toEqual([]);
    expect(groups.notes).toMatchObject([{ count: 1, where: "IX A" }]);
    school.cards = [...mornings(3), ...[3, 4, 5].map(day => ({ lessonId: "M", day, period: 1 }))];
    groups = conflictGroups(check(school));
    expect(groups.conflicts).toMatchObject([{ label: "Class teacher missing", count: 2, where: "IX A (2)" }]);
    expect(groups.notes).toMatchObject([{ count: 1 }]);
  });

  it("places every lesson when one morning cannot have the class teacher", () => {
    const school = makeSchool();
    const result = solve(school, { timeLimitSec: 3, seed: 42 });
    expect(result.stats.unplaced).toBe(0);
    const first = result.assignment.filter(c => c.period === 1 && c.lessonId === "H");
    expect(new Set(first.map(c => c.day)).size).toBe(5);
    school.cards = result.assignment;
    expect(conflictGroups(check(school)).conflicts).toEqual([]);
  });

  it("keeps the other mornings strict when time off closes one", () => {
    const school = makeSchool({ hindi: 6, sportsOff: true });
    school.lessons[0].periodsPerWeek = school.lessons[1].periodsPerWeek = 7;
    school.teachers[0].timeOff = Array.from({ length: DAYS }, (_, d) => [d === 3 ? 2 : 0, 0, 0]);
    const m = engine.buildModel(school);
    expect(Array.from({ length: DAYS }, (_, d) => m.classTeacherPosMask[d * PERIODS])).toEqual([2, 2, 2, 1, 2, 2]);
  });
});
