// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { scopedMove } from "../../ui/editor/scoped_moves.js";
import { checkPlacement } from "../constraints.js";
import { solve } from "../csp_solver.js";
import { parseClassTeacherGrid, classPeriodClosed, periodClockInterval, schedulingView } from "../weekday_bells.js";
import { writeTimetableXml } from "../../xml/write_timetable_xml.js";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../improve_mode.js";

function makeStaggeredMultiTermSchool() {
  return {
    schoolName: "Staggered Bell & Term School",
    daysPerWeek: 5,
    periodsPerDay: 4,
    bell: {
      id: "B_DEFAULT",
      name: "Default",
      periods: [
        { index: 1, starttime: "08:45", endtime: "09:30", isTeaching: true },
        { index: 2, starttime: "09:30", endtime: "10:15", isTeaching: true },
        { index: 3, starttime: "10:15", endtime: "11:00", isTeaching: true },
        { index: 4, starttime: "11:00", endtime: "11:45", isTeaching: true },
      ],
    },
    bells: [
      {
        id: "B_STAGGER",
        name: "Senior Staggered",
        periods: [
          { index: 1, starttime: "08:00", endtime: "08:45", isTeaching: true },
          { index: 2, starttime: "09:00", endtime: "09:45", isTeaching: true }, // overlaps school P1 (08:45-09:30)
          { index: 3, starttime: "09:45", endtime: "10:15", isTeaching: false, label: "Break" },
          { index: 4, starttime: "10:15", endtime: "11:00", isTeaching: true },
        ],
      },
    ],
    termsDefs: [
      { id: "YR", name: "Whole year", short: "YR", bits: "11" },
      { id: "T1", name: "Term 1", short: "T1", bits: "10" },
      { id: "T2", name: "Term 2", short: "T2", bits: "01" },
    ],
    subjects: [
      { id: "S1", name: "Maths" },
      { id: "S2", name: "History" },
    ],
    teachers: [
      { id: "TC1", name: "Alice" },
      { id: "TC2", name: "Bob" },
    ],
    classes: [
      { id: "C_STAG", name: "X-A", bellId: "B_STAGGER" },
      { id: "C_DEF", name: "VI-A" },
    ],
    classrooms: [{ id: "R1", name: "Room 1" }],
    groups: [],
    relations: [],
    classroomsupervisions: [],
    lessons: [
      { id: "L_T1", subjectId: "S1", classIds: ["C_STAG"], teacherIds: ["TC1"], periodsPerWeek: 1, periodsPerCard: 1, termsDefId: "T1" },
      { id: "L_T2", subjectId: "S2", classIds: ["C_STAG"], teacherIds: ["TC2"], periodsPerWeek: 1, periodsPerCard: 1, termsDefId: "T2" },
    ],
    cards: [
      { id: "K1", lessonId: "L_T1", day: 0, period: 1 },
      { id: "K2", lessonId: "L_T2", day: 0, period: 2 },
    ],
  };
}

describe("Staggered bells & multi-term scoped moves (Lines 37, 116, 120, 122)", () => {
  it("blocks scopedMove landing on a class-specific staggered bell break period", () => {
    const s = makeStaggeredMultiTermSchool();
    expect(classPeriodClosed(s, "C_STAG", 0, 3)).toBe(true);
    expect(classPeriodClosed(s, "C_DEF", 0, 3)).toBe(false);

    // Shifting K2 (at P2) +1 -> P3 hits C_STAG's non-teaching Break at P3
    const plan = scopedMove(s, { mode: "shift", a: 0, start: 2, delta: 1, ids: new Set(["C_STAG"]) });
    expect(plan.errors.some(e => /closed or break period for X-A/i.test(e))).toBe(true);
  });

  it("detects physical clock overlap with supervision under staggered bells, and ignores disjoint-term supervision", () => {
    const s = makeStaggeredMultiTermSchool();
    // School P1 is 08:45-09:30; C_STAG P2 is 09:00-09:45 -> physical overlap!
    expect(periodClockInterval(s, "C_STAG", 0, 2)).toEqual([540, 585]);
    expect(periodClockInterval(s, null, 0, 1)).toEqual([525, 570]);

    // Duty in Term 1 at school P1 collides with moving L_T1 (Term 1) into C_STAG P2
    s.classroomsupervisions = [{ teacherid: "TC1", day: 0, period: 1, termsDefId: "T1" }];
    const blocked = scopedMove(s, { mode: "shift", a: 0, start: 1, delta: 1, ids: new Set(["C_STAG"]), termId: "T1" });
    expect(blocked.errors.some(e => /supervision/i.test(e))).toBe(true);

    // Duty in Term 2 does NOT collide with moving L_T1 (Term 1) into C_STAG P2
    s.classroomsupervisions = [{ teacherid: "TC1", day: 0, period: 1, termsDefId: "T2" }];
    const allowed = scopedMove(s, { mode: "shift", a: 0, start: 1, delta: 1, ids: new Set(["C_STAG"]), termId: "T1" });
    expect(allowed.errors).toEqual([]);
    // Only Term 1 card moved; Term 2 card stayed at P2
    expect(allowed.moves).toHaveLength(1);
    expect(allowed.cards.find(c => c.id === "K1").period).toBe(2);
    expect(allowed.cards.find(c => c.id === "K2").period).toBe(2);
  });

  it("catches overlapping-term same-lesson cards while allowing disjoint-term cards at the same slot", () => {
    const s = makeStaggeredMultiTermSchool();
    s.lessons = [
      { id: "L_BOTH", subjectId: "S1", classIds: ["C_DEF"], teacherIds: ["TC1"], periodsPerWeek: 2, periodsPerCard: 1, termsDefId: "YR" },
    ];
    // K_T1 (terms "10") moves from P1 -> P2 where locked K_YR (terms "11") sits: overlaps Term 1 -> blocked!
    s.cards = [
      { id: "K_T1", lessonId: "L_BOTH", day: 0, period: 1, terms: "10" },
      { id: "K_YR", lessonId: "L_BOTH", day: 0, period: 2, terms: "11", locked: true },
    ];
    const clash = scopedMove(s, { mode: "shift", a: 0, start: 1, delta: 1, ids: new Set(["C_DEF"]), lockPolicy: "skip" });
    expect(clash.errors.some(e => /already has a card there/i.test(e))).toBe(true);

    // K_T1 (terms "10") moves to P2 where locked K_T2 (terms "01") sits: disjoint terms -> allowed!
    s.cards[1].terms = "01";
    const ok = scopedMove(s, { mode: "shift", a: 0, start: 1, delta: 1, ids: new Set(["C_DEF"]), lockPolicy: "skip" });
    expect(ok.errors).toEqual([]);
    expect(ok.cards.find(c => c.id === "K_T1").period).toBe(2);
  });
});

describe("Class teacher constraints: persistence, missing periods, alternate weeks, refinement parity (Lines 41, 43)", () => {
  it("persists classTeacherPos + teacherPositionMode through XML export/import and enforces string-encoded grids", () => {
    const school = {
      schoolName: "CT Roundtrip",
      daysPerWeek: 2,
      periodsPerDay: 2,
      bell: { periods: [{ index: 1, starttime: "08:00", endtime: "08:45" }, { index: 2, starttime: "08:45", endtime: "09:30" }] },
      teachers: [{ id: "T1", name: "Alice" }, { id: "T2", name: "Bob" }],
      subjects: [{ id: "S1", name: "Maths" }, { id: "S2", name: "Art" }],
      classes: [{
        id: "C1", name: "IX-A", teacherId: "T1",
        constraints: { teacherPositionMode: "mandatory", classTeacherPos: [[["10", "10"]]] },
      }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 2, periodsPerCard: 1 },
        { id: "L2", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
      classrooms: [],
      cards: [],
      groups: [],
      relations: [],
    };

    const xml = writeTimetableXml(school);
    const parsed = parseTimetableXml.parseText(xml, "ct.xml");
    const cls = parsed.classes[0];
    expect(parseClassTeacherGrid(cls.constraints?.classTeacherPos)).toEqual(["10", "10"]);
    expect(cls.constraints?.teacherPositionMode).toBe("mandatory");

    // Verify checkPlacement enforces string-encoded classTeacherPos directly
    const strSchool = JSON.parse(JSON.stringify(school));
    strSchool.classes[0].constraints.classTeacherPos = '[[["10","10"]]]';
    const bad = checkPlacement(strSchool, "L2", 0, 1);
    expect(bad.hard.some(m => /class teacher/i.test(m))).toBe(true);
    expect(checkPlacement(strSchool, "L1", 0, 1).hard).toEqual([]);

    // Verify schedulingView + solver enforce it cleanly
    const solved = solve(schedulingView(parsed), { timeLimitSec: 1, seed: 7, maxNodes: 10000 });
    expect(["OPTIMAL", "FEASIBLE"]).toContain(solved.status);
    expect(solved.assignment).toHaveLength(4);
    const p1 = solved.assignment.filter(c => c.period === 1);
    expect(p1.map(c => c.lessonId)).toEqual(["L1", "L1"]);
  });

  it("handles missing periods safely without crashing or misindexing", () => {
    const s = {
      daysPerWeek: 2,
      bell: { periods: [{ index: 1, isTeaching: true }, { index: 3, isTeaching: true }] }, // P2 missing
      teachers: [{ id: "T1", name: "Alice" }, { id: "T2", name: "Bob" }],
      subjects: [{ id: "S1", name: "Maths" }],
      classes: [{
        id: "C1", name: "IX-A", classTeacherId: "T1",
        constraints: { teacherPositionMode: "mandatory", classTeacherPos: [[["1"]]] }, // short row + only day 0
      }],
      lessons: [
        { id: "L1", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 1, periodsPerCard: 1 },
        { id: "L2", subjectId: "S1", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 1, periodsPerCard: 1 },
      ],
      classrooms: [],
      cards: [],
      groups: [],
      relations: [],
    };
    expect(checkPlacement(s, "L2", 0, 1).hard.some(m => /class teacher/i.test(m))).toBe(true);
    expect(checkPlacement(s, "L2", 0, 3).hard).toEqual([]);
    expect(checkPlacement(s, "L2", 1, 1).hard).toEqual([]);
  });

  it("ImproveMode preserves mandatory class-teacher slots across alternate weeks and respects class bell closures", () => {
    const s = {
      daysPerWeek: 2,
      periodsPerDay: 4,
      bell: { periods: [1, 2, 3, 4].map(index => ({ index, isTeaching: true })) },
      bells: [{
        id: "B_NO_P3",
        periods: [
          { index: 1, isTeaching: true },
          { index: 2, isTeaching: true },
          { index: 3, isTeaching: false, label: "Break" },
          { index: 4, isTeaching: true },
        ],
      }],
      weeksDefs: [
        { id: "WA", name: "Week A", bits: "10" },
        { id: "WB", name: "Week B", bits: "01" },
      ],
      teachers: [{ id: "T1", name: "Alice" }, { id: "T2", name: "Bob" }],
      subjects: [{ id: "S1", name: "Maths" }, { id: "S2", name: "Art" }],
      classes: [{
        id: "C1", name: "IX-A", classTeacherId: "T1", bellId: "B_NO_P3",
        constraints: { teacherPositionMode: "mandatory", classTeacherPos: '[[["1000","0000"]]]' },
      }],
      lessons: [
        { id: "L_CT_A", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 1, periodsPerCard: 1, weeksDefId: "WA" },
        { id: "L_CT_B", subjectId: "S1", classIds: ["C1"], teacherIds: ["T1"], periodsPerWeek: 1, periodsPerCard: 1, weeksDefId: "WB" },
        { id: "L_OTHER", subjectId: "S2", classIds: ["C1"], teacherIds: ["T2"], periodsPerWeek: 2, periodsPerCard: 1 },
      ],
      classrooms: [],
      cards: [
        // T1 has a gap on Day 0 (P1 and P4) -> ImproveMode would want to move P1 to P3 (closed!) or swap P1 with L_OTHER (wrong teacher!)
        { id: "K_CTA", lessonId: "L_CT_A", day: 0, period: 1 },
        { id: "K_CTB", lessonId: "L_CT_B", day: 0, period: 4 },
        { id: "K_O1", lessonId: "L_OTHER", day: 0, period: 2 },
        { id: "K_O2", lessonId: "L_OTHER", day: 1, period: 4 },
      ],
      groups: [],
      relations: [],
    };

    window.ImproveMode.run(s, { timeLimitSec: 1, maxSwapsTried: 500 });

    // K_CTA must remain at Day 0 P1 (cannot be pulled out or replaced by Week B / non-class-teacher)
    expect(s.cards.find(c => c.id === "K_CTA")).toMatchObject({ day: 0, period: 1 });
    // No card may land on C1's closed Break at P3
    expect(s.cards.some(c => c.period === 3)).toBe(false);
    // Non-class-teacher L_OTHER must never land on mandatory Day 0 P1
    expect(s.cards.some(c => c.lessonId === "L_OTHER" && c.day === 0 && c.period === 1)).toBe(false);
  });
});
