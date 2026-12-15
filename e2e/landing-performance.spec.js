import { test, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

// A deterministic request gate catches regressions without CI timing budgets.
test("landing paints and accepts a school before editor assets arrive", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route("**/assets/*", async route => {
    if (["script", "stylesheet"].includes(route.request().resourceType())) await gate;
    await route.continue();
  });
  try {
    await page.goto("/", { waitUntil: "commit" });
    await expect(page.locator(".lx-hero")).toHaveCSS("display", "grid");
    await expect(page.locator("#start-open-card")).toBeInViewport();
    await page.locator(".lx-campus").evaluate(image => image.decode());
    expect(await page.evaluate(() => !!window.__CHRX_READY__)).toBe(false);
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#start-open-card").click();
    await (await chooser).setFiles(fileURLToPath(new URL("../sample-school.xml", import.meta.url)));
    await expect(page.locator("#xml-status")).toContainText("Opening timetable");
  } finally {
    release();
  }
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible({ timeout: 30000 });
  expect(await page.evaluate(() => window.APP.school.cards.length)).toBeGreaterThan(500);
});

test("offscreen demo sleeps and preserves a manually selected stage", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.__CHRX_READY__);
  const mount = page.locator("#landing-demo-mount");
  await expect(mount.locator(".chrx-landing-demo__cell")).toHaveCount(25);
  await expect(mount.locator(".chrx-landing-demo__card")).toHaveCount(0);
  await mount.scrollIntoViewIfNeeded();
  await expect(mount.locator(".chrx-landing-demo__card").first()).toBeVisible();
  const conflict = page.locator('[data-stage="conflict"]');
  await conflict.click();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(mount).not.toBeInViewport();
  await mount.scrollIntoViewIfNeeded();
  await expect(conflict).toHaveAttribute("aria-pressed", "true");
  await page.locator("[data-demo-mode]").click();
  await expect(page.locator('[data-stage="lessons"]')).toHaveAttribute("aria-pressed", "true");
});
