import { describe, it, expect } from "vitest";
import "../js/ui/state.js";
import "../js/ui/components/ai_actions.js";
import "../js/ui/wizard/create_new.js";

const EVIL = '<img src=x onerror="alert(1)">';

describe("school names are text, not markup", () => {
  it("the AI suggestions sheet renders the subject name as text", () => {
    const s = {
      schoolName: "Fixture school",
      teachers: [{ id: "t1", name: "A" }],
      classes: [{ id: "c1", name: "VI A" }],
      subjects: [{ id: "s1", name: EVIL, abbr: "MAT" }],
      lessons: [{ id: "L1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 }],
      cards: [],                                          // unplaced: there is a suggestion
      bell: { periods: [{ index: 1, label: "P1", isTeaching: true }] },
    };
    s._idx = window.CreateNew.buildIndex(s);
    window.APP.school = s;
    window.dispatchEvent(new CustomEvent("app:ai-suggest"));
    expect(document.querySelector(".chrx-ent-sheet img")).toBeNull();
    expect(document.querySelector(".chrx-ent-sheet")?.textContent || "").toContain(EVIL);
  });
});
