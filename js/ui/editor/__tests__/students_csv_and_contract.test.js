import { describe, it, expect } from "vitest";
import "../../state.js";
import "../../print_preview/templates_registry.js";
import { parseStudentsCsv, applyStudentsCsv } from "../../io/import_students_csv.js";
import "../../print_preview/templates/_helpers.js";
import "../../print_preview/templates/contract_overview.js";

describe("Students CSV — ambiguous names, duplicate IDs, BOM, semicolons, accurate counts", () => {
  const school = () => ({
    classes: [{ id: "c1", name: "XI A", short: "11A" }, { id: "c2", name: "XI B", short: "11B" }],
    subjects: [
      { id: "s_cs1", name: "Computer Science", abbr: "CS" },
      { id: "s_cs2", name: "Cognitive Studies", abbr: "CS" },
      { id: "s_phy", name: "Physics", abbr: "PHY" },
    ],
    students: [{ id: "st1", firstName: "Asha", lastName: "Roy", classId: "c1" }],
    studentSubjects: [{ id: "old1", studentId: "st1", subjectId: "s_phy" }],
  });

  it("flags ambiguous subject abbreviations and preserves existing enrollments without inflating counts", () => {
    const s = school();
    const csv = "\uFEFFid,name,class,subjects\nst1,Asha Roy,11A,CS|PHY\nst2,Ravi Das,11B,s_cs1;PHY";
    const parsed = parseStudentsCsv(csv, s);
    expect(parsed.errors.some(e => e.includes("ambiguous subject"))).toBe(true);
    expect(parsed.students).toHaveLength(2);
    const counts = applyStudentsCsv(s, parsed);
    // st1 skipped enrollments so existing PHY is preserved; st2 applied 2 choices -> counts.enrollments must be 2, not 4!
    expect(counts.enrollments).toBe(2);
    expect(s.studentSubjects.filter(e => e.studentId === "st1").map(e => e.subjectId)).toEqual(["s_phy"]);
    expect(s.studentSubjects.filter(e => e.studentId === "st2").map(e => e.subjectId)).toEqual(["s_cs1", "s_phy"]);
  });

  it("rejects duplicate student IDs in the same CSV and supports semicolon-delimited files", () => {
    const s = school();
    const csv = "id;name;class;subjects\nst9;Neha Singh;11A;PHY\nst9;Neha Duplicate;11B;PHY";
    const parsed = parseStudentsCsv(csv, s);
    expect(parsed.errors.some(e => e.includes("duplicate student id"))).toBe(true);
    expect(parsed.students).toHaveLength(1);
  });
});

describe("Contract overview template — joint-lesson counting & multi-page tiling", () => {
  it("counts joint lessons once per teacher (not multiplied by class count) and tiles wide/tall matrices cleanly", () => {
    const subjects = Array.from({ length: 20 }, (_, i) => ({ id: "s" + i, name: "Sub" + i, abbr: "S" + i }));
    const teachers = [{ id: "t1", name: "Ms. Nutan", abbr: "MN" }];
    const lessons = [
      { id: "l_joint", subjectId: "s0", classIds: ["c1", "c2", "c3"], teacherIds: ["t1"], periodsPerWeek: 2 },
    ];
    const s = { schoolName: "Demo", teachers, subjects, lessons, cards: [] };
    const tpl = window.APP.printTemplates.get("contract_overview");
    const pages = tpl.render(s);
    // 20 subjects with default maxColsPerPage=16 -> 2 tiled pages, each repeating Teacher + Total headers
    expect(pages).toHaveLength(2);
    expect(pages[0].textContent).toContain("Page 1/2");
    expect(pages[1].textContent).toContain("Page 2/2");
    // Joint lesson (2 periods across 3 classes) must count as 2, NOT 6!
    const totalCell = pages[0].querySelector("tbody tr td");
    expect(totalCell.textContent).toBe("2");
    expect(pages[0].textContent).toContain("School total");
  });
});
