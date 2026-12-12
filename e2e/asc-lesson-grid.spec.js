import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function openInlineGrid(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.getByRole("button", { name: "Lesson grid", exact: true }).click();
  await expect(page.locator(".chrx-matrix-root.is-inline")).toBeVisible();
}

test("one click picks a cell's teacher, showing each teacher's load and target", async ({ page }) => {
  await openInlineGrid(page);
  await page.locator(".chrx-matrix-cell input").first().click();
  const quick = page.locator(".chrx-matrix-quick-teacher").first();
  await expect(quick).toBeVisible();
  const options = await quick.locator("option").allTextContents();
  expect(options.some((o) => /— \d+\/\d+$/.test(o))).toBe(true);
  const other = await quick.evaluate((sel) => [...sel.options].find((o) => o.value && !o.selected).value);
  await quick.selectOption(other);
  await expect(page.locator(".chrx-matrix-quick-teacher").first()).toHaveValue(other);
});

test("the Contracts panel lists loads against targets and assigns a teacher to the selected cell", async ({ page }) => {
  await openInlineGrid(page);
  await page.getByRole("button", { name: "Contracts", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Teacher contracts" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Assign / }).first()).toBeDisabled();
  await page.locator(".chrx-matrix-cell input").first().click();
  const rows = panel.getByRole("listitem");
  const target = rows.nth(3);
  const name = (await target.locator(".chrx-matrix-contract-name").textContent()).trim();
  const before = (await target.locator(".chrx-matrix-contract-load").textContent()).trim();
  await target.getByRole("button", { name: /^Assign / }).click();
  await expect(page.locator(".chrx-matrix-quick-teacher").first().locator("option:checked")).toContainText(name);
  await expect(panel.getByRole("listitem").filter({ hasText: name }).first().locator(".chrx-matrix-contract-load")).not.toHaveText(before);
});

test("a cell can be divided into groups, shows one bar per group, and the division can be cancelled", async ({ page }) => {
  await openInlineGrid(page);
  // A class that has a division with two or more groups.
  const target = await page.evaluate(() => {
    const S = window.APP.school;
    const byId = Object.fromEntries((S.groups || []).map((g) => [g.id, g]));
    const whole = (l, cid) => l.classIds.length === 1 && l.classIds[0] === cid && l.periodsPerWeek > 0 &&
      (l.groupIds || []).every((id) => !byId[id] || byId[id].entireClass || byId[id].entireclass);
    const cls = S.classes.find((c) => {
      const tags = {};
      for (const g of S.groups || []) if ((g.classId || g.classid) === c.id && !(g.entireClass || g.entireclass)) tags[g.divisionTag ?? 0] = (tags[g.divisionTag ?? 0] || 0) + 1;
      if (!Object.values(tags).some((n) => n >= 2)) return false;
      return S.lessons.some((l) => whole(l, c.id));
    });
    const lesson = S.lessons.find((l) => whole(l, cls.id));
    return { classId: cls.id, subjectId: lesson.subjectId };
  });
  const cell = page.locator(`.chrx-matrix-cell[data-class="${target.classId}"][data-subject="${target.subjectId}"]`);
  await cell.locator("input").click();
  await page.getByRole("button", { name: "Divide", exact: true }).click();
  await expect(cell).toHaveClass(/is-split/);
  expect(await cell.locator(".chrx-matrix-split-bar").count()).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Cancel division", exact: true }).click();
  await expect(cell).not.toHaveClass(/is-split/);
});
