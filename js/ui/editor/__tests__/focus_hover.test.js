import { afterEach, expect, it } from "vitest";
import { FocusMode } from "../focus_mode.js";

afterEach(() => { FocusMode.exit(); document.body.innerHTML = ""; });

it("pointing at a row without lessons leaves every card lit", () => {
  window.APP.school = { lessons: [{ id: "L1", classIds: ["c1"] }, { id: "L2", classIds: ["c2"] }], cards: [] };
  document.body.innerHTML = `<div class="chrx-editor">
    <div class="chrx-vkarta" data-lesson-id="L1"></div><div class="chrx-vkarta" data-lesson-id="L2"></div></div>`;
  const dimmed = () => [...document.querySelectorAll(".chrx-card--dimmed")].map(el => el.dataset.lessonId);

  FocusMode.enter("class", "floor", true);
  expect(dimmed()).toEqual([]);
  FocusMode.enter("class", "c1", true);
  expect(dimmed()).toEqual(["L2"]);
  FocusMode.enter("class", "floor", true);   // moving on to the heading clears it
  expect(dimmed()).toEqual([]);
});
