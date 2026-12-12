// Gaps #15/#2 fixtures: live contract totals + Advisor pre-generation checks.
import { describe, it, expect } from "vitest";
import { Advisor } from "../../components/advisor.js";
import { teacherContractRows } from "../../entities/contract_totals.js";

const BELL = { periods: [1, 2, 3].map((i) => ({ index: i, isTeaching: true })) };

function base(over = {}) {
  return {
    daysPerWeek: 2, periodsPerDay: 3, bell: BELL,
    subjects: [{ id: "mat", name: "Maths" }, { id: "geo", name: "Geom" }],
    teachers: [
      { id: "t1", name: "Ann", subjects: ["mat"], timeOff: {} },
      { id: "t2", name: "Bob", subjects: ["geo"], timeOff: {} },
    ],
    classes: [{ id: "c1", name: "5A" }],
    classrooms: [{ id: "r1", name: "R1", tags: [] }],
    groups: [],
    lessons: [
      { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2 },
    ],
    relations: [], cards: [], classroomsupervisions: [],
    ...over,
  };
}

const kinds = (school) => Advisor.collectSuggestions(school, { includeIgnored: true })
  .filter((f) => f.section === "model")
  .map((f) => f.kind);

describe("Advisor new checks (gap #2)", () => {
  it("flags unequal division counts with fix + jump", () => {
    const s = base({
      groups: [
        { id: "g1", classId: "c1", divisionTag: 1 },
        { id: "g2", classId: "c1", divisionTag: 1 },
      ],
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2, groupIds: ["g1"] },
        { id: "L2", subjectId: "mat", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1, groupIds: ["g2"] },
      ],
    });
    const all = Advisor.collectSuggestions(s, { includeIgnored: true });
    const f = all.find(x => x.kind === "division-unequal");
    expect(f).toBeTruthy();
    expect(f.fix).toMatch(/Equalise/);
    expect(f.jump.kind).toBe("lessons");
  });

  it("flags mixed single/double lengths in one subject", () => {
    const s = base({
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2 },
        { id: "L2", subjectId: "mat", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 2, periodsPerCard: 2, isLabDouble: true },
      ],
    });
    expect(kinds(s)).toContain("mixed-lengths");
  });

  it("teacher over-commit counts duty slots against availability", () => {
    const s = base({
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 5 },
      ],
      classroomsupervisions: [
        { id: "s1", classroomid: "r1", teacherid: "t1", day: 0, period: 1 },
        { id: "s2", classroomid: "r1", teacherid: "t1", day: 1, period: 2 },
      ],
    });
    const all = Advisor.collectSuggestions(s, { includeIgnored: true });
    const f = all.find(x => x.kind === "teacher-overload");
    expect(f).toBeTruthy();
    expect(f.details.dutySlots).toBe(2);
    expect(f.text).toContain("duty");
  });

  it("flags contract max breach", () => {
    const s = base({
      teachers: [{ id: "t1", name: "Ann", subjects: ["mat"], maxPeriodsPerWeek: 1, timeOff: {} }],
      lessons: [{ id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 3 }],
    });
    const all = Advisor.collectSuggestions(s, { includeIgnored: true });
    expect(all.some(x => x.kind === "teacher-contract")).toBe(true);
  });

  it("class overload counts an n_18 parallel set once", () => {
    const s = base({
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 5 },
        { id: "L2", subjectId: "geo", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 3 },
        { id: "L3", subjectId: "geo", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 3 },
      ],
      relations: [{ id: "p1", typ: "n_18", classids: ["c1"], lessonids: ["L2", "L3"] }],
    });
    const all = Advisor.collectSuggestions(s, { includeIgnored: true });
    const f = all.find(x => x.kind === "class-overload");
    expect(f).toBeTruthy();
    expect(f.details.load).toBe(8); // 5 + max(3,3), not 5+3+3
  });

  it("flags tagged room pool demand over supply", () => {
    const s = base({
      classrooms: [{ id: "lab1", name: "Lab", tags: ["lab"] }],
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 4, requiredRoomIds: ["lab1"] },
        { id: "L2", subjectId: "geo", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 4, requiredRoomIds: ["lab1"] },
      ],
    });
    expect(kinds(s)).toContain("room-pool");
  });

  it("flags a relation that cannot be satisfied alone", () => {
    const s = base({
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1, fixedDay: 0 },
        { id: "L2", subjectId: "geo", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1, fixedDay: 0 },
      ],
      relations: [{ id: "r1", typ: "n_1", subjectids: ["mat"], subject2ids: ["geo"], classids: ["c1"] }],
    });
    const all = Advisor.collectSuggestions(s, { includeIgnored: true });
    const f = all.find(x => x.kind === "relation-unsatisfiable");
    expect(f).toBeTruthy();
    expect(f.fix).toMatch(/Change or delete/);
    expect(f.jump.kind).toBe("relations");
  });
});

describe("teacherContractRows (gap #15)", () => {
  it("computes load, capacity net of time-off and duties, and status", () => {
    const s = base({
      teachers: [
        { id: "t1", name: "Ann", subjects: ["mat"], maxPeriodsPerWeek: 3, timeOff: { "0_1": "unavailable", "0_2": "unavailable" } },
        { id: "t2", name: "Bob", subjects: ["geo"], minPeriodsPerWeek: 2, timeOff: {} },
      ],
      lessons: [
        { id: "L1", subjectId: "mat", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 4 },
      ],
      classroomsupervisions: [
        { id: "s1", classroomid: "r1", teacherid: "t1", day: 1, period: 3 },
      ],
    });
    const rows = teacherContractRows(s);
    const ann = rows.find(r => r.teacherId === "t1");
    expect(ann.load).toBe(4);
    expect(ann.capacity).toBe(6 - 2 - 1);
    expect(ann.status).toBe("above-max");
    const bob = rows.find(r => r.teacherId === "t2");
    expect(bob.status).toBe("below-min"); // min contract set, zero load
  });

  it("includes below-min teachers with a contract", () => {
    const s = base({
      teachers: [{ id: "t2", name: "Bob", subjects: ["geo"], minPeriodsPerWeek: 2, timeOff: {} }],
      lessons: [{ id: "L2", subjectId: "geo", teacherIds: ["t2"], classIds: ["c1"], periodsPerWeek: 1 }],
    });
    const rows = teacherContractRows(s);
    const bob = rows.find(r => r.teacherId === "t2");
    expect(bob.status).toBe("below-min");
    expect(bob.min).toBe(2);
  });
});
