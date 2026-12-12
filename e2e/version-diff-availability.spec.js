import { test, expect } from "@playwright/test";
import { statSync } from "node:fs";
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
