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

test("the grid toolbar keeps appearance and date controls visible at 834px", async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1112 });
  await loadDemoSchool(page);
  const topbar = page.locator(".chrx-shell > .chrx-topbar");
  if (await page.locator("#chrx-shell.is-fullscreen").count()) {
    await topbar.getByRole("button", { name: "Toggle fullscreen editor" }).click();
  }
  const tools = topbar.locator("#editor-quick-tools");
  await expect(tools.locator("#editor-toggle-dark")).toBeInViewport({ ratio: 1 });
  await expect(tools.locator("#editor-toggle-skin")).toBeInViewport({ ratio: 1 });
  await expect(tools.locator("#editor-date-input")).toBeInViewport({ ratio: 1 });
});

test("Help & guide clears the wrapped phone top bar and starts at the heading", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  const topbar = page.locator(".chrx-shell > .chrx-topbar");
  await expect(topbar.getByRole("button", { name: "Undo", exact: true })).toBeInViewport();
  await expect(topbar.getByRole("button", { name: "Redo", exact: true })).toBeInViewport();

  const sidebar = page.getByRole("complementary", { name: "Navigation sidebar" });
  if (!(await sidebar.isVisible())) await topbar.getByRole("button", { name: "Toggle sidebar" }).click();
  await sidebar.getByRole("link", { name: "Help & guide" }).click();

  const dialog = page.getByRole("dialog", { name: "How to build your first timetable" });
  const heading = dialog.getByRole("heading", { name: "How to build your first timetable" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("listitem").first()).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
  const barBox = await topbar.boundingBox();
  const dialogBox = await dialog.boundingBox();
  expect(dialogBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
});
