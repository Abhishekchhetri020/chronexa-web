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

test("Check never offers to move a locked lesson, and shows a clash on another day and class on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  const conflict = await seedConflict(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:verify")));
  const check = page.locator('#chrx-page[data-page="check"]');
  const row = check.locator(".pg-issue").filter({ hasText: `Wednesday, period ${conflict.period}` });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(check).toContainText(conflict.teacher);
  const day = await page.evaluate(id => window.APP.school.cards.find(c => c.lessonId === id).period, conflict.id);
  await check.locator('[data-go="fix"]').click();
  // The locked lesson stayed; the other one moved.
  expect(await page.evaluate(id => { const c = window.APP.school.cards.find(x => x.lessonId === id); return [c.day, c.period]; }, conflict.id)).toEqual([conflict.day, day]);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:undo")));
  await check.locator(".pg-issue").filter({ hasText: `Wednesday, period ${conflict.period}` }).click();
  await check.getByRole("button", { name: "Show in timetable" }).click();
  await expect(page.locator("#chrx-page")).toHaveCount(0);
  const card = page.locator(`#editor-root [data-card-id="placed_${conflict.id}_${conflict.day}_${conflict.period}"]`);
  await expect(card).toBeVisible();
  await expect(page.locator("[data-focus-entity]")).toHaveValue(conflict.classId);
  await expect(page.getByRole("tab", { name: "Wed" })).toHaveAttribute("aria-selected", "true");
});

test("Check from a row or a card looks only there, and can look at everything", async ({ page }) => {
  await loadDemoSchool(page, { view: "overview" });
  const conflict = await seedConflict(page);
  await page.locator(`#editor-root [data-row="${conflict.classId}"] .chrx-rowlabel`).click({ button: "right" });
  await page.locator("#chrx-row-ctx").getByRole("button", { name: "Verification" }).click();
  const check = page.locator('#chrx-page[data-page="check"]');
  await expect(check.locator(".pg-issue.is-bad")).toHaveCount(1);
  await expect(check).toContainText("Only ");
  await check.getByRole("button", { name: "Show in timetable" }).click();
  const card = page.locator(`#editor-root [data-card-id="placed_${conflict.id}_${conflict.day}_${conflict.period}"]`);
  await card.click({ button: "right" });
  await page.locator("#chrx-card-ctx").getByRole("button", { name: "Verification" }).click();
  await expect(check.locator(".pg-issue.is-bad")).toHaveCount(1);
  await check.getByRole("button", { name: "Check everything" }).click();
  await expect(check).not.toContainText("Check everything");
  await expect(check.locator(".pg-issue.is-bad")).toHaveCount(1);
});
