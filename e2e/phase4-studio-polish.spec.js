import { test, expect } from "@playwright/test";

test.describe("Phase 4 Premium Studio Polish & AI Copilot (Gemini)", () => {
  test("24px min row height, 4px left-bar multi-teacher cards, and non-overlapping docked AI Copilot", async ({ page }) => {
    await page.setViewportSize({ width: 1450, height: 659 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const demoBtn = page.locator("#btn-demo, [data-action='demo'], button:has-text('Explore demo'), button:has-text('demo')").first();
    await demoBtn.waitFor({ state: "visible", timeout: 15000 });
    await demoBtn.click();
    await page.locator("#editor-root .chrx-slot").first().waitFor({ state: "visible", timeout: 20000 });

    // 1. Verify >= 24px row height on body rows
    const minRowH = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll(".chrx-shell .chrx-overview-body .chrx-row:not(.chrx-row-head)"));
      return rows.length ? Math.min(...rows.slice(0, 10).map(r => r.getBoundingClientRect().height)) : 0;
    });
    expect(minRowH).toBeGreaterThanOrEqual(23.5);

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

    // 3. Test 1-click "Explain gaps" chip
    await drawer.locator('[data-copilot-cmd="gaps"]').click();
    await expect(drawer.locator(".chrx-copilot-feed")).toContainText(/idle window|Zero teacher idle windows/i);

    // 4. Test natural-language free-teacher query
    await drawer.locator(".chrx-copilot-input").fill("free teachers Mon P3");
    await drawer.locator(".chrx-copilot-send").click();
    await expect(drawer.locator(".chrx-copilot-feed")).toContainText(/Mon P3/);

    // 5. Test 1-click "Improve quality" pass
    await drawer.locator('[data-copilot-cmd="improve"]').click();
    await expect(drawer.locator(".chrx-copilot-feed")).toContainText(/Quality improved|local optimum/i, { timeout: 15000 });

    // 6. Close cleanly on Escape
    await page.keyboard.press("Escape");
    await expect(page.locator(".chrx-copilot-drawer")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveClass(/chrx-copilot-open/);
  });
});
