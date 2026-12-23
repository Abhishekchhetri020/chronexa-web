import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Woven Stage 1 — Section A regressions", () => {
  test("A1: real mouse click on Show thread, Close, and empty dock never drops the held card into Unplaced", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    const beforeCount = await page.evaluate(() => window.APP.school.cards.length);
    expect(beforeCount).toBeGreaterThan(900);

    // Click a placed card in the Week grid (real mouse click).
    const card = page.locator("#editor-root .chrx-vkarta").first();
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await page.mouse.down();
    await page.mouse.up();

    const dock = page.locator("#woven-dock");
    await expect(dock).toBeVisible();

    // 1. Click empty dock area with real mouse: must NOT drop card into Unplaced.
    const dockBox = await dock.boundingBox();
    expect(dockBox).not.toBeNull();
    await page.mouse.move(dockBox.x + dockBox.width - 140, dockBox.y + 12, { steps: 6 });
    await page.mouse.down();
    await page.mouse.up();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(beforeCount);

    // 2. Click "Show thread" with real mouse move + click at button coordinates.
    const showThreadBtn = dock.locator('[data-dock-act="thread"]');
    await expect(showThreadBtn).toBeVisible();
    const btnBox = await showThreadBtn.boundingBox();
    expect(btnBox).not.toBeNull();
    await page.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2, { steps: 8 });
    await page.mouse.down();
    await page.mouse.up();

    // Thread must appear AND placed card count must be unchanged (zero data loss).
    await expect(page.locator("#editor-root .woven-thread-svg")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#editor-root .woven-thread-card").first()).toBeVisible();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(beforeCount);

    // Hide thread and test Close button with real mouse click while a card is in hand.
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-root .woven-thread-svg")).toHaveCount(0);

    const card2 = page.locator("#editor-root .chrx-vkarta").nth(1);
    const box2 = await card2.boundingBox();
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(dock).toBeVisible();

    const closeBtn = dock.locator('[data-dock-act="close"]');
    const closeBox = await closeBtn.boundingBox();
    await page.mouse.move(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2, { steps: 6 });
    await page.mouse.down();
    await page.mouse.up();
    await expect(dock).toBeHidden();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(beforeCount);
  });

  test("A2: dock and unplaced tray never overlap, and last class row stays reachable above the dock", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadDemoSchool(page, { view: null });

    const card = page.locator("#editor-root .chrx-vkarta").first();
    await card.click();
    await expect(page.locator("#woven-dock")).toBeVisible();

    // Tray and dock must NOT both be visible and overlapping.
    const overlap = await page.evaluate(() => {
      const dock = document.getElementById("woven-dock");
      const curtain = document.getElementById("chrx-curtain");
      if (!dock || !curtain) return false;
      const ds = getComputedStyle(dock);
      const cs = getComputedStyle(curtain);
      if (dock.hidden || ds.display === "none" || curtain.hidden || cs.display === "none") return false;
      const dr = dock.getBoundingClientRect();
      const cr = curtain.getBoundingClientRect();
      return dr.width > 0 && cr.width > 0 && dr.top < cr.bottom && cr.top < dr.bottom;
    });
    expect(overlap, "dock and unplaced tray must not overlap").toBe(false);

    // Last class row must be scrollable clear of the dock.
    const gap = await page.evaluate(() => {
      const rows = document.querySelectorAll("#editor-root .chrx-row[data-row]:not(.chrx-row-head)");
      const last = rows[rows.length - 1];
      for (let el = last.parentElement; el; el = el.parentElement) el.scrollTop = 1e6;
      const dockTop = document.getElementById("woven-dock").getBoundingClientRect().top;
      const lastBottom = last.getBoundingClientRect().bottom;
      return dockTop - lastBottom;
    });
    expect(gap, "last class row must clear the open dock").toBeGreaterThanOrEqual(0);
  });

  test("A3: bottom bar and tray never slide under the 84px left rail", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    const railBox = await page.locator("#woven-rail").boundingBox();
    const curtainBox = await page.locator("#chrx-curtain").boundingBox();
    expect(railBox).not.toBeNull();
    expect(curtainBox).not.toBeNull();
    expect(curtainBox.x, "curtain must start to the right of the left rail").toBeGreaterThanOrEqual(railBox.x + railBox.width - 1);
  });

  test("A4: clash pill shows calm 'No clashes' instead of red '0 clashes' when clean", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    // Force a clean 0-clash state on the sample school if any clash exists, or check when 0.
    const state = await page.evaluate(() => {
      const clash = document.getElementById("chrx-clash");
      if (!clash) return null;
      const txt = clash.textContent.trim();
      const bg = getComputedStyle(clash).backgroundColor;
      return { txt, bg, hidden: clash.hidden, cls: clash.className };
    });
    expect(state).not.toBeNull();
    // Sample school has 0 clashes by default: must never say red "0 clashes".
    if (/0\s*clash/i.test(state.txt) || /no\s*clash/i.test(state.txt)) {
      expect(state.txt).toMatch(/no clashes/i);
      expect(state.bg).not.toBe("rgb(216, 30, 79)");
    }
  });

  test("A5: Saved indicator never overlaps the clash pill or Generate button after a change", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    // Trigger an autosave pill via a real light move or AutoSave.save().
    await page.evaluate(() => {
      window.AutoSave?.save?.({ autoRestore: true });
      window.dispatchEvent(new CustomEvent("entity:changed"));
    });
    await page.waitForTimeout(300);

    const overlaps = await page.evaluate(() => {
      const pill = document.getElementById("chrx-autosave-pill");
      const clash = document.getElementById("chrx-clash");
      const gen = document.querySelector(".chrx-topbar .chrx-slim-main");
      if (!pill || getComputedStyle(pill).display === "none" || getComputedStyle(pill).opacity === "0") {
        return { clash: false, gen: false };
      }
      const pr = pill.getBoundingClientRect();
      if (pr.width === 0 || pr.height === 0) return { clash: false, gen: false };
      const hit = r => r && r.width > 0 && pr.left < r.right && pr.right > r.left && pr.top < r.bottom && pr.bottom > r.top;
      return {
        clash: hit(clash?.getBoundingClientRect()),
        gen: hit(gen?.getBoundingClientRect()),
      };
    });
    expect(overlaps.clash, "Saved pill must not overlap clash pill").toBe(false);
    expect(overlaps.gen, "Saved pill must not overlap Generate button").toBe(false);
  });
});
