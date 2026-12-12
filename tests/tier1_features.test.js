// Tier-1 fixtures (TIER1_MISSING_SPEC.md §9) for items 2, 3 and 5:
// class-in-one-building, transfer-sufficient breaks, shared-room capacity.
// Adapted to the real APIs: solve() returns assignment rows, the placed-
// card checker is checkPlacement, and the XML writer is writeTimetableXml.
import { describe, it, expect } from "vitest";
import { solve, __test_internals } from "../js/solver/csp_solver.js";
import { checkPlacement, FAIL } from "../js/solver/constraints.js";
import { relaxedReport } from "../js/solver/relaxed_report.js";
import "../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../js/xml/write_timetable_xml.js";

const { buildModel, makeState, applySingle, applyPlacement, canPlace, softScore } = __test_internals;

const BELL_5 = (transferOnLunch = false) => ({
  id: "b5",
  name: "5-period bell",
  periods: [
    { index: 1, label: "P1", startMin: 480, endMin: 525, isTeaching: true },
    { index: 2, label: "P2", startMin: 525, endMin: 570, isTeaching: true },
    { index: 3, label: "LUNCH", startMin: 570, endMin: 600, isTeaching: false, sufficientForBuildingTransfer: transferOnLunch },
    { index: 4, label: "P3", startMin: 600, endMin: 645, isTeaching: true },
    { index: 5, label: "P4", startMin: 645, endMin: 690, isTeaching: true },
  ],
});

describe("Tier-1 item 2: class in one building per day", () => {
  const school = () => ({
    importProvenance: "asc-xml",
    daysPerWeek: 2, periodsPerDay: 2,
    bell: { id: "b2", periods: [1, 2].map(i => ({ index: i, label: "P" + i, isTeaching: true })) },
    settings: { buildingsAffectSolver: true, classInOneBuildingPerDay: true },
    buildings: [{ id: "b1", name: "Main" }, { id: "b2", name: "Annex" }],
    classrooms: [
      { id: "r1", name: "M1", buildingId: "b1" },
      { id: "r2", name: "A1", buildingId: "b2" },
    ],
    classes: [{ id: "c1", name: "8A" }],
    subjects: [{ id: "s1", name: "Math" }, { id: "s2", name: "Lab" }],
    teachers: [{ id: "t1", name: "T1" }, { id: "t2", name: "T2" }],
    lessons: [
      { id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], preferredRoomId: "r1", _lessonRoomIds: ["r1"], periodsPerWeek: 2, periodsPerCard: 1 },
      { id: "l2", subjectId: "s2", classIds: ["c1"], teacherIds: ["t2"], preferredRoomId: "r2", _lessonRoomIds: ["r2"], periodsPerWeek: 1, periodsPerCard: 1 },
    ],
    cards: [], relations: [], groups: [],
  });

  it("solver never shares a day between buildings for the class", () => {
    const res = solve(school(), { timeLimitMs: 1000 });
    const cards = res.assignment;
    const lab = cards.find(c => c.lessonId === "l2");
    expect(lab).toBeTruthy();
    expect(cards.filter(c => c.lessonId === "l1" && c.day === lab.day)).toEqual([]);
  });

  it("canPlace rejects a second building on the same class-day", () => {
    const model = buildModel(school());
    const state = makeState(model);
    const r1 = model.roomIds.indexOf("r1"), r2 = model.roomIds.indexOf("r2");
    applySingle(model, state, 0, 0, r1); // l1 Mon P1 in b1
    expect(canPlace(model, state, 1, 1, r2)).toBe(FAIL.CLASS_BUILDING_CHANGE);
    expect(canPlace(model, state, 1, 1, r1)).toBeNull();
  });

  it("checkPlacement flags a cross-building drop the same day", () => {
    const s = { ...school(), cards: [{ lessonId: "l1", day: 0, period: 1, classroomId: "r1" }] };
    const res = checkPlacement(s, "l2", 0, 2, "r2");
    expect(res.hard.join(" ")).toMatch(/one building/);
  });
});

describe("Tier-1 item 3: transfer-sufficient breaks", () => {
  const base = () => ({
    daysPerWeek: 1, periodsPerDay: 5,
    settings: { buildingsAffectSolver: true, transferTimePeriods: 1 },
    buildings: [{ id: "b1", name: "Main" }, { id: "b2", name: "Annex" }],
    classrooms: [
      { id: "r1", name: "M1", buildingId: "b1" },
      { id: "r2", name: "A1", buildingId: "b2" },
    ],
    classes: [{ id: "c1", name: "9A" }, { id: "c2", name: "9B" }],
    subjects: [{ id: "s1", name: "Eng" }],
    teachers: [{ id: "t1", name: "T1" }],
    lessons: [
      { id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], preferredRoomId: "r1", _lessonRoomIds: ["r1"], periodsPerWeek: 1, periodsPerCard: 1 },
      { id: "l2", subjectId: "s1", classIds: ["c2"], teacherIds: ["t1"], preferredRoomId: "r2", _lessonRoomIds: ["r2"], periodsPerWeek: 1, periodsPerCard: 1 },
    ],
    relations: [], groups: [],
  });
  // P2 (bell index 2) in Main, then P3 (bell index 4, after Lunch) in Annex:
  // adjacent teaching periods — only the Lunch break can cover the transfer.
  const cards = [
    { lessonId: "l1", day: 0, period: 2, classroomId: "r1" },
    { lessonId: "l2", day: 0, period: 4, classroomId: "r2" },
  ];

  it("relaxed report flags the transfer without a sufficient break, clears it with one", () => {
    const repNo = relaxedReport({ ...base(), bell: BELL_5(false), cards });
    const repYes = relaxedReport({ ...base(), bell: BELL_5(true), cards });
    expect(repNo.items.some(i => i.rule === "Building transfer")).toBe(true);
    expect(repYes.items.some(i => i.rule === "Building transfer")).toBe(false);
  });

  it("CSP soft score penalises the uncredited transfer only", () => {
    const score = (transfer) => {
      const model = buildModel({ ...base(), bell: BELL_5(transfer) });
      const state = makeState(model);
      const r1 = model.roomIds.indexOf("r1"), r2 = model.roomIds.indexOf("r2");
      applyPlacement(model, state, 0, 1, r1); // slot pos 1 = bell index 2 (P2)
      applyPlacement(model, state, 1, 3, r2); // slot pos 3 = bell index 4 (P3)
      return softScore(model, state);
    };
    expect(score(false)).toBeGreaterThan(score(true));
  });
});

describe("Tier-1 item 5: multi-lesson room capacity", () => {
  const school = () => ({
    daysPerWeek: 1, periodsPerDay: 1,
    bell: { id: "b1", periods: [{ index: 1, label: "P1", isTeaching: true }] },
    classrooms: [{ id: "gym", name: "Gym", capacity: 45, maxConcurrentLessons: 2, isShared: true }],
    classes: [
      { id: "5A", name: "5A", studentCount: 20 },
      { id: "5B", name: "5B", studentCount: 22 },
      { id: "5C", name: "5C", studentCount: 25 },
    ],
    subjects: [{ id: "pe", name: "PE" }],
    teachers: [{ id: "t1", name: "T1" }, { id: "t2", name: "T2" }, { id: "t3", name: "T3" }],
    lessons: [
      { id: "lA", subjectId: "pe", classIds: ["5A"], teacherIds: ["t1"], preferredRoomId: "gym", _lessonRoomIds: ["gym"], periodsPerWeek: 1, periodsPerCard: 1 },
      { id: "lB", subjectId: "pe", classIds: ["5B"], teacherIds: ["t2"], preferredRoomId: "gym", _lessonRoomIds: ["gym"], periodsPerWeek: 1, periodsPerCard: 1 },
      { id: "lC", subjectId: "pe", classIds: ["5C"], teacherIds: ["t3"], preferredRoomId: "gym", _lessonRoomIds: ["gym"], periodsPerWeek: 1, periodsPerCard: 1 },
    ],
    cards: [], relations: [], groups: [],
  });

  it("checkPlacement allows 42<=45 and rejects 47>45", () => {
    const ok = checkPlacement(
      { ...school(), cards: [{ lessonId: "lA", day: 0, period: 1, classroomId: "gym" }] },
      "lB", 0, 1, "gym");
    expect(ok.hard).toEqual([]);

    const over = checkPlacement(
      { ...school(), cards: [{ lessonId: "lC", day: 0, period: 1, classroomId: "gym" }] },
      "lB", 0, 1, "gym");
    expect(over.hard.some(m => /capacity|47\/45/i.test(m))).toBe(true);
  });

  it("CSP canPlace enforces concurrency and student-sum caps", () => {
    const model = buildModel(school());
    const state = makeState(model);
    const gym = model.roomIds.indexOf("gym");
    applyPlacement(model, state, 0, 0, gym); // 5A (20 students) in gym
    expect(canPlace(model, state, 1, 0, gym)).toBeNull(); // +5B = 42 <= 45, count 2 <= 2
    applyPlacement(model, state, 1, 0, gym);
    expect(canPlace(model, state, 2, 0, gym)).toBe(FAIL.ROOM_CONFLICT); // third lesson

    const model2 = buildModel(school());
    const state2 = makeState(model2);
    applyPlacement(model2, state2, 2, 0, gym); // 5C (25) first
    expect(canPlace(model2, state2, 1, 0, gym)).toBe(FAIL.ROOM_CAPACITY_EXCEEDED); // 25+22=47 > 45
  });
});

describe("Tier-1 XML round-trip (buildings, break flag, settings)", () => {
  it("buildings table, sufficientfortransfer and cx settings survive export->import", () => {
    const school = {
      schoolName: "Roundtrip",
      daysPerWeek: 1, periodsPerDay: 2,
      bell: { periods: [1, 2].map(i => ({ index: i, label: "P" + i, startMin: i * 40, endMin: i * 40 + 40, isTeaching: true })) },
      breaks: [{ name: "LUNCH", starttime: "12:00", endtime: "12:30", sufficientForBuildingTransfer: true }],
      buildings: [{ id: "b1", name: "Main", short: "M" }],
      settings: { buildingsAffectSolver: true, classInOneBuildingPerDay: true, transferTimePeriods: 1 },
      classrooms: [{ id: "r1", name: "M1", buildingId: "b1", capacity: 45, maxConcurrentLessons: 2 }],
      classes: [{ id: "c1", name: "8A", studentCount: 30 }],
      subjects: [{ id: "s1", name: "Math", short: "MA" }],
      teachers: [{ id: "t1", name: "T1", short: "T1" }],
      lessons: [{
        id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"],
        preferredRoomId: "r1", _lessonRoomIds: ["r1"], periodsPerWeek: 1, periodsPerCard: 1,
      }],
      cards: [], relations: [], groups: [],
    };
    const xml = writeTimetableXml(school);
    const parsed = window.parseTimetableXml.parseText(xml, "roundtrip.xml");
    expect(parsed.buildings).toHaveLength(1);
    expect(parsed.buildings[0].name).toBe("Main");
    expect(parsed.breaks[0].sufficientForBuildingTransfer).toBe(true);
    expect(parsed.settings?.classInOneBuildingPerDay).toBe(true);
    expect(parsed.settings?.transferTimePeriods).toBe(1);
    expect(parsed.classrooms[0].maxConcurrentLessons).toBe(2);
    expect(parsed.classes[0].studentCount).toBe(30);
  });
});
