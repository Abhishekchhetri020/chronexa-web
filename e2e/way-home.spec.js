import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const front = page => page.getByRole("heading", { name: "What are you doing today?" });
const board = page => page.locator("#editor-root .chrx-vkarta").first();

for (const [name, size] of [["laptop", { width: 1280, height: 800 }], ["phone", { width: 390, height: 844 }]]) {
  test(`Home leaves the timetable and Continue brings it back, ${name}`, async ({ page }) => {
    await page.setViewportSize(size);
    await loadDemoSchool(page);
    const home = page.getByRole("button", { name: "Home", exact: true });
    await expect(home).toBeInViewport({ ratio: 1 });
    await home.click();
    await expect(front(page)).toBeInViewport();
    await expect(board(page)).toBeHidden();
    await page.locator("#cx-continue-items button").first().click();
    await expect(board(page)).toBeVisible();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBeGreaterThan(100);
  });
}

test("Continue opens the timetable after the page is loaded again", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loadDemoSchool(page);
  await page.locator("#desk-home").click();
  await page.reload();
  await page.locator("#continue-timetable button").click();
  await expect(board(page)).toBeVisible({ timeout: 15_000 });
  await page.locator("#desk-home").click();
  await expect(front(page)).toBeInViewport();
});

test("the logo goes home too", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loadDemoSchool(page);
  await page.locator("#woven-brand").click();
  await expect(front(page)).toBeInViewport();
});

test("the browser's Back closes an open page first, then goes home, and Forward returns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loadDemoSchool(page);
  await page.locator('#woven-rail [data-job="reports"]').click();
  await expect(page.locator('#chrx-page[data-page="reports"]')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#chrx-page[data-page="reports"]')).toBeHidden();
  await expect(board(page)).toBeVisible();
  await page.goBack();
  await expect(front(page)).toBeInViewport();
  await page.goForward();
  await expect(board(page)).toBeVisible();
});

test("Substitution has a Home link on a laptop and on a phone", async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/substitution.html?demo");
    await page.locator("#subs[data-ready]").waitFor();
    const home = page.getByRole("link", { name: "Home", exact: true });
    await expect(home).toBeInViewport({ ratio: 1 });
    await home.click();
    await expect(front(page)).toBeVisible();
  }
});

test("every tool in the bar is in sight on ordinary laptops", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await loadDemoSchool(page);
  for (const width of [1440, 1366, 1280, 1200, 1024]) {
    await page.setViewportSize({ width, height: 768 });
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("#woven-rail button")]
      .filter(b => b.offsetParent && b.getBoundingClientRect().right > innerWidth).map(b => b.innerText || b.id)), { message: `at ${width}` }).toEqual([]);
  }
});
