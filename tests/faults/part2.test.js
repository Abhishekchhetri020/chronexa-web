// @vitest-environment jsdom
// Part 2: the small things.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../../js/ui/state.js";
import "../../js/ui/wizard/create_new.js";
import "../../js/ui/pages/page.js";
import "../../js/ui/entities/teachers.js";
import "../../js/ui/entities/classes.js";
import "../../js/ui/entities/subjects.js";
import "../../js/ui/entities/classrooms.js";
import { parseCardPatterns, formatCardPatterns } from "../../js/solver/card_patterns.js";
import { makeStrip } from "../../js/ui/print_preview/page_strip.js";
import { writeTimetableXml } from "../../js/xml/write_timetable_xml.js";
import { parseTimetableXml } from "../../js/xml/parse_timetable_xml.js";

function pageSchool() {
  const s = {
    schoolName: "Part two school", daysPerWeek: 5,
    bell: { periods: [1, 2, 3].map((i) => ({ index: i, label: "P" + i, startMin: 480 + i * 45, endMin: 520 + i * 45, isTeaching: true })) },
    teachers: [{ id: "t1", name: "Old Teacher", abbr: "OT" }],
    classes: [{ id: "c1", name: "VI A" }],
    subjects: [{ id: "s1", name: "Maths", abbr: "MAT" }],
    classrooms: [{ id: "r1", name: "Room 1" }],
    lessons: [], cards: [], groups: [],
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

/** Fill the field called `label` in the open edit sheet and save. */
function fillAndSave(label, value) {
  const form = document.querySelector("form.chrx-ent-form");
  expect(form, "edit sheet was not opened").toBeTruthy();
  const field = [...form.querySelectorAll(".chrx-ent-field")]
    .find((f) => f.querySelector(".chrx-ent-field__lbl")?.textContent.trim().startsWith(label));
  expect(field, "no field " + label).toBeTruthy();
  const input = field.querySelector("input, textarea");
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  form.querySelector('button[type="submit"]').click();
}

describe("2a a new record on its page becomes the selected one", () => {
  let root;
  beforeEach(() => {
    window.APP.school = pageSchool();
    window.APP.audit = { append() {} };
    window.APP.history.clear();
    window.ChrxPages.open("teachers");
    root = document.getElementById("chrx-page");
  });
  afterEach(() => { window.ChrxPages.close(); document.body.innerHTML = ""; });

  it("a school opened from a file closes the page, whichever way it is announced", () => {
    document.dispatchEvent(new CustomEvent("app:school-loaded"));
    expect(window.ChrxPages.isOpen()).toBe(false);
  });

  for (const [kind, noun, label, name] of [
    ["teachers", "teacher", "First name", "Nisha"],
    ["classes", "class", "Name", "VII B"],
    ["subjects", "subject", "Name", "History"],
    ["classrooms", "classroom", "Name", "Room 2"],
  ]) {
    it(`selects the new ${noun}`, () => {
      window.ChrxPages.open(kind);
      root = document.getElementById("chrx-page");
      const add = root.querySelector(`[data-go="act"][data-act="new"][data-kind="${kind}"]`);
      expect(add, "Add button for " + kind).toBeTruthy();
      add.click();
      fillAndSave(label, name);
      const added = window.APP.school[kind][window.APP.school[kind].length - 1];
      expect(added.name.includes(name), "record was saved").toBe(true);
      const chosen = root.querySelector('.pg-main [data-go="pick"][aria-current="true"]');
      expect(chosen?.dataset.id, "selected row after adding a " + kind).toBe(added.id);
      expect(root.querySelector(".pg-side h2")?.textContent || "").toContain(name);
    });
  }
});

describe("2b the length pattern keeps the order that was typed", () => {
  it("parses 2+2+1+1 as 2, 2, 1, 1 and writes it back the same way", () => {
    // What the lesson form asks for, when it reads the box and saves it.
    expect(parseCardPatterns("2+2+1+1", 6, { keepOrder: true })).toEqual([[2, 2, 1, 1]]);
    expect(formatCardPatterns([[2, 2, 1, 1]])).toBe("2+2+1+1");
    expect(parseCardPatterns("1+3 | 3+1", 4, { keepOrder: true })).toEqual([[1, 3], [3, 1]]);
    // and the plain call still answers the multiset the rest of the app expects
    expect(parseCardPatterns("2 + 2 + 1 or 1+1+1+2", 5)).toEqual([[1, 2, 2], [1, 1, 1, 2]]);
  });

  it("keeps the order through XML out and in again", () => {
    const source = `<timetable><classes><class id="c" name="IX A"/></classes>
      <subjects><subject id="s" name="Math"/></subjects><teachers><teacher id="t" name="Teacher"/></teachers>
      <lessons><lesson id="l" classids="c" subjectid="s" teacherids="t" periodsperweek="6" periodspercard="2+2+1+1"/></lessons></timetable>`;
    const school = parseTimetableXml.parseText(source, "pattern.xml");
    expect(school.lessons[0].cardPatterns).toEqual([[2, 2, 1, 1]]);
    const again = parseTimetableXml.parseText(writeTimetableXml(school, source), "again.xml");
    expect(again.lessons[0].cardPatterns).toEqual([[2, 2, 1, 1]]);
  });
});

describe("2c print thumbnails without colour when Colours is off", () => {
  it("marks the page tile without colour and draws its lessons grey", () => {
    const strip = makeStrip(() => {});
    const page = document.createElement("section");
    page.className = "pp-sheet";
    page.dataset.sheet = "colour";
    page.dataset.colours = "off";
    const td = document.createElement("td");
    td.className = "chrx-pivot-datacell pp-lesson";
    td.style.setProperty("--pp-c", "#c3122f");
    td.textContent = "Maths";
    const table = document.createElement("table");
    const tbody = document.createElement("tbody");
    const tr = document.createElement("tr");
    tr.append(td);
    tbody.append(tr);
    table.append(tbody);
    page.append(table);

    strip.draw([page]);
    const tile = strip.node.querySelector(".chrx-pp-tile");
    expect(tile.dataset.colours).toBe("off");
    const box = tile.querySelector(".chrx-pp-tile-art i.is-lesson");
    expect(box, "a lesson box in the thumbnail").toBeTruthy();
    expect(box.style.getPropertyValue("--pp-c")).toBe("");
  });
});
