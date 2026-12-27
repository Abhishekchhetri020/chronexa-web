import { describe, it, expect } from "vitest";
import "../js/ui/state.js";
import "../js/ui/wizard/create_new.js";
import "../js/ui/io/export_ics.js";
import "../js/ui/io/export_html.js";
import "../js/ui/io/export_csv.js";
import "../js/ui/io/export_excel.js";
import "../js/ui/io/export_atlantis.js";
import "../js/ui/print_preview/templates_registry.js";
import "../js/ui/print_preview/templates/_helpers.js";
import "../js/ui/print_preview/templates/summary_of_teachers.js";
import "../js/ui/print_preview/print_report_schema.js";
import "../js/ui/print_preview/print_presets.js";
import "../js/ui/print_preview/pivot_engine.js";

/** A seven-day school: the XML importer supports it (daysPerWeek 7). */
function sevenDaySchool() {
  const s = {
    schoolName: "Seven Day School",
    daysPerWeek: 7,
    bell: { periods: [{ index: 1, label: "P1", startMin: 480, endMin: 520 }] },
    teachers: [{ id: "t1", name: "Asha" }],
    classes: [{ id: "c1", name: "VI A" }],
    subjects: [{ id: "s1", name: "Maths", short: "MAT" }],
    lessons: [{ id: "L1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 }],
    cards: [{ lessonId: "L1", day: 6, period: 1 }],   // Sunday
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("seven-day schools keep their Sunday in exports", () => {
  it("the ICS export includes the Sunday lesson", () => {
    const ics = window.APP.io.buildIcsText(sevenDaySchool(), "all", null);
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("BYDAY=SU");
  });

  it("the HTML timetable includes the Sunday column and the lesson", () => {
    const html = window.APP.io.buildHtmlExport(sevenDaySchool(), { type: "all" });
    expect(html).toContain(">Sun<");
    expect(html).toContain("MAT");
  });

  it("the CSV timetable includes the Sunday row", () => {
    const csv = window.APP.io.buildCsvExport(sevenDaySchool(), { type: "class", id: "c1" });
    expect(csv).toContain("Sunday");
    expect(csv).toContain("Maths");
  });

  it("the Excel class schedule and the Atlantis file name Sunday", () => {
    const wb = window.APP.io.buildExcelWorkbook(sevenDaySchool(), { type: "class", id: "c1" });
    const rows = wb.Sheets["Class Schedule"].rows;
    expect(rows.some((r) => r[1] === "Sun")).toBe(true);
    expect(window.ExportAtlantis.build(sevenDaySchool())).toContain("So");
  });

  it("a print template that lists days by name shows Sunday", () => {
    window.APP = window.APP || {};
    window.APP.school = sevenDaySchool();
    window.APP.printSettings = { pageNumbers: "none", marginMM: 0, orientation: "portrait" };
    const tpl = window.APP.printTemplates.get("summary_of_teachers");
    const text = tpl.render(sevenDaySchool()).map((p) => p.textContent).join(" ");
    expect(text).toContain("Sun");
  });

  it("the print pivot report shows a Sunday row", () => {
    window.APP = window.APP || {};
    window.APP.school = sevenDaySchool();
    const Schema = window.APP.PrintReportSchema;
    const preset = window.APP.PrintPresets.list().find((p) => (p.rows || []).includes("day")) || window.APP.PrintPresets.get("class");
    const report = Schema.create({ context: preset.context });
    Schema.applyPreset(report, preset);
    report._presetId = preset.id;
    const pages = window.APP.PrintPivot.renderReport(report, sevenDaySchool(), sevenDaySchool().bell.periods);
    expect(pages.map((p) => p.textContent).join(" ")).toContain("Sun");
  });
});
