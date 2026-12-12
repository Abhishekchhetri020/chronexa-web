// Gap #16 phase-1 fixtures: option-block building/validation, clash
// detection, and a 60-student elective school solved with zero clashes.
import { describe, it, expect } from "vitest";
import { buildOptionBlocks, validateOptionBlocks, studentClashes, studentIndexesForLesson } from "../../../solver/student_blocks.js";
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

describe("audit fixes: tagging and clashes", () => {
  it("duplicate enrollment rows do not duplicate student indexes", () => {
    const s = electiveSchool();
    const phy = s.lessons.find((l) => l.id === "c1-phy");
    const before = studentIndexesForLesson(s, phy);
    s.studentSubjects.push({ id: "dup1", studentId: before[0] != null ? s.students[before[0]].id : "s1", subjectId: "phy" });
    const after = studentIndexesForLesson(s, phy);
    expect(after).toEqual(before);
    expect(new Set(after).size).toBe(after.length);
  });

  it("explicit lesson.studentIds win over enrollment tagging", () => {
    const s = electiveSchool();
    const phy = { ...s.lessons.find((l) => l.id === "c1-phy"), studentIds: ["s2", "s1", "s2"] };
    expect(studentIndexesForLesson(s, phy)).toEqual([1, 0]);
  });

  it("slice-disjoint double-bookings are not clashes", () => {
    const s = electiveSchool();
    s.weeksDefs = [{ id: "wa", bits: "10" }, { id: "wb", bits: "01" }];
    const phy = s.lessons.find((l) => l.id === "c1-phy");
    const cs = s.lessons.find((l) => l.id === "c1-cs");
    phy.weeksDefId = "wa";
    cs.weeksDefId = "wb";
    s.cards = [
      { lessonId: "c1-phy", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "c1-cs", day: 0, period: 1, classroomId: "r1" },
    ];
    expect(studentClashes(s)).toEqual([]);
    cs.weeksDefId = "wa";
    expect(studentClashes(s).length).toBeGreaterThan(0);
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

  it("rows with unknown or blank subjects keep existing enrollments", () => {
    const s = electiveSchool();
    const victim = s.students[0];
    const before = s.studentSubjects.filter((e) => e.studentId === victim.id).length;
    expect(before).toBeGreaterThan(0);
    const text = [
      "id,name,class,subjects",
      `${victim.id},Victim Row,XI A,wizardry`,
      `sx9,Blank Row,XI A,`,
    ].join("\n");
    const parsed = parseStudentsCsv(text, s);
    applyStudentsCsv(s, parsed);
    expect(s.studentSubjects.filter((e) => e.studentId === victim.id)).toHaveLength(before);
    expect(s.studentSubjects.some((e) => e.studentId === "sx9")).toBe(false);
  });
});
