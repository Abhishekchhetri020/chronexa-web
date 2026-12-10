import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import { __test_internals as solver, lessonConditionalPeriods, solve } from "../csp_solver.js";
import { FAIL } from "../constraints.js";

const demoXml = readFileSync("docs/demo_sample-school.xml", "utf8");

function demoDouble() {
  const school = parseTimetableXml.parseText(demoXml, "demo_sample-school.xml");
  // The demo's doubles carry no preferred room, so give the chosen one the
  // first classroom: the room time-off checks need a room to block.
  const sourceLesson = school.lessons.find(lesson => lesson.periodsPerCard === 2 &&
    lesson.teacherIds.length === 1 && lesson.classIds.length === 1) ||
    school.lessons.find(lesson => lesson.periodsPerCard === 2 && lesson.teacherIds.length && lesson.classIds.length);
  const lesson = { ...sourceLesson, periodsPerWeek: 2,
    preferredRoomId: sourceLesson.preferredRoomId || school.classrooms[0].id };
  school.lessons = [lesson];
  school.cards = [];
  const teacher = school.teachers.find(row => row.id === lesson.teacherIds[0]);
  const cls = school.classes.find(row => row.id === lesson.classIds[0]);
  const subject = school.subjects.find(row => row.id === lesson.subjectId);
  const room = school.classrooms.find(row => row.id === lesson.preferredRoomId);
  return { school, entities: { teacher, class: cls, subject, room }, room };
}

describe("time off on demo-school lessons", () => {
  it.each([
    ["teacher", FAIL.LAB_DOUBLE_TEACHER_UNAVAILABLE],
    ["class", FAIL.LAB_DOUBLE_CLASS_UNAVAILABLE],
    ["subject", FAIL.SUBJECT_UNAVAILABLE],
    ["room", FAIL.LAB_DOUBLE_ROOM_UNAVAILABLE],
  ])("rejects unavailable periods for a %s across the whole double", (kind, fail) => {
    const { school, entities, room } = demoDouble();
    entities[kind].timeOff = [[0, 2]];
    const model = solver.buildModel(school);
    const state = solver.makeState(model);
    const roomIndex = model.roomIds.indexOf(room.id);
    expect(solver.canPlace(model, state, 0, 0, roomIndex)).toBe(fail);
    expect(solver.canPlace(model, state, 0, 2, roomIndex)).toBeNull();
    const result = solve(school, { timeLimitMs: 1000, seed: 5 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.every(card => card.day !== 0 || card.period > 2)).toBe(true);
  });

  it.each(["teacher", "class", "subject", "room"])("allows and scores a conditional %s slot", kind => {
    const { school, entities, room } = demoDouble();
    entities[kind].timeOff = { "0_2": "preferred" };
    const model = solver.buildModel(school);
    const roomIndex = model.roomIds.indexOf(room.id);
    expect(solver.canPlace(model, solver.makeState(model), 0, 0, roomIndex)).toBeNull();
    expect(lessonConditionalPeriods(model, 0, roomIndex, 0, 0, 2)).toBe(1);
    expect(lessonConditionalPeriods(model, 0, roomIndex, 0, 2, 2)).toBe(0);
  });

  it("finds another allowed room when the preferred room is blocked", () => {
    const { school, room } = demoDouble();
    const alternate = school.classrooms.find(row => row.id !== room.id);
    school.lessons[0]._lessonRoomIds = [room.id, alternate.id];
    room.timeOff = Array.from({ length: school.daysPerWeek }, () => school.bell.periods.map(() => 2));
    const result = solve(school, { timeLimitMs: 1000, seed: 5 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment[0].classroomId).toBe(alternate.id);
  });
});
