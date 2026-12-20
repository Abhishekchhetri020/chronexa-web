import { describe, it, expect } from "vitest";
import { setStudentSubjects, removeStudentEnrollments } from "../../entities/students.js";

describe("Manual student enrollment editing (setStudentSubjects / removeStudentEnrollments)", () => {
  it("adds, preserves existing IDs, deduplicates, and removes unchecked subjects without affecting other students", () => {
    const school = {
      students: [{ id: "st1", firstName: "Asha" }, { id: "st2", firstName: "Ravi" }],
      studentSubjects: [
        { id: "keep-phy", studentId: "st1", subjectId: "phy" },
        { id: "drop-bio", studentId: "st1", subjectId: "bio" },
        { id: "other-stu", studentId: "st2", subjectId: "bio" },
      ],
    };

    const res = setStudentSubjects(school, "st1", ["phy", "chem", "phy"]);
    expect(res).toEqual(["phy", "chem"]);

    const st1 = school.studentSubjects.filter(e => e.studentId === "st1");
    expect(st1.map(e => e.subjectId)).toEqual(["phy", "chem"]);
    // Retained subject keeps its original enrollment record id
    expect(st1.find(e => e.subjectId === "phy").id).toBe("keep-phy");
    // Other student's enrollments are untouched
    expect(school.studentSubjects.filter(e => e.studentId === "st2")).toEqual([
      { id: "other-stu", studentId: "st2", subjectId: "bio" },
    ]);
  });

  it("removes all enrollments for a deleted student while preserving other students", () => {
    const school = {
      studentSubjects: [
        { id: "e1", studentId: "st1", subjectId: "phy" },
        { id: "e2", studentId: "st1", subjectId: "chem" },
        { id: "e3", studentId: "st2", subjectId: "phy" },
      ],
    };
    expect(removeStudentEnrollments(school, "st1")).toBe(2);
    expect(school.studentSubjects).toEqual([{ id: "e3", studentId: "st2", subjectId: "phy" }]);
  });
});
