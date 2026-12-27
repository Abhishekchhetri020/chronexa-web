import { describe, it, expect, beforeEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/editor/card_in_hand.js";
import "../js/ui/wizard/create_new.js";

const EVIL = '<img src=x onerror="alert(1)">';

function school() {
  const s = {
    schoolName: "Fixture school",
    teachers: [{ id: "t1", name: EVIL, abbr: EVIL }],
    classes: [{ id: "c1", name: "VI A" }],
    subjects: [{ id: "s1", name: "Maths", abbr: "MAT" }],
    lessons: [{ id: "L1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 }],
    cards: [{ id: "card1", lessonId: "L1", day: 0, period: 1 }],
    bell: { periods: [{ index: 1, label: "P1", isTeaching: true, startMin: 480, endMin: 520 }] },
  };
  s._idx = window.CreateNew.buildIndex(s);
  return s;
}

describe("school names are text, not markup", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="editor-inspector-root"></div>';
    window.APP.school = school();
    window.APP.editor = { perspective: "class" };
  });

  it("the in-hand chip renders the teacher's name as text", () => {
    document.dispatchEvent(new CustomEvent("editor:pickup", {
      detail: { lessonId: "L1", cardId: "card1", day: 0, period: 1, mode: "click" },
    }));
    const chip = document.getElementById("chrx-hand-chip");
    expect(chip).toBeTruthy();
    expect(chip.querySelector("img")).toBeNull();          // no tag built from the name
    expect(chip.textContent).toContain(EVIL);              // the text is shown instead
  });
});
