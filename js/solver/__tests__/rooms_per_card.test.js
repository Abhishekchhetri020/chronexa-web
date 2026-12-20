import { describe, expect, it } from "vitest";
import { roomsPerCard } from "../constraints.js";
import { solve } from "../csp_solver.js";

const lesson = (n, extra) => ({ id: `L${n}`, subjectId: `S${n}`, classIds: [`C${n}`], teacherIds: [`T${n}`], periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1, ...extra });
const school = (extra = {}) => ({
  daysPerWeek: 1, bell: { periods: [{ index: 1 }, { index: 2 }] },
  teachers: ["T1", "T2"].map((id) => ({ id, name: id })), classes: ["C1", "C2"].map((id) => ({ id, name: id })), subjects: ["S1", "S2"].map((id) => ({ id, name: id })),
  classrooms: ["R1", "R2", "R3"].map((id) => ({ id, name: id })), groups: [], relations: [], cards: [],
  // L2 holds R1 in period 1, so L1's first card only fits after its second.
  lessons: [lesson(1, { periodsPerWeek: 2, classroomIdsByCard: [["R1"], ["R2"]], ...extra }), lesson(2, { requiredRoomIds: ["R1"], fixedDay: 0, fixedPeriod: 1 })],
});
const rooms = (s) => solve(s, { timeLimitSec: 1, seed: 3, maxNodes: 10000 }).assignment
  .filter((c) => c.lessonId.startsWith("L1")).map((c) => `${c.period}:${c.classroomId}`).sort();

describe("per-card classrooms", () => {
  it("puts each card in its own room", () => {
    expect(rooms(school())).toEqual(["1:R2", "2:R1"]);
  });
  it("outranks a room pinned by the imported file", () => {
    expect(rooms(school({ requiredRoomIds: ["R3"], _lessonRoomIds: ["R3"], preferredRoomId: "R3" }))).toEqual(["1:R2", "2:R1"]);
  });
  it("lets a locked card keep the entry that names its room", () => {
    const l = { classroomIdsByCard: [["R1"], ["R2"], []] };
    expect(roomsPerCard(l, 3)).toEqual([["R1"], ["R2"], []]);
    expect(roomsPerCard(l, 3, [{ classroomId: "R2" }])).toEqual([["R2"], ["R1"], []]);
    expect(roomsPerCard({ classroomIdsByCard: [[], []] }, 2)).toBeNull();
    expect(roomsPerCard({}, 2)).toBeNull();
  });
});
