// Each job has one screen, wherever it is opened from.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const route = (page, kind) => page.evaluate(k => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: k } })), kind);

test.beforeEach(({ page }) => loadDemoSchool(page));

test("bell times are one page, wherever they are opened from", async ({ page }) => {
  const day = page.locator('#chrx-page[data-page="bells"]');
  for (const kind of ["bells", "breaks", "school", "settings"]) {
    await route(page, kind);
    await expect(day.getByRole("heading", { name: "The school day" })).toBeVisible();
    await expect(page.locator(".chrx-ent-dialog, .chrx-ent-sheet")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(day).toHaveCount(0);
  }
  await route(page, "bells");
  await day.getByRole("button", { name: "Add a period" }).click();
  await day.getByRole("button", { name: "Save", exact: true }).click();
  expect(await page.evaluate(() => { const s = window.APP.school; return [s.bell.periods.length, s.settings.periodsPerDay]; })).toEqual([8, 8]);
});

test("one Save writes times, breaks and weekdays, and one undo takes them back", async ({ page }) => {
  const bells = () => page.evaluate(() => { const s = window.APP.school; return JSON.stringify([s.bell, s.bells ?? null, s.breaks, s.weekdayBellIds ?? null]); });
  const before = await bells();
  await route(page, "bells");
  const day = page.locator('#chrx-page[data-page="bells"]');
  await day.getByRole("button", { name: "Add a break after it" }).first().click();
  await day.getByRole("button", { name: "Add a schedule" }).click();
  // Typing a time and going straight to a button must do both.
  await day.locator('[data-in="start"]').fill("08:30");
  await day.getByRole("button", { name: "Remove last period" }).click();
  await day.locator('[data-in="weekday5"]').selectOption({ index: 1 });
  await day.getByRole("button", { name: "Save", exact: true }).click();
  expect(await page.evaluate(() => {
    const s = window.APP.school, other = s.bells.at(-1);
    return [s.breaks.length, other.periods.length, other.periods[0].starttime, s.weekdayBellIds[5] === other.id];
  })).toEqual([3, 6, "08:30", true]);
  await day.locator('[data-go="undo"]:visible').first().click();
  expect(await bells()).toBe(before);
});



test("Improve asks first, and Lock all is the same command everywhere", async ({ page }) => {
  const cards = () => page.evaluate(() => JSON.stringify(window.APP.school.cards));
  const before = await cards();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:improve")));
  await expect(page.locator("#csu-prelaunch-title")).toBeVisible();
  await expect(page.locator("#csu-prelaunch-start")).toHaveText("Improve");
  expect(await cards()).toBe(before);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.APP.ribbon.menus.find(m => m.key === "timetable").build()
    .find(e => e.label === "Placement locks").sub[0].run());
  await page.locator(".chrx-school-dialog").getByText("Apply").click();
  expect(await page.evaluate(() => [window.APP.school.cards.every(c => c.locked), window.APP.school.lessons.some(l => l.fixedDay != null)]))
    .toEqual([true, false]);
});

test("saving School settings keeps what it does not show; print choices have one home", async ({ page }) => {
  await page.evaluate(() => { window.APP.school.settings = { ...window.APP.school.settings, printShowTeacherNames: false, afternoonStartsAt: 5, later: 1 }; });
  await route(page, "school");
  const day = page.locator('#chrx-page[data-page="bells"]');
  await day.locator('[data-in="schoolName"]').fill("Hill School");
  await day.getByRole("button", { name: "Save", exact: true }).click();
  expect(await page.evaluate(() => window.APP.school.schoolName)).toBe("Hill School");
  expect(await page.evaluate(() => { const s = window.APP.school.settings; return [s.printShowTeacherNames, s.afternoonStartsAt, s.later]; })).toEqual([false, 5, 1]);
  await route(page, "print-defaults");
  await expect(page.getByLabel("Show teacher names")).not.toBeChecked();
  await page.getByLabel("Show teacher names").check();
  await page.getByLabel("Show classroom names").uncheck();
  await page.locator(".chrx-ent-sheet").getByRole("button", { name: "Save", exact: true }).click();
  expect(await page.evaluate(() => { const s = window.APP.school.settings; return [s.printShowTeacherNames, s.printShowClassroomNames]; })).toEqual([true, false]);
});
