// Import-fidelity fixes (GDGPSD_IMPORT_CHECK M2/M3/M4):
//  M2 — an aSc-pinned room (single classroomids entry) is a hard
//       restriction on re-solve, immune to UI room expansion.
//  M4 — a school that states no subject daily limit gets no invented
//       cap (genesis default applies only to Chronexa-created schools).
//  M3 — a split double (one half of an imported pair deleted/moved) is
//       a hard verification violation.
import { describe, it, expect } from "vitest";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../../ui/wizard/create_new.js";
import { solve } from "../csp_solver.js";
import { checkPlacement } from "../constraints.js";

const BELL6 = {
  id: "b6",
  name: "6-period day",
  periods: [1, 2, 3, 4, 5, 6].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function tinySchool(lessonExtra = {}, schoolExtra = {}) {
  return {
    schoolName: "Import fidelity",
    daysPerWeek: 6,
    periodsPerDay: 6,
    bell: BELL6,
    bells: [BELL6],
    subjects: [{ id: "s1", name: "Dance" }],
    teachers: [{ id: "t1", name: "T1" }],
    classes: [{ id: "c1", name: "VI A", bellId: "b6" }],
    classrooms: [
      { id: "r1", name: "MP Hall" },
      { id: "r2", name: "Art Room" },
    ],
    lessons: [{
      id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"],
      periodsPerWeek: 2, groupIds: [], ...lessonExtra,
    }],
    cards: [],
    relations: [],
    groups: [],
    ...schoolExtra,
  };
}

describe("M2 — imported room pin is hard", () => {
  it("solver keeps the required room even when expansion/preference point elsewhere", () => {
    const school = tinySchool({
      requiredRoomIds: ["r1"],
      classroomIdsExpanded: ["r1", "r2"],
      preferredRoomId: "r2",
    });
    const result = solve(school, { timeLimitSec: 5, seed: 7 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.length).toBeGreaterThan(0);
    for (const a of result.assignment) expect(a.classroomId).toBe("r1");
  });

  it("manual preference without a pin stays a choice (lesson still places)", () => {
    const school = tinySchool({ classroomIdsExpanded: ["r1", "r2"], preferredRoomId: "r2" });
    const result = solve(school, { timeLimitSec: 5, seed: 7 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.length).toBeGreaterThan(0);
    for (const a of result.assignment) expect(["r1", "r2"]).toContain(a.classroomId);
  });
});

const XML_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<timetable displayname="Import fidelity fixture">
  <periods columns="period,name,short">
    <period name="1st" short="1st" period="1"/>
    <period name="2nd" short="2nd" period="2"/>
  </periods>
  <daysdefs columns="id,days,name,short">
    <daysdef id="DDMON" name="Monday" short="Mo" days="100000"/>
    <daysdef id="DDTUE" name="Tuesday" short="Tu" days="010000"/>
  </daysdefs>
  <weeksdefs columns="id,weeks,name,short"><weeksdef id="WDALL" name="All" short="All" weeks="1"/></weeksdefs>
  <termsdefs columns="id,terms,name,short"><termsdef id="TDYR" name="Year" short="YR" terms="1"/></termsdefs>
  <subjects columns="id,name,short"><subject id="SDAN" name="Dance" short="DA"/></subjects>
  <teachers columns="id,name,short"><teacher id="T1" name="Ms. Rao" short="RAO"/></teachers>
  <classrooms columns="id,name,short"><classroom id="R1" name="MP Hall" short="MP"/></classrooms>
  <classes columns="id,name,short,teacherid"><class id="CA" name="VI A" short="VIA" teacherid="T1"/></classes>
  <lessons columns="id,subjectid,teacherids,classids,classroomids,periodsperweek">
    <lesson id="L1" subjectid="SDAN" teacherids="T1" classids="CA" classroomids="R1" periodsperweek="2"/>
    <lesson id="L2" subjectid="SDAN" teacherids="T1" classids="CA" periodsperweek="1"/>
  </lessons>
  <cards columns="lessonid,period,days,weeks">
    <card lessonid="L1" period="1" days="100000" weeks="1"/>
  </cards>
</timetable>`;

describe("M2/M4 — parser provenance and room pin", () => {
  it("single classroomids becomes requiredRoomIds; roomless stays undefined", () => {
    const school = parseTimetableXml.parseText(XML_FIXTURE, "fixture.xml");
    const l1 = school.lessons.find(l => l.id === "L1");
    const l2 = school.lessons.find(l => l.id === "L2");
    expect(l1.requiredRoomIds).toEqual(["R1"]);
    expect(l1.preferredRoomId).toBe("R1");
    expect(l2.requiredRoomIds).toBeUndefined();
    expect(school.importProvenance).toBe("asc-xml");
  });

  it("built-in sample loads keep genesis defaults (no asc-xml provenance)", () => {
    const school = parseTimetableXml.parseText(XML_FIXTURE, "demo.xml", { builtinSample: true });
    expect(school.importProvenance).toBeUndefined();
  });

  it("demo seed carries no asc-xml provenance", () => {
    // undo_redo.js normally creates APP.audit._log before createBlank runs.
    window.APP.audit = { _log: [] };
    window.CreateNew.createDemoSeed();
    expect(window.APP.school.importProvenance).not.toBe("asc-xml");
  });
});

describe("M4 — no invented subject daily cap for imported schools", () => {
  // timeOff object form: {"day_period": state} with 1-based period.
  const unavailableTueThuSat = {};
  for (const d of [1, 3, 5]) for (let p = 1; p <= 6; p++) unavailableTueThuSat[`${d}_${p}`] = "unavailable";

  function capSchool(schoolExtra) {
    const s = tinySchool({ periodsPerWeek: 6 }, schoolExtra);
    s.teachers[0].timeOff = unavailableTueThuSat;
    return s;
  }

  it("imported school (no stated limit) places 2/day on available days", () => {
    const school = capSchool({ importProvenance: "asc-xml" });
    const result = solve(school, { timeLimitSec: 5, seed: 7 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment).toHaveLength(6);
    for (const a of result.assignment) expect([0, 2, 4]).toContain(a.day);
  });

  it("Chronexa-created school keeps the genesis cap (places fewer)", () => {
    const school = capSchool({});
    const result = solve(school, { timeLimitSec: 5, seed: 7 });
    expect(result.stats.unplaced).toBeGreaterThan(0);
  });
});

describe("M3 — split double is a hard verification violation", () => {
  const BELL = { periods: [1, 2, 3, 4].map((i) => ({ index: i, label: "P" + i, isTeaching: true })) };
  const schoolWith = (cards) => ({
    bell: BELL, bells: [],
    subjects: [{ id: "s", name: "Activity" }],
    teachers: [{ id: "t1", name: "T1" }],
    classes: [{ id: "c1", name: "III A" }],
    classrooms: [],
    lessons: [
      { id: "D", subjectId: "s", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 4, periodsPerCard: 2, lessonLength: 2 },
    ],
    cards,
  });

  it("flags an orphaned second half whose partner row is gone", () => {
    const s = schoolWith([
      { lessonId: "D", day: 0, period: 1 }, { lessonId: "D", day: 0, period: 2 },
      { lessonId: "D", day: 1, period: 3 },
    ]);
    const hard = checkPlacement(s, "D", 1, 3).hard;
    expect(hard.join(" ")).toMatch(/split/);
  });

  it("does not flag intact pairs", () => {
    const s = schoolWith([
      { lessonId: "D", day: 0, period: 1 }, { lessonId: "D", day: 0, period: 2 },
      { lessonId: "D", day: 1, period: 3 }, { lessonId: "D", day: 1, period: 4 },
    ]);
    expect(checkPlacement(s, "D", 0, 1).hard.join(" ")).not.toMatch(/split/);
    expect(checkPlacement(s, "D", 1, 4).hard.join(" ")).not.toMatch(/split/);
  });
});
