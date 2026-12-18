// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/editor/grid_canvas.js";

function makeSchool() {
  const subjects = [
    { id: "sub_1", name: "Maths", abbr: "Mat", color: "#2563eb" },
    { id: "sub_2", name: "English", abbr: "Eng", color: "#059669" },
  ];
  const classes = [{ id: "cls_1", name: "VI A" }];
  const teachers = [{ id: "t_1", name: "Mr. Ravi", abbr: "Ravi" }];
  const classrooms = [{ id: "r_1", name: "Room 1" }];
  const lessons = [
    { id: "les_1", subjectId: "sub_1", classIds: ["cls_1"], teacherIds: ["t_1"], preferredRoomId: "r_1", periodsPerWeek: 1 },
    { id: "les_2", subjectId: "sub_2", classIds: ["cls_1"], teacherIds: ["t_1"], preferredRoomId: "r_1", periodsPerWeek: 1 },
  ];
  const cards = [
    { lessonId: "les_1", day: 0, period: 1, classroomId: "r_1" },
    { lessonId: "les_2", day: 0, period: 2, classroomId: "r_1" },
  ];
  return {
    id: "b3-test",
    schoolName: "B3 Test School",
    daysPerWeek: 5,
    periodsPerDay: 4,
    bell: { periods: [1, 2, 3, 4].map(i => ({ index: i, label: "P" + i, isTeaching: true })) },
    subjects,
    classes,
    teachers,
    classrooms,
    lessons,
    cards,
    _idx: {
      subjectById: Object.fromEntries(subjects.map(s => [s.id, s])),
      classById: Object.fromEntries(classes.map(c => [c.id, c])),
      teacherById: Object.fromEntries(teachers.map(t => [t.id, t])),
      classroomById: Object.fromEntries(classrooms.map(r => [r.id, r])),
      lessonById: Object.fromEntries(lessons.map(l => [l.id, l])),
    },
  };
}

describe("Round 4 B3: patchCells keeps placed/unplaced counts in sync after displacement", () => {
  let origGetContext;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="editor-unplaced-count"></div>
      <div id="editor-root"></div>
      <div id="chrx-tray-stats"></div>
    `;
    window.APP.school = makeSchool();
    window.APP.editor = {
      perspective: "class",
      viewMode: "overview",
      zoom: "mid",
      colorBy: "subject",
    };

    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () {
      return {
        font: "700 11.5px sans-serif",
        measureText(text) { return { width: String(text || "").length * 6 }; },
      };
    };
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
  });

  it("updates #chrx-ob-stats and #chrx-tray-stats placed counts when patchCells runs after a card is displaced", () => {
    const root = document.getElementById("editor-root");
    window.Editor.render(root);

    const obStats = () => root.querySelector("#chrx-ob-stats")?.textContent || "";
    const trayStats = () => document.getElementById("chrx-tray-stats")?.textContent || "";

    expect(obStats()).toContain("2placed");
    expect(obStats()).toContain("0unplaced");
    expect(trayStats()).toContain("2placed");

    // Simulate a swap displacing les_2 off the grid (into hand / unplaced)
    window.APP.school.cards = window.APP.school.cards.filter(c => c.lessonId !== "les_2");
    const patched = window.Editor.patchCells(root, [{ rowKey: "cls_1", day: 0 }]);
    expect(patched).toBe(true);

    expect(obStats()).toContain("1placed");
    expect(obStats()).toContain("1unplaced");
    expect(trayStats()).toContain("1placed");
  });
});
