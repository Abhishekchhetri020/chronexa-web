import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Gap #11: Density + Legend controls reachable/working at desktop, tablet
// and phone widths (overview grid). Gap #20: cards readable at 390px.

async function ensureOverview(page) {
  const density = page.locator("#editor-density");
  const inFocus = await page.evaluate(() => window.APP?.editor?.viewMode === "focus").catch(() => false);
  if (inFocus) {
    const overviewBtn = page.locator('[data-focus-nav="overview"]').first();
    await expect(overviewBtn).toBeVisible({ timeout: 15_000 });
    await overviewBtn.click();
    await expect.poll(() => page.evaluate(() => window.APP?.editor?.viewMode)).toBe("overview");
  }
  if (!(await density.isVisible().catch(() => false))) {
    const more = page.locator('#editor-tools-more:visible, [data-menu="view"]:visible');
    if (await more.isVisible().catch(() => false)) await more.click();
  }
  await expect(density).toBeVisible({ timeout: 10_000 });
  await expect(density).toBeEnabled({ timeout: 10_000 });
}

for (const width of [1440, 900, 390]) {
  test(`density + legend reachable and working at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await loadDemoSchool(page);
    await ensureOverview(page);

    const rowHeight = () => page.evaluate(() => {
      const card = document.querySelector("#editor-root .chrx-vkarta");
      return card ? card.getBoundingClientRect().height : 0;
    });
    const h1 = await rowHeight();
    const label1 = await page.locator("#editor-density").textContent();
    const class1 = await page.evaluate(() => document.querySelector(".chrx-editor")?.className || "");
    await page.locator("#editor-density").click();
    await page.waitForTimeout(400);
    const h2 = await rowHeight();
    const label2 = await page.locator("#editor-density").textContent();
    const class2 = await page.evaluate(() => document.querySelector(".chrx-editor")?.className || "");
    // Zoom must take effect: label advances and the zoom class flips
    // (card height follows on desktop; phone touch CSS clamps row height).
    expect(label2.trim()).not.toBe(label1.trim());
    expect(class2).not.toBe(class1);
    if (width > 767) expect(h2).not.toBe(h1);

    if (width >= 1024) await page.locator('[data-menu="view"]').click();
    await page.locator("#editor-legend").click();
    await expect(page.locator("#chrx-legend-panel")).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Escape");
    await expect(page.locator("#chrx-legend-panel")).toBeHidden();
  });
}

for (const width of [1440, 390]) {
  test(`legend reachable in focus view, density hidden there at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await loadDemoSchool(page);
    // Density is inert in focus view (zoom drives the all-classes grid):
    // it must be hidden there, not painted disabled (L3-B16 dead control).
    // Legend stays reachable and working in focus.
    const legend = page.locator("#editor-legend");
    if (!(await legend.isVisible().catch(() => false))) {
      const more = page.locator('#editor-tools-more:visible, [data-menu="view"]:visible');
      if (await more.isVisible().catch(() => false)) await more.click();
    }
    await expect(page.locator("#editor-density")).toBeHidden({ timeout: 10_000 });
    await expect(legend).toBeVisible({ timeout: 10_000 });
    await legend.click();
    await expect(page.locator("#chrx-legend-panel")).toBeVisible({ timeout: 10_000 });
  });
}

test("density is enabled on a fresh desktop load (overview default, no stale sync)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await expect.poll(() => page.evaluate(() => window.APP?.editor?.viewMode)).toBe("overview");
  const density = page.locator("#editor-density");
  if (!(await density.isVisible().catch(() => false))) {
    const more = page.locator('#editor-tools-more:visible, [data-menu="view"]:visible');
    if (await more.isVisible().catch(() => false)) await more.click();
  }
  await expect(density).toBeVisible({ timeout: 10_000 });
  await expect(density).toBeEnabled({ timeout: 10_000 });
});

test("substitution selects are readable in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await loadDemoSchool(page);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    window.dispatchEvent(new CustomEvent("app:substitutions"));
  });
  // Selects are per absent teacher now: add one absent teacher so the
  // Reason/periods selects exist, then sample the first one's readability.
  const teacherName = await page.evaluate(() => {
    const school = window.APP.school;
    const card = (school.cards || []).find((c) => c.day === 0);
    const lesson = card && school._idx?.lessonById?.[String(card.lessonId).replace(/#\d+$/, "")];
    const tid = lesson?.teacherIds?.[0];
    return tid ? (school._idx?.teacherById?.[tid]?.name || "").trim() : "";
  });
  if (teacherName) {
    const search = page.getByRole("searchbox", { name: "Search absent teachers" });
    await search.fill(teacherName);
    await page.locator(".chrx-sub-opt").filter({ hasText: teacherName }).first().click();
  }
  const sel = page.locator(".chrx-sub-dialog select").first();
  await expect(sel).toBeVisible({ timeout: 15_000 });
  const style = await sel.evaluate((s) => {
    const cs = getComputedStyle(s);
    return { bg: cs.backgroundColor, color: cs.color, scheme: cs.colorScheme };
  });
  expect(style.scheme).toContain("dark");
  const bgLum = style.bg.match(/\d+/g).slice(0, 3).reduce((a, b) => a + +b, 0) / 3;
  const fgLum = style.color.match(/\d+/g).slice(0, 3).reduce((a, b) => a + +b, 0) / 3;
  expect(bgLum).toBeLessThan(110);
  expect(fgLum).toBeGreaterThan(160);
});

test("teacher view cards are readable at 390px (not ~45px wide)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await loadDemoSchool(page);
  await page.evaluate(() => {
    window.APP.editor.perspective = "teacher";
    window.APP.editor.viewMode = "overview";
    const host = document.querySelector(".chrx-editor");
    if (host && window.Editor && typeof window.Editor.render === "function") window.Editor.render(host);
  });
  await page.waitForTimeout(600);
  const metrics = await page.evaluate(() => {
    const card = document.querySelector("#editor-root .chrx-vkarta");
    if (!card) return null;
    const r = card.getBoundingClientRect();
    const scroller = document.querySelector("#editor-root");
    return {
      width: r.width,
      scrollWidth: scroller ? scroller.scrollWidth : 0,
      clientWidth: scroller ? scroller.clientWidth : 0,
    };
  });
  expect(metrics).toBeTruthy();
  // Readable: either cards are reasonably wide, or the grid scrolls
  // horizontally at a readable cell size instead of squeezing.
  expect(metrics.width).toBeGreaterThanOrEqual(64);
});

test("teacher names wrap to two readable lines at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await loadDemoSchool(page);
  const name = "Alexandra Montgomery";
  await page.evaluate((name) => {
    window.APP.school.teachers[0].name = name;
    window.APP.editor.perspective = "teacher";
    window.APP.editor.viewMode = "overview";
    window.Editor.render(document.querySelector(".chrx-editor"));
  }, name);
  const label = page.locator(".chrx-rowlabel-main").filter({ hasText: name });
  await expect(label).toBeVisible();
  await expect.poll(() => label.evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    const parent = node.parentElement.getBoundingClientRect();
    return style.transform === "none" && Math.round(rect.height / parseFloat(style.lineHeight)) === 2 &&
      node.scrollHeight <= node.clientHeight && node.scrollWidth <= node.clientWidth &&
      rect.top >= parent.top && rect.bottom <= parent.bottom;
  })).toBe(true);
});
