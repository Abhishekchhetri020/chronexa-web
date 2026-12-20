import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Real touch events through the browser, not mouse clicks in a small window.
async function finger(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
  return async (from, to, steps = 10) => {
    await send("touchStart", [from]);
    for (let i = 1; i <= steps; i++) {
      await send("touchMove", [[from[0] + (to[0] - from[0]) * i / steps, from[1] + (to[1] - from[1]) * i / steps]]);
      await page.waitForTimeout(16);
    }
    // Come to rest like a person. Lifting at full speed is a flick, and Chrome
    // spends the next tap on stopping it.
    await page.waitForTimeout(150);
    await send("touchMove", [to]);
    await send("touchEnd", []);
  };
}
const middle = async locator => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const cards = page => page.evaluate(() => JSON.stringify(APP.school.cards));

for (const [name, width, height] of [["tablet", 1180, 820], ["phone", 390, 844]]) test.describe(name, () => {
  test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });

  test("a finger resizes the tray and the page stays put", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    const tray = page.locator("#chrx-curtain"), h = () => tray.evaluate(e => e.getBoundingClientRect().height);
    const before = await h(), start = await middle(page.locator("#chrx-curtain-handle"));
    const drag = await finger(page);
    await drag(start, [start[0], start[1] - 260]);
    await expect.poll(h).toBeGreaterThan(before + 120);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const open = await middle(page.locator("#chrx-curtain-handle"));
    await drag(open, [open[0], height - 4]);
    await expect.poll(h).toBeLessThan(before + 20);
  });

  test("tapping picks a lesson up, and undo puts a removed one back", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    const before = await cards(page);
    const card = page.locator("#editor-root .chrx-vkarta:not(.locked)").first();
    await card.scrollIntoViewIfNeeded();
    await card.tap();
    await expect.poll(() => page.evaluate(() => !!APP.editor.cardInHand)).toBe(true);
    await page.locator("#chrx-curtain-handle h3").tap();
    await expect.poll(() => page.evaluate(() => APP.school.cards.length)).toBeLessThan(JSON.parse(before).length);
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(() => cards(page)).toBe(before);
  });

  test("swiping across the timetable scrolls and never moves a lesson", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    const before = await cards(page), drag = await finger(page);
    const at = await middle(page.locator("#editor-root .chrx-vkarta").nth(3));
    await drag(at, [at[0], Math.max(60, at[1] - 200)]);
    await drag([width - 60, height / 2], [60, height / 2]);
    expect(await cards(page)).toBe(before);
    expect(await page.evaluate(() => !!APP.editor.cardInHand)).toBe(false);
  });

  test("a window follows the finger, stays on screen and keeps its buttons", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.evaluate(() => EntityClasses.open({ focusDivision: APP.school.classes[10].id }));
    const sheet = page.locator(".chrx-ent-sheet");
    await expect(sheet.locator(".chrx-split").first()).toBeVisible();
    const head = await middle(sheet.locator("h3"));
    const drag = await finger(page);
    await drag(head, [head[0] + 300, head[1] + 400]);
    const box = await sheet.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    await page.waitForTimeout(300);
    await sheet.getByRole("button", { name: "Cancel" }).tap();
    await expect(sheet).toHaveCount(0);
  });
});
