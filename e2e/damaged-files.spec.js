import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const sample = readFileSync(new URL("../docs/demo_sample-school.xml", import.meta.url), "utf8");
const choose = (page, text, name = "t.xml") =>
  page.locator("#xml-file").setInputFiles({ name, mimeType: "text/xml", buffer: Buffer.from(text) });

test("a damaged file opens with a list of what could not be used", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await choose(page, sample.replace(/(<card [^>]*lessonid=")[^"]+/, "$1NOPE"));
  const note = page.locator(".chrx-ent-sheet").filter({ hasText: "Check this file" });
  await expect(note).toContainText("1 card was left out: its lesson is not in the file.");
  await page.keyboard.press("Escape");
  await expect(note).toHaveCount(0);
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
});

test("an unreadable file is explained and the open timetable stays", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => { window.before = APP.school; });
  await choose(page, sample.slice(0, sample.length / 2));
  await expect(page.locator("body")).toContainText(/This file is incomplete.*Export it again/);
  expect(await page.evaluate(() => APP.school === window.before)).toBe(true);
});
