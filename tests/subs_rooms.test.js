import { describe, it, expect } from "vitest";
import "../js/ui/substitution/main.js";
import "../js/ui/wizard/create_new.js";
import {
  recordRoomOut, removeRoomOut, listRoomOut, roomOutAt, roomCandidates, periodRangeOf,
} from "../js/subs/core/rooms.js";

const MON = "2026-09-07", TUE = "2026-09-08", WED = "2026-09-09";

function school() {
  const s = {
    schoolName: "Room Test School",
    teachers: [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bala Iyer" }],
    classes: [{ id: "c1", name: "VI A", studentCount: 30 }, { id: "c2", name: "VI B", studentCount: 20 }],
    subjects: [{ id: "s1", name: "Maths" }],
    classrooms: [
      { id: "r1", name: "Room 101", capacity: 30, roomType: "classroom", buildingId: "b1" },
      { id: "r2", name: "Room 102", capacity: 40, roomType: "classroom", buildingId: "b1" },
      { id: "r3", name: "Lab 1", capacity: 30, roomType: "lab", buildingId: "b2" },
      { id: "r4", name: "Small room", capacity: 10, roomType: "classroom", buildingId: "b1" },
    ],
    lessons: [
      { id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 },
      { id: "l2", teacherIds: ["t2"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 },
    ],
    cards: [
      { id: "card1", lessonId: "l1", day: 0, period: 1, classroomId: "r1" },
      { id: "card1b", lessonId: "l1", day: 0, period: 2 },
      { id: "card2", lessonId: "l2", day: 0, period: 1, classroomId: "r2" },
    ],
    absences: [],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("room out of use records", () => {
  it("records, lists and removes one room for a date and a period range", () => {
    const s = school();
    const rec = recordRoomOut(s, { date: MON, untilDate: TUE, roomId: "r1", periods: "1-1", reason: " broken window " });
    expect(rec).toMatchObject({ date: MON, untilDate: TUE, roomId: "r1", room: "Room 101", periods: "1-1", reason: "broken window" });
    expect(listRoomOut(s)).toHaveLength(1);
    expect(listRoomOut(s, MON)).toHaveLength(1);
    expect(listRoomOut(s, TUE)).toHaveLength(1);
    expect(listRoomOut(s, WED)).toHaveLength(0);
    expect(roomOutAt(s, MON, 1, "r1")).toMatchObject({ roomId: "r1" });
    expect(roomOutAt(s, MON, 2, "r1")).toBeNull();
    expect(roomOutAt(s, TUE, 1, "r1")).toMatchObject({ roomId: "r1" });
    expect(roomOutAt(s, MON, 1, "r2")).toBeNull();
    expect(removeRoomOut(s, { date: MON, roomId: "r1" })).toBe(1);
    expect(listRoomOut(s)).toEqual([]);
    expect(periodRangeOf("3-5")).toEqual([3, 5]);
    expect(periodRangeOf("2")).toEqual([2, 2]);
    expect(periodRangeOf("all")).toBeNull();
  });

  it("leaves a room out for the whole day when no periods are given and replaces a matching record", () => {
    const s = school();
    recordRoomOut(s, { date: MON, roomId: "r1", reason: "exam" });
    expect(roomOutAt(s, MON, 6, "r1")).toMatchObject({ reason: "exam" });
    recordRoomOut(s, { date: MON, roomId: "r1", reason: "mended" });
    expect(s.roomOut).toHaveLength(1);
    expect(listRoomOut(s)[0].reason).toBe("mended");
    expect(removeRoomOut(s, { id: listRoomOut(s)[0].id })).toBe(1);
    expect(() => recordRoomOut(s, { date: "07-09-2026", roomId: "r1" })).toThrow(/valid date/);
    expect(() => recordRoomOut(s, { date: MON, roomId: "" })).toThrow(/room/);
    expect(() => recordRoomOut(s, { date: MON, untilDate: "2026-09-01", roomId: "r1" })).toThrow(/before the first/);
    expect(() => recordRoomOut(s, { date: MON, roomId: "r1", periods: "three" })).toThrow(/periods/);
  });

  it("ignores damaged saved records safely", () => {
    const s = school();
    s.roomOut = [null, "broken", { date: MON, roomId: "" }, { date: "soon", roomId: "r1" },
      { date: MON, roomId: "r1", untilDate: "bad", periods: "9-2", reason: "wall" }];
    expect(listRoomOut(s)).toHaveLength(1);
    expect(listRoomOut(s)[0]).toMatchObject({ untilDate: MON, periods: "all" });
    expect(roomOutAt(s, MON, 4, "r1")).toMatchObject({ reason: "wall" });
    expect(roomOutAt(s, TUE, 4, "r1")).toBeNull();
  });
});

describe("buildPlan reports a room change", () => {
  it("adds one room-change slot when nobody is away and leaves the teacher alone", () => {
    const S = window.Substitution;
    const s = school();
    recordRoomOut(s, { date: MON, roomId: "r1", reason: "repair" });
    const plan = S.buildPlan(s, MON);
    const slot = plan.slots.find((x) => x.cardId === "card1");
    expect(slot).toBeTruthy();
    expect(slot).toMatchObject({ absentTeacherId: null, roomChange: true, classroomId: "r1", newRoomId: null, period: 1 });
    expect(slot.roomReason).toBe("Room 101 is out of use: repair");
    expect(plan.slots.some((x) => x.cardId === "card2")).toBe(false);
  });

  it("one slot may need both a teacher and a room", () => {
    const S = window.Substitution;
    const s = school();
    s.absences = [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }];
    recordRoomOut(s, { date: MON, roomId: "r1" });
    const plan = S.buildPlan(s, MON);
    const mine = plan.slots.filter((x) => x.cardId === "card1");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ absentTeacherId: "t1", roomChange: true, newRoomId: null });
    expect(mine[0].roomReason).toBe("Room 101 is out of use");
  });

  it("choosing a room saves it and never touches who teaches", () => {
    const S = window.Substitution;
    const s = school();
    s.absences = [{ id: "a1", date: MON, teacherId: "t1", type: "Sick", periods: "all", reason: "" }];
    recordRoomOut(s, { date: MON, roomId: "r1" });
    const plan = S.buildPlan(s, MON);
    const slot = plan.slots.find((x) => x.cardId === "card1");
    S.setSubstitute(plan, slot.slotKey, "t2", { score: 55 });
    const before = { substituteTeacherId: slot.substituteTeacherId, status: slot.status, smartScore: slot.smartScore };
    expect(S.setRoom(s, plan, slot.slotKey, "r3")).toBe(slot);
    expect(slot.newRoomId).toBe("r3");
    expect(slot.newRoom).toBe("Lab 1");
    expect({ substituteTeacherId: slot.substituteTeacherId, status: slot.status, smartScore: slot.smartScore }).toEqual(before);
    window.APP.school = s;
    S.persistPlan(s, plan, "Move room");
    const again = S.buildPlan(s, MON);
    const reloaded = again.slots.find((x) => x.cardId === "card1");
    expect(reloaded).toMatchObject({ newRoomId: "r3", newRoom: "Lab 1", roomChange: true, substituteTeacherId: "t2", absentTeacherId: "t1" });
    // A room-only choice also survives a reload.
    const s2 = school();
    recordRoomOut(s2, { date: MON, roomId: "r1" });
    const plan2 = S.buildPlan(s2, MON);
    const one = plan2.slots.find((x) => x.cardId === "card1");
    S.setRoom(s2, plan2, one.slotKey, "r2");
    window.APP.school = s2;
    S.persistPlan(s2, plan2, "Move room");
    expect(S.buildPlan(s2, MON).slots.find((x) => x.cardId === "card1")).toMatchObject({ newRoomId: "r2", absentTeacherId: null, roomChange: true });
  });
});

describe("roomCandidates", () => {
  it("returns only free rooms, best first, with short plain reasons", () => {
    const S = window.Substitution;
    const s = school();
    recordRoomOut(s, { date: MON, roomId: "r1" });
    const plan = S.buildPlan(s, MON);
    const slot = plan.slots.find((x) => x.cardId === "card1");
    const list = S.roomCandidates(s, plan, slot);
    // r2 is used by another lesson in P1, r1 is out of use, the lesson's own row is ignored.
    expect(list.map((x) => x.roomId)).toEqual(["r3", "r4"]);
    expect(list[0]).toMatchObject({ room: "Lab 1", score: 70 });
    expect(list[0].why).toContain("seats 30 students");
    expect(list[0].why).toContain("allowed for this subject");
    expect(list[0].warnings).toEqual(["a different kind of room", "in another building"]);
    expect(list[1]).toMatchObject({ room: "Small room", score: 60 });
    expect(list[1].why).toEqual(["allowed for this subject", "same kind of room", "in the same building"]);
    expect(list[1].warnings).toEqual(["only seats 10 of 30"]);
  });

  it("uses the lesson's allowed room list and the subject's room type", () => {
    const S = window.Substitution;
    const s = school();
    s.lessons[0].requiredRoomIds = ["r1", "r3"];
    s.subjects[0].roomType = "lab";
    recordRoomOut(s, { date: MON, roomId: "r1" });
    const plan = S.buildPlan(s, MON);
    const slot = plan.slots.find((x) => x.cardId === "card1");
    const list = S.roomCandidates(s, plan, slot);
    // Lab 1 is the only room that is allowed for this subject and fits the class.
    expect(list[0].roomId).toBe("r3");
    expect(list[0].why).toContain("allowed for this subject");
    expect(list.find((x) => x.roomId === "r4").warnings).toContain("not one of the rooms allowed for this subject");
  });

  it("skips a room that is out of use in that period", () => {
    const S = window.Substitution;
    const s = school();
    recordRoomOut(s, { date: MON, periods: "1", roomId: "r1" });
    recordRoomOut(s, { date: MON, periods: "1", roomId: "r3" });
    const plan = S.buildPlan(s, MON);
    const slot = plan.slots.find((x) => x.cardId === "card1");
    expect(S.roomCandidates(s, plan, slot).map((x) => x.roomId)).toEqual(["r4"]);
  });
});
