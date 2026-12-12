import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi, beforeAll } from "vitest";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../js/xml/write_timetable_xml.js";
import { solve } from "../js/solver/csp_solver.js";
import { checkPlacement } from "../js/solver/constraints.js";
import { parallelRelation } from "../js/solver/parallel_subgroups.js";
import { ClassGrid } from "../js/ui/class_grid.js";
import { CreateNew } from "../js/ui/wizard/create_new.js";
import { Editor } from "../js/ui/editor/grid_canvas.js";
import { VerificationPro } from "../js/ui/components/verification_panel_pro.js";
import "../js/ui/print_preview/templates_registry.js";
import "../js/ui/print_preview/templates/_helpers.js";
import "../js/ui/print_preview/templates/classwise_with_table.js";
import "../js/ui/print_preview/templates/daily_attendance.js";
import "../js/ui/print_preview/templates/timetable_for_student.js";
import "../js/ui/print_preview/templates/teacherwise_with_table.js";

const xml = readFileSync(resolve(import.meta.dirname, "fixtures/parallel-subgroups.xml"), "utf8");
beforeAll(() => { window.SolverConstraints = { checkPlacement }; });
const load = () => parseTimetableXml.parseText(xml, "parallel-subgroups.xml");
const slot = card => [card.day, card.period].join(",");
function subset(classIds) {
  const school = load();
  school.lessons = school.lessons.filter(lesson => lesson.classIds.some(id => classIds.includes(id)));
  school.relations = school.relations.filter(rel => classIds.includes(rel.classids[0]));
  school.cards = [];
  return school;
}

function solveCsp(school) {
  return solve(school, { timeLimitSec: 2, warmStart: false, disableLearning: true }).assignment;
}

function expectParallel(school, assignment) {
  const occupied = new Set();
  for (const lesson of school.lessons) {
    const span = lesson.periodsPerCard;
    const cards = assignment.filter(card => card.lessonId === lesson.id);
    expect(cards, lesson.id).toHaveLength(lesson.periodsPerWeek / span);
    for (const card of cards) {
      for (let offset = 0; offset < span; offset++) {
        for (const [kind, ids] of [
          ["teacher", lesson.teacherIds], ["room", card.classroomId ? [card.classroomId] : []], ["group", lesson.groupIds],
        ]) {
          for (const id of ids) {
            const key = [kind, id, card.day, card.period + offset].join("|");
            expect(occupied.has(key), key).toBe(false);
            occupied.add(key);
          }
        }
      }
    }
  }
  for (const relation of school.relations.filter(rel => rel.typ === "n_18" && !rel.disabled)) {
    const slots = relation.lessonids.map(id => assignment.filter(card => card.lessonId === id).map(slot).sort());
    for (const member of slots.slice(1)) expect(member, relation.lessonids.join(",")).toEqual(slots[0]);
  }
}

describe("parallel subgroup lessons", () => {
  it("F-A imports VI A and generates its two languages at the same three slots", () => {
    const school = subset(["vi"]);
    expect(school.relations).toEqual([expect.objectContaining({ typ: "n_18", lessonids: ["vi-san", "vi-urd"] })]);
    const placed = solveCsp(school);
    expectParallel(school, placed);
    school.cards = placed;
    for (const card of placed) expect(checkPlacement(school, card.lessonId, card.day, card.period, card.classroomId).hard).toEqual([]);
  });

  it("F-B synchronises the IX A triple and both other IX classes through one Sanskrit lesson", () => {
    const school = subset(["ixa", "ixb", "ixc"]);
    expect(school.relations).toHaveLength(3);
    expect(school.relations.every(rel => rel.lessonids.includes("ix-san"))).toBe(true);
    expect(school.relations.some(rel => rel.lessonids.includes("ixa-whole"))).toBe(false);
    expectParallel(school, solveCsp(school));
  });

  it("F-C aligns the starts of X A doubles and never crosses the explicit aSc break", () => {
    const school = subset(["x"]);
    const placed = solveCsp(school);
    expectParallel(school, placed);
    expect(placed.every(card => ![4, 6, 8].includes(card.period))).toBe(true);
    school.cards = placed;
    expect(VerificationPro.collectViolations(school).filter(v => v.message.includes("Parallel subgroups"))).toEqual([]);
  });

  it("finds shared slots across all seven sets when the same teachers also teach X A doubles", () => {
    const school = load();
    school.cards = [];
    expectParallel(school, solveCsp(school));
  });

  it.each([
    ["the same group", ["vi-san"], ["vi-san"]],
    ["overlapping group sets", ["vi-san", "vi-urd"], ["vi-san"]],
    ["the entire class", [], ["vi-san"]],
    ["different divisions", ["vi-san"], ["vi-extra"]],
    ["multiple divisions including another group's division", ["vi-san", "vi-extra"], ["vi-urd"]],
  ])("F-D refuses %s in a single shared slot", (_, left, right) => {
    const school = subset(["vi"]);
    school.daysPerWeek = 1;
    school.bell.periods = school.bell.periods.slice(0, 1);
    school.breaks = [];
    school.groups.push({ id: "vi-extra", classId: "vi", divisionTag: 4 });
    school.lessons[0].groupIds = left;
    school.lessons[1].groupIds = right;
    school.lessons.forEach(lesson => { lesson.periodsPerWeek = 1; });
    school.relations = [];
    expect(solveCsp(school)).toHaveLength(1);
  });

  it("F-E uses the lessons selected in a manually created relation before any cards exist", () => {
    const school = subset(["vi"]);
    school.relations = [parallelRelation("vi", school.lessons)];
    school.lessons[0].fixedDay = 3;
    school.lessons[0].fixedPeriod = 5;
    const placed = solveCsp(school);
    expectParallel(school, placed);
    expect(placed).toContainEqual(expect.objectContaining({ lessonId: "vi-urd", day: 3, period: 5 }));
  });

  it("F-F reports near-misses and ignores shells and differently scheduled divisions", () => {
    const near = xml.replace('lessonid="vi-urd" days="000001" period="3"', 'lessonid="vi-urd" days="000001" period="4"');
    const school = parseTimetableXml.parseText(near);
    expect(school._meta.parallelSubgroups).toEqual({
      created: 6, nearMisses: [{ classId: "vi", division: 2, lessonIds: ["vi-san", "vi-urd"] }],
    });
    const different = near
      .replace('lessonid="vi-urd" days="001000" period="7"', 'lessonid="vi-urd" days="001000" period="1"')
      .replace('lessonid="vi-urd" days="000010" period="8"', 'lessonid="vi-urd" days="000010" period="1"');
    expect(parseTimetableXml.parseText(different)._meta.parallelSubgroups).toEqual({ created: 6, nearMisses: [] });
  });

  it("F-G keeps the available member and reports exactly the three unpaired occurrences", () => {
    const school = subset(["vi"]);
    school.teachers.find(t => t.id === "tu").timeOff =
      Array.from({ length: 6 }, () => Array(8).fill("unavailable"));
    school.cards = solveCsp(school);
    expect(school.cards.map(c => c.lessonId)).toEqual(["vi-san", "vi-san", "vi-san"]);
    const violations = VerificationPro.collectViolations(school).filter(v => v.message.includes("Parallel subgroups"));
    expect(violations).toHaveLength(3);
    for (const v of violations) {
      expect(v.severity).toBe("hard");
      expect(v.message).toContain("Urdu is unplaced");
      expect(VerificationPro.suggestFix(school, v)).toBeNull();
    }
  });

  it("reports cross-day scatter and suggests a move back to the partner slot", () => {
    const school = load();
    const moved = school.cards.find(c => c.lessonId === "vi-san" && c.day === 2);
    moved.day = 3;
    const issues = VerificationPro.collectViolations(school).filter(v => v.message.includes("Parallel subgroups"));
    expect(issues).toHaveLength(2);
    const issue = issues.find(v => v.card === moved);
    expect(issue.message).toContain("Urdu is at Wed P7");
    expect(VerificationPro.suggestFix(school, issue)).toMatchObject({ d: 2, p: 7 });
  });

  it("leaves complementary calendar slices independent and respects disabling the set", () => {
    const school = subset(["vi"]);
    school.weeksDefs = [{ id: "a", bits: "10" }, { id: "b", bits: "01" }];
    school.lessons.forEach((lesson, index) => Object.assign(lesson, { periodsPerWeek: 1, fixedDay: index, fixedPeriod: 1, weeksDefId: index ? "b" : "a" }));
    school.cards = solveCsp(school);
    expect(school.cards).toHaveLength(2);
    expect(VerificationPro.collectViolations(school).filter(v => v.message.includes("Parallel subgroups"))).toEqual([]);
    school.lessons[1].weeksDefId = "a";
    school.cards = [];
    expect(solveCsp(school)).toHaveLength(1);
    school.relations[0].disabled = true;
    expect(solveCsp(school)).toHaveLength(2);
  });

  it("round-trips group and lesson IDs, existing relations, edits, disabling and deletion", () => {
    const original = xml.replace("</timetable>", '<relations><relation typ="n_13" classids="vi" subjectids="hin" disabled="1" custom="retain"/></relations></timetable>');
    const school = parseTimetableXml.parseText(original);
    expect(school._meta.parallelSubgroups.created).toBe(7);
    expect(school.relations).toContainEqual(expect.objectContaining({ typ: "n_13", disabled: true }));
    school.relations.find(rel => rel.classids[0] === "ixa").disabled = true;
    school.relations = school.relations.filter(rel => !(rel.typ === "n_18" && rel.classids[0] === "x"));
    const output = writeTimetableXml(school, original);
    expect(output).toContain('lessonids="vi-san,vi-urd"');
    expect(output).toContain('custom="retain"');
    const reopened = parseTimetableXml.parseText(output);
    expect(reopened.groups).toEqual(school.groups);
    expect(reopened.lessons.map(l => l.groupIds)).toEqual(school.lessons.map(l => l.groupIds));
    expect(reopened.relations.filter(rel => rel.typ === "n_18")).toHaveLength(6);
    expect(reopened.relations).toContainEqual(expect.objectContaining({ typ: "n_18", classids: ["ixa"], disabled: true }));
    expect(reopened.relations).toContainEqual(expect.objectContaining({ typ: "n_13", disabled: true }));
    expect(reopened._meta.parallelSubgroups.created).toBe(0);
  });
});

describe("parallel subgroup displays", () => {
  it("F-H the real editor class panel distinguishes subgroup sharing from a class clash", () => {
    const school = load();
    document.body.innerHTML = '<div id="editor-root"></div><div id="editor-inspector-root"></div>';
    window.APP.school = school;
    window.APP.editor = { selectedClassId: "ixa", perspective: "class", viewMode: "overview" };
    const root = document.getElementById("editor-root");
    const shownConflicts = () => document.querySelector("#chrx-class-panel .chrx-class-panel__stats > div:last-child strong")?.textContent;
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({ measureText: () => ({ width: 40 }) }));
    Editor.render(root);
    expect(shownConflicts()).toBe("0");
    const conflicting = school.lessons.find(lesson => lesson.id === "ixa-whole");
    conflicting.groupIds = ["ixa-hin"];
    const card = school.cards.find(c => c.lessonId === conflicting.id);
    card.day = 0;
    card.period = 4;
    CreateNew.refreshIndex();
    Editor.render(root);
    expect(shownConflicts()).toBe("1");
    canvas.mockRestore();
  });

  it("F-H2 shows all IX A slot entries in the Step 3 grid and printed class, attendance and student tables", () => {
    const school = load();
    window.APP.school = school;
    window.APP.filter = "";
    window.APP.printSettings = {};
    CreateNew.refreshIndex();
    const host = document.createElement("div");
    ClassGrid.render(host);
    const cell = host.querySelector('td[data-row-id="ixa"][data-day="0"][data-period="4"]');
    const subjects = ["Hindi", "Urdu", "Sanskrit"];
    expect([...cell.querySelectorAll("button")].map(button => button.firstElementChild.textContent)).toEqual(subjects);
    expect(cell.textContent).not.toMatch(/\+\d/);

    const page = (type, title) => window.APP.printTemplates.get(type).render(school).find(node => node.querySelector("h2").textContent.includes(title));
    const gridCell = (type, title) => page(type, title).querySelector("tbody tr:first-child").cells[4];
    expect([...gridCell("classwise_with_table", "IX A").children].map(node => node.textContent)).toEqual(subjects);
    for (const subject of subjects) {
      expect(gridCell("timetable_for_student", "IX A").textContent).toContain(subject);
      expect(page("daily_attendance", "IX A — Mon").querySelector("tbody").textContent).toContain(subject);
    }
    for (const cards of Object.values(school._idx.cardsByTeacher)) {
      expect(new Set(cards.map(slot)).size).toBe(cards.length);
    }
    expect(gridCell("teacherwise_with_table", "Sanskrit Teacher").firstElementChild.textContent).toBe("Sanskrit");
  });
});
