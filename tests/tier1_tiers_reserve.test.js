// Tier-1 fixtures (TIER1_MISSING_SPEC.md §9) for items 1, 4, 7, 8:
// reserve space (n_19), classroom preference tiers, a_71/a_72.
import { describe, it, expect } from "vitest";
import { solve, __test_internals } from "../js/solver/csp_solver.js";
import { checkPlacement, FAIL } from "../js/solver/constraints.js";
import { relaxedReport } from "../js/solver/relaxed_report.js";
import { check as checkRelation } from "../js/solver/relation_enforcer.js";
import "../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../js/xml/write_timetable_xml.js";

const { buildModel, makeState, applyPlacement, canPlace, advancedRelationPenalty } = __test_internals;

const bell = (n) => ({
  id: "b", periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, label: "P" + (i + 1), isTeaching: true })),
});

describe("Tier-1 item 4: classroom preference tiers", () => {
  const school = () => ({
    daysPerWeek: 1, periodsPerDay: 2, bell: bell(2),
    classrooms: [
      { id: "r_emg", name: "Hall" },
      { id: "r_opt", name: "SmartLab" },
    ],
    classes: [{ id: "c1", name: "6A" }],
    subjects: [{ id: "s1", name: "Sci" }],
    teachers: [{ id: "t1", name: "T1" }],
    lessons: [{
      id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"],
      periodsPerWeek: 1, periodsPerCard: 1,
      _lessonRoomIds: ["r_emg", "r_opt"],
      roomTiers: { r_emg: "emergency", r_opt: "optimal" },
    }],
    cards: [], relations: [], groups: [],
  });

  it("solver picks the Optimal room over Emergency", () => {
    const res = solve(school(), { timeLimitMs: 1000 });
    expect(res.assignment).toHaveLength(1);
    expect(res.assignment[0].classroomId).toBe("r_opt");
  });

  it("forced Emergency placement is surfaced in relaxed report and checkPlacement", () => {
    const forced = { ...school(), cards: [{ lessonId: "l1", day: 0, period: 1, classroomId: "r_emg" }] };
    expect(relaxedReport(forced).items.some(i => i.tier === "emergency")).toBe(true);
    const soft = checkPlacement(forced, "l1", 0, 1, "r_emg").soft.join(" ");
    expect(soft).toMatch(/Emergency/);
  });
});

describe("Tier-1 items 7/8: a_71 emergency cap, a_72 optimal minimum", () => {
  const school = (relations) => ({
    daysPerWeek: 1, periodsPerDay: 3, bell: bell(3),
    buildings: [{ id: "b1", name: "Main", short: "M" }],
    classrooms: [
      { id: "r_opt", name: "Smart", buildingId: "b1", capacity: 40, maxConcurrentLessons: 2 },
      { id: "r_emg", name: "Corner", buildingId: "b1" },
    ],
    classes: [{ id: "c1", name: "7A", studentCount: 30 }],
    subjects: [{ id: "s1", name: "SST" }],
    teachers: [{ id: "t1", name: "T1" }],
    lessons: [{
      id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"],
      periodsPerWeek: 2, periodsPerCard: 1,
      roomTiers: { r_opt: "optimal", r_emg: "emergency" },
    }],
    cards: [], groups: [],
    relations,
  });

  it("a_71=0 strict bans emergency rooms in canPlace; a_72 is met by optimal placements", () => {
    const s = school([
      { typ: "a_71", param1: 0, importance: "strict", subjectids: ["s1"], classids: ["c1"] },
      { typ: "a_72", param1: 2, importance: "high", subjectids: ["s1"], classids: ["c1"] },
    ]);
    const model = buildModel(s);
    const state = makeState(model);
    const rOpt = model.roomIds.indexOf("r_opt"), rEmg = model.roomIds.indexOf("r_emg");
    expect(canPlace(model, state, 0, 0, rEmg)).toBe(FAIL.RELATION_EMERGENCY_ROOM_BANNED);
    expect(canPlace(model, state, 0, 0, rOpt)).toBeNull();

    // Two optimal placements satisfy both a_71 (0 emergency) and a_72 (min 2).
    const res = solve(s, { timeLimitMs: 1000 });
    expect(res.assignment).toHaveLength(2);
    expect(res.assignment.every(c => c.classroomId === "r_opt")).toBe(true);
    const placed = { ...s, cards: res.assignment };
    const rep = relaxedReport(placed);
    expect(rep.items.some(i => i.typ === "a_71" || i.typ === "a_72")).toBe(false);
  });

  it("a_72 deficit is penalised when optimal periods fall short", () => {
    const s = school([{ typ: "a_72", param1: 2, importance: "high", subjectids: ["s1"], classids: ["c1"] }]);
    const model = buildModel(s);
    const state = makeState(model);
    const rOpt = model.roomIds.indexOf("r_opt"), rEmg = model.roomIds.indexOf("r_emg");
    applyPlacement(model, state, 0, 0, rEmg);
    const withEmergency = advancedRelationPenalty(model, state);
    const model2 = buildModel(s);
    const state2 = makeState(model2);
    applyPlacement(model2, state2, 0, 0, rOpt);
    applyPlacement(model2, state2, 1, 1, rOpt);
    expect(withEmergency).toBeGreaterThan(advancedRelationPenalty(model2, state2));
  });

  it("a_71/a_72 relations and params survive XML round-trip", () => {
    const s = school([
      { typ: "a_71", param1: 0, importance: "strict", subjectids: ["s1"], classids: ["c1"] },
      { typ: "a_72", param1: 2, importance: "high", subjectids: ["s1"], classids: ["c1"] },
    ]);
    const parsed = window.parseTimetableXml.parseText(writeTimetableXml(s), "rt.xml");
    const byTyp = Object.fromEntries(parsed.relations.map(r => [r.typ, r]));
    expect(byTyp.a_71?.param1).toBe(0);
    expect(byTyp.a_72?.param1).toBe(2);
    expect(parsed.lessons[0].roomTiers).toEqual({ r_opt: "optimal", r_emg: "emergency" });
  });
});

describe("Tier-1 item 1: reserve space (n_19)", () => {
  const school = (importance) => ({
    daysPerWeek: 1, periodsPerDay: 4, bell: bell(4),
    buildings: [], classrooms: [{ id: "r1", name: "10A" }],
    classes: [{ id: "c1", name: "10A" }],
    subjects: [{ id: "s_core", name: "Core" }, { id: "s_club", name: "Club" }],
    teachers: [{ id: "t1", name: "T1" }, { id: "t2", name: "T2" }],
    lessons: [
      { id: "l_core", subjectId: "s_core", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 2, periodsPerCard: 1 },
      { id: "l_club", subjectId: "s_club", classIds: ["c1"], teacherIds: ["t2"], periodsPerWeek: 2, periodsPerCard: 1 },
    ],
    relations: [{
      typ: "n_19", subjectids: ["s_club"], classids: ["c1"],
      totalPeriods: 2, combinations: "auto", importance,
    }],
    cards: [], groups: [],
  });

  it("everything places and the relaxed report is clean", () => {
    const s = school("strict");
    const res = solve(s, { timeLimitMs: 1000 });
    expect(res.assignment).toHaveLength(4);
    const rep = relaxedReport({ ...s, cards: res.assignment });
    expect(rep.items.filter(i => i.typ === "n_19")).toEqual([]);
    expect(rep.total).toBe(0);
  });

  it("strict reserve stops non-reserved lessons from consuming the last free slots", () => {
    const s = school("strict");
    s.lessons[0].periodsPerWeek = 3; // core wants 3 of 4 slots; club needs 2 reserved
    const res = solve(s, { timeLimitMs: 1000 });
    const core = res.assignment.filter(c => c.lessonId === "l_core");
    const club = res.assignment.filter(c => c.lessonId === "l_club");
    expect(club).toHaveLength(2);
    expect(core.length).toBeLessThanOrEqual(2);
  });

  it("enforcer check flags a non-reserved placement that would breach the reserve", () => {
    const s = school("strict");
    s.lessons[0].periodsPerWeek = 3;
    // Core already occupies P1+P2; placing the third core card at P3 leaves
    // 1 free slot but 2 reserved club periods are still needed.
    s.cards = [
      { lessonId: "l_core", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "l_core", day: 0, period: 2, classroomId: "r1" },
    ];
    const r = checkRelation(s, "l_core", 0, 3, 1);
    expect(r.hard.join(" ")).toMatch(/Reserve space/);
  });

  it("n_19 totalPeriods/combinations survive XML round-trip", () => {
    const parsed = window.parseTimetableXml.parseText(writeTimetableXml(school("high")), "rt.xml");
    const rel = parsed.relations.find(r => r.typ === "n_19");
    expect(rel).toBeTruthy();
    expect(rel.totalPeriods).toBe(2);
    expect(rel.combinations).toBe("auto");
  });
});
