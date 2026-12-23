// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/editor/grid_canvas.js";

function makeSevenSubjectSchool() {
  const subjects = [
    { id: "sub_hin", name: "Hindi", abbr: "Hindi", color: "#e11d48" },
    { id: "sub_hgr", name: "Hindi Grammar", abbr: "Hindi Grammar", color: "#db2777" },
    { id: "sub_hli", name: "Hindi Literature", abbr: "Hindi Literature", color: "#c026d3" },
    { id: "sub_egr", name: "English Grammar", abbr: "English Grammar", color: "#4f46e5" },
    { id: "sub_eli", name: "English Literature", abbr: "English Literature", color: "#2563eb" },
    { id: "sub_kbo", name: "Kaushal Bodh", abbr: "Kaushal Bodh", color: "#059669" },
    { id: "sub_kvi", name: "Kaushal Vikas", abbr: "Kaushal Vikas", color: "#0d9488" },
    { id: "sub_num", name: "Numeracy", abbr: "Numeracy", color: "#d97706" },
    { id: "sub_lit", name: "Literacy", abbr: "Literacy", color: "#ea580c" },
    { id: "sub_cir", name: "Circle Time", abbr: "Circle Time", color: "#65a30d" },
    { id: "sub_pho", name: "Phonics", abbr: "Phonics", color: "#0284c7" },
    { id: "sub_con", name: "Conversation", abbr: "Conversation", color: "#7c3aed" },
    { id: "sub_act", name: "Activity", abbr: "Activity", color: "#be185d" },
    { id: "sub_lib", name: "Library", abbr: "Library", color: "#475569" },
    { id: "sub_spt", name: "Sports Meet Practice", abbr: "Sports", color: "#15803d" },
  ];
  const classes = [
    { id: "cls_1", name: "VI A" },
    { id: "cls_2", name: "VI B" },
    { id: "cls_3", name: "VI C" },
  ];
  const teachers = [
    { id: "t_1", name: "Ms. Nidhi Sharma", abbr: "Nidhi" },
    { id: "t_2", name: "Ms. Priya Verma", abbr: "Priya" },
    { id: "t_3", name: "Mr. Rahul Sen", abbr: "Rahul" },
  ];
  const classrooms = [{ id: "r_1", name: "Room 1" }];
  const lessons = subjects.slice(0, 14).map((s, i) => ({
    id: "les_" + s.id,
    subjectId: s.id,
    classIds: ["cls_1"],
    teacherIds: i === 0 ? ["t_1", "t_2", "t_3"] : ["t_1"],
    preferredRoomId: "r_1",
    periodsPerWeek: 1,
  }));
  lessons.push({
    id: "les_whole_school",
    subjectId: "sub_spt",
    classIds: ["cls_1", "cls_2", "cls_3"],
    teacherIds: ["t_1", "t_2", "t_3"],
    preferredRoomId: "r_1",
    periodsPerWeek: 1,
  });
  const cards = subjects.slice(0, 14).map((s, i) => ({
    lessonId: "les_" + s.id,
    day: Math.floor(i / 8),
    period: (i % 8) + 1,
    classroomId: "r_1",
  }));
  cards.push({ lessonId: "les_whole_school", day: 2, period: 1, classroomId: "r_1" });
  return {
    id: "woven-unique-test",
    schoolName: "Unique Labels School",
    daysPerWeek: 6,
    periodsPerDay: 8,
    bell: { periods: [1, 2, 3, 4, 5, 6, 7, 8].map(i => ({ index: i, label: "P" + i, isTeaching: true })) },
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

describe("Woven card labels: uniqueness across similar subjects and 3+ teacher counts", () => {
  let origGetContext;
  let origClientWidth;
  let origClientHeight;
  let lineWidth = 26;
  let cardHeight = 28;

  beforeEach(() => {
    document.body.innerHTML = `<div id="editor-root"></div>`;
    window.APP.school = makeSevenSubjectSchool();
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
        measureText(text) {
          const m = String(this.font || "").match(/(\d+(?:\.\d+)?)px/);
          const px = m ? parseFloat(m[1]) : 11.5;
          return { width: String(text || "").length * px * 0.62 };
        },
      };
    };

    origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get() {
        if (this.classList?.contains("chrx-vk-line1")) return lineWidth;
        if (this.classList?.contains("chrx-slot")) return lineWidth + 4;
        return 100;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        if (this.classList?.contains("chrx-vkarta")) return cardHeight;
        return 30;
      },
    });
  });

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    if (origClientWidth) Object.defineProperty(HTMLElement.prototype, "clientWidth", origClientWidth);
    if (origClientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", origClientHeight);
  });

  for (const [label, pxWidth] of [["1440px viewport (narrow cells)", 26], ["2000px viewport (wider cells)", 38]]) {
    it(`gives every subject a unique visible label at ${label} with no 5-char mid-word cuts`, () => {
      lineWidth = pxWidth;
      cardHeight = 28;
      const root = document.getElementById("editor-root");
      window.Editor.render(root);

      const seen = new Map();
      const uglyCuts = new Set(["Engli", "Kaush", "Numer", "Liter", "Circl", "Phoni", "Conve", "Activ", "Libra"]);
      for (const s of window.APP.school.subjects.slice(0, 14)) {
        const line = root.querySelector(`.chrx-vkarta[data-lesson-id="les_${s.id}"] .chrx-vk-line1`);
        expect(line, `missing card for ${s.name}`).toBeTruthy();
        const txt = line.textContent.trim();
        expect(txt.length).toBeGreaterThan(0);
        expect(uglyCuts.has(txt), `ugly 5-char cut "${txt}" for ${s.name}`).toBe(false);
        const key = txt.toLowerCase();
        expect(seen.has(key), `duplicate label "${txt}" shared by ${seen.get(key)} and ${s.name}`).toBe(false);
        seen.set(key, s.name);
      }
    });
  }

  it('shows "Nidhi +2" for a 3-teacher single-class lesson and "All" only for a whole-school joint block', () => {
    lineWidth = 52;
    cardHeight = 32;
    const root = document.getElementById("editor-root");
    window.Editor.render(root);

    const multiTeacherLine2 = root.querySelector('.chrx-vkarta[data-lesson-id="les_sub_hin"] .chrx-vk-line2');
    expect(multiTeacherLine2).toBeTruthy();
    expect(multiTeacherLine2.textContent.trim()).toMatch(/^Nidhi.*\+2$/);
    expect(multiTeacherLine2.textContent.trim()).not.toBe("All");

    const wholeSchoolLine2 = root.querySelector('.chrx-vkarta[data-lesson-id="les_whole_school"] .chrx-vk-line2');
    expect(wholeSchoolLine2).toBeTruthy();
    expect(wholeSchoolLine2.textContent.trim()).toBe("All");
  });
});
