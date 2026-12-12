import { test, expect } from "@playwright/test";
import { readFileSync, statSync } from "node:fs";
import { loadDemoSchool } from "./helpers.js";

test("version history diff summarises changes after an edit", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(async () => {
    const VH = window.VersionHistory;
    await VH.record(window.APP.school, { force: true });
    // Make two edits: add a class and move one card to a free slot.
    window.APP.mutate("Add class 9Z", (s) => {
      s.classes.push({ id: "c99", name: "9Z", bellId: (s.bells && s.bells[0] && s.bells[0].id) || (s.bell && s.bell.id) || "" });
    });
    const S = window.APP.school;
    const lessonById = new Map((S.lessons || []).map(l => [l.id, l]));
    const occupied = new Set((S.cards || []).map(c => `${c.day}|${c.period}|${(lessonById.get(c.lessonId)?.classIds || [])[0]}`));
    const card = (S.cards || []).find(c => {
      const l = lessonById.get(c.lessonId);
      return l && !c.locked && (l.classIds || []).length === 1
        && !occupied.has(`${c.day + 1}|${c.period}|${l.classIds[0]}`);
    });
    if (card) {
      window.APP.mutate("Move card", () => { card.day += 1; });
    }
    window._movedLesson = card ? card.lessonId : null;
    await VH.record(window.APP.school, { force: true });
    window.dispatchEvent(new CustomEvent("app:open-version-history"));
  });
  const panel = page.locator(".chrx-vh-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  // Compare the OLDEST version (last row) against current.
  const compareBtns = panel.locator('[data-vh-act="diff"]');
  const count = await compareBtns.count();
  expect(count).toBeGreaterThanOrEqual(2);
  await compareBtns.last().click();
  await expect(panel.locator("[data-vh-diff-summary]")).toContainText("classes", { timeout: 15_000 });
  const summary = await panel.locator("[data-vh-diff-summary]").textContent();
  expect(summary).toContain("+1 classes");
  // Entity detail expandable exists and grid diff renders.
  await expect(panel.locator(".chrx-vh-entity summary").first()).toBeVisible();
  await expect(panel.locator("[data-vh-grids] table")).toHaveCount(2);
});

test("available teachers export downloads an xlsx with bytes", async ({ page }) => {
  await loadDemoSchool(page);
  const downloadPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.evaluate(async () => {
    if (typeof window.XLSX === "undefined" && window.APP && typeof window.APP.ensureXlsx === "function") {
      await window.APP.ensureXlsx();
    }
    window.dispatchEvent(new CustomEvent("app:export-excel", { detail: { kind: "available" } }));
  });
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/available_teachers.*\.xlsx$/);
  const path = await download.path();
  expect(path).toBeTruthy();
  expect(statSync(path).size).toBeGreaterThan(0);
});

test("history badges compare consecutive backups independently of live edits", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(async () => {
    const VH = window.VersionHistory;
    const school = structuredClone(window.APP.school);
    const ts = Date.now();
    await VH.record(school, { force: true, label: "Baseline", ts });
    school.classes.push({ id: "badge-class", name: "9Z" });
    school.lessons.push({ id: "badge-lesson", classIds: ["badge-class"] });
    await VH.record(school, { force: true, label: "Add rows", ts: ts + 1 });
    school.classes.at(-1).name = "9Y";
    school.lessons.pop();
    await VH.record(school, { force: true, label: "Revise rows", ts: ts + 2 });
    window.dispatchEvent(new CustomEvent("app:open-version-history"));
  });
  const badges = label => page.locator(`[data-vh-label="${label}"] .chrx-vh-badges span`);
  await expect(badges("Add rows")).toHaveText(["+1 classes", "+1 lessons"]);
  await expect(badges("Revise rows")).toHaveText(["~1 changed", "-1 removed"]);
});

test("Substitutions print memo exports weekly availability before generating cover", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:substitutions")));
  await page.locator('.chrx-sub-tab[data-tab="print"]').click();
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Available teachers per period (.xlsx)" }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/available_teachers.*\.xlsx$/);
  const bytes = readFileSync(await download.path());
  const result = await page.evaluate(base64 => {
    const { XLSX, APP } = window;
    const book = XLSX.read(base64, { type: "base64" });
    const [header, ...rows] = XLSX.utils.sheet_to_json(book.Sheets.Available, { header: 1 });
    const school = APP.school;
    const periods = school.bell.periods.filter(p => p.isTeaching !== false);
    return { header, first: rows[0].slice(0, 2), count: rows.length,
      expected: (school.daysPerWeek || school.days?.length || 6) * periods.length };
  }, bytes.toString("base64"));
  expect(result.header.slice(0, 4)).toEqual(["Day", "Period", "Free teachers", "Count"]);
  expect(result.first).toEqual(["Mon", "P1"]);
  expect(result.count).toBe(result.expected);
});
