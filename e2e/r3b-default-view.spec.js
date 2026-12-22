import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("first run on a laptop opens the whole school in Compact; the choice is remembered", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await loadDemoSchool(page, { view: null });
  const state = () => page.evaluate(() => ({ view: window.APP.editor.viewMode, zoom: window.APP.editor.zoom }));
  expect(await state()).toEqual({ view: "overview", zoom: "far" });
  expect(await page.locator("#editor-root .chrx-row[data-row]").count()).toBeGreaterThan(20);

  await page.locator('[data-menu="view"]').click();
  await page.locator(".chrx-view-tools").getByText("Focus board").click();
  await page.reload();
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  expect((await state()).view).toBe("focus");
});

test("every list is one click away on All tools", async ({ page }) => {
  await page.setViewportSize({ width: 1470, height: 900 });
  await loadDemoSchool(page, { view: null });
  for (const [name, kind] of [["Teachers", "teachers"], ["Classes", "classes"], ["Subjects", "subjects"], ["Classrooms", "classrooms"], ["Lessons", "lessons"], ["Bell times", "bells"]]) {
    await page.locator("#chrx-menu-button:visible, .chrx-kbd-search:visible").first().click();
    if (await page.locator("#chrx-palette input").inputValue()) await page.locator("#chrx-palette input").fill("");
    await page.locator("#chrx-palette").getByRole("button", { name, exact: true }).click();
    await expect(page.locator(`#chrx-page[data-page="${kind}"]`)).toBeVisible();
  }
});
