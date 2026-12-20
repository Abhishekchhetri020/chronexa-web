// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import "../../state.js";
import "../../wizard/create_new.js";
import "../placement_validator.js";
import { roomCapacityViolations } from "../../../solver/constraints.js";
import { cardRooms } from "../../../solver/card_patterns.js";

const period = (index, startMin) => ({ index, startMin, endMin: startMin + 60, isTeaching: true });
const early = { id: "e", periods: [period(1, 480), period(2, 540), period(3, 600)] };
const late = { id: "l", periods: [period(1, 510), period(2, 570), period(3, 630)] };
const lesson = (id, teacher, cls) => ({ id, subjectId: "s", teacherIds: [teacher], classIds: [cls], periodsPerWeek: 1 });
function school(cards) {
  const s = {
    daysPerWeek: 5, bell: early, bells: [early, late], groups: [], subjects: [{ id: "s", name: "S" }],
    classes: [{ id: "c1", name: "1", bellId: "e" }, { id: "c2", name: "2", bellId: "l" }],
    teachers: ["t", "u"].map((id) => ({ id, name: id })), classrooms: ["r", "q"].map((id) => ({ id, name: id })),
    lessons: [lesson("A", "t", "c1"), lesson("B", "u", "c1"), lesson("D", "t", "c2")], cards,
  };
  window.APP.school = s;
  window.CreateNew.refreshIndex();
  return s;
}
const check = (...args) => window.Placement.classify(...args).validity;

describe("placement with staggered bells", () => {
  const cards = () => [{ lessonId: "A", day: 0, period: 2, classroomId: "r" }, { lessonId: "B", day: 0, period: 3, classroomId: "r" }];

  it("does not count the card being moved, or the one it swaps with", () => {
    school(cards());
    expect(check("A", 0, 2, "r", [])).toBe("green");
    expect(check("A", 0, 3, "r", [])).toBe("green");
  });
  it("still sees cards left in the slot, planned ones, and other classes at an overlapping time", () => {
    const s = school(cards());
    expect(check("A", 0, 3, "r", [s.cards[1]])).toBe("red");
    expect(check("D", 1, 1, "q", [{ lessonId: "A", day: 1, period: 1, classroomId: "r" }])).toBe("red");
    expect(check("D", 0, 2, "q")).toBe("red"); // 09:30 to 10:30, teacher t has A from 09:00 to 10:00
    expect(check("D", 0, 3, "q")).toBe("green");
  });
});

describe("the rooms of a card", () => {
  it("follow a room change, and keep an imported list that still applies", () => {
    expect(cardRooms({ classroomId: "r", _cardRoomIds: ["r", "q"] })).toEqual(["r", "q"]);
    expect(cardRooms({ classroomId: "q", _cardRoomIds: ["r"] })).toEqual(["q"]);
    expect(cardRooms({ _cardRoomIds: ["r"] })).toEqual([]);
  });
  it("count towards capacity only where the card really is", () => {
    const at = (classroomId, list) => [{ lessonId: "A", day: 0, period: 1, classroomId, _cardRoomIds: list }, { lessonId: "D", day: 0, period: 1, classroomId: "r", _cardRoomIds: ["r"] }];
    expect(roomCapacityViolations(school(at("q", ["r"])))).toEqual([]);
    expect(roomCapacityViolations(school(at("q", ["q", "r"])))).toHaveLength(1);
  });
});
