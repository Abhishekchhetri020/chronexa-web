// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../../ui/wizard/create_new.js";
import "../../entry/print_bundle.js";
import { buildCsvExport } from "../../ui/io/export_csv.js";
import { buildHtmlExport } from "../../ui/io/export_html.js";
import { buildIcsText } from "../../ui/io/export_ics.js";
import "../../ui/io/export_atlantis.js";
import { StatisticsPanel } from "../../ui/components/statistics_panel.js";
import "../../ui/editor/placement_validator.js";
import { diffSchools } from "../../ui/components/version_history.js";
import "../../ui/io/compare_files.js";

/** One timetable in every form: a row per period (aSc files), or one row (Generate), with or without a span. */
function make(asGenerated, span) {
  const s = parseTimetableXml.parseText(readFileSync("docs/demo_sample-school.xml", "utf8"), "t.xml");
  // A few classes are enough, and keep the printed reports quick to draw.
  const keep = new Set(s.classes.slice(0, 3).map((c) => c.id));
  s.lessons = s.lessons.filter((l) => l.classIds.some((id) => keep.has(id)));
  const lessons = new Set(s.lessons.map((l) => l.id)), staff = new Set(s.lessons.flatMap((l) => l.teacherIds));
  s.cards = s.cards.filter((c) => lessons.has(c.lessonId));
  s.classes = s.classes.filter((c) => keep.has(c.id));
  s.teachers = s.teachers.filter((t) => staff.has(t.id));
  const gone = new Set(), at = new Map(s.cards.map((c) => [`${c.lessonId}|${c.day}|${c.period}`, c]));
  if (asGenerated) for (const c of [...s.cards].sort((a, b) => a.period - b.period)) {
    const next = at.get(`${c.lessonId}|${c.day}|${c.period + 1}`);
    if (gone.has(c) || !(s._idx.lessonById[c.lessonId].lessonLength > 1) || !next || gone.has(next)) continue;
    gone.add(next);
    if (span) c.span = span;
  }
  s.cards = s.cards.filter((c) => !gone.has(c));
  s.students = s.classes.slice(0, 2).map((c, i) => ({ id: "st" + i, firstName: "A" + i, lastName: "B", classId: c.id }));
  use(s);
  return { s, doubles: gone.size };
}
function use(s) {
  window.APP.school = s;
  window.CreateNew.refreshIndex();
  return s;
}
const sorted = (text) => text.split(/\r?\n/).sort();

describe.each([["with a span", 2], ["without a span", undefined]])("a double stored as one row %s looks like an imported one", (_name, span) => {
  let imported, made, doubles;
  beforeAll(() => {
    imported = make(false).s;
    ({ s: made, doubles } = make(true, span));
  });
  const same = (fn, label) => {
    const a = fn(use(imported)), b = fn(use(made));
    expect(b, label).toEqual(a);
  };

  it("in exported files", () => {
    expect(doubles).toBeGreaterThan(0);
    same((s) => sorted(buildCsvExport(s)), "csv");
    for (const [type, key] of [["class", "classes"], ["teacher", "teachers"], ["room", "classrooms"]]) {
      same((s) => s[key].map((e) => sorted(buildCsvExport(s, { type, id: e.id }))), "csv " + type);
    }
    const stripExportTs = (html) => html.replace(/Exported [^<]+ · Chronexa Web/g, "Exported <TS> · Chronexa Web");
    same((s) => stripExportTs(buildHtmlExport(s)), "html classes");
    same((s) => stripExportTs(buildHtmlExport(s, { type: "teacher" })), "html teachers");
    same((s) => sorted(buildIcsText(s)).filter((l) => !l.startsWith("DTSTAMP")), "calendar");
    same((s) => sorted(window.ExportAtlantis.build(s)), "standard plan");
  });

  it("in version history and Compare files, which must report no change", () => {
    use(imported);
    expect(diffSchools(imported, made).total).toBe(0);
    expect(window.APP.io.compareSchools(made).cards).toEqual({ added: [], removed: [], moved: [] });
    document.querySelector(".chrx-diff-root")?.remove();
    const gone = (c) => made._idx.lessonById[c.lessonId].lessonLength > 1;
    const moved = { ...made, cards: made.cards.map((c) => (gone(c) ? { ...c, day: c.day === 0 ? 1 : 0 } : c)) };
    expect(diffSchools(made, moved).counts).toEqual({ moved: 2 * doubles, added: 0, removed: 0 });
  });

  it("in Statistics", () => {
    same((s) => {
      const { teacherStats, classStats, roomStats, periodLoad, dayPeriodLoad, ...rest } = StatisticsPanel.compute(s);
      return { teacherStats, classStats, roomStats, periodLoad, dayPeriodLoad, keys: Object.keys(rest) };
    }, "statistics");
  });

  it("to the placement check", () => {
    const red = (s) => s.lessons.slice(0, 12).map((l) => [0, 1, 2, 3, 4].flatMap((d) => [1, 2, 3, 4, 5, 6, 7, 8].map((p) =>
      window.Placement.classify(l.id, d, p, null).reasons.map(String).sort().join(";"))));
    same(red, "placement");
  });

  it("in every printed report", () => {
    const ids = window.APP.printTemplates.list().map((t) => t.id ?? t);
    expect(ids.length).toBeGreaterThan(25);
    const text = (s, id) => {
      const pages = window.APP.printTemplates.get(id).render(s, s.bell.periods) || [];
      return pages.map((p) => [...p.querySelectorAll("td,th")].map((c) => c.textContent.trim()).filter(Boolean).sort().join("|"));
    };
    const differ = ids.filter((id) => JSON.stringify(text(use(imported), id)) !== JSON.stringify(text(use(made), id)));
    expect(differ).toEqual([]);
  }, 120_000);

  it("and parallel lessons in one square are all exported", () => {
    const s = use(make(false).s), card = s.cards[0], lesson = s._idx.lessonById[card.lessonId];
    const classId = lesson.classIds[0], room = s.classrooms[0];
    const other = { ...lesson, id: "parallel", subjectId: "px", teacherIds: ["tx"] };
    s.subjects.push({ id: "px", name: "Parallel Subject", abbr: "Parallel Subject" });
    s.teachers.push({ id: "tx", name: "Second Teacher" });
    s.lessons.push(other);
    s.cards.push({ lessonId: "parallel", day: card.day, period: card.period, classroomId: room?.id });
    use(s);
    const first = s._idx.subjectById[lesson.subjectId].name, day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][card.day];
    const csvRow = buildCsvExport(s, { type: "class", id: classId }).split("\r\n").find((l) => l.includes("Parallel Subject"));
    expect(csvRow.startsWith(day)).toBe(true);
    expect(csvRow).toContain(first);
    const html = buildHtmlExport(s, { type: "class", id: classId });
    const square = html.split("<td").find((c) => c.includes("Parallel Subject"));
    expect(square).toContain(s._idx.subjectById[lesson.subjectId].short || first);
  });
});
