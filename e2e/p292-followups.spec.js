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
  await expect(page.locator(".csu-toast")).toContainText(/clash/i, { timeout: 30_000 });
  await expect(page.locator(".csu-toast")).not.toContainText(/passed/i);
});

test("the ⋯ grid tools button is hidden on wide screens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await expect(page.locator("#editor-tools-more")).toBeHidden();
});

test("the grid toolbar keeps the theme and the date visible at 834px", async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1112 });
  await loadDemoSchool(page);
  const tools = page.locator(".chrx-shell > .chrx-topbar #editor-quick-tools");
  await expect(tools.locator("#editor-toggle-dark")).toBeInViewport({ ratio: 1 });
  await expect(tools.locator("#editor-toggle-skin")).toBeInViewport({ ratio: 1 });
  await expect(tools.locator("#editor-date-input")).toBeInViewport({ ratio: 1 });
});

test("Help starts at the heading on a phone, and goes back", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-help-guide")));
  const help = page.locator('#chrx-page[data-page="help"]'), heading = help.locator("h1");
  await expect(heading).toBeInViewport({ ratio: 1 });
  // Nothing lies over it, and one tap goes back.
  expect(await heading.evaluate(h => { const r = h.getBoundingClientRect(); return h.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2)); })).toBe(true);
  await help.getByRole("button", { name: "Timetable", exact: true }).click();
  await expect(help).toHaveCount(0);
});
