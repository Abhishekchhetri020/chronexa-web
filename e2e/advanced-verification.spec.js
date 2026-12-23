import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("violated advanced relation appears on the Check page on the demo", async ({ page }) => {
  test.setTimeout(90_000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message || String(e)));

  await loadDemoSchool(page);

  // Seed an a_0 (Max days per week) relation the demo already violates:
  // param1 = 0 days, scoped to a class+subject that has placed cards.
  const seeded = await page.evaluate(() => {
    const school = window.APP.school;
    const lessonById = Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
    const placed = (school.cards || []).find(c => lessonById[c.lessonId]
      && (lessonById[c.lessonId].classIds || []).length === 1);
    if (!placed) return null;
    const lesson = lessonById[placed.lessonId];
    const classId = lesson.classIds[0];
    const classRow = (school.classes || []).find(c => c.id === classId);
    school.relations = [{
      typ: "a_0",
      subjectids: [lesson.subjectId],
      classids: [classId],
      param1: 0,
    }];
    return { className: classRow?.name || classId };
  });
  expect(seeded).toBeTruthy();

  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:verification-pro")));
  const check = page.locator('#chrx-page[data-page="check"]');
  const row = check.locator(".pg-issue").filter({ hasText: /Max days per week/ }).first();
  await row.click();
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect(check.locator(".pg-parties, h2").first()).toBeVisible();
  await expect(check).toContainText(seeded.className);
  expect(pageErrors).toEqual([]);
});
