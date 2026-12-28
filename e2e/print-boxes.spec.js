import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const boxes = {
  "one card": () => [...document.querySelectorAll(".chrx-pivot-datacell")].find(c => c._cards?.length).click(),
  header: () => window.APP.PrintHeaderDialog.open(window.APP.activePrintReport),
  filter: () => window.APP.PrintFilterDialog.open(window.APP.activePrintReport),
  extras: () => window.APP.PrintExtrasDialog.open(window.APP.activePrintReport),
  structure: () => window.APP.ModifyStructureDialog.open(window.APP.activePrintReport),
  sizes: () => window.APP.PrintSizesDialog.open(window.APP.activePrintReport),
  design: () => window.APP.PrintDesignDialog.open(window.APP.activePrintReport),
  colours: () => window.APP.PrintColorsDialog.open(window.APP.activePrintReport),
  settings: () => window.PrintSettingsDialog.open("sheet"),
};

async function openPrint(page) {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
  await page.locator(".chrx-pivot-datacell").first().waitFor();
}

test("every Print box moves by its top bar, never leaves the screen, and Escape closes it", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 760 });
  await openPrint(page);
  const box = page.locator(".pb"), bar = page.locator(".pb .is-handle");
  for (const [name, open] of Object.entries(boxes)) {
    await page.evaluate(open);
    await expect(box, name).toHaveCount(1);
    const drag = async (dx, dy) => {
      const r = await bar.boundingBox();
      const x = Math.max(4, Math.min(1270, r.x + 40 < 4 ? r.x + r.width - 90 : r.x + 40)), y = r.y + 12;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 3 });
      await page.mouse.up();
      return bar.boundingBox();
    };
    const from = await bar.boundingBox(), moved = await drag(60, 20);
    expect(Math.round(moved.x - from.x), name).toBe(60);
    expect(Math.round(moved.y - from.y), name).toBeGreaterThan(0);
    for (const [dx, dy] of [[3000, 3000], [-5000, -5000]]) {
      const r = await drag(dx, dy);
      expect(r.y, name).toBeGreaterThanOrEqual(-1);
      expect(r.y + r.height, name).toBeLessThanOrEqual(761);
      expect(Math.min(1280, r.x + r.width) - Math.max(0, r.x), name).toBeGreaterThanOrEqual(150);
    }
    await page.keyboard.press("Escape");
    await expect(box, name).toHaveCount(0);
  }
});

test("a Print box can be moved with the arrow keys, and fits a phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await openPrint(page);
  await page.evaluate(boxes["one card"]);
  const bar = page.locator(".pb .is-handle"), from = await bar.boundingBox();
  await bar.focus();
  await page.keyboard.press("ArrowRight");
  expect(Math.round((await bar.boundingBox()).x - from.x)).toBe(24);
  await page.setViewportSize({ width: 390, height: 780 });
  const r = await page.locator(".pb").boundingBox();
  expect(r.x).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width).toBeLessThanOrEqual(390);
  expect(await page.locator(".pb__body").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
