// @vitest-environment jsdom
// CSV, Excel and iCal exports: right cells, quoting, formula guards, dates.
import { describe, it, expect, beforeEach } from "vitest";
import "../../js/ui/state.js";
import { buildCsvExport } from "../../js/ui/io/export_csv.js";
import { buildExcelWorkbook } from "../../js/ui/io/export_excel.js";
import { buildIcsText } from "../../js/ui/io/export_ics.js";
import { rng, makeRandomSchool } from "./random.js";

const BELL = (n) => ({ periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, label: "P" + (i + 1), startMin: 480 + i * 45, endMin: 520 + i * 45, isTeaching: true })) });

function school(over = {}) {
  return {
    schoolName: "Export Test School",
    daysPerWeek: 6,
    bell: BELL(4),
    subjects: [{ id: "s1", name: "Maths", abbr: "MAT" }, { id: "s2", name: "Science", abbr: "SCI" }],
    teachers: [{ id: "t1", name: "Asha Rao", abbr: "AR" }, { id: "t2", name: "Bala Iyer", abbr: "BI" }],
    classes: [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }],
    classrooms: [{ id: "r1", name: "Room 1" }],
    lessons: [
      { id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 2 },
      { id: "l2", subjectId: "s2", teacherIds: ["t2"], classIds: ["c2"], periodsPerWeek: 1 },
    ],
    cards: [
      { lessonId: "l1", day: 0, period: 1, classroomId: "r1" },
      { lessonId: "l1", day: 2, period: 3 },
      { lessonId: "l2", day: 1, period: 2 },
    ],
    ...over,
  };
}

const FORMULA_START = /^[=+\-@\t\r]/;

function csvCells(csv) {
  // RFC 4180 parse, enough for these tests.
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

describe("CSV export", () => {
  it("quotes commas, quotes and newlines the RFC 4180 way", () => {
    const s = school({ classes: [{ id: "c1", name: 'VI "A", room 2\nfloor' }] });
    const csv = buildCsvExport(s, { type: "all" });
    expect(csv).toContain('"VI ""A"", room 2\nfloor"');
    const cells = csvCells(csv).flat();
    expect(cells).toContain('VI "A", room 2\nfloor');
  });

  it("keeps a name starting = + - or @ from becoming a formula", () => {
    const s = school({
      classes: [{ id: "c1", name: "=1+1" }, { id: "c2", name: "+cmd" }],
      subjects: [{ id: "s1", name: "-2", abbr: "M" }, { id: "s2", name: "@SUM(A1)", abbr: "S" }],
    });
    const cells = csvCells(buildCsvExport(s, { type: "all" })).flat();
    for (const c of cells) expect(c.startsWith("=") || c.startsWith("+") || c.startsWith("-") || c.startsWith("@")).toBe(false);
    expect(cells).toContain("'=1+1");
    expect(cells).toContain("'+cmd");
    expect(cells).toContain("'-2");
    expect(cells).toContain("'@SUM(A1)");
  });

  it("writes start and end clock times from the bell", () => {
    const csv = buildCsvExport(school(), { type: "all" });
    const rows = csvCells(csv);
    expect(rows[0]).toEqual(["Day", "Period", "Start", "End", "Class", "Subject", "Teacher", "Room"]);
    const first = rows.find((r) => r[0] === "Monday" && r[1] === "1");
    expect(first.slice(2, 4)).toEqual(["08:00", "08:40"]);
    const p3 = rows.find((r) => r[0] === "Wednesday" && r[1] === "3");
    expect(p3.slice(2, 4)).toEqual(["09:30", "10:10"]);
  });
});

describe("Excel export", () => {
  it("keeps names exactly as typed: a sheet file marks them as text, so no apostrophe may show", () => {
    const s = school({
      classes: [{ id: "c1", name: "=1+1" }],
      subjects: [{ id: "s1", name: "+Maths", abbr: "+M" }],
      teachers: [{ id: "t1", name: "A", abbr: "@A" }],
      classrooms: [{ id: "r1", name: "-Room" }],
    });
    const wb = buildExcelWorkbook(s, { type: "all" });
    const strings = Object.values(wb.Sheets).flatMap((sh) => (sh.rows || []).flat()).filter((c) => typeof c === "string");
    expect(strings).toContain("+Maths");
    expect(strings.some((c) => /^'[=+\-@]/.test(c))).toBe(false);
  });

  it("never puts undefined or NaN in a cell of a small seeded school", () => {
    for (let seed = 1; seed <= 10; seed++) {
      const r = rng(seed);
      const s = makeRandomSchool(seed, { days: 1 + r.int(6), periods: 1 + r.int(12), lessons: r.int(4), teachers: r.int(3), classes: r.int(3), subjects: r.int(3), rooms: r.int(3) });
      const wb = buildExcelWorkbook(s, { type: "all" });
      for (const sh of Object.values(wb.Sheets)) for (const cell of (sh.rows || []).flat()) {
        expect(cell === undefined, "undefined cell, seed " + seed).toBe(false);
        expect(Number.isNaN(cell), "NaN cell, seed " + seed).toBe(false);
      }
    }
  });
});

describe("iCal export", () => {
  const byteLen = (s) => new TextEncoder().encode(s).length;

  it("writes the right dates and clock times", () => {
    const ics = buildIcsText(school(), "all");
    const events = ics.split("BEGIN:VEVENT").slice(1);
    expect(events).toHaveLength(3);
    const monday = events.find((e) => /SUMMARY:Maths/.test(e) && /BYDAY=MO/.test(e));
    // 08:00 to 08:40, local floating time
    expect(monday).toMatch(/DTSTART:\d{8}T080000/);
    expect(monday).toMatch(/DTEND:\d{8}T084000/);
    expect(monday).toMatch(/RRULE:FREQ=WEEKLY;COUNT=40;BYDAY=MO/);
    // a Wednesday period 3 is 09:30 to 10:10
    const wed = events.find((e) => /BYDAY=WE/.test(e));
    expect(wed).toMatch(/DTSTART:\d{8}T093000/);
    expect(wed).toMatch(/DTEND:\d{8}T101000/);
  });

  it("escapes commas, semicolons, newlines and backslashes in names", () => {
    const s = school({ schoolName: 'A, B; C\\D\nE', classes: [{ id: "c1", name: "VI, A; B" }, { id: "c2", name: "VI B" }] });
    const ics = buildIcsText(s, "all");
    expect(ics).toContain("X-WR-CALNAME:A\\, B\\; C\\\\D\\nE");
    expect(ics).toContain("SUMMARY:Maths · VI\\, A\\; B · Room 1");
  });

  it("keeps every line within the 75 octet limit, even with Hindi names", () => {
    const s = school({
      subjects: [{ id: "s1", name: "गणित और विज्ञान का पाठ", abbr: "गणित और विज्ञान" }, { id: "s2", name: "Science", abbr: "Sci" }],
      classes: [{ id: "c1", name: "छठी कक्षा अ" }, { id: "c2", name: "VI B" }],
      classrooms: [{ id: "r1", name: "कक्षा कक्ष एक" }],
    });
    const ics = buildIcsText(s, "all");
    for (const line of ics.split("\r\n")) expect(byteLen(line), line).toBeLessThanOrEqual(75);
    // Escaped, not lost: the content can be read back after unfolding.
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("छठी कक्षा अ");
    expect(unfolded).toContain("कक्षा कक्ष एक");
  });
});
