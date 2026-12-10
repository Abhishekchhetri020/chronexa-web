import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// p292 live-walk follow-ups (Agy): Test must not say "passed" while hard
// conflicts exist; the ⋯ tools button only shows where it folds tools away;
// Help & guide clears the top bar on a phone.

test("Test reports existing hard conflicts instead of 'passed'", async ({ page }) => {
  await loadDemoSchool(page);
  const hard = await page.evaluate(() => window.VerificationPro.countHardConflicts(window.APP.school));
  test.skip(hard === 0, "demo has no hard conflicts to report");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:test")));
  const run = page.getByRole("button", { name: /Run test/i });
  if (await run.count()) await run.first().click();
  await expect(page.locator(".csu-toast")).toContainText(/hard conflict/i, { timeout: 30_000 });
  await expect(page.locator(".csu-toast")).not.toContainText(/passed/i);
});

test("the ⋯ grid tools button is hidden on wide screens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await expect(page.locator("#editor-tools-more")).toBeHidden();
});

test("Help & guide clears the top bar at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-help-guide")));
  const dlg = page.locator(".chrx-help-guide");
  await expect(dlg).toBeVisible();
  const box = await dlg.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(46);
});
