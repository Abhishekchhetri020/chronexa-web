import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("B1: undo and redo clear card in hand, CARRYING banner, shading, and held tile", async ({ page }) => {
  await loadDemoSchool(page);
  await page.waitForSelector("#editor-root .chrx-vkarta");

  // Pick up first placed card (click mode), drop it on an occupied neighbour in the same row, then pick it up again.
  const pair = await page.evaluate(() => {
    const cards = [...document.querySelectorAll("#editor-root .chrx-vkarta")].filter((el) => {
      const r = el.getBoundingClientRect();
      return el.offsetParent !== null && r.width > 12 && r.y > 120 && r.y < 600 && el.closest(".chrx-slot");
    });
    for (const c1 of cards) {
      const s1 = c1.closest(".chrx-slot");
      const rowKey = s1.dataset.row;
      const c2 = cards.find((el) => {
        if (el === c1 || el.dataset.lessonId === c1.dataset.lessonId) return false;
        const s2 = el.closest(".chrx-slot");
        return s2 && s2.dataset.row === rowKey;
      });
      if (c2) {
        const r1 = c1.getBoundingClientRect();
        const r2 = c2.getBoundingClientRect();
        return {
          x1: r1.x + r1.width / 2, y1: r1.y + r1.height / 2,
          // In its first period: a double covers two, and the second is empty once it is replaced.
          x2: r2.x + r2.width / 2, y2: r2.y + Math.min(30, r2.height / 2),
        };
      }
    }
    return null;
  });
  expect(pair).not.toBeNull();

  // The timetable as it was before the move; Undo must restore exactly this.
  const placements = () => page.evaluate(() => window.APP.school.cards
    .map(c => `${c.lessonId}|${c.day}|${c.period}|${c.classroomId || ""}`).sort().join("\n"));
  const cardsBefore = await placements();

  // A click picks the card up only after the double-click window has passed,
  // so wait for the state itself; a fixed delay raced it.
  const inHand = () => page.waitForFunction(() => !!window.APP?.editor?.cardInHand);
  await page.mouse.click(pair.x1, pair.y1);
  await inHand();
  await page.mouse.click(pair.x2, pair.y2);
  await page.locator('.chrx-collision-popup__option[data-act="replace"]').click();
  // The replaced lesson is a double, stored as two rows: still one card.
  await expect(page.locator(".chrx-toast__msg").filter({ hasText: "1 card moved to Unplaced" })).toBeVisible();
  await expect(page.locator("#editor-undo")).toBeEnabled();
  await page.waitForFunction(() => !window.APP?.editor?.cardInHand);
  await page.mouse.click(pair.x2, pair.y2);
  await inHand();

  // Confirm a card is now in hand (CARRYING) before Undo
  const beforeUndo = await page.evaluate(() => ({
    hasInHand: !!window.APP?.editor?.cardInHand,
    shadedCount: document.querySelectorAll("#editor-root [data-availability]").length,
  }));
  expect(beforeUndo.hasInHand).toBe(true);
  expect(beforeUndo.shadedCount).toBeGreaterThan(0);

  // Trigger Undo
  await page.click("#editor-undo");
  await page.waitForTimeout(300);

  const afterUndo = await page.evaluate(() => ({
    hasInHand: !!window.APP?.editor?.cardInHand,
    hasBodyClass: document.body.classList.contains("chrx-card-in-hand"),
    hasHeldTile: !!document.getElementById("chrx-held-tile"),
    hasBanner: !!document.getElementById("chrx-carry-banner"),
    curtainHasCarrying: /CARRYING/i.test(document.querySelector(".chrx-curtain")?.innerText || ""),
    shadedCount: document.querySelectorAll("#editor-root [data-availability]").length,
  }));
  expect(afterUndo).toEqual({
    hasInHand: false,
    hasBodyClass: false,
    hasHeldTile: false,
    hasBanner: false,
    curtainHasCarrying: false,
    shadedCount: 0,
  });
  expect(await placements(), "Undo restores the timetable as it was before the move").toBe(cardsBefore);

  // Pick up again and trigger Redo — must also clear card in hand cleanly
  await page.mouse.click(pair.x1, pair.y1);
  await inHand();
  await page.click("#editor-redo");
  await page.waitForTimeout(300);

  const afterRedo = await page.evaluate(() => ({
    hasInHand: !!window.APP?.editor?.cardInHand,
    hasBodyClass: document.body.classList.contains("chrx-card-in-hand"),
    hasHeldTile: !!document.getElementById("chrx-held-tile"),
    shadedCount: document.querySelectorAll("#editor-root [data-availability]").length,
  }));
  expect(afterRedo).toEqual({
    hasInHand: false,
    hasBodyClass: false,
    hasHeldTile: false,
    shadedCount: 0,
  });
});
