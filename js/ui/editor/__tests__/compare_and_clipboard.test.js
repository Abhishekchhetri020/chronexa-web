import { describe, it, expect, beforeEach } from "vitest";
import "../../state.js";
import "../../io/compare_files.js";
import "../../io/import_clipboard.js";

describe("Compare versions & Clipboard import", () => {
  const baseSchool = () => ({
    schoolName: "Current",
    teachers: [{ id: "t1", name: "Ms. Nutan", abbr: "MN" }],
    classes: [{ id: "c1", name: "I A" }],
    subjects: [{ id: "s1", name: "Maths", abbr: "MAT" }],
    classrooms: [{ id: "r1", name: "Lab 1", capacity: 30 }],
    lessons: [{ id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1 }],
    cards: [{ lessonId: "l1", day: 0, period: 1 }],
  });

  beforeEach(() => {
    window.APP.school = baseSchool();
  });

  it("diffSchools reports 1-indexed periods, readable labels, and zero-change state", () => {
    const a = baseSchool();
    const same = window.APP.io.diffSchools(a, baseSchool());
    expect(same.summary.totalChanges).toBe(0);

    const b = baseSchool();
    b.cards[0] = { lessonId: "l1", day: 2, period: 4 };
    const diff = window.APP.io.diffSchools(a, b);
    expect(diff.cards.moved).toHaveLength(1);
    expect(diff.cards.moved[0].from).toEqual({ day: 0, period: 1 });
    expect(diff.cards.moved[0].to).toEqual({ day: 2, period: 4 });
    expect(diff.cards.moved[0].label).toContain("Maths");
    expect(diff.cards.moved[0].label).toContain("I A");
    expect(diff.cards.moved[0].classId).toBe("c1");
  });

  it("compareSchools rejects corrupt baseline without modifying current timetable", () => {
    const before = JSON.stringify(window.APP.school);
    expect(window.APP.io.compareSchools(null)).toBeNull();
    expect(window.APP.io.compareSchools({ broken: true })).toBeNull();
    expect(JSON.stringify(window.APP.school)).toBe(before);
  });

  it("ImportClipboard validates headers, catches malformed rows, and supports forced entity kind", () => {
    const ok = window.ImportClipboard.validateTable("Teacher\tShort\nMs. Asha\tAS\nMr. Ravi\tRV");
    expect(ok.ok).toBe(true);
    expect(ok.kind).toBe("teachers");
    expect(ok.rows).toHaveLength(2);

    const badCols = window.ImportClipboard.validateTable("Teacher\tShort\nMs. Asha");
    expect(badCols.ok).toBe(false);
    expect(badCols.error).toContain("Row 2");

    const forced = window.ImportClipboard.validateTable("Title\tCode\nPhysics\tPHY", "subjects");
    expect(forced.ok).toBe(true);
    expect(forced.kind).toBe("subjects");
  });
});
