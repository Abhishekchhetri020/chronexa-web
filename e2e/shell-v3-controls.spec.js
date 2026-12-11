import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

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

test("sidebar Statistics and Advisor open the existing panels", async ({ page }) => {
  await loadDemoSchool(page);
  const sidebar = page.getByRole("complementary", { name: "Navigation sidebar" });
  if (!(await sidebar.isVisible())) {
    await page.getByRole("button", { name: "Toggle sidebar" }).click();
  }

  await sidebar.getByRole("link", { name: "Statistics", exact: true }).click();
  const statistics = page.locator(".chrx-stats-panel");
  await expect(statistics.getByRole("heading", { name: "Statistics" })).toBeVisible();
  await statistics.getByRole("button", { name: "Close", exact: true }).click();
  await expect(statistics).toBeHidden();

  await sidebar.getByRole("link", { name: "Advisor", exact: true }).click();
  const advisor = page.locator(".chrx-adv-panel");
  await expect(advisor.getByRole("heading", { name: "Advisor" })).toBeVisible();
});
