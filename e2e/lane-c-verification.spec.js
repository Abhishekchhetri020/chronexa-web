import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function seedConflict(page) {
  return page.evaluate(() => {
    const app = window.APP;
    const school = app.school;
    const simple = school.lessons.filter(lesson =>
      lesson.teacherIds.length === 1 && lesson.classIds.length === 1 &&
      (lesson.periodsPerCard || lesson.lessonLength || 1) === 1 &&
      !lesson.isLabDouble && lesson.fixedDay == null && lesson.fixedPeriod == null
    );
    const a = simple.find(lesson => simple.some(candidate =>
      candidate.teacherIds[0] === lesson.teacherIds[0] && candidate.classIds[0] !== lesson.classIds[0]
    ));
    const b = simple.find(lesson =>
      lesson.teacherIds[0] === a.teacherIds[0] && lesson.classIds[0] !== a.classIds[0]
    );
    const day = 2;
    const period = school.bell.periods.find(p => p.isTeaching !== false).index;
    app.mutate("Seed a teacher clash", data => {
      data.cards = [
        { lessonId: a.id, day, period, locked: true },
        { lessonId: b.id, day, period },
      ];
    });
    window.Editor.render(document.getElementById("editor-root"));
    return {
      id: a.id,
      otherId: b.id,
      classId: a.classIds[0],
      teacher: school._idx.teacherById[a.teacherIds[0]].name,
      day,
      period,
    };
  });
}

test("Verification jumps to a seeded conflict on a different day and board on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  const conflict = await seedConflict(page);
  await page.locator("#editor-unplaced-count").click();
  const panel = page.getByRole("dialog", { name: "Verification and suggested fixes" });
  const clashRows = panel.locator(".chrx-vpro-row--hard").filter({ hasText: `${conflict.teacher} already teaches` });
  await expect(clashRows).toHaveCount(2);
  const locked = clashRows.filter({ hasText: "Unlock this card first" });
  await expect(locked).toContainText(`Wed, period ${conflict.period}`);
  await expect(locked.getByRole("button", { name: "Unlock this card first" })).toBeDisabled();
  await locked.getByRole("button", { name: "Show card" }).click();
  await expect(panel).toBeHidden();
  const card = page.locator(`#editor-root [data-card-id="placed_${conflict.id}_${conflict.day}_${conflict.period}"]`);
  await expect(card).toBeVisible();
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute("data-verification-conflict", "true");
  await expect(page.locator("[data-focus-entity]")).toHaveValue(conflict.classId);
  await expect(page.getByRole("tab", { name: "Wed" })).toHaveAttribute("aria-selected", "true");
});

test("row and card Verification scan current placements within their scope", async ({ page }) => {
  await loadDemoSchool(page, { view: "overview" });
  const conflict = await seedConflict(page);
  const label = page.locator(`#editor-root [data-row="${conflict.classId}"] > .chrx-rowlabel`);
  await label.click({ button: "right" });
  await page.locator("#chrx-row-ctx").getByRole("button", { name: "Verification" }).click();
  const panel = page.getByRole("dialog", { name: /Verification and suggested fixes/ });
  const clashRows = panel.locator(".chrx-vpro-row--hard").filter({ hasText: `${conflict.teacher} already teaches` });
  await expect(clashRows).toHaveCount(1);
  await clashRows.getByRole("button", { name: "Show card" }).click();
  const card = page.locator(`#editor-root [data-card-id="placed_${conflict.id}_${conflict.day}_${conflict.period}"]`);
  await expect(card).toBeFocused();
  await card.click({ button: "right" });
  await page.locator("#chrx-card-ctx").getByRole("button", { name: "Verification" }).click();
  await expect(clashRows).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Show card" }).first()).toBeVisible();
});
