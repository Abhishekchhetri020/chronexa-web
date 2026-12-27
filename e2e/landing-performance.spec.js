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
    await expect(page.locator("#cta-build-new")).toBeInViewport();
    await expect(page.locator("#start-open-card")).toBeInViewport();
    await expect(page.locator("#sub-upload-btn")).toBeInViewport();
    await expect(page.locator("#sub-demo-link")).toBeInViewport();
    await expect(page.locator("#door-timetable .cx-wk")).toHaveCount(30);
    await expect(page.locator("#door-substitution .cx-mp-row")).toHaveCount(3);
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
  await page.locator("#tt-tab-check").scrollIntoViewIfNeeded();
  await page.locator("#tt-tab-check").click();
  await mount.scrollIntoViewIfNeeded();
  await expect(mount.locator(".chrx-landing-demo__card").first()).toBeVisible();
  const conflict = page.locator('[data-stage="conflict"]');
  await conflict.click();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(mount).not.toBeInViewport();
  await mount.scrollIntoViewIfNeeded();
  await expect(conflict).toHaveAttribute("aria-pressed", "true");
  // Capture the next automatic move when it occurs. A slow test runner
  // can miss the brief highlight if it queries the DOM in separate calls.
  const moved = mount.evaluate(el => new Promise(resolve => {
    function onStage(event) {
      if (event.detail.stage !== "reassign") return;
      el.removeEventListener("landing-demo:stage", onStage);
      resolve(el.querySelector(".is-moved b")?.textContent);
    }
    el.addEventListener("landing-demo:stage", onStage);
  }));
  await page.locator("[data-demo-mode]").click();
  expect(await moved).toBe("Maths");
  await page.locator('[data-stage="reassign"]').click();
  await expect(mount.locator(".is-moved b")).toHaveText("Maths");
  await expect(mount.locator(".chrx-landing-demo__cell").nth(7).locator("b")).toHaveText("History");
});
