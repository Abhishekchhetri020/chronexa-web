import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("UI_SPEC 1.6 & GAPS #12 · docked unplaced tray", () => {
  test("the tray stays slim while every lesson has a place", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);
    const curtainH = await page.locator("#chrx-curtain").evaluate((el) => Math.round(el.getBoundingClientRect().height));
    expect(curtainH).toBeLessThan(60);
  });

  test("compact docked tray renders dense tiles, stacked ×2 badges, and right-click filter menu", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);

    // Unplace two single cards of the same lesson AND one double card (Sports Meet Practice / blockLen 2)
    await page.evaluate(() => {
      const S = window.APP.school;
      const cards = S.cards || [];
      const singleCounts = new Map();
      let dupLessonId = null;
      for (const c of cards) {
        const L = S._idx.lessonById[c.lessonId];
        const len = L ? (L.lessonLength || L.periodsPerCard || 1) : 1;
        if (len === 1 && (L.classIds || []).length === 1) {
          const n = (singleCounts.get(c.lessonId) || 0) + 1;
          singleCounts.set(c.lessonId, n);
          if (n >= 2 && !dupLessonId) dupLessonId = c.lessonId;
        }
      }
      // Remove 2 occurrences of dupLessonId so stack badge shows ×2
      let removed = 0;
      for (let i = cards.length - 1; i >= 0 && removed < 2; i--) {
        if (cards[i].lessonId === dupLessonId) {
          cards.splice(i, 1);
          removed++;
        }
      }
      // Also remove 1 double/multi-period or multi-class card
      const dblLesson = (S.lessons || []).find((l) => (l.lessonLength || l.periodsPerCard || 1) >= 2 && (l.classIds || []).length > 1)
        || (S.lessons || []).find((l) => (l.lessonLength || l.periodsPerCard || 1) >= 2);
      if (dblLesson) {
        for (let i = cards.length - 1; i >= 0; i--) {
          if (cards[i].lessonId === dblLesson.id) cards.splice(i, 1);
        }
      }
      const pend = document.getElementById("pending-strip-root");
      if (window.PendingStrip?.render) window.PendingStrip.render(pend);
      if (window.Curtain?.refresh) window.Curtain.refresh();
    });

    const tray = page.locator("#pending-strip-root");
    await expect(tray).toBeVisible();
    await expect(tray).toHaveClass(/chrx-pending-strip--compact/);

    // Compact tray height fits cleanly (~112px inside peek curtain)
    const trayBox = await tray.evaluate((el) => el.getBoundingClientRect());
    expect(trayBox.height).toBeGreaterThanOrEqual(80);
    expect(trayBox.height).toBeLessThanOrEqual(135);

    // Search + existing group tabs remain visible & functional
    await expect(tray.locator(".chrx-pending-search")).toBeVisible();
    await expect(tray.locator('.chrx-pending-tab[data-group="class"]')).toBeVisible();
    await expect(tray.locator('.chrx-pending-tab[data-group="subject"]')).toBeVisible();
    await expect(tray.locator('.chrx-pending-tab[data-group="teacher"]')).toBeVisible();

    // Dense tile sizing (~60x38px) and visible stacked ×2 badge
    const stackedTile = tray.locator('.chrx-vk-pending[data-stack-count="2"]').first();
    await expect(stackedTile).toBeVisible();
    const tileBox = await stackedTile.boundingBox();
    expect(Math.round(tileBox.width)).toBeLessThanOrEqual(66);
    expect(Math.round(tileBox.height)).toBeLessThanOrEqual(42);
    await expect(stackedTile.locator(".chrx-vk-badge")).toHaveText("×2");

    // Right-click opens filter menu with Only doubles, Single section, By class/subject/teacher
    await tray.locator(".chrx-pending-scroll").click({ button: "right", position: { x: 20, y: 20 } });
    const ctx = page.locator("#chrx-pending-ctx");
    await expect(ctx).toBeVisible();
    await expect(ctx.locator('[data-action="toggle-doubles"]')).toBeVisible();
    await expect(ctx.locator('[data-action="toggle-single-section"]')).toBeVisible();
    await expect(ctx.locator('[data-action="group"][data-value="class"]')).toBeVisible();
    await expect(ctx.locator('[data-action="group"][data-value="subject"]')).toBeVisible();
    await expect(ctx.locator('[data-action="group"][data-value="teacher"]')).toBeVisible();

    // Switch grouping to By class via context menu
    await ctx.locator('[data-action="group"][data-value="class"]').click();
    await expect(tray.locator('.chrx-pending-tab[data-group="class"]')).toHaveClass(/active/);

    // Toggle "Only doubles" — should hide the single-period ×2 stack
    await tray.locator(".chrx-pending-scroll").click({ button: "right", position: { x: 20, y: 20 } });
    await ctx.locator('[data-action="toggle-doubles"]').click();
    await expect(tray.locator('[data-clear-filter="onlyDoubles"]')).toBeVisible();
    await expect(tray.locator('.chrx-vk-pending[data-stack-count="2"]')).toHaveCount(0);

    // Clear "Only doubles" via toolbar chip, then toggle "Single section"
    await tray.locator('[data-clear-filter="onlyDoubles"]').click();
    await expect(tray.locator('.chrx-vk-pending[data-stack-count="2"]')).toBeVisible();

    await tray.locator(".chrx-pending-scroll").click({ button: "right", position: { x: 20, y: 20 } });
    await ctx.locator('[data-action="toggle-single-section"]').click();
    await expect(tray.locator('[data-clear-filter="singleSection"]')).toBeVisible();
    await expect(tray.locator('.chrx-vk-pending[data-stack-count="2"]')).toBeVisible();
  });

  test("390px phone viewport keeps bottom bar compact without overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loadDemoSchool(page);

    const bar = page.locator("#chrx-bottom-entities");
    await expect(bar).toBeHidden();
    const metrics = await page.evaluate(() => {
      const curtain = document.getElementById("chrx-curtain");
      const toggle = document.getElementById("chrx-curtain-toggle");
      const add = curtain.querySelector(".cx-add-lesson");
      return {
        curtainH: Math.round(curtain.getBoundingClientRect().height),
        barRight: Math.round(toggle.getBoundingClientRect().right),
        toggleH: Math.round(toggle.getBoundingClientRect().height),
        addH: Math.round(add.getBoundingClientRect().height),
        vw: window.innerWidth,
      };
    });
    expect(metrics.curtainH).toBeLessThan(60);
    expect(metrics.toggleH).toBeGreaterThanOrEqual(44);
    expect(metrics.addH).toBeGreaterThanOrEqual(44);
    expect(metrics.barRight).toBeLessThanOrEqual(metrics.vw);
  });
});
