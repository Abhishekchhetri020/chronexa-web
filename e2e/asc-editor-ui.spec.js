import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("overview rows stretch to fill the window like aSc", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const grid = page.locator("#editor-root .chrx-grid");
  await expect(grid).toHaveAttribute("data-fit-rows", "");
  const box = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#editor-root .chrx-grid .chrx-row:not(.chrx-row-head)")];
    const last = rows.at(-1).getBoundingClientRect();
    return { bottom: last.bottom, rowH: rows[0].getBoundingClientRect().height };
  });
  expect(box.rowH).toBeGreaterThan(26);
  expect(box.rowH).toBeLessThanOrEqual(64);
  expect(box.bottom).toBeLessThanOrEqual(900);
  expect(900 - box.bottom).toBeLessThan(120);
});

test("the editor bar carries aSc's timetable actions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const bar = page.locator(".chrx-overview-bar .chrx-entbar");
  for (const [event, name] of [["app:generate-cloud", "Generate in cloud"], ["app:verify", "Verification"], ["app:print-preview", "Print preview"]]) {
    const btn = bar.getByRole("button", { name, exact: true });
    await expect(btn).toBeVisible();
    const fired = page.evaluate((ev) => new Promise((res) => {
      window.addEventListener(ev, (e) => { e.stopImmediatePropagation(); res(true); }, { once: true, capture: true });
    }), event);
    await btn.click();
    expect(await fired).toBe(true);
    await page.keyboard.press("Escape");
  }
});
