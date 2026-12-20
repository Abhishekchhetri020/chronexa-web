import { describe, it, expect, beforeEach } from "vitest";
import "../../state.js";
import { alignedTable } from "../related.js";
import "../../components/inputted_constraints_dialog.js";

describe("Related time-aligned view & Constraint inventory", () => {
  const makeSchool = () => {
    const s = {
      daysPerWeek: 2,
      bell: { periods: [{ index: 1, label: "P1" }, { index: 2, label: "P2" }, { index: 3, label: "P3" }] },
      subjects: [{ id: "s1", name: "Maths", abbr: "MAT" }, { id: "s2", name: "Hindi", abbr: "HIN" }],
      teachers: [{ id: "t1", name: "Ms. Nutan", constraints: { maxGapsPerWeek: 2 } }],
      classes: [{ id: "c1", name: "I A" }],
      classrooms: [{ id: "r1", name: "Room 101" }],
      teacherDefaults: { maxConsecutivePeriods: 5 },
      lessons: [
        { id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], preferredRoomId: "r1", periodsPerWeek: 1 },
        { id: "l2", subjectId: "s2", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1 },
      ],
      cards: [
        { lessonId: "l1", day: 0, period: 1, classroomId: "r1" },
        { lessonId: "l2", day: 1, period: 2 },
      ],
      relations: [],
    };
    s._idx = {
      lessonById: Object.fromEntries(s.lessons.map(l => [l.id, l])),
      subjectById: Object.fromEntries(s.subjects.map(x => [x.id, x])),
      teacherById: Object.fromEntries(s.teachers.map(x => [x.id, x])),
      classById: Object.fromEntries(s.classes.map(x => [x.id, x])),
      classroomById: Object.fromEntries(s.classrooms.map(x => [x.id, x])),
    };
    return s;
  };

  beforeEach(() => {
    window.Editor = { displayPeriods: s => s.bell.periods };
  });

  it("alignedTable stacks related teacher, class, and room rows on shared period columns", () => {
    const s = makeSchool();
    const card = s.cards[0];
    const rowsSpec = [
      { title: "Teacher · Ms. Nutan", matches: (_, l) => l.teacherIds.includes("t1") },
      { title: "Class · I A", matches: (_, l) => l.classIds.includes("c1") },
      { title: "Room · Room 101", matches: (c, l) => (c.classroomId || l.preferredRoomId) === "r1" },
    ];
    const dayTable = alignedTable(s, card, rowsSpec, { allDays: false });
    expect(dayTable.tBodies[0].rows).toHaveLength(3);
    // Header has corner + 3 periods = 4 columns
    expect(dayTable.tHead.rows[0].cells).toHaveLength(4);
    expect(dayTable.querySelectorAll('td[aria-current="true"]')).toHaveLength(3);

    const weekTable = alignedTable(s, card, rowsSpec, { allDays: true });
    // 2 days * 3 periods + corner = 7 columns
    expect(weekTable.tHead.rows[0].cells).toHaveLength(7);
  });

  it("collectConstraints distinguishes school defaults from configured rules and attaches gridNav", () => {
    const s = makeSchool();
    const items = window.InputtedConstraintsDialog.collectConstraints(s);
    const def = items.find(i => i.kind === "Default");
    expect(def).toBeTruthy();
    expect(def.target).toContain("School default");
    const teacherRule = items.find(i => i.kind === "Rule" && i.target.includes("Ms. Nutan"));
    expect(teacherRule).toBeTruthy();
    expect(teacherRule.gridNav).toEqual({ perspective: "teacher", id: "t1" });
    const roomRule = items.find(i => i.kind === "Room");
    expect(roomRule?.gridNav).toEqual({ perspective: "class", id: "c1" });
  });
});

import { cardDisplay } from "../../components/view_display.js";

describe("Saved views display fields", () => {
  it("renders building, section number, and student count fields", () => {
    const school = {
      buildings: [{ id: "b1", name: "Science Wing" }],
      subjects: [{ id: "s1", name: "Physics", abbr: "PHY", color: "#2266aa" }],
      teachers: [{ id: "t1", name: "Mr. Sen", abbr: "SN", color: "#aa5522" }],
      classes: [{ id: "c1", name: "XI A" }],
      classrooms: [{ id: "r1", name: "Lab 1", buildingId: "b1" }],
      groups: [{ id: "g1", name: "Group 1", studentCount: 24 }],
      lessons: [],
      cards: [],
    };
    const lesson = { id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], groupIds: ["g1"], seminarSection: 2, periodsPerWeek: 4 };
    const card = { lessonId: "l1", day: 0, period: 1, classroomId: "r1" };
    const out = cardDisplay(school, lesson, card, { fields: ["building", "section", "students"], colors: ["subject", "teacher"] });
    expect(out.lines).toEqual(["Science Wing", "Sec 2", "24 students"]);
    expect(out.background).toContain("#2266aa");
    expect(out.background).toContain("#aa5522");
  });
});
