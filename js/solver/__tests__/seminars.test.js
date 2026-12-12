import { describe, it, expect } from "vitest";
import { assignSeminars, seminarViolations } from "../seminars.js";
import { advancedViolations } from "../advanced_violations.js";
import { studentClashes } from "../student_blocks.js";

function fixture(n = 1, subjects = ["a", "b"]) {
  const students = Array.from({ length: n }, (_, i) => ({ id: "s" + i, classId: "c" }));
  const lessons = ["a1","a2","b1","b2"].map(id => ({
    id, seminarGroup: id[1], subjectId: id[0], teacherIds: ["t" + id[1]], periodsPerWeek: 1,
  }));
  return { students, lessons, studentSubjects: students.flatMap(s => subjects.map(subjectId => ({ studentId: s.id, subjectId }))),
    cards: lessons.map((l, i) => ({ lessonId: l.id, day: 0, period: i + 1 })) };
}

function run(s) {
  const result = assignSeminars(s);
  for (const l of s.lessons) if (l.seminarGroup) l.seminarStudentIds = result.rosters.get(l.id);
  return result;
}

describe("seminar rosters", () => {
  it("balances available sections, deduplicates choices and respects imported and edited caps", () => {
    const s = fixture(9, ["a", "a"]);
    s.lessons[0]._capacityRaw = "4";
    s.lessons[1].maxstudents = 4;
    const { rosters, unassigned } = run(s);
    expect(rosters.get("a1")).toHaveLength(4);
    expect(rosters.get("a2")).toHaveLength(4);
    expect(unassigned).toEqual([{ studentId: "s8", subjectId: "a", reason: "Section full" }]);
    s.lessons[0].maxstudents = 2;
    expect(advancedViolations(s).map(v => v.typ)).toEqual(["full", "missing"]);
  });

  it("checks every occurrence, class lessons and spans, then detects edits", () => {
    const s = fixture();
    s.lessons.push({ id: "math", classIds: ["c"], subjectId: "math" });
    s.cards.push({ lessonId: "math", day: 1, period: 1, span: 2 }, { lessonId: "a1", day: 1, period: 2 });
    s.cards[1].span = 2;
    expect(run(s).unassigned).toEqual([]);
    expect(s.lessons.map(l => l.seminarStudentIds)).toEqual([[], ["s0"], [], ["s0"], undefined]);
    expect(studentClashes(s)).toEqual([]);
    s.cards[3].period = 3;
    expect(advancedViolations(s).map(v => v.typ)).toContain("clash");
  });

  it("allows a later choice to fill a gap and skips bell breaks", () => {
    const s = fixture();
    s.seminarMaxGaps = 0;
    s.lessons.push({ id: "math", classIds: ["c"] });
    s.cards.push({ lessonId: "math", day: 0, period: 5 });
    s.bell = { periods: [{ index: 4, isTeaching: false }] };
    s.cards.splice(3, 1);
    expect(run(s).rosters.get("a2")).toEqual(["s0"]);
    s.bell.periods = [];
    expect(seminarViolations(s).map(v => v.typ)).toContain("gaps");
    expect(run(s).unassigned[0].reason).toContain("gap");
  });

  it("handles absent, partially placed and class-ineligible sections", () => {
    const s = fixture(1, ["a", "b", "z"]);
    s.lessons[0].classIds = ["other"];
    s.lessons[1].periodsPerWeek = 2;
    expect(run(s).unassigned.map(u => u.reason)).toEqual(["Section not fully scheduled", "No eligible section"]);
  });

  it("balances unconstrained choices and reports only genuine clashes across slices", () => {
    const s = fixture(11);
    s.cards.forEach((c, i) => { c.period = 1; c.weeks = i < 2 ? "10" : "01"; });
    const { rosters, unassigned } = run(s);
    expect(unassigned).toEqual([]);
    expect([...rosters.values()].map(ids => ids.length)).toEqual([6, 5, 6, 5]);
    expect(advancedViolations(s)).toEqual([]);
  });

  it("only suggests feasible balance moves on review and never counts them as hard conflicts", () => {
    const s = fixture(3, ["a"]);
    s.lessons[0].seminarStudentIds = ["s0", "s1", "s2"];
    const review = () => seminarViolations(s, { reviewBalance: true });
    expect(review()[0].typ).toBe("balance");
    expect(advancedViolations(s)).toEqual([]);
    s.lessons[1].classIds = ["other"];
    expect(review()).toEqual([]);
  });

  it("reserves scarce seats for constrained students", () => {
    const s = fixture(2, ["a"]);
    s.students[1].classId = "other";
    s.lessons[0].maxstudents = 1;
    s.lessons[1].classIds = ["c"];
    expect(run(s).rosters.get("a1")).toEqual(["s1"]);
  });

  it.each([
    ["a_2", {}, "b2"], ["a_35", {}, "b2"], ["a_62", {}, "b1"],
    ["a_65", { teacherids: ["t2"] }, "b1"], ["a_66", { teacherids: ["t1"] }, "b1"],
    ["a_44", { subjectids: ["a"], subject2ids: ["b"] }, "b1"],
    ["a_45", { subjectids: ["a"], subject2ids: ["b"] }, "b1"],
    ["a_46", {}, "b2"], ["a_47", {}, "b1"],
    ["a_53", { param1: 1 }, "b1"],
  ])("enforces and verifies %s", (typ, filters, invalid) => {
    const s = fixture();
    s.relations = [{ typ, ...filters }];
    s.lessons.forEach(l => { l.terms = l.seminarGroup === "1" ? "10" : "01"; });
    const result = run(s);
    expect(result.unassigned).toHaveLength(typ === "a_53" ? 1 : 0);
    expect(advancedViolations(s).map(v => v.typ)).not.toContain(typ);
    for (const l of s.lessons) l.seminarStudentIds = [typ === "a_45" ? "a2" : "a1", invalid].includes(l.id) ? ["s0"] : [];
    expect(advancedViolations(s).map(v => v.typ)).toContain(typ);
    s.relations[0].disabled = true;
    expect(advancedViolations(s).map(v => v.typ)).not.toContain(typ);
  });

  it("checks a_52 only after all selected courses and honors class filters", () => {
    const s = fixture();
    s.relations = [{ typ: "a_52", param1: 2, classids: ["c"] }];
    expect(run(s).unassigned).toEqual([]);
    s.cards.length = 2;
    expect(run(s).unassigned[0].reason).toMatch(/Minimum/);
    expect(advancedViolations(s).map(v => v.typ)).toContain("a_52");
    s.relations[0].classids = ["other"];
    expect(run(s).unassigned).toHaveLength(1);
  });
});
