import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import { solve } from "../csp_solver.js";
import "../relation_enforcer.js";

const BELL_4 = [1, 2, 3, 4].map((n) => ({
  period: n,
  index: n,
  name: String(n),
  short: String(n),
  isTeaching: true,
  starttime: `${7 + n}:00`,
  endtime: `${7 + n}:45`,
}));

function p1Grid(days, periods) {
  return [[Array.from({ length: days }, () => "1" + "0".repeat(periods - 1))]];
}

describe("p405: mandatory classTeacherPos with parallel subgroups (n_18), under-loaded CT, and no-CT classes", () => {
  it("JS CSP allows n_18 parallel subgroup partner (URDU) to co-place in mandatory P1 alongside homeroom teacher (HINDI)", () => {
    const school = {
      schoolName: "P405 Parallel CT Test",
      daysPerWeek: 3,
      periodsPerDay: 4,
      bell: { periods: BELL_4 },
      teachers: [
        { id: "t_hr", name: "Mr. Nikhil", short: "NIK", constraints: {} },
        { id: "t_urdu", name: "Mr. Iqbal", short: "IQB", constraints: {} },
        { id: "t_other", name: "Ms. Math", short: "MAT", constraints: {} },
      ],
      classes: [
        {
          id: "c_ix",
          name: "IX A",
          short: "IX A",
          _teacherId: "t_hr",
          constraints: {
            classTeacherPos: p1Grid(3, 4),
            teacherPositionMode: "mandatory",
          },
        },
      ],
      subjects: [
        { id: "s_hi", name: "HINDI", short: "HIN", constraints: {} },
        { id: "s_ur", name: "URDU", short: "URD", constraints: {} },
        { id: "s_ma", name: "MATHS", short: "MAT", constraints: {} },
      ],
      classrooms: [
        { id: "r1", name: "R1", short: "R1" },
        { id: "r2", name: "R2", short: "R2" },
      ],
      groups: [
        { id: "g_all", name: "Entire class", classId: "c_ix", entireClass: true },
        { id: "g_hi", name: "Hindi", classId: "c_ix", entireClass: false, divisionTag: 1 },
        { id: "g_ur", name: "Urdu", classId: "c_ix", entireClass: false, divisionTag: 1 },
      ],
      lessons: [
        { id: "l_hi", classIds: ["c_ix"], teacherIds: ["t_hr"], subjectId: "s_hi", groupIds: ["g_hi"], periodsPerWeek: 3, periodsPerCard: 1, lessonLength: 1 },
        { id: "l_ur", classIds: ["c_ix"], teacherIds: ["t_urdu"], subjectId: "s_ur", groupIds: ["g_ur"], periodsPerWeek: 3, periodsPerCard: 1, lessonLength: 1 },
        { id: "l_ma", classIds: ["c_ix"], teacherIds: ["t_other"], subjectId: "s_ma", groupIds: ["g_all"], periodsPerWeek: 3, periodsPerCard: 1, lessonLength: 1 },
      ],
      relations: [
        { typ: "n_18", classids: ["c_ix"], lessonids: ["l_hi", "l_ur"], subjectids: ["s_hi", "s_ur"] },
      ],
      cards: [],
    };

    const res = solve(school, { timeLimitSec: 3, seed: 42, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    expect(placed.length).toBe(9);
    const hiSlots = placed.filter((a) => a.lessonId === "l_hi").map((a) => `${a.day}_${a.period}`).sort();
    const urSlots = placed.filter((a) => a.lessonId === "l_ur").map((a) => `${a.day}_${a.period}`).sort();
    expect(hiSlots).toEqual(["0_1", "1_1", "2_1"]);
    expect(urSlots).toEqual(hiSlots);
  });

  it("JS CSP handles under-loaded mandatory class teacher (2 lessons for 3 P1 days) without leaving an unfillable hole", () => {
    const school = {
      schoolName: "P405 Underloaded CT Test",
      daysPerWeek: 3,
      periodsPerDay: 2,
      bell: { periods: BELL_4.slice(0, 2) },
      teachers: [
        { id: "t_hr", name: "Mr. Amit", short: "AMT", constraints: {} },
        { id: "t_other", name: "Ms. Eng", short: "ENG", constraints: {} },
      ],
      classes: [
        {
          id: "c_xa",
          name: "X A",
          short: "X A",
          _teacherId: "t_hr",
          constraints: {
            classTeacherPos: p1Grid(3, 2),
            teacherPositionMode: "mandatory",
          },
        },
        {
          id: "c_floor",
          name: "1st Floor",
          short: "1F",
          constraints: {
            classTeacherPos: p1Grid(3, 2),
            teacherPositionMode: "mandatory",
          },
        },
      ],
      subjects: [
        { id: "s_it", name: "IT", short: "IT", constraints: {} },
        { id: "s_en", name: "ENG", short: "ENG", constraints: {} },
        { id: "s_sc", name: "SCI", short: "SCI", constraints: {} },
      ],
      classrooms: [{ id: "r1", name: "R1", short: "R1" }],
      groups: [{ id: "g_all", name: "Entire class", classId: "c_xa", entireClass: true }],
      lessons: [
        // Total 6 lessons fill ALL 6 slots (3 days x 2 periods); CT only has 2 lessons!
        { id: "l_it", classIds: ["c_xa"], teacherIds: ["t_hr"], subjectId: "s_it", groupIds: ["g_all"], periodsPerWeek: 2, periodsPerCard: 1, lessonLength: 1 },
        { id: "l_en", classIds: ["c_xa"], teacherIds: ["t_other"], subjectId: "s_en", groupIds: ["g_all"], periodsPerWeek: 2, periodsPerCard: 1, lessonLength: 1 },
        { id: "l_sc", classIds: ["c_xa"], teacherIds: ["t_other"], subjectId: "s_sc", groupIds: ["g_all"], periodsPerWeek: 2, periodsPerCard: 1, lessonLength: 1 },
      ],
      relations: [],
      cards: [],
    };

    const res = solve(school, { timeLimitSec: 3, seed: 42, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    // All 6 cards must be placed (no dead P1 hole on the 3rd morning)
    expect(placed.length).toBe(6);
    // CT must cover 2/2 possible mornings in Period 1
    const ctP1Days = new Set(placed.filter((a) => a.lessonId === "l_it" && a.period === 1).map((a) => a.day));
    expect(ctP1Days.size).toBe(2);
  });

  it("JS CSP solves full demo sample-school.xml with Mandatory P1 on ALL classes (0 unplaced, IX A HINDI+URDU 5/5 paired)", () => {
    const xml = fs.readFileSync(path.resolve("sample-school.xml"), "utf8");
    const school = parseTimetableXml.parseText(xml);
    const grid = p1Grid(6, 7);
    for (const c of school.classes) {
      c.constraints = c.constraints || {};
      c.constraints.classTeacherPos = grid;
      c.constraints.teacherPositionMode = "mandatory";
    }
    const res = solve(school, { timeLimitSec: 8, seed: 7, mode: "generate" });
    const placed = res.assignment.filter((a) => a.day >= 0);
    expect(res.stats.unplaced).toBe(0);
    expect(placed.length).toBe(946);
    const ixAH = placed.filter((a) => a.lessonId === "E8B33CB900946C12").map((a) => `${a.day}_${a.period}`).sort();
    const ixAU = placed.filter((a) => a.lessonId === "C47B9FD44AEDA646").map((a) => `${a.day}_${a.period}`).sort();
    expect(ixAH.length).toBe(5);
    expect(ixAU).toEqual(ixAH);
  });
});
