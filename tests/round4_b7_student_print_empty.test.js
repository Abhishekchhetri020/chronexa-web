// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/print_preview/templates/_helpers.js";
import "../js/ui/print_preview/print_presets.js";

describe("Round 4 B7: student print templates show a clear empty-state message when no students exist", () => {
  let registered;

  beforeEach(() => {
    registered = new Map();
    window.APP = window.APP || {};
    window.APP.printTemplates = {
      register(id, def) {
        registered.set(id, def);
      },
    };
    window.APP.PrintPivot = {
      renderPreset() {
        // Simulates pivot engine returning an empty page list when students = []
        return [];
      },
      renderReport() {
        return [];
      },
      printTitle(school) {
        return school?.schoolName || "";
      },
    };
    window.APP.PrintPresets.registerAll();
  });

  it("renders a visible empty-state page for all 3 student presets when school.students is empty", () => {
    const school = {
      schoolName: "Demo School",
      students: [],
      classes: [{ id: "c1", name: "VI A" }],
      teachers: [],
      subjects: [],
      lessons: [],
      cards: [],
    };
    const periods = [{ index: 1, label: "P1" }];

    for (const id of ["timetable_for_student", "timetable_for_each_student", "summary_of_students"]) {
      const tpl = registered.get(id);
      expect(tpl, `preset ${id} should be registered`).toBeTruthy();
      const pages = tpl.render(school, periods);
      expect(Array.isArray(pages)).toBe(true);
      expect(pages.length).toBe(1);
      const text = pages[0].textContent || "";
      expect(text).toMatch(/No students/i);
      expect(text).toMatch(/Students/i);
    }
  });
});
