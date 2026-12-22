import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// P1-7: single-screen two-column Card relationship sheet (aSc parity).
// P1-8: Verification as a non-blocking bottom dock.

async function openRelations(page) {
  // Relations sits in the collapsed Advanced sidebar group; open via the
  // entity API directly (same pattern as parallel-subgroups.spec.js).
  await page.evaluate(() => window.EntityRelations.open());
  await expect(page.locator('[data-entity="relations"]')).toBeVisible({ timeout: 10_000 });
}

test("new relation is a single-screen two-column sheet with searchable conditions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await openRelations(page);
  await page.locator('[data-entity="relations"]').getByRole("button", { name: /^New\b/ }).click();

  const form = page.getByRole("dialog", { name: "New relation" });
  await expect(form).toBeVisible({ timeout: 10_000 });
  // No wizard steps: scope + condition + importance all on one screen.
  await expect(form.getByRole("button", { name: "Next", exact: true })).toHaveCount(0);
  const subjects = form.locator('.chrx-ent-field:has(> .chrx-ent-field__lbl:text-is("Subjects"))');
  const condition = form.getByLabel("Condition", { exact: true });
  await expect(subjects).toBeVisible();
  await expect(condition).toBeVisible();
  await expect(form.getByLabel("Importance")).toBeVisible();
  await expect(form.getByLabel("Disabled")).toBeVisible();

  // Two columns side by side: Subjects left, Condition right, same row band.
  const sBox = await subjects.boundingBox();
  const cBox = await condition.boundingBox();
  // The rule is step 1, what it applies to is step 2.
  expect(sBox.x).toBeGreaterThan(cBox.x + 100);
  expect(Math.abs(cBox.y - sBox.y)).toBeLessThan(120);

  // Searchable condition picker narrows the list.
  await form.getByLabel("Search conditions").fill("parallel");
  const values = await condition.locator("option").evaluateAll((os) => os.map((o) => o.value));
  expect(values).toContain("n_18");
  expect(values.length).toBeLessThan(10);
  await condition.selectOption("n_18");
  await expect(form.getByRole("combobox", { name: "Class", exact: true })).toBeVisible();
});



test("relations list shows Parameters and Active columns; deactivate/make-active toggle", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const s = window.APP.school;
    const lesson = (s.lessons || []).find(l => (l.classIds || []).length && l.subjectId);
    s.relations = [
      { typ: "a_4", subjectids: [lesson.subjectId], classids: [lesson.classIds[0]],
        importance: "high", param1: 2, applyto: "classes" },
      { typ: "n_1", subjectids: [lesson.subjectId], classids: [lesson.classIds[0]],
        importance: "normal", disabled: true },
      { typ: "n_16", subjectids: [lesson.subjectId], classids: [lesson.classIds[0]],
        importance: "normal", positions: "first" },
    ];
  });
  await page.evaluate(() => window.EntityRelations.open());
  const list = page.locator('[data-entity="relations"]');
  await expect(list).toBeVisible({ timeout: 10_000 });
  await expect(list.getByRole("columnheader", { name: "Active" })).toBeVisible();
  await expect(list.getByRole("columnheader", { name: "Parameters" })).toBeVisible();

  // Parameters summary: param label+value, apply-to scope, position.
  await expect(list.locator(".chrx-ent-tr", { hasText: "Max gaps per day" }).first())
    .toContainText("Max gaps: 2");
  await expect(list.locator(".chrx-ent-tr", { hasText: "Max gaps per day" }).first())
    .toContainText("selected classes");
  await expect(list.locator(".chrx-ent-tr", { hasText: "Subject must be first" }).first())
    .toContainText("first");

  // Raw type code demoted to a badge with the code in its tooltip.
  const badge = list.locator(".chrx-rel-typ-badge").first();
  await expect(badge).toBeVisible();
  expect(await badge.getAttribute("title")).toMatch(/^Type [na]_\d+$/);

  // Paused row shows the Paused status; others show Active.
  const pausedRow = list.locator(".chrx-ent-tr", { hasText: "cannot be the same day" }).first();
  await expect(pausedRow.locator(".chrx-rel-status")).toContainText("Paused");
  await expect(pausedRow.locator(".chrx-rel-status")).toHaveClass(/is-off/);

  // Deactivate an active row, then make it active again.
  const activeRow = list.locator(".chrx-ent-tr", { hasText: "Max gaps per day" }).first();
  await activeRow.locator('input[type="checkbox"]').check();
  await page.locator('[data-act="deactivate"]').first().click();
  await expect(activeRow.locator(".chrx-rel-status")).toContainText("Paused");
  await page.locator('[data-act="make-active"]').first().click();
  await expect(activeRow.locator(".chrx-rel-status")).toContainText("Active");
});


