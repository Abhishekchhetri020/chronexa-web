import { test, expect } from "@playwright/test";
import { loadDemoSchool, openMenuSheet } from "./helpers.js";

// Defaults to CI's Chromium. With the matching Playwright binaries installed,
// run this file with --browser=all to repeat the same journeys in Firefox/WebKit.
for (const [width, height] of [[1440, 900], [1280, 720], [820, 1180], [390, 844]]) {
  test(`launch journey at ${width}×${height}`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await loadDemoSchool(page, { view: null });
    if (width === 390) await page.locator('[data-focus-nav="overview"]').click();

    const shell = page.locator("#chrx-shell");
    const fullscreen = await shell.evaluate(el => el.classList.contains("is-fullscreen"));
    const tabs = page.getByRole("tablist", { name: "Show timetable for" });
    const toolbar = page.getByRole("navigation", { name: "Specification" });
    const generate = page.getByRole("button", { name: "Generate", exact: true }).first();
    const fits = async locator => {
      await expect(locator).toBeInViewport({ ratio: 0.99 });
      await locator.click({ trial: true });
    };
    for (const name of ["Teachers", "Classrooms", "Subjects", "Classes"]) {
      const tab = tabs.getByRole("tab", { name, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
    }

    await test.step("Drop on the Unplaced lessons heading and undo", async () => {
      const card = page.locator("#editor-root .chrx-vkarta:not(.locked)").first();
      const { lessonId, day, period } = await card.evaluate(el => ({ ...el.dataset }));
      const placement = page.locator(`#editor-root .chrx-vkarta[data-lesson-id="${lessonId}"][data-day="${day}"][data-period="${period}"]`);
      const tray = page.locator("#chrx-curtain-handle h3");
      if (width === 1440) {
        await card.hover();
        await page.mouse.down();
        await tray.hover();
        await expect(page.locator(".chrx-card-ghost")).toBeVisible();
        await page.keyboard.press("Escape");
        await page.mouse.up();
        await expect(page.locator(".chrx-card-ghost")).toHaveCount(0);
        await expect(placement.first()).toBeVisible();
        await expect(page.locator("#pending-count")).toHaveText("(0 unplaced)");
      }
      await card.dragTo(tray);
      await expect.poll(() => tray.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await expect(placement).toHaveCount(0);
      await page.locator("#editor-undo").click();
      await expect(placement.first()).toBeVisible();
    });

    async function dismiss(panel, action) {
      await expect(panel).toBeVisible();
      await fits(action);
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect.poll(() => shell.evaluate(el => el.classList.contains("is-fullscreen"))).toBe(fullscreen);
      await fits(generate);
    }
    for (const entity of ["Lessons", "Teachers"]) {
      await openMenuSheet(page);
      await toolbar.getByTitle("Open " + entity, { exact: true }).click();
      const panel = page.locator(`.chrx-ent-dialog[data-entity="${entity.toLowerCase()}"]`);
      await dismiss(panel, panel.getByRole("button", { name: "Close", exact: true }));
    }
    await page.getByRole("button", { name: "Lesson grid", exact: true }).click();
    await dismiss(page.locator(".chrx-matrix-root"), page.locator(".chrx-matrix-save"));
    await openMenuSheet(page);
    await toolbar.getByTitle("Verification", { exact: true }).click();
    await dismiss(page.locator(".chrx-vpro-panel"), page.locator(".chrx-vpro-close"));
    await openMenuSheet(page);
    await toolbar.getByTitle("Print preview", { exact: true }).click();
    const preview = page.locator(".chrx-preview-overlay");
    const sheet = preview.locator(".chrx-preview-page").first();
    await expect(sheet).toBeVisible();
    const paper = await sheet.evaluate(el => ({
      width: el.offsetWidth, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right,
    }));
    expect(paper.width).toBeGreaterThan(750); // A4 or wider, even at phone zoom
    expect(paper.left).toBeGreaterThanOrEqual(0);
    expect(paper.right).toBeLessThanOrEqual(width);
    await dismiss(preview, preview.getByRole("button", { name: /Close preview/ }));

    if (width === 1280) {
      await page.locator('[data-menu="view"]').click();
      const toggle = page.getByRole("button", { name: "Toggle fullscreen editor" });
      await toggle.click();
      await fits(generate);
      await page.locator('[data-menu="view"]').click();
      await fits(toggle);
      await toggle.click();
    }
    await generate.click();
    await page.locator('[data-preset="fast"]').click();
    await page.locator("#csu-prelaunch-start").click();
    await expect(page.locator(".csu-result")).toBeVisible({ timeout: 90_000 });
    await fits(page.locator("#csu-result-apply"));
    expect(errors).toEqual([]);
  });
}
