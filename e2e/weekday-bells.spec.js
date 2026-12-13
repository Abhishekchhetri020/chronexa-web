import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("a short Saturday reaches the grid, print and generated demo timetable", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.EntityBells.open());
  const action = name => page.locator(`.chrx-ent-btn[data-act="${name}"]`).click();
  const sheet = page.locator(".chrx-ent-sheet");
  await action("new");
  await sheet.locator('input[type="text"]').first().fill("Short day");
  await sheet.getByText("Save", { exact:true }).click();
  await page.locator(".chrx-ent-rows").getByText("Short day").click();
  await action("periods");
  await sheet.getByText("Copy school periods").click();
  const rows = sheet.locator("tbody tr");
  expect(await rows.count()).toBeGreaterThan(5);
  while (await rows.count() > 5) await rows.last().getByText("Delete").click();
  await rows.last().locator('input[type="time"]').last().fill("12:30");
  await sheet.getByText("Done").click();
  await action("weekdays");
  await sheet.getByLabel("Saturday").selectOption({ label:"Short day (5 teaching periods)" });
  await sheet.getByText("Save", { exact:true }).click();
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
