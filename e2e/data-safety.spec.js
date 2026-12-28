import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";
import { readFile } from "node:fs/promises";

test("named snapshots and downloaded projects keep edits to XML-backed schools and version history", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(async () => {
    const { APP, VersionHistory } = window;
    APP.mutate("Grid edit", s => {
      s.lessons[0].periodsPerWeek = 17;
      s.groups[0].name = "Edited division";
      s.cards[0].locked = true;
      s.savedViews = [{ name: "Workshop", perspective: "class" }];
    });
    await VersionHistory.record(APP.school, { force: true, label: "Before review" });
    APP.snapshot.saveAs();
  });
  const dialog = page.locator(".chrx-dlg");
  await dialog.locator("input").fill("Safety");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.evaluate(() => {
    window.APP.school.lessons[0].periodsPerWeek = 1;
    window.APP.snapshot.openVersionHistory();
  });
  await dialog.getByText("Safety", { exact: true }).click();
  const fields = () => page.evaluate(() => {
    const s = window.APP.school;
    return [s._idx.lessonById[s.lessons[0].id].periodsPerWeek, s.groups[0].name, s.cards[0].locked, s.savedViews?.[0]?.name];
  });
  const expected = [17, "Edited division", true, "Workshop"];
  expect(await fields()).toEqual(expected);
  await page.evaluate(() => window.APP.snapshot.saveAs());
  const pending = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download project" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/\.chronexa$/);
  const buffer = await readFile(await download.path());
  expect(JSON.parse(buffer).versions.some(v => v.label === "Before review")).toBe(true);
  await page.evaluate(async () => {
    await window.VersionHistory.clear();
    window.APP.school.lessons[0].periodsPerWeek = 2;
  });
  await page.locator("#xml-file").setInputFiles({ name: "Safety.chronexa", mimeType: "application/json", buffer });
  await expect.poll(fields).toEqual(expected);
  expect(await page.evaluate(async () => (await window.VersionHistory.list()).map(v => v.label))).toContain("Before review");
});

test("reloading during the debounce period offers the latest edit", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    window.APP.mutate("Edit lesson", s => { s.lessons[0].periodsPerWeek = 16; });
    location.reload();
  });
  const offer = page.locator(".chrx-restore-card");
  await expect(offer).toBeVisible({ timeout: 20000 });
  await offer.getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => page.evaluate(() => window.APP.school?.lessons[0].periodsPerWeek)).toBe(16);
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
});

test("a dismissed discard warning keeps an entity draft and Save commits without a warning", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.EntityStudents.open());
  const students = page.locator('[data-entity="students"]');
  await students.getByRole("button", { name: /^New\b/ }).click();
  const sheet = page.getByRole("dialog", { name: "New student" });
  const name = sheet.locator('input[type="text"]').first();
  await name.fill("Draft student");
  const browserDialogs = [];
  page.on("dialog", d => { browserDialogs.push(d.message()); d.dismiss(); });
  const ask = page.locator(".chrx-ask");
  await page.keyboard.press("Escape");
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(/unsaved changes/i);
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(ask).toHaveCount(0);
  await expect(name).toHaveValue("Draft student");
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(/unsaved changes/i);
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(ask).toHaveCount(0);
  await expect(name).toHaveValue("Draft student");
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(browserDialogs).toEqual([]);
  expect(await page.evaluate(() => window.APP.school.students.at(-1).firstName)).toBe("Draft student");
});
