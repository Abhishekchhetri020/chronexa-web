// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { activeTermSlices, scopeByTerms, selectableTerms } from "../term_scope.js";

function makeMultiTermSchool() {
  return {
    schoolName: "Term Test Academy",
    daysPerWeek: 5,
    periodsPerDay: 6, // 30 weekly slots
    termsDefs: [
      { id: "YR", name: "Whole year", short: "YR", bits: "11" },
      { id: "T1", name: "Term 1", short: "T1", bits: "10" },
      { id: "T2", name: "Term 2", short: "T2", bits: "01" },
    ],
    subjects: [
      { id: "S1", name: "Maths", short: "MAT" },
      { id: "S2", name: "Art", short: "ART" },
      { id: "S3", name: "Music", short: "MUS" },
    ],
    classes: [{ id: "C1", name: "X-A", short: "XA" }],
    teachers: [{ id: "TC1", name: "Alice", short: "AL" }],
    classrooms: [{ id: "R1", name: "Room 101" }],
    groups: [],
    relations: [
      { id: "REL1", typ: "n_1", subjectids: ["S1"], classids: ["C1"], note: "No same day" },
    ],
    lessons: [
      { id: "L_YR", subjectId: "S1", classIds: ["C1"], teacherIds: ["TC1"], periodsPerWeek: 5, periodsPerCard: 1, termsDefId: "YR" },
      { id: "L_T1", subjectId: "S2", classIds: ["C1"], teacherIds: ["TC1"], periodsPerWeek: 15, periodsPerCard: 1, termsDefId: "T1" },
      { id: "L_T2", subjectId: "S3", classIds: ["C1"], teacherIds: ["TC1"], periodsPerWeek: 20, periodsPerCard: 1, termsDefId: "T2" },
    ],
    cards: [
      { id: "K1", lessonId: "L_YR", day: 0, period: 1, classroomId: "R1" },
      { id: "K2", lessonId: "L_T1", day: 0, period: 2, classroomId: "R1" },
      { id: "K3", lessonId: "L_T2", day: 1, period: 1, classroomId: "R1" },
      { id: "K4", lessonId: "L_T2", day: 1, period: 2, classroomId: "R1" },
    ],
  };
}

describe("term_scope helpers", () => {
  it("lists restrictive terms and excludes term-only lessons while preserving whole-year lessons", () => {
    const school = makeMultiTermSchool();
    const terms = selectableTerms(school);
    expect(terms.map(t => t.id)).toEqual(["T1", "T2"]);

    const scoped = scopeByTerms(school, { excludeTermIds: ["T2"] });
    expect(scoped.lessons.map(l => l.id)).toEqual(["L_YR", "L_T1"]);
    expect(scoped.cards.map(c => c.id)).toEqual(["K1", "K2"]);
    expect(scoped.excludedLessonCount).toBe(1);
    expect(scoped.summaryLabel).toBe("Term 2 excluded");
  });

  it("partitions multi-term lessons into per-term weekly slices", () => {
    const school = makeMultiTermSchool();
    const slices = activeTermSlices(school, school.lessons);
    expect(slices.map(s => s.label)).toEqual(["Term 1", "Term 2"]);
    expect(slices[0].lessons.map(l => l.id)).toEqual(["L_YR", "L_T1"]);
    expect(slices[1].lessons.map(l => l.id)).toEqual(["L_YR", "L_T2"]);
  });
});

describe("StatisticsPanel term exclusions", () => {
  it("recomputes teacher, class, room, and placement totals when a term is excluded", async () => {
    await import("../../components/statistics_panel.js");
    const school = makeMultiTermSchool();

    const full = window.StatisticsPanel.compute(school);
    expect(full.school.totalLessons).toBe(3);
    expect(full.school.totalCards).toBe(4);
    expect(full.teachers[0].teaching).toBe(4);
    expect(full.terms.selectable.map(t => t.id)).toEqual(["T1", "T2"]);

    const noT2 = window.StatisticsPanel.compute(school, { excludeTermIds: ["T2"] });
    expect(noT2.school.totalLessons).toBe(2);
    expect(noT2.school.totalCards).toBe(2);
    expect(noT2.teachers[0].teaching).toBe(2);
    expect(noT2.classes[0].occupied).toBe(2);
    expect(noT2.rooms[0].used).toBe(2);
    expect(noT2.terms.hasTermFilter).toBe(true);
    expect(noT2.terms.excludedLessonCount).toBe(1);
  });
});

describe("Advisor term exclusions and multi-term slicing", () => {
  it("does not falsely sum disjoint terms into overload, and drops excluded-term overloads", async () => {
    await import("../../components/advisor.js");
    const school = makeMultiTermSchool();
    // YR(5) + T1(15) = 20 <= 30; YR(5) + T2(20) = 25 <= 30; naive sum would be 40 > 30!
    const balanced = window.Advisor.collectSuggestions(school);
    expect(balanced.filter(f => f.kind === "teacher-overload")).toHaveLength(0);
    expect(balanced.filter(f => f.kind === "class-overload")).toHaveLength(0);

    // Push Term 2 over 30 slots: YR(5) + T2(28) = 33 > 30
    school.lessons[2].periodsPerWeek = 28;
    const overloaded = window.Advisor.collectSuggestions(school);
    const tOver = overloaded.find(f => f.kind === "teacher-overload");
    expect(tOver).toBeTruthy();
    expect(tOver.text).toContain("(Term 2)");
    expect(tOver.details.load).toBe(33);

    // Exclude Term 2 -> overload disappears completely
    const withoutT2 = window.Advisor.collectSuggestions(school, { excludeTermIds: ["T2"] });
    expect(withoutT2.filter(f => f.kind === "teacher-overload")).toHaveLength(0);
    expect(withoutT2.filter(f => f.kind === "class-overload")).toHaveLength(0);
  });
});

describe("Test outcome evidence links (analysis_dialog)", () => {
  beforeEach(() => {
    if (!globalThis.CSS) globalThis.CSS = { escape: (s) => String(s) };
    document.body.innerHTML = '<div id="editor-root"></div>';
    window.APP = {
      school: makeMultiTermSchool(),
      editor: { perspective: "class", focusRowByPerspective: {} },
    };
    window.Editor = { render: vi.fn() };
    window.VerificationPro = { open: vi.fn() };
    window.StatisticsPanel = { open: vi.fn() };
    window.Advisor = { open: vi.fn() };
    window.EntityLessons = { open: vi.fn() };
    window.EntityRelations = {
      open: vi.fn(),
      summaryRow: (rel, i) => ({ id: rel?.id || `rel_${i}`, label: "Not same day", subjects: "Maths", classes: "X-A", parameters: "", note: rel?.note || "" }),
    };
    window.SolverUI = { SpecCheck: { open: vi.fn() } };
  });

  it("renders clickable evidence links for generation report (complete + unplaced lessons/teachers/classes)", async () => {
    const { renderGenerationReport } = await import("../../solver_ui/analysis_dialog.js");
    const school = window.APP.school;

    const completeRoot = document.createElement("div");
    renderGenerationReport(completeRoot, school, { complete: true, runs: 3, lessons: [], teachers: [], classes: [] });
    const buttons = [...completeRoot.querySelectorAll("button")].map(b => b.textContent);
    expect(buttons).toContain("Open Verification");
    expect(buttons).toContain("View Statistics");

    const failRoot = document.createElement("div");
    renderGenerationReport(failRoot, school, {
      complete: false,
      runs: 5,
      lessons: [{ id: "L_YR", hits: 4, blockers: [0] }],
      teachers: [["TC1", 4]],
      classes: [["C1", 4]],
    });
    const labels = [...failRoot.querySelectorAll("button")].map(b => b.textContent);
    expect(labels).toContain("Show card");
    expect(labels).toContain("Open relation");
    expect(labels.filter(t => t === "Show on grid").length).toBeGreaterThanOrEqual(3);

    // Click teacher "Show on grid" -> invokes revealEntity("teacher", "TC1")
    const teacherSection = [...failRoot.querySelectorAll("h4")].find(h => h.textContent === "Teachers").nextElementSibling;
    teacherSection.querySelector("button").click();
    expect(window.APP.editor.perspective).toBe("teacher");
    expect(window.APP.editor.focusRowByPerspective.teacher).toBe("TC1");
    expect(window.Editor.render).toHaveBeenCalled();
  });

  it("renders clickable evidence links for extended report (baselineFailed + blocking group + complete)", async () => {
    const { renderExtendedReport } = await import("../../solver_ui/analysis_dialog.js");
    const school = window.APP.school;

    const baseRoot = document.createElement("div");
    renderExtendedReport(baseRoot, school, { complete: false, baselineFailed: true, best: [] }, false);
    const baseBtns = [...baseRoot.querySelectorAll("button")];
    expect(baseBtns.map(b => b.textContent)).toEqual(["Open Advisor", "Open Verification", "Check the file"]);
    baseBtns[0].click();
    expect(window.Advisor.open).toHaveBeenCalledWith(school);

    const groupRoot = document.createElement("div");
    renderExtendedReport(groupRoot, school, { complete: false, baselineFailed: false, best: [0], checked: 4 }, false);
    expect([...groupRoot.querySelectorAll("button")].map(b => b.textContent)).toEqual(["Open relation", "Open Verification"]);

    const okRoot = document.createElement("div");
    renderExtendedReport(okRoot, school, { complete: true }, false);
    expect([...okRoot.querySelectorAll("button")].map(b => b.textContent)).toEqual(["Open Relations", "Open Verification"]);
  });
});
