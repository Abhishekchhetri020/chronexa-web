import { describe, it, expect } from "vitest";
import { makeWorkspace } from "../js/subs/core/store.js";
import { addTimetable } from "../js/subs/core/timetable_update.js";

function oldSchool() {
  return {
    schoolName: "Riverside",
    teachers: [{ id: "T1", name: "Arun Mehta" }, { id: "T2", name: "Bina Roy" }],
    classes: [{ id: "C1", name: "VI A" }, { id: "C2", name: "VI B" }],
    subjects: [{ id: "S1", name: "Mathematics" }, { id: "S2", name: "English" }],
    lessons: [{ id: "L1", classIds: ["C1"], teacherIds: ["T1"], subjectId: "S1", periodsPerWeek: 2 }],
    cards: [{ lessonId: "L1", day: 0, period: 1 }],
  };
}
function newSchool() {
  return {
    schoolName: "Riverside",
    teachers: [{ id: "N1", name: "Arun Mehta" }, { id: "N2", name: "Bina Roy" }],
    classes: [{ id: "NC1", name: "VI A" }, { id: "NC2", name: "VI B" }],
    subjects: [{ id: "NS1", name: "Mathematics" }, { id: "NS2", name: "English" }],
    lessons: [{ id: "NL1", classIds: ["NC1"], teacherIds: ["N1"], subjectId: "NS1", periodsPerWeek: 2 }],
    cards: [{ lessonId: "NL1", day: 0, period: 1 }],
    // Class VI A: at most 2 Mathematics lessons a day (a per-card pair constraint).
    subjectDailyLimit: { NC1: { NS1: 2, NS2: "i" }, NC2: { NS1: "*" } },
  };
}
const SAME = [
  { oldId: "T1", newId: "N1" }, { oldId: "T2", newId: "N2" },
  { oldId: "C1", newId: "NC1" }, { oldId: "C2", newId: "NC2" },
  { oldId: "S1", newId: "NS1" }, { oldId: "S2", newId: "NS2" },
];

describe("addTimetable: map keys that hold ids are rewritten too", () => {
  it("subjectDailyLimit follows the matched class and subject ids", () => {
    const ws = makeWorkspace(oldSchool(), { name: "Riverside" });
    addTimetable(ws, newSchool(), { from: "2026-09-01", same: SAME });
    const school = ws.timetables.at(-1).school;
    expect(school.subjectDailyLimit).toEqual({ C1: { S1: 2, S2: "i" }, C2: { S1: "*" } });
  });

  it("an unmatched id in subjectDailyLimit keeps its own key", () => {
    const incoming = newSchool();
    incoming.subjects = [...incoming.subjects, { id: "NS3", name: "Science" }];
    incoming.subjectDailyLimit = { NC1: { NS3: 3 }, NEWCLASS: { NS1: 1 } };
    const ws = makeWorkspace(oldSchool(), { name: "Riverside" });
    addTimetable(ws, incoming, { from: "2026-09-01", same: SAME });
    const school = ws.timetables.at(-1).school;
    expect(school.subjectDailyLimit).toEqual({ C1: { NS3: 3 }, NEWCLASS: { S1: 1 } });
  });

  it("lesson classGroupMap keys follow the class ids", () => {
    const incoming = newSchool();
    incoming.groups = [{ id: "NG1", classId: "NC1", name: "Whole" }];
    incoming.lessons[0].classGroupMap = { NC1: "NG1" };
    const ws = makeWorkspace(oldSchool(), { name: "Riverside" });
    addTimetable(ws, incoming, { from: "2026-09-01", same: SAME });
    const school = ws.timetables.at(-1).school;
    expect(school.lessons[0].classGroupMap).toEqual({ C1: "NG1" });
    expect(school.groups[0].classId).toBe("C1");
  });

  it("a saved view's selected ids follow the matched ids", () => {
    const incoming = newSchool();
    incoming.savedViews = [{ id: "v1", name: "Mine", selectedClassId: "NC1", selectedEntityId: "NS1" }];
    const ws = makeWorkspace(oldSchool(), { name: "Riverside" });
    addTimetable(ws, incoming, { from: "2026-09-01", same: SAME });
    const school = ws.timetables.at(-1).school;
    expect(school.savedViews[0]).toMatchObject({ selectedClassId: "C1", selectedEntityId: "S1" });
  });
});
