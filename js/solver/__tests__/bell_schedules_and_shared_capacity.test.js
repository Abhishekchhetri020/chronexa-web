import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { checkPlacement, roomCapacityViolations } from "../constraints.js";
import { solve as solveCsp } from "../csp_solver.js";
import { ImproveMode } from "../improve_mode.js";
import { assignClassrooms } from "../../ui/editor/grid_actions.js";
import { planRooms } from "../../ui/editor/room_plan.js";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../../ui/io/export_timetable_xml.js";

function staggeredSharedSchool() {
  const early = {
    id: "b_early",
    name: "Early Bell",
    periods: [
      { index: 1, label: "1", startMin: 480, endMin: 540, isTeaching: true }, // 08:00-09:00
      { index: 2, label: "2", startMin: 540, endMin: 600, isTeaching: true }, // 09:00-10:00
      { index: 3, label: "3", startMin: 600, endMin: 660, isTeaching: true }, // 10:00-11:00
      { index: 4, label: "Break", startMin: 660, endMin: 720, isTeaching: false }, // class-specific closure!
    ],
  };
  const late = {
    id: "b_late",
    name: "Late Bell",
    periods: [
      { index: 1, label: "1", startMin: 510, endMin: 570, isTeaching: true }, // 08:30-09:30 (overlaps Early P1 & P2!)
      { index: 2, label: "2", startMin: 570, endMin: 630, isTeaching: true }, // 09:30-10:30 (overlaps Early P2 & P3!)
      { index: 3, label: "3", startMin: 630, endMin: 690, isTeaching: true }, // 10:30-11:30
      { index: 4, label: "4", startMin: 690, endMin: 750, isTeaching: true }, // 11:30-12:30
    ],
  };
  const halfDay = {
    id: "b_half",
    name: "Saturday Half-Day",
    periods: [
      { index: 1, label: "1", startMin: 480, endMin: 540, isTeaching: true },
      { index: 2, label: "2", startMin: 540, endMin: 600, isTeaching: true },
    ],
  };
  return {
    name: "Staggered Shared Academy",
    daysPerWeek: 2,
    bell: late,
    bells: [early, late, halfDay],
    weekdayBellIds: { 1: "b_half" },
    classes: [
      { id: "c1", name: "1A", abbr: "1A", bellId: "b_early", studentCount: 20 },
      { id: "c2", name: "2A", abbr: "2A", bellId: "b_late", studentCount: 20 },
      { id: "c3", name: "3A", abbr: "3A", bellId: "b_early", studentCount: 20 },
    ],
    teachers: [
      { id: "t1", name: "T1", abbr: "T1" },
      { id: "t2", name: "T2", abbr: "T2" },
      { id: "t3", name: "T3", abbr: "T3" },
    ],
    subjects: [
      { id: "s1", name: "PE", abbr: "PE" },
      { id: "s2", name: "Math", abbr: "MA" },
    ],
    classrooms: [
      { id: "r_gym", name: "Gym", abbr: "GYM", isShared: true, maxConcurrentLessons: 2, capacity: 50 },
      { id: "r_std", name: "Room 101", abbr: "R101", maxConcurrentLessons: 1, capacity: 35 },
    ],
    lessons: [
      { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
      { id: "l2", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
      { id: "l3", classIds: ["c3"], teacherIds: ["t3"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
    ],
    cards: [],
    relations: [],
  };
}

describe("Batch 12B — Bell schedules, class-specific closures, repair/optimization & shared capacity", () => {
  it("preserves bells, class bellId, and weekdayBellIds across XML export and re-import twice", () => {
    const parse = x => parseTimetableXml.parseText(x, "f.xml");
    const s = parse(readFileSync("docs/demo_sample-school.xml", "utf8"));
    const early = {
      id: "b_early",
      name: "Early Bell",
      periods: [
        { index: 1, label: "1", startMin: 480, endMin: 540, isTeaching: true },
        { index: 2, label: "2", startMin: 540, endMin: 600, isTeaching: true },
        { index: 3, label: "Break", startMin: 600, endMin: 630, isTeaching: false },
      ],
    };
    const halfDay = {
      id: "b_half",
      name: "Saturday Half-Day",
      periods: [
        { index: 1, label: "1", startMin: 480, endMin: 540, isTeaching: true },
        { index: 2, label: "2", startMin: 540, endMin: 600, isTeaching: true },
      ],
    };
    s.bells = [...(s.bells || []), early, halfDay];
    s.weekdayBellIds = { 4: "b_half" };
    s.classes[0].bellId = "b_early";

    const xml1 = window.APP.io.exportFromTemplate(s);
    const parsed1 = parse(xml1);
    expect(parsed1.weekdayBellIds).toEqual({ 4: "b_half" });
    expect(parsed1.bells?.some(b => b.id === "b_early")).toBe(true);
    expect(parsed1.bells?.some(b => b.id === "b_half")).toBe(true);
    expect(parsed1.classes.find(c => c.id === s.classes[0].id)?.bellId).toBe("b_early");

    const xml2 = window.APP.io.exportFromTemplate(parsed1);
    const parsed2 = parse(xml2);
    expect(parsed2.weekdayBellIds).toEqual({ 4: "b_half" });
    expect(parsed2.bells?.some(b => b.id === "b_early")).toBe(true);
    expect(parsed2.classes.find(c => c.id === s.classes[0].id)?.bellId).toBe("b_early");
  });

  it("enforces class-specific closures (isTeaching: false and missing periods) in checkPlacement and CSP", async () => {
    const s = staggeredSharedSchool();
    // c1 uses b_early where P4 is isTeaching: false (closed), while school default (b_late) has P4 open!
    const chkClosed = checkPlacement(s, "l1", 0, 4, "r_gym");
    expect(chkClosed.hard.length).toBeGreaterThan(0);

    // c2 uses b_late where P4 is open on Day 0, but Day 1 uses b_half (only P1, P2)
    const chkOpen = checkPlacement(s, "l2", 0, 4, "r_gym");
    expect(chkOpen.hard).toEqual([]);
    const chkWdClosed = checkPlacement(s, "l2", 1, 3, "r_gym");
    expect(chkWdClosed.hard.length).toBeGreaterThan(0);

    // Force 3 distinct subjects for c1 on Day 0 (Early bell has P1-P3 teaching, P4 closed, while default bell has P4 open)
    s.daysPerWeek = 1;
    delete s.weekdayBellIds;
    s.subjects.push({ id: "s3", name: "Art", abbr: "AR" });
    s.lessons = [
      { id: "la", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_std"], preferredRoomId: "r_std" },
      { id: "lb", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s2", periodsPerWeek: 1, classroomIdsExpanded: ["r_std"], preferredRoomId: "r_std" },
      { id: "lc", classIds: ["c1"], teacherIds: ["t3"], subjectId: "s3", periodsPerWeek: 1, classroomIdsExpanded: ["r_std"], preferredRoomId: "r_std" },
    ];
    const csp = solveCsp(s, { timeLimitSec: 2 });
    const cspCards = csp.assignment || csp.cards || [];
    expect(cspCards.length).toBe(3);
    expect(cspCards.every(c => c.period !== 4)).toBe(true);

    // Adding a 4th lesson on Day 0 must still refuse closed P4 (max 3 cards placed)
    s.subjects.push({ id: "s4", name: "Music", abbr: "MU" });
    s.teachers.push({ id: "t4", name: "T4", abbr: "T4" });
    s.lessons.push({ id: "ld", classIds: ["c1"], teacherIds: ["t4"], subjectId: "s4", periodsPerWeek: 1, classroomIdsExpanded: ["r_std"], preferredRoomId: "r_std" });
    const csp4 = solveCsp(s, { timeLimitSec: 2 });
    const csp4Cards = csp4.assignment || csp4.cards || [];
    expect(csp4Cards.length).toBe(3);
    expect(csp4Cards.every(c => c.period !== 4)).toBe(true);
  });

  it("roomCapacityViolations detects staggered-bell physical overlap over maxConcurrentLessons and student capacity", () => {
    const s = staggeredSharedSchool();
    // l1 (c1 Early P2: 09:00-10:00, 20 students) + l2 (c2 Late P1: 08:30-09:30, 20 students)
    // Physically overlap 09:00-09:30 -> 2 lessons (<=2) and 40 students (<=50): VALID!
    s.cards = [
      { lessonId: "l1", day: 0, period: 2, classroomId: "r_gym" },
      { lessonId: "l2", day: 0, period: 1, classroomId: "r_gym" },
    ];
    expect(roomCapacityViolations(s)).toEqual([]);

    // Adding l3 (c3 Early P2: 09:00-10:00, 20 students) -> 3 lessons (>2) & 60 students (>50) during 09:00-09:30!
    s.cards.push({ lessonId: "l3", day: 0, period: 2, classroomId: "r_gym" });
    const viols = roomCapacityViolations(s);
    expect(viols.some(v => v.rule === "Max concurrent lessons" && v.id === "r_gym" && v.actual === 3)).toBe(true);
    expect(viols.some(v => v.rule === "Room capacity" && v.id === "r_gym" && v.actual === 60)).toBe(true);
  });

  it("assignClassrooms and planRooms honor shared room capacity and staggered physical clock overlaps", () => {
    const s = staggeredSharedSchool();
    // 2 overlapping staggered lessons (l1 Early P2 09:00-10:00, l2 Late P1 08:30-09:30) in Gym (cap 2, 50 students)
    s.cards = [
      { lessonId: "l1", day: 0, period: 2, classroomId: null },
      { lessonId: "l2", day: 0, period: 1, classroomId: null },
    ];
    const res2 = assignClassrooms(s, { mode: "add" });
    expect(res2.failed).toEqual([]);
    expect(s.cards.every(c => c.classroomId === "r_gym")).toBe(true);

    // 3rd physically overlapping lesson (l3 Early P2 09:00-10:00) cannot share Gym at 09:00-09:30,
    // so planRooms("move") relocates it to a free slot without landing in c3's closed P4!
    s.cards.push({ lessonId: "l3", day: 0, period: 2, classroomId: null });
    const plan = planRooms(s, "move");
    expect(plan.failed).toEqual([]);
    const movedSchool = { ...s, cards: plan.cards };
    expect(roomCapacityViolations(movedSchool)).toEqual([]);
    expect(plan.cards.find(c => c.lessonId === "l3")?.period).not.toBe(4);
  });

  it("ImproveMode respects class-specific closures, staggered bells, and shared room capacity", () => {
    const s = staggeredSharedSchool();
    s.daysPerWeek = 1;
    delete s.weekdayBellIds;
    s.lessons = [
      { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 2, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
      { id: "l2", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
      { id: "l3", classIds: ["c3"], teacherIds: ["t3"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
    ];
    // c1 has l1 at P1 and P3 (gap at P2), while P2 already has l3 (Early P2) and l2 (Late P1, overlaps Early P2).
    // Gym is at maxConcurrentLessons=2 during Early P2 (09:00-10:00), and Early P4 is closed!
    s.cards = [
      { lessonId: "l1", day: 0, period: 1, classroomId: "r_gym" },
      { lessonId: "l1", day: 0, period: 3, classroomId: "r_gym" },
      { lessonId: "l2", day: 0, period: 1, classroomId: "r_gym" },
      { lessonId: "l3", day: 0, period: 2, classroomId: "r_gym" },
    ];
    const res = ImproveMode.run(s, { maxIterations: 30, timeLimitMs: 500 });
    const out = s;
    // Never place c1 or c3 in closed P4, and never exceed Gym shared capacity!
    for (const c of out.cards) {
      const l = s.lessons.find(x => x.id === c.lessonId);
      if (l.classIds.includes("c1") || l.classIds.includes("c3")) {
        expect(c.period).not.toBe(4);
      }
    }
    expect(roomCapacityViolations(out)).toEqual([]);
  });
});
