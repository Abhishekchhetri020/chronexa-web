import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const onScreen = (page, selector) => page.locator(selector).evaluate((e) => {
  const r = e.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && (e.contains(hit) || hit?.contains(e));
});

test("the tray's status and arrow stay on screen at every width", async ({ page }) => {
  await loadDemoSchool(page, { view: "overview" });
  for (const width of [1440, 1300, 1280, 1200, 1100, 1024, 1000, 960, 901]) {
    await page.setViewportSize({ width, height: 800 });
    await page.locator("#editor-root .chrx-vkarta").nth(3).hover();
    await expect.poll(() => onScreen(page, "#chrx-curtain-toggle"), `arrow at ${width}`).toBe(true);
    await expect.poll(() => onScreen(page, "#editor-unplaced-count"), `status at ${width}`).toBe(true);
  }
});

test("a short window keeps Close and every relation button reachable", async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 320 });
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => EntityRelations.open());
  const dialog = page.locator(".chrx-ent-dialog");
  expect(await onScreen(page, ".chrx-ent-dialog .chrx-ent-foot .chrx-btn--primary")).toBe(true);
  for (const button of await dialog.locator(".chrx-ent-aside .chrx-ent-btn").all()) {
    expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(30);
  }
  await dialog.locator(".chrx-ent-foot").getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test("nothing shows below the buttons of Generate in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 480 });
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => document.getElementById("cta-generate").click());
  const gap = await page.locator(".csu-prelaunch").evaluate((d) =>
    d.getBoundingClientRect().bottom - d.querySelector(".csu-dialog__actions").getBoundingClientRect().bottom);
  expect(gap).toBeLessThanOrEqual(2);
});
