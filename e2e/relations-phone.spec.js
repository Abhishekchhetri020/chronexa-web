import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("relations list is readable at 390px and Test still opens", async ({ page }) => {
  test.setTimeout(90_000);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(e.message || String(e)));

  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);

  // Seed one relation so the list has a row with known Type/Classes text.
  const seeded = await page.evaluate(() => {
    const school = window.APP.school;
    const lesson = (school.lessons || []).find(l => (l.classIds || []).length && l.subjectId);
    const classId = lesson.classIds[0];
    const classRow = (school.classes || []).find(c => c.id === classId);
    school.relations = [{
      typ: "n_1",
      subjectids: [lesson.subjectId],
      classids: [classId],
      importance: "Normal",
    }];
    return { className: classRow?.name || classId };
  });
  expect(seeded).toBeTruthy();

  await page.evaluate(() => window.EntityRelations.open());
  const row = page.locator(".chrx-ent-tr").first();
  await expect(row).toBeVisible();

  // Columns: 1 checkbox, 2 Typ, 3 Active, 4 Description, 5 Subjects, 6 Classes.
  const typCell = row.locator("td").nth(1);
  const classesCell = row.locator("td").nth(5);
  await expect(typCell).toBeVisible();
  await expect(typCell).toContainText("Same / different day");
  await expect(classesCell).toBeVisible();
  await expect(classesCell).toContainText(seeded.className);

  for (const [name, cell] of [["Typ", typCell], ["Classes", classesCell]]) {
    const box = await cell.boundingBox();
    expect(box, name).toBeTruthy();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390 + 1);
  }

  // Selection checkbox still works and enables the sidebar Test action.
  const checkbox = row.locator('input[type="checkbox"]');
  await checkbox.check();
  const testButton = page.locator('[data-entity="relations"] [data-act="test"]').first();
  await expect(testButton).toBeEnabled();
  await testButton.click();
  const testSheet = page.getByRole("dialog", { name: "Test selected relationships" });
  await expect(testSheet).toBeVisible();
  await testSheet.getByRole("button", { name: /^(Done|Cancel test)$/ }).click();
  await expect(testSheet).toBeHidden();

  // Right-click Test on the row still opens the same dialog.
  await row.click({ button: "right" });
  const contextTest = page.locator(".chrx-ent-context button", { hasText: "Test" });
  await expect(contextTest).toBeVisible();
  await contextTest.click();
  await expect(testSheet).toBeVisible();
  await testSheet.getByRole("button", { name: /^(Done|Cancel test)$/ }).click();

  expect(pageErrors).toEqual([]);
});
