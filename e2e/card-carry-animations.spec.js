import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Tactile Floating Card Carry & Unplaced Tray Drop", () => {
  test.use({ viewport: { width: 1450, height: 760 } });

  // Pick up one card with a single click.
  async function hold(page, index = 3) {
    const card = page.locator(".chrx-editor .chrx-vkarta").nth(index);
    await card.click();
    await expect(page.locator(".chrx-card-ghost")).toBeVisible();
  }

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

  test("tapping a placed card and clicking free tray space unplaces it, once per click", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    const count = () => page.evaluate(() => window.APP.school.cards.length);
    const spot = (selector, fx, fy) => page.locator(selector).evaluate((el, [x, y]) => {
      const box = el.getBoundingClientRect();
      return { x: box.x + box.width * x, y: box.y + box.height * y };
    }, [fx, fy]);
    let expected = await count();
    for (const [name, selector, fx, fy, drops] of [
      ["the details pane", ".chrx-curtain__inspector", 0.5, 0.5, false],
      ["the badge", ".chrx-curtain__head", 0.96, 0.5, true],
      ["the handle, without dragging it", "#chrx-curtain-handle", 0.5, 0.5, true],
      ["the empty tray", ".chrx-curtain__tray", 0.6, 0.8, true],
    ]) {
      await hold(page, 8);
      // Measure after the pickup: the tray grows when a card is in hand.
      const at = await spot(selector, fx, fy);
      await page.mouse.move(at.x, at.y, { steps: 6 });
      await expect(page.locator("#chrx-curtain")).toHaveAttribute("data-unplace-ready", "1");
      const hovering = expect(page.locator("#chrx-curtain"), name);
      await (drops ? hovering : hovering.not).toHaveAttribute("data-unplace-hover", "1");
      await page.mouse.click(at.x, at.y);
      if (drops) expected--;
      await expect.poll(count, { message: name }).toBe(expected);
      await expect(page.locator(".chrx-card-ghost"), name).toHaveCount(drops ? 0 : 1);
      await page.keyboard.press("Escape");
      await expect(page.locator(".chrx-card-ghost")).toHaveCount(0);
      expect(await count(), name).toBe(expected);
    }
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
    // The tray repaints once per frame, so wait for the frame, not a guess.
    await expect.poll(() => page.locator("#chrx-curtain").evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(140);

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

  const state = (page) => page.evaluate(() => ({
    placed: window.APP.school.cards.length, held: !!window.APP.editor.cardInHand,
  }));

  test("the tray's own controls still work and never unplace the held card", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await hold(page);
    const before = await state(page);
    expect(before.held).toBe(true);

    const search = page.getByRole("searchbox", { name: "Search unplaced lessons" })
      .or(page.getByLabel("Search unplaced lessons")).first();
    await search.click();
    await expect(search).toBeFocused();
    for (const tab of await page.locator("#chrx-curtain .chrx-pending-tab").all()) {
      await tab.click();
      await expect(tab).toHaveClass(/active/);
      expect(await state(page)).toEqual(before);
    }
    const height = () => page.locator("#chrx-curtain").evaluate(el => el.getBoundingClientRect().height);
    const was = await height();
    const handle = await page.locator("#chrx-curtain-handle").boundingBox();
    const x = handle.x + handle.width / 2;
    await page.mouse.move(x, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, handle.y - 150, { steps: 6 });
    await page.mouse.up();
    await expect.poll(height).toBeGreaterThan(was + 60);
    expect(await state(page)).toEqual(before);

    await page.locator("#chrx-curtain #editor-unplaced-count").click();
    await expect(page.locator(".chrx-vpro-panel")).toBeVisible();
    expect((await state(page)).placed).toBe(before.placed);
  });

  test("moving over slots adds no elements, and only one popup shows", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await hold(page);
    const rows = page.locator(".chrx-editor .chrx-row:not(.chrx-row-head)");
    const from = await rows.nth(6).locator(".chrx-slot").nth(2).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 5);
    const tip = page.locator(".chrx-drag-tooltip");
    await expect(tip).toBeVisible();

    // Adding nodes makes the browser re-check the whole grid: that halved the speed.
    await page.evaluate(() => {
      window.__changed = 0;
      new MutationObserver(list => { window.__changed += list.length; })
        .observe(document.querySelector(".chrx-drag-tooltip"), { childList: true, subtree: true });
    });
    const texts = new Set();
    for (let slot = 3; slot < 9; slot++) {
      const box = await rows.nth(6).locator(".chrx-slot").nth(slot).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(80);
      texts.add(await tip.innerText());
      await expect(page.locator(".chrx-explainer-tooltip")).toBeHidden();
    }
    expect(texts.size).toBeGreaterThan(1);
    expect(await page.evaluate(() => window.__changed)).toBe(0);

    // Near the bottom right corner it still fits inside the window.
    const last = await page.locator(".chrx-editor .chrx-row:not(.chrx-row-head)").last().locator(".chrx-slot").last().boundingBox();
    await page.mouse.move(last.x + last.width - 4, Math.min(last.y + 4, 600));
    await expect(tip).toBeVisible();
    const box = await tip.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(1450);
    expect(box.y + box.height).toBeLessThanOrEqual(760);
  });

  test("picked up by keyboard, the card stays in the window and follows the focus", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    // The last period of the week sits against the right edge.
    const card = page.locator('.chrx-editor .chrx-vkarta[data-day="5"][data-period="7"]').first();
    await card.focus();
    await page.keyboard.press("Enter");
    const ghost = page.locator(".chrx-card-ghost");
    await expect(ghost).toBeVisible();
    const inside = async () => {
      const box = await ghost.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(1450 + 1);
      return box;
    };
    await inside();
    let previous = null;
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press("Tab");
      await page.waitForTimeout(200);
      const slot = await page.evaluate(() => {
        const r = document.activeElement.closest(".chrx-slot").getBoundingClientRect();
        return { x: r.x + r.width / 2, top: r.top, bottom: r.bottom };
      });
      const box = await inside();
      expect(Math.abs(box.x + box.width / 2 - slot.x)).toBeLessThan(90);
      expect(Math.min(Math.abs(box.y - slot.bottom), Math.abs(box.y + box.height - slot.top))).toBeLessThan(25);
      if (previous) expect(box.x).not.toBe(previous.x);
      previous = box;
    }
    const before = await state(page);
    await page.keyboard.press("Escape");
    await expect(ghost).toHaveCount(0);
    expect((await state(page)).placed).toBeGreaterThanOrEqual(before.placed);
  });

  test("moving inside one slot never brings back a second popup", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await hold(page);
    const slot = page.locator(".chrx-editor .chrx-row:not(.chrx-row-head)").nth(6).locator(".chrx-slot").nth(4);
    const box = await slot.boundingBox();
    const tip = page.locator(".chrx-drag-tooltip");
    // Edge, text, padding and back: each step enters another element of the card.
    for (const [fx, fy] of [[0.02, 0.05], [0.5, 0.5], [0.98, 0.95], [0.5, 0.3], [0.1, 0.5], [0.5, 0.7]]) {
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(90);
      await expect(tip).toBeVisible();
      const popups = await page.evaluate(() => {
        const shown = (el) => !!el && getComputedStyle(el).visibility !== "hidden" && el.getBoundingClientRect().width > 0;
        return {
          details: shown(document.getElementById("chrx-hover-tip")) || shown(document.querySelector(".chrx-explainer-tooltip")),
          titles: [...document.querySelectorAll(".chrx-editor .chrx-slot[data-validity][title]")].length,
        };
      });
      expect(popups, `at ${fx}, ${fy}`).toEqual({ details: false, titles: 0 });
    }
  });

  test("hovering a card opens no box over the timetable; a flagged card gives only its reason", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    const box = page.locator(".chrx-explainer-tooltip");
    const pick = (flagged) => page.evaluate((flagged) => [...document.querySelectorAll(".chrx-editor .chrx-vkarta")].find((el) => {
      const r = window.ConstraintExplainer.explainCell(el.dataset.cardId, +el.dataset.day, +el.dataset.period);
      return (r.severity !== "ok") === flagged;
    })?.dataset.cardId, flagged);
    const clean = page.locator(`.chrx-editor .chrx-vkarta[data-card-id="${await pick(false)}"]`).first();
    const flaggedId = await pick(true);
    expect(flaggedId, "the demo must contain a flagged card").toBeTruthy();
    await page.locator(`.chrx-editor .chrx-vkarta[data-card-id="${flaggedId}"]`).first().hover();
    await expect(box).toBeVisible();
    await expect(box).toContainText(/conflict|penalty/i);
    await clean.hover();
    await page.waitForTimeout(400);
    await expect(box).toBeHidden();
    // The details are still in the panel at the bottom left.
    await expect(page.locator("#chrx-compact-preview")).not.toBeEmpty();
  });
});
