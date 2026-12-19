import { test, expect } from "@playwright/test";

test.describe("Studio polish and timetable assistant (Gemini)", () => {
  test("docked assistant answers, improves and does not cover the grid or the tray", async ({ page }) => {
    await page.setViewportSize({ width: 1450, height: 659 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const demoBtn = page.locator("#btn-demo, [data-action='demo'], button:has-text('Explore demo'), button:has-text('demo')").first();
    await demoBtn.waitFor({ state: "visible", timeout: 15000 });
    await demoBtn.click();
    await page.locator("#editor-root .chrx-slot").first().waitFor({ state: "visible", timeout: 20000 });

    // 2. Open docked AI Copilot via menubar button and verify non-overlapping layout shift
    const trigger = page.locator("[data-copilot-trigger]");
    await expect(trigger).toBeVisible();
    await trigger.click();

    const drawer = page.locator(".chrx-copilot-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/chrx-copilot-open/);

    const shellPadRight = await page.evaluate(() => {
      const s = document.querySelector(".chrx-shell");
      return s ? parseFloat(getComputedStyle(s).paddingRight) : 0;
    });
    expect(shellPadRight).toBeGreaterThanOrEqual(330);

    const overlap = await page.evaluate(() => {
      const left = document.querySelector(".chrx-copilot-drawer").getBoundingClientRect().left;
      return document.querySelector("#chrx-curtain").getBoundingClientRect().right - left;
    });
    expect(overlap).toBeLessThanOrEqual(0);

    // 3. Test 1-click "Explain gaps" chip
    await drawer.locator('[data-copilot-cmd="gaps"]').click();
    await expect(drawer.locator(".chrx-copilot-feed")).toContainText(/idle window|Zero teacher idle windows/i);

    // 4. Test natural-language free-teacher query
    await drawer.locator(".chrx-copilot-input").fill("free teachers Mon P3");
    await drawer.locator(".chrx-copilot-send").click();
    await expect(drawer.locator(".chrx-copilot-feed")).toContainText(/Mon P3/);

    // 5. Test 1-click "Improve quality" pass
    await drawer.locator('[data-copilot-cmd="improve"]').click();
    await expect(drawer.locator(".chrx-copilot-feed")).toContainText(/Quality improved|No better arrangement/i, { timeout: 15000 });

    // 6. Close cleanly on Escape
    await page.keyboard.press("Escape");
    await expect(page.locator(".chrx-copilot-drawer")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveClass(/chrx-copilot-open/);
  });

  test("class rows still fit above the tray, and cards get no layer of their own", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#cta-landing-demo").click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
    for (const [width, height] of [[1440, 900], [2000, 1050]]) {
      await page.setViewportSize({ width, height });
      for (const state of ["collapsed", "peek", "expanded"]) {
        await page.evaluate(s => window.Curtain.setState(s, { user: true }), state);
        await expect.poll(() => page.evaluate(() => {
          const tray = document.querySelector("#chrx-curtain").getBoundingClientRect().top;
          return [...document.querySelectorAll("#editor-root .chrx-row[data-row]:not(.chrx-row-head)")]
            .filter(row => row.getBoundingClientRect().bottom > tray + 1).length;
        }), { message: `${width}x${height}, tray ${state}` }).toBe(0);
      }
    }
    // will-change on thousands of cards tripled the drag time.
    await expect(page.locator("#editor-root .chrx-vkarta").first()).toHaveCSS("will-change", "auto");
  });
});
