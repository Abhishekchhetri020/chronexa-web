// Lane B1 — printsubstduty and report-model parity tests.
import { describe, it, expect, beforeEach } from "vitest";
import "../js/ui/print_preview/print_report_schema.js";
import "../js/ui/print_preview/print_presets.js";
import "../js/ui/print_preview/pivot_engine.js";
import { SavedReports } from "../js/ui/print_preview/saved_reports.js";

function makeSchool() {
  return {
    schoolName: "GDG Demo",
    daysPerWeek: 2,
    bell: {
      periods: [
        { index: 1, startMin: 480, endMin: 520, isTeaching: true },
        { index: 2, startMin: 520, endMin: 560, isTeaching: true },
      ],
    },
    days: [
      { id: "d1", name: "Monday", short: "Mo" },
      { id: "d2", name: "Tuesday", short: "Tu" },
    ],
    subjects: [{ id: "s1", name: "Maths", abbreviation: "MA" }],
    teachers: [
      { id: "t1", name: "Ms. Rao" },
      { id: "t2", name: "Mr. Das" },
    ],
    classes: [{ id: "c1", name: "IX A", homeRoomId: "r1", teacherId: "t1" }],
    classrooms: [{ id: "r1", name: "R1" }],
    breaks: [],
    lessons: [{ id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 }],
    cards: [{ lessonId: "l1", day: 0, period: 1, classroomId: "r1" }],
    classroomsupervisions: [
      { id: "sv1", classroomid: "r1", teacherid: "t2", day: 0, period: 1 },
    ],
  };
}

function makeReport(id = "class", settings = {}) {
  const Schema = window.APP.PrintReportSchema;
  const preset = window.APP.PrintPresets.get(id);
  const report = Schema.create({ context: preset.context });
  Schema.applyPreset(report, preset);
  return Object.assign(report, { _presetId: id }, settings);
}

function renderReport(report, school = makeSchool()) {
  return window.APP.PrintPivot.renderReport(report, school, school.bell.periods);
}

describe("supervision sections in timetable reports", () => {
  beforeEach(() => {
    window.APP = window.APP || {};
    window.APP.printSettings = { pageNumbers: "none", marginMM: 0, orientation: "portrait" };
  });

  it("does not render a supervision block by default", () => {
    const pages = renderReport(makeReport());
    expect(pages.length).toBe(1);
    expect(pages[0].querySelector(".chrx-supervision-section")).toBeNull();
  });

  it("renders a supervision block when printsubstduty is enabled", () => {
    const pages = renderReport(makeReport("class", { printsubstduty: true }));
    expect(pages.length).toBe(1);
    const block = pages[0].querySelector(".chrx-supervision-section");
    expect(block).not.toBeNull();
    expect(block.textContent).toContain("Supervision duties");
    expect(block.textContent).toContain("R1");
  });

  it("shows the duty teacher for the class's home room", () => {
    const pages = renderReport(makeReport("class", { printsubstduty: true }));
    const block = pages[0].querySelector(".chrx-supervision-section");
    expect(block.textContent).toContain("Mr. Das");
  });

  it("hides the block when there is no supervision for the room", () => {
    const school = makeSchool();
    school.classrooms.push({ id: "r99", name: "R1" });
    school.classroomsupervisions = [{ id: "sv2", classroomid: "r99", teacherid: "t2", day: 0, period: 1 }];
    const pages = renderReport(makeReport("class", { printsubstduty: true }), school);
    expect(pages[0].querySelector(".chrx-supervision-section")).toBeNull();
  });

  it("prints every assignment, including break, week and term labels", () => {
    const school = makeSchool();
    school.weeks = [{ id: "w2", name: "Week B" }];
    school.terms = [{ id: "t2", name: "Term 2" }];
    school.classroomsupervisions.push(
      { classroomid: "r1", teacherid: "t1", day: "0", period: "1" },
      { classroomid: "r1", teacherid: "t2", day: 0, period: 1, break: "1", week: "w2", term: "t2" },
    );
    const [page] = renderReport(makeReport("class", { printsubstduty: true }), school);
    const rows = [...page.querySelectorAll(".chrx-supervision-section tbody tr")];
    expect(rows[0].textContent).toContain("Ms. Rao");
    expect(rows[0].textContent).toContain("Mr. Das");
    expect(rows[1].textContent).toContain("Break after");
    expect(rows[1].textContent).toContain("Week B · Term 2");
  });

  it("keeps teacher duty-only pages and filters the summary by visible teacher and day", () => {
    const settings = { printsubstduty: true, hideEmptyRows: true, hideEmptyCols: true };
    const pages = renderReport(makeReport("teacher", settings));
    expect(pages[0].querySelector(".chrx-supervision-section")).toBeNull();
    expect(pages[1].dataset.chrxEmpty).toBeUndefined();
    expect(pages[1].querySelector(".chrx-supervision-section").textContent).toContain("R1 — Mr. Das");
    const summary = makeReport("summary_of_teachers", settings);
    const [monday, tuesday] = renderReport(summary);
    expect(monday.querySelector(".chrx-supervision-section").textContent).toContain("Mr. Das");
    expect(tuesday.querySelector(".chrx-supervision-section")).toBeNull();
    summary.filters.teachers = ["t1"];
    expect(renderReport(summary)[0].querySelector(".chrx-supervision-section")).toBeNull();
  });

  it("scopes room timetable duties by room ID", () => {
    const school = makeSchool();
    school.classrooms.push({ id: "r2", name: "R1" });
    const [first, second] = renderReport(makeReport("room", { printsubstduty: true }), school);
    expect(first.querySelector(".chrx-supervision-section").textContent).toContain("Mr. Das");
    expect(second.querySelector(".chrx-supervision-section")).toBeNull();
  });

  it("round-trips supervision through saved layouts and defaults older layouts to off", () => {
    window.APP.school = { ...makeSchool(), printReports: [] };
    window.APP.activePrintTemplate = "class";
    window.APP.activePrintReport = makeReport("class", { printsubstduty: true });
    const saved = SavedReports.save("With supervision");
    expect(saved.asc.printsubstduty).toBe(true);
    window.APP.activePrintReport = makeReport();
    SavedReports.apply(saved.id);
    expect(window.APP.activePrintReport.printsubstduty).toBe(true);

    window.APP.school.printReports.push({ id: "older", baseTemplate: "class", reportSnapshot: { style: {} } });
    SavedReports.apply("older");
    expect(window.APP.activePrintReport.printsubstduty).toBe(false);
  });
});
