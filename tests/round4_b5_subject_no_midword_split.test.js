// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/editor/grid_canvas.js";

function makeSchool() {
  const subjects = [
    { id: "sub_eng", name: "English", abbr: "English", color: "#4f46e5" },
    { id: "sub_hgr", name: "Hindi Gram", abbr: "Hindi Gram", color: "#059669" },
  ];
  const classes = [{ id: "cls_1", name: "VI A" }];
  const teachers = [{ id: "t_1", name: "Ms. Asha", abbr: "Asha" }];
  const classrooms = [{ id: "r_1", name: "Room 1" }];
  const lessons = [
    { id: "les_eng", subjectId: "sub_eng", classIds: ["cls_1"], teacherIds: ["t_1"], preferredRoomId: "r_1", periodsPerWeek: 1 },
    { id: "les_hgr", subjectId: "sub_hgr", classIds: ["cls_1"], teacherIds: ["t_1"], preferredRoomId: "r_1", periodsPerWeek: 1 },
  ];
  const cards = [
    { lessonId: "les_eng", day: 0, period: 1, classroomId: "r_1" },
    { lessonId: "les_hgr", day: 0, period: 2, classroomId: "r_1" },
  ];
  return {
    id: "b5-test",
    schoolName: "B5 Test School",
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

describe("Round 4 B5: Classes grid subject labels must not split single words mid-word", () => {
  let origGetContext;
  let origClientWidth;
  let origClientHeight;

  beforeEach(() => {
    document.body.innerHTML = `<div id="editor-root"></div>`;
    window.APP.school = makeSchool();
    window.APP.editor = {
      perspective: "class",
      viewMode: "overview",
      zoom: "mid",
      colorBy: "subject",
    };

    // Deterministic canvas width model: ~0.62 * fontPx per character.
    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function () {
      return {
        font: "700 11.5px sans-serif",
        measureText(text) {
          const m = String(this.font || "").match(/(\d+(?:\.\d+)?)px/);
          const px = m ? parseFloat(m[1]) : 11.5;
          return { width: String(text || "").length * px * 0.62 };
        },
      };
    };

    // Narrow Classes cell (~34px inner text box, 28px card height):
    // "English" (7 chars) is 34.72px even at 8px (> 34px), so it cannot fit on one line.
    // "Hindi" (5 chars) at 9px is 27.9px (<= 34px), so "Hindi Gram" can cleanly wrap on space.
    origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        if (this.classList?.contains("chrx-vk-line1")) return 34;
        if (this.classList?.contains("chrx-slot")) return 46;
        return 100;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        if (this.classList?.contains("chrx-vkarta")) return 28;
        return 30;
      },
    });
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    if (origClientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientWidth);
    if (origClientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientHeight);
  });

  it("falls back to a short code instead of wrapping a single long word mid-word, while keeping multi-word space wrapping", () => {
    const root = document.getElementById("editor-root");
    window.Editor.render(root);

    const engLine = root.querySelector('.chrx-vkarta[data-lesson-id="les_eng"] .chrx-vk-line1');
    const hgrLine = root.querySelector('.chrx-vkarta[data-lesson-id="les_hgr"] .chrx-vk-line1');

    expect(engLine).toBeTruthy();
    expect(engLine.dataset.fit).not.toBe("wrap");
    expect(engLine.textContent.length).toBeLessThan("English".length);

    expect(hgrLine).toBeTruthy();
    expect(hgrLine.dataset.fit).toBe("wrap");
    expect(hgrLine.textContent).toBe("Hindi Gram");
  });
});
