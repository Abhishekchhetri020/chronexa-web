import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

/** Monday of one class holds a three-period lesson, then a single one in period 4. */
async function setUp(page, rows, view) {
  await loadDemoSchool(page, { view });
  return page.evaluate((rows) => {
    const S = window.APP.school, double = S.lessons.find((l) => l.lessonLength === 2), classId = double.classIds[0];
    window.APP.mutate("Three periods", (s) => {
      const lesson = s.lessons.find((l) => l.id === double.id);
      Object.assign(lesson, { lessonLength: 3, periodsPerCard: 3, periodsPerWeek: 3, isLabDouble: true });
      const ofClass = new Set(s.lessons.filter((l) => l.classIds.includes(classId)).map((l) => l.id));
      s.cards = s.cards.filter((c) => c.lessonId !== double.id && !(c.day === 0 && ofClass.has(c.lessonId)));
      for (const period of rows) s.cards.push({ lessonId: double.id, day: 0, period });
      s.cards.push({ lessonId: [...ofClass].find((id) => id !== double.id), day: 0, period: 4 });
    });
    window.APP.editor.perspective = "class";
    window.Editor.render(document.getElementById("editor-root"));
    return classId;
  }, rows);
}
const slotOf = (page, classId) => (period) =>
  page.locator(`#editor-root .chrx-slot[data-row="${classId}"][data-day="0"][data-period="${period}"]`);

for (const [name, rows, view, size] of [
  ["all classes, stored as one row", [1], "overview", "width"],
  ["all classes, stored as one row per period", [1, 2, 3], "overview", "width"],
  ["one class, stored as one row", [1], "focus", "height"],
]) {
  test(`a three-period lesson is drawn as one block: ${name}`, async ({ page }) => {
    const slot = slotOf(page, await setUp(page, rows, view));
    await expect(slot(1).locator(".chrx-vkarta")).toHaveCount(1);
    await expect(slot(2)).toHaveCount(0);
    await expect(slot(3)).toHaveCount(0);
    await expect(slot(4).locator(".chrx-vkarta")).toHaveCount(1);
    const [block, next] = [await slot(1).boundingBox(), await slot(4).boundingBox()];
    expect(block[size]).toBeGreaterThan(next[size] * 2.8);
    const axis = size === "width" ? "x" : "y";
    expect(block[axis] + block[size]).toBeLessThanOrEqual(next[axis] + 1);
    // The other days keep their own columns and rows.
    const other = page.locator('#editor-root .chrx-slot[data-day="1"][data-period="4"]').first();
    if (view === "focus") expect(Math.abs((await other.boundingBox()).y - next.y)).toBeLessThan(1.5);
  });
}
