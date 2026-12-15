import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function edit(page, field, value) {
  await page.evaluate(() => window.SchoolSettings.open());
  const form = page.locator(".chrx-ent-form:visible").last();
  const input = form.locator(".chrx-ent-field").filter({ hasText: field }).locator('input[type="number"]');
  await input.fill(value);
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await expect(form).not.toBeVisible();
}

test("School adds a teaching period without adding a day or moving lessons", async ({ page }) => {
  await loadDemoSchool(page, {view:"overview"});
  const snapshot = () => page.evaluate(() => JSON.stringify(window.APP.school.cards));
  const before = await snapshot();
  await edit(page, "Periods per day", "8");
  await expect(page.locator('#editor-root .chrx-grid .chrx-slot[data-day="0"][data-period="8"]:not(.out-of-bell)').first()).toBeVisible();
  await expect(page.locator('#editor-root .chrx-h-day[data-day="6"]')).toHaveCount(0);
  expect(await page.evaluate(() => {
    const s = window.APP.school;
    return [s.settings.periodsPerDay, s.periodsPerDay, s.bell.periods.length, s.bell.periods.at(-1).isTeaching];
  })).toEqual([8,8,8,true]);
  expect(await snapshot()).toBe(before);
});

test("School can display a seventh day without adding periods", async ({ page }) => {
  await loadDemoSchool(page, {view:"overview"});
  await edit(page, "Number of days", "7");
  await expect(page.locator('#editor-root .chrx-h-day[data-day="6"]').first()).toContainText("Sunday");
  await expect(page.locator('#editor-root .chrx-slot[data-day="6"][data-period="7"]').first()).toBeVisible();
  expect(await page.evaluate(()=>window.APP.school.bell.periods.length)).toBe(7);
});
