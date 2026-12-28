import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const cards = "#editor-root .chrx-vkarta:not([data-join])";
const zoom = page => page.evaluate(() => window.APP.editor.zoom);
const subjectOf = (page, card) => card.evaluate(el => {
  const S = window.APP.school;
  return S._idx.subjectById[S._idx.lessonById[el.dataset.lessonId].subjectId].name;
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await loadDemoSchool(page, { view: null });
});

test("a lesson fills its cell, and one button puts the whole school on one screen and back", async ({ page }) => {
  expect(await zoom(page)).toBe("mid");
  const size = await page.locator(cards).first().evaluate(el => {
    const c = el.getBoundingClientRect(), s = el.parentElement.getBoundingClientRect();
    return { w: s.width - c.width, h: s.height - c.height, tall: c.height };
  });
  expect(Math.abs(size.w)).toBeLessThanOrEqual(1);
  expect(Math.abs(size.h)).toBeLessThanOrEqual(1);
  expect(size.tall).toBeGreaterThanOrEqual(30);
  await page.locator(".chrx-fit-all").click();
  await expect.poll(() => zoom(page)).toBe("far");
  await page.locator(".chrx-fit-all").click();
  await expect.poll(() => zoom(page)).toBe("mid");
});

test("someone who kept the old small cards gets full cards once, and may go back for good", async ({ page }) => {
  await page.evaluate(() => { localStorage.setItem("chronexa.editor.zoom", "far"); localStorage.removeItem("chronexa.editor.fullCards"); });
  const again = async () => {
    await page.reload();
    await page.waitForFunction(() => window.APP && window.SolverUI && window.Editor);
    await page.locator("#cta-landing-demo").click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  };
  await again();
  expect(await zoom(page)).toBe("mid");
  await page.locator(".chrx-fit-all").click();
  await expect.poll(() => zoom(page)).toBe("far");
  await again();
  expect(await zoom(page)).toBe("far");
});

test("the lesson box follows the mouse before a click, while a lesson is held and after Escape", async ({ page }) => {
  const box = page.locator("#chrx-compact-preview");
  const names = await page.locator(cards).evaluateAll(els => {
    const S = window.APP.school, seen = new Set(), out = [];
    els.forEach((el, i) => { const id = S._idx.lessonById[el.dataset.lessonId].subjectId; if (i < 120 && !seen.has(id)) { seen.add(id); out.push(i); } });
    return out;
  });
  expect(names.length).toBeGreaterThan(4);
  const point = async i => {
    const card = page.locator(cards).nth(i);
    const r = await card.boundingBox(), name = await subjectOf(page, card);
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 3 });
    await expect(box).toBeVisible();
    await expect(box).toContainText(name);
  };
  await point(names[0]);
  await point(names[1]);
  await page.locator(cards).nth(names[1]).click();
  await expect(page.locator("body")).toHaveClass(/chrx-card-in-hand/);
  await point(names[2]);
  await point(names[3]);
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveClass(/chrx-card-in-hand/);
  await expect(page.locator("body")).not.toHaveClass(/woven-dock-open/);
  await point(names[4]);
});
