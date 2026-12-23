import { test, expect } from "@playwright/test";
import { loadDemoSchool, runTool } from "./helpers.js";

test("toolbar Undo and Redo replay one edit and track keyboard history", async ({ page }) => {
  await loadDemoSchool(page);

  const toolbar = page.locator(".chrx-topbar #editor-quick-tools");
  const undo = toolbar.getByRole("button", { name: "Undo", exact: true });
  const redo = toolbar.getByRole("button", { name: "Redo", exact: true });
  await expect(undo).toBeVisible();
  await expect(redo).toBeVisible();
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();

  const cards = () => page.evaluate(() => window.APP.school.cards.map((card) => ({
    lessonId: card.lessonId, day: card.day, period: card.period,
  })));
  const before = await cards();
  const targets = await page.locator("#editor-root .chrx-vkarta:not(.locked)").evaluateAll((elements) =>
    elements.filter(({ dataset }) => {
      const lesson = window.APP.school._idx.lessonById[dataset.lessonId];
      return lesson && lesson.fixedDay == null && lesson.fixedPeriod == null;
    }).slice(0, 2).map(({ dataset }) => ({
      lessonId: dataset.lessonId, day: dataset.day, period: dataset.period,
    }))
  );
  expect(targets).toHaveLength(2);

  const snapshots = [];
  for (const { lessonId, day, period } of targets) {
    const card = page.locator(`#editor-root .chrx-vkarta[data-lesson-id="${lessonId}"][data-day="${day}"][data-period="${period}"]`).first();
    await card.click();
    await expect.poll(() => page.evaluate(() => window.APP.editor.cardInHand?.mode)).toBe("click");
    await page.keyboard.press("Delete");
    snapshots.push(await cards());
    expect(snapshots.at(-1)).toHaveLength(before.length - snapshots.length);
  }

  await expect(undo).toBeEnabled();
  await expect(undo).toHaveAttribute("title", "Undo: Unplace card");
  await expect(redo).toBeDisabled();
  await undo.click();
  await expect.poll(cards).toEqual(snapshots[0]);
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();
  await expect(redo).toHaveAttribute("title", "Redo: Unplace card");
  await redo.click();
  await expect.poll(cards).toEqual(snapshots[1]);
  await expect(redo).toBeDisabled();

  await page.keyboard.press("Control+z");
  await expect.poll(cards).toEqual(snapshots[0]);
  await undo.click();
  await expect.poll(cards).toEqual(before);
  await expect(undo).toBeDisabled();
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(cards).toEqual(snapshots[0]);
  await expect(undo).toBeEnabled();
  await expect(redo).toBeEnabled();

  await page.evaluate(() => window.CreateNew.createDemoSeed());
  await expect(undo).toBeDisabled();
  await expect(redo).toBeDisabled();
});

test("Reports is on the bar, and Advice is on All tools", async ({ page }) => {
  await loadDemoSchool(page);
  await page.locator('[data-job="reports"]').click();
  await expect(page.getByRole("heading", { name: "Is the work shared fairly?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await runTool(page, "Advice");
  await expect(page.locator(".chrx-adv-panel").getByRole("heading", { name: "Advice" })).toBeVisible();
});
