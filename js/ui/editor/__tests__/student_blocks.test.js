// Gap #16 phase-1 fixtures: option-block building/validation, clash
// detection, and a 60-student elective school solved with zero clashes.
import { describe, it, expect } from "vitest";
import { buildOptionBlocks, validateOptionBlocks, studentClashes } from "../../../solver/student_blocks.js";
import { solve } from "../../../solver/csp_solver.js";
import { parseStudentsCsv, applyStudentsCsv } from "../../io/import_students_csv.js";
import { electiveSchool, ELECTIVES } from "../../../../tests/fixtures/elective_school.mjs";

describe("option blocks", () => {
  it("builds clash-free blocks for the 60-student fixture", () => {
    const s = electiveSchool();
    expect(s.students).toHaveLength(60);
    const blocks = buildOptionBlocks(s);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(validateOptionBlocks(s, blocks)).toEqual([]);
    const covered = blocks.flatMap((b) => b.subjectIds);
    expect(new Set(covered)).toEqual(new Set(ELECTIVES));
  });

  it("validateOptionBlocks flags a student with two subjects in one block", () => {
    const s = electiveSchool();
    const bad = [{ id: "block-1", name: "Block 1", subjectIds: ["phy", "cs"] }];
    const clashes = validateOptionBlocks(s, bad);
    expect(clashes.length).toBeGreaterThan(0);
    expect(clashes[0].subjectIds.sort()).toEqual(["cs", "phy"]);
  });

  it("studentClashes finds double-bookings in a placed timetable", () => {
    const s = electiveSchool();
    s.cards = [
      { lessonId: "c1-phy", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "c1-cs", day: 0, period: 1, classroomId: "r1" },
    ];
    const clashes = studentClashes(s);
    expect(clashes.length).toBeGreaterThan(0);
    expect(clashes[0].day).toBe(0);
    expect(clashes[0].period).toBe(1);
  });

  it("JS CSP solves the 60-student fixture with zero student clashes", () => {
    const s = electiveSchool();
    s.optionBlocks = buildOptionBlocks(s);
    const res = solve(s, { timeLimitSec: 30, seed: 11 });
    const total = s.lessons.reduce((n, l) => n + l.periodsPerWeek, 0);
    expect(res.assignment.length).toBeGreaterThanOrEqual(Math.floor(total * 0.95));
    expect(studentClashes(s, res.assignment)).toEqual([]);
  });
});

describe("students CSV import", () => {
  it("parses id/class/subjects and reports unknown subjects", () => {
    const s = electiveSchool();
    const text = [
      "id,name,class,subjects",
      "sx1,Ada Lovelace,XI A,phy;cs",
      "sx2,Alan Turing,XI B,chem|bio",
      "sx3,Bad Row,XI A,wizardry",
    ].join("\n");
    const parsed = parseStudentsCsv(text, s);
    expect(parsed.students).toHaveLength(3);
    expect(parsed.errors.join(" ")).toContain("wizardry");
    const counts = applyStudentsCsv(s, parsed);
    expect(counts.students).toBe(3);
    expect(s.studentSubjects.some((e) => e.studentId === "sx1" && e.subjectId === "phy")).toBe(true);
    expect(s.students.find((x) => x.id === "sx2").firstName).toBe("Alan");
  });
});
