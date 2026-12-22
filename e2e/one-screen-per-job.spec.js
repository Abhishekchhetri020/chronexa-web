// Each job has one screen, wherever it is opened from.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const route = (page, kind) => page.evaluate(k => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: k } })), kind);

test.beforeEach(({ page }) => loadDemoSchool(page));

test("bell times open the same editor from School data and School settings", async ({ page }) => {
  const editor = page.getByRole("dialog", { name: "Bell times" });
  for (const kind of ["bells", "breaks"]) {
    await route(page, kind);
    await expect(editor.getByRole("button", { name: "Save bell times" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(editor).toHaveCount(0);
  }
  await route(page, "school");
  await page.getByRole("button", { name: "Bell times & breaks" }).click();
  await editor.getByRole("button", { name: "+ Add period" }).click();
  await editor.getByRole("button", { name: "Save bell times" }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByLabel("Periods per day")).toHaveValue("8");
});

test("one Save writes times, breaks and weekdays, and one undo takes them back", async ({ page }) => {
  const bells = () => page.evaluate(() => { const s = window.APP.school; return JSON.stringify([s.bell, s.bells ?? null, s.breaks, s.weekdayBellIds ?? null]); });
  const before = await bells();
  await route(page, "bells");
  const editor = page.getByRole("dialog", { name: "Bell times" });
  await editor.getByRole("button", { name: "Add break after period 1" }).click();
  await editor.getByRole("button", { name: "+ New schedule" }).click();
  await editor.getByLabel("Schedule name").fill("Short");
  // Typing a time and going straight to a button must do both.
  await editor.locator(".chrx-bt-period input[type=time]").first().fill("08:30");
  await editor.getByRole("button", { name: /Remove last period/ }).click();
  await editor.getByLabel("Saturday").selectOption({ label: "Short" });
  await editor.getByRole("button", { name: "Save bell times" }).click();
  expect(await page.evaluate(() => {
    const s = window.APP.school, short = s.bells.find(b => b.name === "Short");
    return [s.breaks.length, short.periods.length, short.periods[0].starttime, s.weekdayBellIds[5] === short.id];
  })).toEqual([3, 6, "08:30", true]);
  await page.locator("#editor-undo").click();
  expect(await bells()).toBe(before);
});

test("a rule added from Rules is one the solver obeys, and names its times", async ({ page }) => {
  await route(page, "constraints");
  await page.getByRole("button", { name: "+ Add a rule" }).click();
  const form = page.getByRole("dialog", { name: "Add a rule" });
  await form.getByLabel("Rule about").selectOption("teachers");
  const name = await form.getByLabel("Who").evaluate(s => s.selectedOptions[0].textContent);
  await form.getByLabel("When", { exact: true }).selectOption("onday");
  await form.getByRole("button", { name: "Add rule" }).click();
  await expect(form.getByRole("alert")).toContainText("leaves only");
  await form.getByLabel("When", { exact: true }).selectOption("notlast");
  await form.getByRole("button", { name: "Add rule" }).click();
  const list = page.getByRole("dialog", { name: "Rules" });
  await expect(list.locator(".chrx-cst-title")).toHaveText([name]);
  await expect(list.locator(".chrx-cst-desc")).toHaveText("Never: every day period 7");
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
  await page.locator(".chrx-ent-sheet").getByRole("button", { name: "Save", exact: true }).click();
  expect(await page.evaluate(() => { const s = window.APP.school.settings; return [s.printShowTeacherNames, s.afternoonStartsAt, s.later]; })).toEqual([false, 5, 1]);
  await route(page, "print-defaults");
  await expect(page.getByLabel("Show teacher names")).not.toBeChecked();
  await page.getByLabel("Show teacher names").check();
  await page.getByLabel("Show classroom names").uncheck();
  await page.locator(".chrx-ent-sheet").getByRole("button", { name: "Save", exact: true }).click();
  expect(await page.evaluate(() => { const s = window.APP.school.settings; return [s.printShowTeacherNames, s.printShowClassroomNames]; })).toEqual([true, false]);
});
