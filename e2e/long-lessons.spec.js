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
  ["one class, stored as one row per period", [1, 2, 3], "focus", "height"],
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

test("a double can replace a long lesson whose card covers the next period", async ({ page }) => {
  await loadDemoSchool(page, { view: "focus" });
  const set = await page.evaluate(() => {
    const S = window.APP.school, classId = document.querySelector("#editor-root .chrx-vkarta").closest(".chrx-slot").dataset.row;
    const [long, double] = S.lessons.filter((l) => l.classIds.length === 1 && l.classIds[0] === classId);
    window.APP.mutate("Two long lessons", (s) => {
      for (const [id, length] of [[long.id, 3], [double.id, 2]]) {
        Object.assign(s.lessons.find((l) => l.id === id), { lessonLength: length, periodsPerCard: length, periodsPerWeek: length, isLabDouble: true });
      }
      s.cards = [{ lessonId: long.id, day: 0, period: 1 }, { lessonId: double.id, day: 1, period: 1 }, { lessonId: double.id, day: 1, period: 2 }];
    });
    window.Editor.render(document.getElementById("editor-root"));
    return { classId, long: long.id, double: double.id };
  });
  const cell = (day) => page.locator(`#editor-root .chrx-slot[data-row="${set.classId}"][data-day="${day}"][data-period="1"]`);
  await expect(page.locator("#editor-root .chrx-vkarta")).toHaveCount(2);
  const [from, to] = [await cell(1).boundingBox(), await cell(0).boundingBox()];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 - 8, from.y + from.height / 2 + 2, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + 30, { steps: 14 });
  await page.mouse.up();
  await page.locator('.chrx-collision-popup__option[data-act="replace"]').click();
  await expect.poll(() => page.evaluate(() => window.APP.school.cards.map((c) => `${c.lessonId}|${c.day}|${c.period}`).sort()))
    .toEqual([`${set.double}|0|1`, `${set.double}|0|2`]);
});

test("dragging an imported double in one-class view moves both of its periods", async ({ page }) => {
  await loadDemoSchool(page, { view: "focus" });
  const double = await page.evaluate(() => {
    const S = window.APP.school, classId = document.querySelector("#editor-root .chrx-vkarta").closest(".chrx-slot").dataset.row;
    const lesson = S.lessons.find((l) => l.classIds.length === 1 && l.classIds[0] === classId);
    window.APP.mutate("One double", (s) => {
      Object.assign(s.lessons.find((l) => l.id === lesson.id), { lessonLength: 2, periodsPerCard: 2, periodsPerWeek: 2, isLabDouble: true });
      s.cards = [{ lessonId: lesson.id, day: 1, period: 1 }, { lessonId: lesson.id, day: 1, period: 2 }];
    });
    window.Editor.render(document.getElementById("editor-root"));
    return { classId, id: lesson.id };
  });
  const cell = (day, period) => page.locator(`#editor-root .chrx-slot[data-row="${double.classId}"][data-day="${day}"][data-period="${period}"]`);
  const [from, to] = [await cell(1, 1).boundingBox(), await cell(2, 2).boundingBox()];
  await page.mouse.move(from.x + from.width / 2, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 8, from.y + 42, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 });
  await page.mouse.up();
  const placed = () => page.evaluate(() => window.APP.school.cards.map((c) => `${c.lessonId}|${c.day}|${c.period}`).sort());
  await expect.poll(placed).toEqual([`${double.id}|2|2`, `${double.id}|2|3`]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(placed).toEqual([`${double.id}|1|1`, `${double.id}|1|2`]);
});
