import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("a short Saturday reaches the grid, print and generated demo timetable", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.ChrxPages.open("bells"));
  const day = page.locator('#chrx-page[data-page="bells"]');
  await day.getByRole("button", { name: "Add a schedule" }).click();
  const schedule = await day.locator('[data-in="weekday5"] option').last().getAttribute("value");
  for (let i = 0; i < 2; i++) await day.getByRole("button", { name: "Remove last period" }).click();
  const last = day.getByRole("button", { name: /^5th period/ });
  await (await last.count() > 1 ? last.last() : last).click();
  await day.locator('[data-in="end"]').fill("12:30");
  await page.keyboard.press("Enter");
  await day.locator('[data-in="weekday5"]').selectOption(schedule);
  await day.getByRole("button", { name: "Save", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator('.chrx-focus-day[data-day="5"]')).toContainText("12:30");
  await expect(page.locator('.chrx-focus-slot[data-day="5"][data-period="6"]')).toHaveClass(/out-of-bell/);
  const preview = await page.evaluate(() => {
    const s = window.APP.school;
    const [first] = window.APP.PrintPivot.renderPreset("class", s, s.bell.periods);
    return [first.textContent.includes("12:30"), first.querySelectorAll(".out-of-bell").length];
  });
  expect(preview[0]).toBe(true);
  expect(preview[1]).toBeGreaterThan(0);
  await page.locator("button.chrx-btn--primary", { hasText:"Generate" }).first().click();
  await page.locator(".chrx-preset-card[data-preset='fast']").click();
  await page.locator("#csu-prelaunch-start").click();
  await expect(page.locator(".csu-result__tile--ok").first()).toBeVisible({ timeout:100_000 });
  const apply = page.locator("#csu-result-apply");
  if (await apply.isEnabled()) {
    await apply.click();
    // Shortening Saturday reduces capacity. The demo already has every
    // card placed, so applying a partial result requires confirmation.
    const replace = page.getByRole("button", { name:"Replace anyway" });
    if (await replace.isVisible()) await replace.click();
    await expect(apply).toBeDisabled();
  }
  const cards = await page.evaluate(() => window.APP.school.cards.filter(c => c.day === 5));
  expect(cards.length).toBeGreaterThan(0);
  expect(cards.filter(c => c.period + (c.span || 1) - 1 > 5)).toEqual([]);
});
