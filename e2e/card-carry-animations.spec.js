import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Tactile Floating Card Carry & Unplaced Tray Drop", () => {
  test.use({ viewport: { width: 1450, height: 760 } });

  test("tapping a card lifts a visible cursor-following floating card and clears cleanly on Escape", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.waitForSelector(".chrx-editor .chrx-vkarta", { timeout: 10000 });

    const firstCard = page.locator(".chrx-editor .chrx-vkarta").first();
    const box = await firstCard.boundingBox();
    expect(box).toBeTruthy();

    // Tap / click the card (click mode)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

    // Floating ghost card should immediately be visible in the DOM
    const ghost = page.locator(".chrx-card-ghost");
    await expect(ghost).toBeVisible();

    // Move cursor to two distinct positions and verify the floating card tracks the cursor
    await page.mouse.move(520, 260, { steps: 5 });
    await page.waitForTimeout(60);
    const pos1 = await ghost.boundingBox();
    expect(pos1).toBeTruthy();
    expect(Math.abs((pos1.x + pos1.width / 2) - 520)).toBeLessThan(35);
    expect(Math.abs((pos1.y + pos1.height / 2) - 260)).toBeLessThan(35);

    await page.mouse.move(780, 380, { steps: 5 });
    await page.waitForTimeout(60);
    const pos2 = await ghost.boundingBox();
    expect(pos2).toBeTruthy();
    expect(Math.abs((pos2.x + pos2.width / 2) - 780)).toBeLessThan(35);
    expect(Math.abs((pos2.y + pos2.height / 2) - 380)).toBeLessThan(35);
    expect(pos2.x).toBeGreaterThan(pos1.x + 150);

    // Unplaced tray should advertise readiness
    const trayReady = await page.evaluate(() => {
      const t = document.getElementById("chrx-curtain") || document.getElementById("pending-strip-root");
      return t?.getAttribute("data-unplace-ready");
    });
    expect(trayReady).toBe("1");

    // Pressing Escape cancels cleanly
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await expect(ghost).toHaveCount(0);
    const stillInHand = await page.evaluate(() => document.body.classList.contains("chrx-card-in-hand"));
    expect(stillInHand).toBe(false);
  });

  test("dragging a placed card into the bottom Unplaced tray unplaces it smoothly", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.waitForSelector(".chrx-editor .chrx-vkarta", { timeout: 10000 });

    const beforeCount = await page.evaluate(() => window.APP.school.cards.length);
    const cardBox = await page.locator(".chrx-editor .chrx-vkarta").first().boundingBox();
    const trayBox = await page.evaluate(() => {
      const el = document.getElementById("chrx-curtain") || document.getElementById("pending-strip-root");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
    expect(cardBox).toBeTruthy();
    expect(trayBox).toBeTruthy();

    // Drag from placed card down into the bottom tray
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(cardBox.x + cardBox.width / 2 + 24, cardBox.y + cardBox.height / 2 + 24, { steps: 4 });
    await expect(page.locator(".chrx-card-ghost")).toBeVisible();

    const dropX = trayBox.x + Math.min(260, trayBox.width / 2);
    const dropY = trayBox.y + Math.min(18, Math.max(8, trayBox.height / 2));
    await page.mouse.move(dropX, dropY, { steps: 8 });
    await page.waitForTimeout(60);

    // Tray hover state should activate while hovering over it
    const hoverState = await page.evaluate(() => {
      const t = document.getElementById("chrx-curtain") || document.getElementById("pending-strip-root");
      return t?.getAttribute("data-unplace-hover");
    });
    expect(hoverState).toBe("1");

    await page.mouse.up();
    await page.waitForTimeout(150);

    const afterCount = await page.evaluate(() => window.APP.school.cards.length);
    expect(afterCount).toBeLessThan(beforeCount);
    await expect(page.locator(".chrx-card-ghost")).toHaveCount(0);
  });

  test("tapping a placed card and clicking the bottom Unplaced tray unplaces it smoothly", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.waitForSelector(".chrx-editor .chrx-vkarta", { timeout: 10000 });

    const beforeCount = await page.evaluate(() => window.APP.school.cards.length);
    const cardBox = await page.locator(".chrx-editor .chrx-vkarta").first().boundingBox();
    const trayBox = await page.evaluate(() => {
      const el = document.getElementById("chrx-curtain") || document.getElementById("pending-strip-root");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
    expect(cardBox).toBeTruthy();
    expect(trayBox).toBeTruthy();

    // Tap card to pick up in click-carry mode
    await page.mouse.click(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await expect(page.locator(".chrx-card-ghost")).toBeVisible();

    // Glide to bottom tray and click to drop into Unplaced
    const dropX = trayBox.x + Math.min(260, trayBox.width / 2);
    const dropY = trayBox.y + Math.min(18, Math.max(8, trayBox.height / 2));
    await page.mouse.move(dropX, dropY, { steps: 6 });
    await page.waitForTimeout(50);
    await page.mouse.click(dropX, dropY);
    await page.waitForTimeout(150);

    const afterCount = await page.evaluate(() => window.APP.school.cards.length);
    expect(afterCount).toBeLessThan(beforeCount);
    await expect(page.locator(".chrx-card-ghost")).toHaveCount(0);
  });

  test("dragging the bottom tray handle reveals the tray body live and tap-carry shows live collision feedback", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.waitForSelector(".chrx-editor .chrx-vkarta", { timeout: 10000 });
    await page.waitForSelector("#chrx-curtain-handle", { timeout: 10000 });

    // 1. Pull the bottom curtain handle up smoothly — body must reveal live mid-drag
    const handleBox = await page.locator("#chrx-curtain-handle").boundingBox();
    expect(handleBox).toBeTruthy();
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y - 160, { steps: 8 });
    await page.waitForTimeout(40);

    const midDrag = await page.evaluate(() => {
      const curtain = document.getElementById("chrx-curtain");
      const body = document.getElementById("chrx-curtain-body");
      return {
        height: curtain ? Math.round(curtain.getBoundingClientRect().height) : 0,
        bodyHidden: body ? body.hidden : true,
      };
    });
    expect(midDrag.height).toBeGreaterThan(140);
    expect(midDrag.bodyHidden).toBe(false);
    await page.mouse.up();
    await page.waitForTimeout(100);

    // 2. Single-tap a card in row 0, then glide over a slot in a different class row → live collision tooltip appears
    const rows = page.locator(".chrx-editor .chrx-row:not(.chrx-row-head)");
    const cardInRow0 = rows.nth(0).locator(".chrx-vkarta").first();
    const slotInRow2 = rows.nth(2).locator(".chrx-slot").nth(1);
    const cBox = await cardInRow0.boundingBox();
    const sBox = await slotInRow2.boundingBox();
    expect(cBox).toBeTruthy();
    expect(sBox).toBeTruthy();

    await page.mouse.click(cBox.x + cBox.width / 2, cBox.y + cBox.height / 2);
    await expect(page.locator(".chrx-card-ghost")).toBeVisible();

    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2, { steps: 6 });
    await page.waitForTimeout(60);

    const tipVisible = await page.evaluate(() => {
      const tip = document.querySelector(".chrx-drag-tooltip");
      return !!(tip && tip.style.display === "block" && tip.textContent.trim().length > 0);
    });
    expect(tipVisible).toBe(true);

    await page.keyboard.press("Escape");
  });

});
