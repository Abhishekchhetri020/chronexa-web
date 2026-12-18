// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/editor/grid_canvas.js";

function makeSchool() {
  const subjects = [{ id: "sub_1", name: "Mathematics", abbr: "Maths", color: "#2563eb" }];
  const classes = [{ id: "cls_1", name: "VI A" }];
  const teachers = [{ id: "t_1", name: "Mr. Ravi", abbr: "Ravi" }];
  const classrooms = [{ id: "r_1", name: "Room 101" }];
  const lessons = [
    { id: "les_1", subjectId: "sub_1", classIds: ["cls_1"], teacherIds: ["t_1"], preferredRoomId: "r_1", periodsPerWeek: 1 },
  ];
  const cards = [{ lessonId: "les_1", day: 0, period: 1, classroomId: "r_1" }];
  return {
    id: "b6-test",
    schoolName: "B6 Test School",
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

describe("Round 4 B6: hover tip while carrying stays inside the viewport", () => {
  let origInnerWidth;
  let origInnerHeight;
  let origGetBCR;
  let origGetContext;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="editor-root"></div>
      <div id="editor-inspector-root"></div>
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

    origInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    origInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });

    origGetBCR = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      // Simulate docked bottom inspector overflowing below the 900px viewport
      if (this.id === "editor-inspector-root") {
        return { left: 12, top: 860, right: 272, bottom: 1020, width: 260, height: 160 };
      }
      if (this.id === "chrx-hover-tip") {
        if (this.style.position === "fixed") {
          const left = parseFloat(this.style.left) || 0;
          const top = parseFloat(this.style.top) || 0;
          return { left, top, right: left + 240, bottom: top + 96, width: 240, height: 96 };
        }
        return { left: 12, top: 914, right: 272, bottom: 1009, width: 260, height: 95 };
      }
      if (this.classList?.contains("chrx-vkarta")) {
        return { left: 1320, top: 840, right: 1410, bottom: 876, width: 90, height: 36 };
      }
      return { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 };
    };
  });

  afterEach(() => {
    document.body.classList.remove("chrx-card-in-hand");
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLElement.prototype.getBoundingClientRect = origGetBCR;
    if (origInnerWidth) Object.defineProperty(window, "innerWidth", origInnerWidth);
    if (origInnerHeight) Object.defineProperty(window, "innerHeight", origInnerHeight);
  });

  it("clamps #chrx-hover-tip inside the viewport when the inspector host would place it off-screen", () => {
    const root = document.getElementById("editor-root");
    window.Editor.render(root);

    document.body.classList.add("chrx-card-in-hand");
    const card = root.querySelector('.chrx-vkarta[data-lesson-id="les_1"]');
    expect(card).toBeTruthy();

    card.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    const tip = document.getElementById("chrx-hover-tip");
    expect(tip).toBeTruthy();
    const rect = tip.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(8);
    expect(rect.top).toBeGreaterThanOrEqual(8);
    expect(rect.right).toBeLessThanOrEqual(1440 - 8);
    expect(rect.bottom).toBeLessThanOrEqual(900 - 8);
  });
});
