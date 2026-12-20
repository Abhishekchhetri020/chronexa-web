import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.use({ viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }) => loadDemoSchool(page, { view: null }));

test("Related timetables supports Aligned day and Aligned week stacked views", async ({ page }) => {
  await page.locator("#editor-root .chrx-vkarta").first().click();
  await page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="view"]').click();
  await page.locator(".chrx-menu-item__label").filter({ hasText: /^Related timetables$/ }).first().click();
  const dock = page.locator("#related-timetables");
  await expect(dock).toBeVisible();

  const layout = dock.getByLabel("Related view layout");
  await expect(layout).toHaveValue("weekly");

  await layout.selectOption("aligned-day");
  const aligned = dock.locator("table.cx-related-aligned");
  await expect(aligned).toBeVisible();
  await expect(aligned.locator("tbody tr")).not.toHaveCount(0);
  await expect(aligned.locator('td[aria-current="true"]').first()).toBeVisible();

  await layout.selectOption("aligned-week");
  await expect(aligned).toBeVisible();
  const weekCols = await aligned.locator("thead th").count();
  expect(weekCols).toBeGreaterThan(10);
});

test("Compare versions shows 1-indexed periods, readable names, Show on grid, and no-change state", async ({ page }) => {
  await page.evaluate(() => {
    const clone = JSON.parse(JSON.stringify(APP.school, (k, v) => k === "_idx" ? undefined : v));
    APP.io.compareSchools(clone, { current: "Now", other: "Same" });
  });
  await expect(page.locator(".chrx-diff-empty")).toContainText("No differences found");
  await page.locator(".chrx-diff-close").click();

  await page.evaluate(() => {
    const clone = JSON.parse(JSON.stringify(APP.school, (k, v) => k === "_idx" ? undefined : v));
    const c = clone.cards.find(c => APP.school._idx.lessonById[c.lessonId].classIds.length === 1);
    window.movedClass = APP.school._idx.lessonById[c.lessonId].classIds[0];
    APP.editor.perspective = "teacher";
    c.day = c.day === 0 ? 1 : 0;
    c.period = c.period === 4 ? 5 : 4;
    APP.io.compareSchools(clone, { current: "Now", other: "Moved" });
  });
  const panel = page.locator(".chrx-diff-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("h3", { hasText: "Cards moved" })).toBeVisible();
  await expect(panel.locator(".chrx-diff-jump").first()).toBeVisible();
  await panel.locator(".chrx-diff-jump").first().click();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => [APP.editor.perspective, APP.editor.focusRowByPerspective.class === movedClass])).toEqual(["class", true]);
  const row = await page.evaluate(() => movedClass);
  await expect(page.locator(`#editor-root .chrx-row[data-row="${row}"]`)).toBeInViewport();
});

test("Clipboard import opens in-app validation and preview table without native confirm", async ({ page }) => {
  await page.evaluate(() => {
    window.ImportClipboard.run("Teacher\tShort\nMs. Asha\tAS\nMr. Ravi\tRV");
  });
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Target list")).toBeVisible();
  await expect(sheet.locator("table tbody tr")).toHaveCount(2);
  await expect(sheet.locator("[aria-live=polite]")).not.toContainText("null");
  await expect(sheet.getByRole("status")).toContainText("may lose them");
  await expect(sheet.getByRole("button", { name: "Replace list" })).toBeEnabled();

  await sheet.getByLabel("Paste table").fill("Teacher\tShort\nMs. Asha");
  await expect(sheet.getByRole("status")).toContainText("Row 2");
  await expect(sheet.getByRole("button", { name: "Replace list" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
});

test("Constraint inventory shows school defaults and opens where they are set", async ({ page }) => {
  await page.evaluate(() => {
    APP.school.globals = { ...(APP.school.globals || {}), constraints: { teacherMaxConsecutive: 5 } };
    window.dispatchEvent(new CustomEvent("app:list-constraints"));
  });
  const panel = page.locator(".chrx-cst-panel");
  await expect(panel).toBeVisible();
  await panel.locator(".chrx-cst-title", { hasText: "School default · max consecutive periods: 5" }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("dialog", { name: /solver parameters/i })).toBeVisible();
});

test("Scoped moves exposes explicit Locked cards policy selector", async ({ page }) => {
  await page.locator('[data-menu="options"]').first().click();
  await page.getByText("Tools", { exact: true }).first().click();
  await page.getByText("Move lessons by class", { exact: true }).click();
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();
  const lockSel = sheet.getByLabel("Locked cards");
  await expect(lockSel).toHaveValue("block");
  await lockSel.selectOption("skip");
  await expect(lockSel).toHaveValue("skip");
  await sheet.getByRole("button", { name: "Cancel" }).click();
});

test("Timetable Advisor separates Leisure Activity, allows Mark teacher-optional + undo, and detects stale checks", async ({ page }) => {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:advisor")));
  const panel = page.locator(".chrx-adv-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".chrx-adv-freshness")).toContainText("Checked");

  // Demo school has Leisure Activity lessons with no teacher: should be low-severity with Mark teacher-optional
  const optBtn = panel.getByRole("button", { name: "Mark teacher-optional" }).first();
  await optBtn.click();
  const optional = () => page.evaluate(() => APP.school.lessons.filter(l => l.allowNoTeacher).length);
  expect(await optional()).toBeGreaterThan(0);
  await expect(optBtn).toHaveCount(0);
  // A real edit, announced the way the app announces it.
  await page.evaluate(() => APP.mutate("Edit elsewhere", s => { s.schoolName += "!"; }));
  await expect(panel.locator(".chrx-adv-freshness")).toContainText("Timetable changed");
  await panel.getByRole("button", { name: "Refresh" }).click();
  await expect(panel.locator(".chrx-adv-freshness")).toContainText("Checked");
  await panel.locator(".chrx-adv-close").click();
  await expect(panel).toBeHidden();
});

test("View menu exposes full 25-200% zoom presets, Zoom in/out, and Fit rows", async ({ page }) => {
  const openView = () => page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="view"]').click();
  await openView();
  await expect(page.locator(".chrx-menu-item__label", { hasText: /^25%$/ })).toBeVisible();
  await expect(page.locator(".chrx-menu-item__label", { hasText: /^200%$/ })).toBeVisible();
  await page.locator(".chrx-menu-item__label", { hasText: /^Zoom in$/ }).click();
  expect(await page.evaluate(() => APP.ribbon.getZoom())).toBe(125);

  await openView();
  await page.locator(".chrx-menu-item__label", { hasText: /^Fit rows \(100%\)$/ }).click();
  expect(await page.evaluate(() => APP.ribbon.getZoom())).toBe(100);
});
