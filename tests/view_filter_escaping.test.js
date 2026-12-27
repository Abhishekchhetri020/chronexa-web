import { describe, it, expect, beforeEach } from "vitest";
import "../js/ui/state.js";
import "../js/ui/editor/view_filter.js";

const EVIL = '<img src=x onerror="alert(1)">';

function school() {
  return {
    daysPerWeek: 6,
    bell: { periods: [{ index: 1, label: "P1" }] },
    weeksDefs: [
      { id: "wk_all", name: "All weeks", short: "All", bits: "1" },
      { id: "wk_x", name: EVIL, short: EVIL, bits: "10" },
    ],
    termsDefs: [{ id: "tm_all", name: "Whole year", short: "YR", bits: "1" }],
    lessons: [], cards: [],
  };
}

describe("the week and term filter shows pattern names as text, not markup", () => {
  beforeEach(() => {
    window.APP = window.APP || {};
    window.APP.school = school();
    window.APP.editor = { weekFilter: "wk_x", termFilter: "all" };
    document.body.innerHTML = '<button type="button" id="editor-view-filter"><span class="chrx-tool__label"></span></button>';
  });

  it("the option and the summary render the week name without a tag", () => {
    window.ViewFilter.openPanel();
    const panel = document.querySelector(".chrx-view-filter-panel");
    expect(panel).toBeTruthy();
    expect(panel.querySelector("img")).toBeNull();
    expect(panel.textContent).toContain(EVIL);
    window.ViewFilter.closePanel();
  });
});
