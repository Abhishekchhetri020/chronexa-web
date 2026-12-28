// Escape shuts the box on top and nothing under it, one press at a time.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await loadDemoSchool(page);
});

const openPage = (page, kind) => page.evaluate(k => window.ChrxPages.open(k), kind);
const esc = page => page.keyboard.press("Escape");

test("Print: the class chooser, the letters drawer and More layout choices close before the page", async ({ page }) => {
  await openPage(page, "print");
  const print = page.locator(".chrx-preview-overlay.is-open");
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  await page.locator(".chrx-pp-pick input").first().check();
  await esc(page);
  await expect(page.locator(".chrx-pp-pick")).toHaveCount(0);
  await expect(print).toBeVisible();
  await page.getByText("More layout choices", { exact: true }).click();
  await page.locator("button", { hasText: "Letters and borders" }).click();
  await esc(page);
  await expect(page.locator("#chrx-preview-tuning")).toBeHidden();
  await expect(page.locator("details.chrx-pp-more")).toHaveAttribute("open", "");
  await esc(page);
  await expect(page.locator("details.chrx-pp-more[open]")).toHaveCount(0);
  await expect(print).toBeVisible();
  await esc(page);
  await expect(print).toHaveCount(0);
});

test("pages: the paste box and the chosen square close before the page", async ({ page }) => {
  await openPage(page, "lessons");
  await page.getByRole("button", { name: "Paste a list", exact: true }).click();
  await esc(page);
  await expect(page.locator("#chrx-page textarea")).toHaveCount(0);
  await expect(page.locator("#chrx-page")).toBeVisible();
  await openPage(page, "subjects");
  await page.locator('#chrx-page [data-go="cell"]').first().click();
  await esc(page);
  await expect(page.locator(".pg-bar.is-cell")).toHaveCount(0);
  await expect(page.locator("#chrx-page")).toBeVisible();
});

test("card menu goes back one step at a time and leaves the assistant open", async ({ page }) => {
  await page.locator("#chrx-menu-button").click();
  await page.locator("#chrx-palette").getByRole("button", { name: "Assistant", exact: true }).first().click();
  const assistant = page.getByRole("complementary", { name: "Timetable assistant" });
  await page.locator("#editor-root .chrx-vkarta").first().click({ button: "right" });
  const menu = page.locator("#chrx-card-ctx, .chrx-card-ctx");
  await menu.getByText("Time off", { exact: true }).click();
  await esc(page);
  await expect(menu.getByText("Clear this row")).toBeVisible();
  await menu.getByRole("menuitem", { name: /^Classroom/ }).or(menu.getByRole("button", { name: /^Classroom/ })).first().click();
  await esc(page);
  await expect(page.locator(".chrx-classroom-menu:visible")).toHaveCount(0);
  await expect(menu).toBeVisible();
  await esc(page);
  await expect(menu).toHaveCount(0);
  await expect(assistant).toBeVisible();
});

test("Lesson grid: its panel and its totals close before the grid", async ({ page }) => {
  await page.locator(".chrx-slim-matrix").click();
  const grid = page.locator(".chrx-matrix-root");
  await grid.getByRole("button", { name: "Contracts", exact: true }).click();
  await esc(page);
  await expect(page.locator(".chrx-matrix-contracts")).toBeHidden();
  await grid.getByRole("button", { name: "By teacher", exact: true }).click();
  await esc(page);
  await expect(page.locator(".chrx-matrix-pivot-root")).toHaveCount(0);
  await expect(grid).toBeVisible();
  await esc(page);
  await expect(grid).toHaveCount(0);
});

test("Lesson grid totals: scrolled, the headings stay in their own columns", async ({ page }) => {
  await page.locator(".chrx-slim-matrix").click();
  await page.locator(".chrx-matrix-root").getByRole("button", { name: "By teacher", exact: true }).click();
  const wrap = page.locator(".chrx-matrix-pivot-wrap");
  await wrap.evaluate(w => w.scrollTo(700, 500));
  const [first, second, third] = await wrap.locator("thead th").evaluateAll(cells => cells.slice(0, 3).map(c => c.getBoundingClientRect().x));
  expect(third).toBeGreaterThan(second);
  expect(second).toBeLessThan(first);
});

test("Escape while a card is carried drops the carry only", async ({ page }) => {
  await page.locator("#chrx-menu-button").click();
  await page.locator("#chrx-palette").getByRole("button", { name: "Assistant", exact: true }).first().click();
  const assistant = page.getByRole("complementary", { name: "Timetable assistant" });
  const box = await page.locator("#editor-root .chrx-slot[data-day] .chrx-vkarta").nth(1).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(500, 400, { steps: 8 });
  await expect.poll(() => page.evaluate(() => !!window.APP.editor.cardInHand)).toBe(true);
  await esc(page);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => !!window.APP.editor.cardInHand)).toBe(false);
  await expect(assistant).toBeVisible();
});
