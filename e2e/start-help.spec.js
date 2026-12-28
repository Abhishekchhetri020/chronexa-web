// Start, Help, Earlier versions, Generate and the side panels.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const fire = (page, name, detail = {}) => page.evaluate(([n, d]) => { window.dispatchEvent(new CustomEvent(n, { detail: d })); }, [name, detail]);
const box = page => page.locator("#chrx-page");

test.beforeEach(({ page }) => loadDemoSchool(page, { view: null }));

test("Start shows what is ready and opens the job that is not", async ({ page }) => {
  await fire(page, "app:new");
  const start = box(page);
  await expect(start.getByRole("heading", { name: "Start a timetable" })).toBeVisible();
  await expect(start.locator(".pg-steps button")).toHaveCount(7);
  await expect(start.locator(".pg-steps .is-done")).toHaveCount(6);
  await start.locator(".pg-steps button", { hasText: "Subjects" }).click();
  await expect(page.getByRole("heading", { name: "Subjects", exact: true })).toBeVisible();
});

test("a new school puts the open timetable away, and Recent brings it back", async ({ page }) => {
  const dialogs = [];
  page.on("dialog", d => { dialogs.push(d.message()); d.dismiss(); });
  await fire(page, "app:new");
  await box(page).getByRole("button", { name: "Empty school" }).click();
  await expect.poll(() => page.evaluate(() => window.APP.school.lessons.length)).toBe(0);
  expect(dialogs).toEqual([]);
  await expect(box(page).locator(".pg-steps button")).toHaveCount(7);
  await box(page).locator(".pg-recent button").first().click();
  await expect.poll(() => page.evaluate(() => window.APP.school.lessons.length)).toBe(381);
});

test("pasting names from Start adds them", async ({ page }) => {
  await fire(page, "app:new");
  const before = await page.evaluate(() => window.APP.school.teachers.length);
  await box(page).getByRole("button", { name: "Teachers", exact: true }).click();
  await page.locator(".chrx-bulk-text").fill("Asha Rao\nRavi Sen");
  await page.locator(".chrx-bulk-go").click();
  expect(await page.evaluate(() => window.APP.school.teachers.length)).toBe(before + 2);
});

test("Help finds an answer and points at the real place", async ({ page }) => {
  await fire(page, "app:help-center");
  const help = box(page);
  await help.locator("input").first().fill("absent");
  await expect(help.locator(".pg-help li").first()).toContainText("Mark a teacher absent");
  await help.getByRole("button", { name: "Show me" }).first().click();
  await expect(page.locator(".pg-pointed").first()).toBeVisible();
});

test("settings on Help change the app and are kept", async ({ page }) => {
  await fire(page, "app:preferences");
  await box(page).getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(box(page).getByRole("button", { name: "Dark", exact: true })).toHaveAttribute("aria-pressed", "true");
  await box(page).getByRole("button", { name: "Teachers", exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem("chronexa.editor.startOn"))).toBe("teacher");
});

test("All tools is the search page, and the old sidebar never comes back", async ({ page }) => {
  await page.locator("#chrx-menu-button").click();
  await expect(page.locator("#chrx-palette")).toBeVisible();
  await page.locator("#chrx-palette").getByRole("button", { name: "Holidays", exact: true }).click();
  await expect(page.locator(".chrx-ent-dialog").getByRole("heading", { name: "Holidays" })).toBeVisible();
  await expect(page.locator(".chrx-ent-none")).toContainText("No holidays yet");
  await page.keyboard.press("Escape");
  await expect(page.locator(".chrx-ent-dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".chrx-sidebar")).toHaveCount(0);
  await expect(page.locator("#chrx-shell")).toHaveClass(/is-fullscreen/);
});

test("a panel sits beside the timetable and the bar still works", async ({ page }) => {
  const open = () => page.evaluate(() => { window.EntityDialog.act(window.EntityTeachers.open, "edit", window.APP.school.teachers[1].id); });
  await open();
  const panel = page.locator(".chrx-ent-sheet");
  await expect(panel).toBeVisible();
  await page.waitForTimeout(250);
  const r = await panel.boundingBox(), v = page.viewportSize();
  expect(Math.round(r.x + r.width)).toBe(v.width);
  expect(Math.round(r.y + r.height)).toBe(v.height);
  await page.locator('[data-job="reports"]').click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Is the work shared fairly?" })).toBeVisible();
  // Typed changes are asked about, and No keeps the panel.
  await open();
  await panel.getByRole("textbox").first().fill("Changed");
  await page.locator('[data-job="rules"]').click();
  await expect(page.locator(".chrx-ask")).toBeVisible();
  await page.locator(".chrx-ask").getByRole("button", { name: "Keep editing" }).click();
  await expect(page.locator(".chrx-ask")).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("textbox").first()).toHaveValue("Changed");
});

test("Generate is a page: choices, this run, and one button", async ({ page }) => {
  await page.locator("#chrx-shell .chrx-slim-main").click();
  const gen = page.locator(".csu-prelaunch");
  await expect(gen.getByRole("heading", { name: "Generate timetable" })).toBeVisible();
  await expect(gen.locator(".csu-side #csu-prelaunch-start")).toBeInViewport();
  const r = await gen.boundingBox();
  expect(Math.round(r.width)).toBe(page.viewportSize().width);
  await page.keyboard.press("Escape");
  await expect(gen).toBeHidden();
});
