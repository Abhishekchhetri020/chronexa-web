// Floor duty rows ("1st Floor", "2nd Floor", "3rd Floor", supervision areas)
// are stored as classes in aSc files, but they are not real classes. Visible
// class counts leave them out; the rows themselves stay in the grid.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { isDutyClass, realClassCount } from "../js/util/class_rows.js";
import * as Page from "../js/ui/pages/page.js";
import "../js/ui/editor/grid_canvas.js";
import "../js/ui/solver_ui/prelaunch_dialog.js";

const bell = { periods: [1, 2].map(i => ({ index: i, label: "P" + i, isTeaching: true })) };

function makeSchool() {
  const classes = [
    { id: "c1", name: "I A" }, { id: "c2", name: "I B" }, { id: "c3", name: "II A" },
    { id: "f1", name: "1st Floor" }, { id: "f2", name: "2nd Floor" }, { id: "f3", name: "3rd Floor" },
  ];
  const subjects = [{ id: "s1", name: "Maths", abbr: "Mat" }];
  const teachers = [{ id: "t1", name: "Ms. Asha", abbr: "Asha" }];
  const lessons = [{ id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1 }];
  const cards = [{ lessonId: "l1", day: 0, period: 1 }];
  return {
    id: "floor-count-test", schoolName: "Test school", daysPerWeek: 2,
    bell, subjects, classes, teachers, classrooms: [], lessons, cards,
    _idx: {
      subjectById: { s1: subjects[0] }, classById: Object.fromEntries(classes.map(c => [c.id, c])),
      teacherById: { t1: teachers[0] }, lessonById: { l1: lessons[0] },
    },
  };
}

describe("floor duty rows are not counted as classes", () => {
  let origGetContext;

  beforeEach(() => {
    document.body.innerHTML = `<div id="chrx-page"></div><div id="editor-root"></div><div id="chrx-tray-stats"></div><div id="editor-unplaced-count"></div>`;
    window.APP.school = makeSchool();
    window.APP.editor = { perspective: "class", viewMode: "overview", zoom: "mid", colorBy: "subject" };
    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () {
      return { font: "700 11.5px sans-serif", measureText: t => ({ width: String(t || "").length * 6 }) };
    };
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    try { Page.close(); } catch {}
  });

  it("has one test for a floor duty class and counts only real classes", () => {
    const school = window.APP.school;
    expect(["1st Floor", "2nd Floor", "3rd Floor"].every(n => isDutyClass({ name: n }))).toBe(true);
    expect(isDutyClass({ name: "I A" })).toBe(false);
    expect(realClassCount(school)).toBe(3);
  });

  it("the School data tab says Classes 3", () => {
    Page.open("classes");
    const tab = [...document.querySelectorAll(".pg-tabs button")].find(b => b.dataset.id === "classes");
    expect(tab.textContent.replace(/\s+/g, " ").trim()).toBe("Classes 3");
  });

  it("the tray statistics and the grid header say 3 classes", () => {
    document.getElementById("editor-root").hidden = false;
    window.Editor.render(document.getElementById("editor-root"));
    const tray = document.getElementById("chrx-tray-stats").textContent.replace(/\s+/g, " ");
    expect(tray).toMatch(/3\s*classes/);
    expect(tray).not.toMatch(/6\s*classes/);
    const header = document.querySelector("#editor-root .chrx-ob-sub")?.textContent || "";
    expect(header).toMatch(/3\s*classes/);
  });

  it("the Generate panel says 3 classes", () => {
    window.SolverUI.PreLaunch.open({ school: window.APP.school });
    const summary = document.getElementById("csu-prelaunch-summary").textContent.replace(/\s+/g, " ");
    expect(summary).toMatch(/3\s*classes/);
    expect(summary).not.toMatch(/6\s*classes/);
  });
});
