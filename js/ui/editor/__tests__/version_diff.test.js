// Gap #17 fixtures: entity diff, itemised summary, per-entity grid diff.
import { describe, it, expect } from "vitest";
import { diffSchools, diffEntities, entitySummary, gridDiffForEntity } from "../../components/version_history.js";

function school(over = {}) {
  return {
    schoolName: "Diff fixture",
    daysPerWeek: 3,
    bell: { periods: [1, 2, 3].map((i) => ({ index: i, isTeaching: true })) },
    subjects: [{ id: "mat", name: "Maths", abbr: "MAT" }],
    teachers: [{ id: "t1", name: "T1" }],
    classes: [{ id: "c1", name: "5A" }],
    classrooms: [{ id: "r1", name: "R1" }],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
      { id: "L2", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
    ],
    relations: [{ typ: "n_1", subjectids: ["mat"], classids: ["c1"] }],
    cards: [
      { lessonId: "L1", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "L2", day: 1, period: 2, classroomId: "r1" },
    ],
    ...over,
  };
}

describe("version diff (gap #17)", () => {
  it("diffEntities reports added/removed/changed per collection", () => {
    const before = school();
    const after = school({
      classes: [{ id: "c1", name: "5A" }, { id: "c2", name: "5B" }, { id: "c3", name: "5C" }, { id: "c4", name: "5D" }],
      teachers: [{ id: "t1", name: "Renamed One" }],
      relations: [
        { typ: "n_1", subjectids: ["mat"], classids: ["c1"] },
        { typ: "n_2", subjectids: ["mat"], classids: ["c1"] },
      ],
      cards: before.cards.map(c => ({ ...c })),
    });
    delete after.teachers[0].subjects;
    const ed = diffEntities(before, after);
    expect(ed.classes.added.map(r => r.id)).toEqual(["c2", "c3", "c4"]);
    expect(ed.teachers.changed).toHaveLength(1);
    expect(ed.teachers.changed[0].id).toBe("t1");
    expect(ed.relations.added).toHaveLength(1);
    expect(ed.relations.removed).toHaveLength(0);
    expect(ed.lessons.changed).toHaveLength(0);
  });

  it("entitySummary reads like the spec example", () => {
    const before = school();
    const after = school({
      classes: [{ id: "c1", name: "5A" }, { id: "c2", name: "5B" }, { id: "c3", name: "5C" }, { id: "c4", name: "5D" }],
      lessons: [
        ...before.lessons,
        { id: "L3", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 },
      ],
      relations: [
        { typ: "n_1", subjectids: ["mat"], classids: ["c1"] },
        { typ: "n_2", subjectids: ["mat"], classids: ["c1"] },
        { typ: "n_3", subjectids: ["mat"], classids: ["c1"] },
      ],
      // L1 moved Mon P1 -> Tue P2; L2 unchanged
      cards: [
        { lessonId: "L1", day: 1, period: 2, classroomId: "r1" },
        { lessonId: "L2", day: 1, period: 2, classroomId: "r1" },
      ],
    });
    const cardDiff = diffSchools(before, after);
    const summary = entitySummary(before, after, cardDiff);
    expect(summary).toContain("+3 classes");
    expect(summary).toContain("+1 lesson,");
    expect(summary).toContain("1 lesson moved");
    expect(summary).toContain("+2 rules between lessons");
  });

  it("identical schools summarise as No changes", () => {
    const s = school();
    expect(entitySummary(s, structuredClone(s), diffSchools(s, structuredClone(s)))).toBe("No changes");
  });

  it("gridDiffForEntity marks added/removed/changed cells for a class", () => {
    const before = school();
    const after = school({
      cards: [
        { lessonId: "L1", day: 1, period: 2, classroomId: "r1" }, // moved Mon P1 -> Tue P2
        { lessonId: "L2", day: 1, period: 2, classroomId: "r1" }, // unchanged cell, same slot as L1 arrives
      ],
    });
    const g = gridDiffForEntity(before, after, "class", "c1");
    const cell = (d, p) => g.cells.find(c => c.day === d && c.period === p);
    expect(cell(0, 1).status).toBe("removed");
    expect(cell(1, 2).status).toBe("changed");
    expect(cell(1, 2).before).toEqual(["L2"]);
    expect(cell(1, 2).after).toEqual(expect.arrayContaining(["L1", "L2"]));
  });

  it("gridDiffForEntity draws double spans (second period not blank)", () => {
    // Solver cards are one row per double occurrence (start period only);
    // the grid must still mark the tail period occupied.
    const dbl = (cards) => {
      const s = school({ cards });
      s.lessons = [{ id: "D", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2, periodsPerCard: 2 }];
      return s;
    };
    const before = dbl([{ lessonId: "D", day: 2, period: 1, classroomId: "r1" }]);
    const after = dbl([]);
    const g = gridDiffForEntity(before, after, "class", "c1");
    const cell = (d, p) => g.cells.find(c => c.day === d && c.period === p);
    expect(cell(2, 1).status).toBe("removed");
    expect(cell(2, 2).status).toBe("removed"); // tail period of the double
    // Per-period rows (imported shape) give the same occupied cells.
    const before2 = dbl([
      { lessonId: "D", day: 2, period: 1, classroomId: "r1" },
      { lessonId: "D", day: 2, period: 2, classroomId: "r1" },
    ]);
    const g2 = gridDiffForEntity(before2, after, "class", "c1");
    const cell2 = (d, p) => g2.cells.find(c => c.day === d && c.period === p);
    expect(cell2(2, 1).status).toBe("removed");
    expect(cell2(2, 2).status).toBe("removed");
    expect(cell2(2, 3)).toBeUndefined();
  });

  it("gridDiffForEntity works for teachers too", () => {
    const before = school();
    const after = school({
      cards: [
        { lessonId: "L1", day: 0, period: 3, classroomId: "r1" },
        { lessonId: "L2", day: 1, period: 2, classroomId: "r1" },
      ],
    });
    const g = gridDiffForEntity(before, after, "teacher", "t1");
    const added = g.cells.find(c => c.day === 0 && c.period === 3);
    expect(added.status).toBe("added"); // P3 was empty before; L1 moved in
    expect(added.after).toEqual(["L1"]);
  });
});
