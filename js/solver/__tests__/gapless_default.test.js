// Gapless class-day default + soft subject-spread target for imports
// (beat-aSc benchmark work):
//  - settings.classesNoGaps defaults ON for asc-xml imports and
//    wizard-stamped new schools; explicit false honoured; the builtin
//    sample (no provenance, no stamp) keeps legacy behaviour.
//  - an explicit per-class m_nManualnyBlok always wins over the default.
//  - imports with no stated subject caps get a SOFT spread target
//    (scorer only), never an invented hard daily cap (M4 preserved).
import { describe, it, expect } from "vitest";
import "../../ui/wizard/create_new.js";
import { __test_internals, solve } from "../csp_solver.js";
import { classesNoGapsOn } from "../constraints.js";

const BELL6 = {
  id: "b6",
  periods: [1, 2, 3, 4, 5, 6].map((i) => ({ index: i, label: "P" + i, isTeaching: true })),
};

function tinySchool(schoolExtra = {}, classExtra = {}) {
  return {
    schoolName: "Gapless default",
    daysPerWeek: 6,
    periodsPerDay: 6,
    bell: BELL6,
    bells: [BELL6],
    subjects: [{ id: "s1", name: "Dance" }],
    teachers: [{ id: "t1", name: "T1" }],
    classes: [{ id: "c1", name: "VI A", bellId: "b6", ...classExtra }],
    classrooms: [{ id: "r1", name: "Hall" }],
    lessons: [{
      id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"],
      periodsPerWeek: 6, groupIds: [],
    }],
    cards: [],
    relations: [],
    groups: [],
    ...schoolExtra,
  };
}

describe("classesNoGapsOn", () => {
  it("defaults on for asc-xml imports, off otherwise", () => {
    expect(classesNoGapsOn({ importProvenance: "asc-xml" })).toBe(true);
    expect(classesNoGapsOn({})).toBe(false);
    expect(classesNoGapsOn(null)).toBe(false);
  });

  it("explicit setting wins both ways", () => {
    expect(classesNoGapsOn({ settings: { classesNoGaps: false }, importProvenance: "asc-xml" })).toBe(false);
    expect(classesNoGapsOn({ settings: { classesNoGaps: true } })).toBe(true);
  });

  it("wizard-created blank schools are stamped on", () => {
    window.APP.audit = { _log: [] };
    window.CreateNew.createBlank({ schoolName: "Stamped" });
    expect(window.APP.school.settings.classesNoGaps).toBe(true);
    expect(classesNoGapsOn(window.APP.school)).toBe(true);
  });
});

describe("effective manual-block mode in buildModel", () => {
  const manualOf = (school) => __test_internals.buildModel(school).classManualnyBlok[0];

  it("asc-xml import without a stated value defaults to mode 2", () => {
    expect(manualOf(tinySchool({ importProvenance: "asc-xml" }))).toBe(2);
  });

  it("settings.classesNoGaps === false turns the default off", () => {
    expect(manualOf(tinySchool(
      { importProvenance: "asc-xml", settings: { classesNoGaps: false } }))).toBe(0);
  });

  it("explicit per-class values win, including \"0\"", () => {
    expect(manualOf(tinySchool(
      { importProvenance: "asc-xml" }, { constraints: { m_nManualnyBlok: "0" } }))).toBe(0);
    expect(manualOf(tinySchool(
      {}, { constraints: { m_nManualnyBlok: "1" } }))).toBe(1);
  });

  it("plain schools without provenance keep legacy 0", () => {
    expect(manualOf(tinySchool({}))).toBe(0);
  });
});

describe("soft spread target for imports (no invented hard cap)", () => {
  it("asc-xml import: targets set, hard limits stay -1", () => {
    const model = __test_internals.buildModel(tinySchool({ importProvenance: "asc-xml" }));
    expect([...model.subjectDailyLimit].every(v => v === -1)).toBe(true);
    // ppw 6 over 6 usable days -> ideal max 1/day.
    expect([...model.subjectSpreadTarget]).toContain(1);
    expect(model.scorerFlags.gaplessPref).toBe(true);
    expect(model.scorerFlags.spreadPref).toBe(true);
  });

  it("autoSubjectSpread === false disables the soft target", () => {
    const model = __test_internals.buildModel(tinySchool({
      importProvenance: "asc-xml", settings: { autoSubjectSpread: false },
    }));
    expect([...model.subjectSpreadTarget].every(v => v === -1)).toBe(true);
  });

  it("subjectSpreadRepair un-bunches a manually stacked placement", () => {
    // 30 classes (own teacher each), one subject ppw=6 each; force every
    // lesson occurrence onto day 0 (30 repeat-days) then repair.
    const N = 30;
    const school = {
      schoolName: "Bunched",
      daysPerWeek: 6, periodsPerDay: 6,
      bell: BELL6, bells: [BELL6],
      importProvenance: "asc-xml",
      subjects: [{ id: "s1", name: "Dance" }],
      teachers: Array.from({ length: N }, (_, i) => ({ id: `t${i}`, name: `T${i}` })),
      classes: Array.from({ length: N }, (_, i) => ({ id: `c${i}`, name: `C${i}`, bellId: "b6" })),
      classrooms: [{ id: "r1", name: "Hall" }],
      lessons: Array.from({ length: N }, (_, i) => ({
        id: `l${i}`, subjectId: "s1", teacherIds: [`t${i}`], classIds: [`c${i}`],
        periodsPerWeek: 6, groupIds: [],
      })),
      cards: [], relations: [], groups: [],
    };
    const model = __test_internals.buildModel(school);
    const state = __test_internals.makeState(model);
    let placed = 0;
    for (let i = 0; i < model.lessonCount; i++) {
      const s = model.lessonCandidateStart[i], n = model.lessonCandidateCount[i];
      for (let j = s; j < s + n; j++) {
        const slot = model.candidateSlot[j], room = model.candidateRoom[j];
        if (model.slotDay[slot] !== 0) continue;
        if (__test_internals.canPlace(model, state, i, slot, room) === null) {
          __test_internals.applyPlacement(model, state, i, slot, room, null);
          placed++;
          break;
        }
      }
    }
    expect(placed).toBe(N * 6);
    const before = __test_internals.dayShapeMeasure(model, state, true);
    expect(before.repeats).toBe(N);
    // Sync best snapshot to the bunched live state (repair materializes it).
    state.bestLessonAssigned.set(state.lessonAssigned);
    state.bestLessonAssignedSlot.set(state.lessonAssignedSlot);
    state.bestLessonAssignedRoom.set(state.lessonAssignedRoom);
    state.bestAssignedEntries = state.assignedLessonCount;
    __test_internals.subjectSpreadRepair(model, state, performance.now() + 10_000, { seed: 7 });
    const after = __test_internals.dayShapeMeasure(model, state, true);
    expect(after.placed).toBe(before.placed);
    expect(after.classGaps).toBeLessThanOrEqual(before.classGaps);
    expect(after.repeats).toBeLessThan(before.repeats);
    expect(after.repeats).toBeLessThanOrEqual(24);
  });

  it("end-to-end asc import solves complete with soft spread active", () => {
    const result = solve(tinySchool({ importProvenance: "asc-xml" }), { timeLimitSec: 10, seed: 7 });
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment).toHaveLength(6);
  });

  it("explicit per-pair unlimited sentinel suppresses the target", () => {
    const model = __test_internals.buildModel(tinySchool({
      importProvenance: "asc-xml",
      subjectDailyLimit: { c1: { s1: "i" } },
    }));
    expect([...model.subjectSpreadTarget].every(v => v === -1)).toBe(true);
  });
});
