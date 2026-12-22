import { test, expect } from "@playwright/test";
import { loadDemoSchool, openMenuSheet } from "./helpers.js";

const MATRIX = ".chrx-matrix-root";
const tab = (page, view) => page.locator(`.chrx-slim-tabs [data-view="${view}"]`);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await loadDemoSchool(page, { view: null });
});

test("every Menu page and the View panel fit the screen without scrolling", async ({ page }) => {
  await openMenuSheet(page);
  const fits = () => page.evaluate(() => {
    const pane = document.querySelector(".chrx-sheet-pane"), box = document.querySelector("#chrx-menu-sheet").getBoundingClientRect();
    return pane.scrollHeight <= pane.clientHeight + 1 && pane.scrollWidth <= pane.clientWidth + 1 && box.bottom <= innerHeight && box.right <= innerWidth;
  });
  expect(await fits()).toBe(true);
  for (const key of ["files", "spec", "timetable", "options", "help", "ai"]) {
    await page.locator(`[data-menu="${key}"]`).click();
    await expect(page.locator(".chrx-sheet-pane > .chrx-menu-panel")).toBeVisible();
    expect(await fits(), key).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#chrx-menu-sheet")).toBeHidden();
  await page.locator('[data-menu="view"]').click();
  const box = await page.locator("body > .chrx-menu-panel").boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
});

test("Lesson grid closes on a second click, and Menu and the tabs work while it is open", async ({ page }) => {
  const button = page.locator(".chrx-slim-matrix");
  await button.click();
  await expect(page.locator(MATRIX)).toBeVisible();
  await openMenuSheet(page);
  await page.locator('[data-menu="spec"]').click();   // a click proves nothing covers it
  await page.keyboard.press("Escape");
  await expect(page.locator("#chrx-menu-sheet")).toBeHidden();
  await expect(page.locator(MATRIX)).toBeVisible();
  await button.click();
  await expect(page.locator(MATRIX)).toHaveCount(0);
  await button.click();
  await tab(page, "subject").click();
  await expect(page.locator(MATRIX)).toHaveCount(0);
  await expect(page.locator('#editor-root .chrx-grid[data-perspective="subject"]')).toBeVisible();
});

test("leaving the Lesson grid with changes asks inside the page", async ({ page }) => {
  await page.locator(".chrx-slim-matrix").click();
  const before = await page.evaluate(() => JSON.stringify(APP.school.lessons));
  await page.locator(".chrx-matrix-cell input:not([readonly])").first().fill("5");
  await tab(page, "teacher").click();
  const ask = page.getByRole("alertdialog", { name: "Unsaved Lesson grid changes" });
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.locator(MATRIX)).toBeVisible();
  await tab(page, "teacher").click();
  await ask.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.locator(MATRIX)).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(APP.school.lessons))).toBe(before);
});

test("Subjects gives each class its own line and can bring back empty subjects", async ({ page }) => {
  await tab(page, "subject").click();
  await expect(page.locator(".chrx-grid[data-stacked]")).toBeVisible();
  const overlaps = await page.evaluate(() => {
    let bad = 0;
    for (const slot of document.querySelectorAll(".chrx-grid[data-stacked] .chrx-slot")) {
      const boxes = [...slot.querySelectorAll(":scope > .chrx-vkarta")].map(c => c.getBoundingClientRect()).sort((a, b) => a.top - b.top);
      boxes.forEach((b, i) => { if (b.height < 15 || (i && b.top < boxes[i - 1].bottom - 1)) bad++; });
    }
    return bad;
  });
  expect(overlaps).toBe(0);
  const rows = page.locator(".chrx-grid .chrx-row[data-row]:not(.chrx-row-head)");
  const taught = await rows.count();
  await page.locator(".chrx-all-subjects").click();
  await expect(rows).toHaveCount(await page.evaluate(() => APP.school.subjects.length));
  await page.locator(".chrx-all-subjects").click();
  await expect(rows).toHaveCount(taught);
});

test("a day's name opens that day wide, and closes it again", async ({ page }) => {
  const day = page.locator('.chrx-day-head-group[data-day="1"]');
  const width = async () => (await day.boundingBox()).width;
  const even = await width();
  await day.locator(".chrx-h-day").click();
  await expect.poll(width).toBeGreaterThan(even * 1.5);
  await day.locator(".chrx-h-day").click();
  await expect.poll(width).toBeCloseTo(even, 0);
});

test("the solving screen draws the solver's real draft", async ({ page }) => {
  await page.evaluate(() => {
    let emit;
    const lesson = APP.school.lessons.find(l => l.classIds.length === 1);
    window.draft = null;
    SolverUI.Progress.open({
      source: { mode: "browser", subscribe(fn) { emit = fn; return () => {}; }, cancel() {}, pause() {}, resume() {}, getPartial: () => window.draft },
      mode: "generate", school: APP.school, totalLessons: 10, timeLimitSec: 30,
    });
    window.place = () => {
      window.draft = { assignment: [{ lessonId: lesson.id, day: 0, period: 1 }] };
      emit({ type: "progress", placed: 1, iter: 1, durationMs: 500 });
    };
  });
  const canvas = page.locator(".csu-live canvas");
  await expect(canvas).toBeVisible();
  const picture = () => canvas.evaluate(c => c.toDataURL());
  await page.waitForTimeout(200);
  const empty = await picture();
  expect(await picture()).toBe(empty);          // nothing is drawn that was not placed
  await page.evaluate(() => window.place());
  await expect.poll(picture).not.toBe(empty);
});
