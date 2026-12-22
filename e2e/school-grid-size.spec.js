import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function edit(page, field, value) {
  await page.evaluate(() => window.ChrxPages.open("bells"));
  const day = page.locator('#chrx-page[data-page="bells"]');
  if (field === "days") await day.locator('[data-in="days"]').fill(value);
  else await day.getByRole("button", { name: "Add a period" }).click();
  await day.getByRole("button", { name: "Save", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(day).toHaveCount(0);
}

test("School adds a teaching period without adding a day or moving lessons", async ({ page }) => {
  await loadDemoSchool(page, {view:"overview"});
  const snapshot = () => page.evaluate(() => JSON.stringify(window.APP.school.cards));
  const before = await snapshot();
  await edit(page, "periods", "8");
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
  await edit(page, "days", "7");
  await expect(page.locator('#editor-root .chrx-h-day[data-day="6"]').first()).toContainText("Sunday");
  await expect(page.locator('#editor-root .chrx-slot[data-day="6"][data-period="7"]').first()).toBeVisible();
  expect(await page.evaluate(()=>window.APP.school.bell.periods.length)).toBe(7);
});
