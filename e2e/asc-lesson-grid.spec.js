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

test("edits in the grid can be undone and redone, by button and by Ctrl+Z / Ctrl+Y", async ({ page }) => {
  await openInlineGrid(page);
  const input = page.locator(".chrx-matrix-cell input:not([readonly])").first();
  const before = await input.inputValue();
  const next = before === "7" ? "6" : "7";
  await input.fill(next);
  await expect(input).toHaveValue(next);
  const undo = page.getByRole("button", { name: "Undo grid edit", exact: true });
  const redo = page.getByRole("button", { name: "Redo grid edit", exact: true });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(input).toHaveValue(before);
  await expect(redo).toBeEnabled();
  await redo.click();
  await expect(input).toHaveValue(next);
  await input.focus();
  await page.keyboard.press("Control+z");
  await expect(input).toHaveValue(before);
  await page.keyboard.press("Control+y");
  await expect(input).toHaveValue(next);
});

test("cells and the summary show how many cards are not yet placed", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const cell = await page.evaluate(() => {
    const S = window.APP.school;
    const card = S.cards.find((c) => c.day != null && c.period != null &&
      S.lessons.some((l) => l.id === c.lessonId && l.classIds.length === 1));
    const lesson = S.lessons.find((l) => l.id === card.lessonId);
    card.day = null; card.period = null;
    return { classId: lesson.classIds[0], subjectId: lesson.subjectId };
  });
  await page.getByRole("button", { name: "Lesson grid", exact: true }).click();
  const target = page.locator(`.chrx-matrix-cell[data-class="${cell.classId}"][data-subject="${cell.subjectId}"]`);
  await expect(target).toHaveClass(/is-unplaced/);
  await expect(target.locator(".chrx-matrix-unplaced")).toHaveText(/^[1-9]\d*$/);
  await expect(page.locator(".chrx-matrix-unplaced-total")).toHaveText(/^\d+ lessons? not placed$/);
});

test("right-click menus on cells, classes and subjects, and double-click opens the class's lessons", async ({ page }) => {
  await openInlineGrid(page);
  const cell = page.locator(".chrx-matrix-cell").first();
  await cell.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Lessons…" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Home classroom" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".chrx-matrix-root.is-inline")).toBeVisible();

  await page.locator(".chrx-matrix-subhead").first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Time off…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Set count for every class…" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.locator(".chrx-matrix-classhead").first().click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Divisions…" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Edit class…" }).click();
  await expect(page.locator('[data-entity="classes"]')).toBeVisible();
  // The grid stays open underneath a dialog opened from its menu.
  await expect(page.locator(".chrx-matrix-root.is-inline")).toHaveCount(1);
  // Escape closes the edit sheet, then the Classes dialog, never the grid.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-entity="classes"]')).toHaveCount(0);
  await expect(page.locator(".chrx-matrix-root.is-inline")).toBeVisible();

  const classId = await cell.getAttribute("data-class");
  await cell.dblclick();
  // The class's lessons open over the grid, which keeps its place behind them.
  await expect(page.locator('[data-entity="lessons"]')).toBeVisible();
  await expect(page.locator(".chrx-matrix-root.is-inline")).toHaveCount(1);
  expect(classId).toBeTruthy();
});

test("the lesson grid zooms, finds a class or subject, and can show subject names across", async ({ page }) => {
  await openInlineGrid(page);
  const input = page.locator(".chrx-matrix-cell input").first();
  const w100 = (await input.boundingBox()).width;
  await page.getByLabel("Zoom", { exact: true }).selectOption("2");
  await expect.poll(async () => (await input.boundingBox()).width).toBeGreaterThan(w100 * 1.6);
  await page.getByLabel("Zoom", { exact: true }).selectOption("1");

  const first = await page.evaluate(() => {
    const S = window.APP.school;
    return { cls: S.classes[0].name || S.classes[0].short, subj: S.subjects[0].name || S.subjects[0].short };
  });
  const search = page.getByRole("searchbox", { name: "Find class or subject" });
  await search.fill(first.cls);
  await expect(page.locator(".chrx-matrix-table tbody tr:not([hidden])")).not.toHaveCount(0);
  const shown = await page.locator(".chrx-matrix-table tbody tr:not([hidden]) .chrx-matrix-classhead").allTextContents();
  expect(shown.every((t) => t.toLowerCase().includes(first.cls.toLowerCase()))).toBe(true);
  await search.fill("");
  await expect(page.locator(".chrx-matrix-table tbody tr[hidden]")).toHaveCount(0);

  const head = page.locator(".chrx-matrix-subhead").first();
  await page.getByRole("button", { name: "Horizontal headers" }).click();
  await expect(head).toHaveCSS("writing-mode", "horizontal-tb");
});

test("the lesson grid is readable in dark mode and its tools stay reachable on a phone", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("chronexa.theme", "dark"); } catch {} });
  await openInlineGrid(page);
  const lum = (rgb) => { const [r, g, b] = rgb.match(/\d+/g).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const input = page.locator(".chrx-matrix-cell input").first();
  const ink = await input.evaluate((n) => getComputedStyle(n).color);
  const paper = await page.locator(".chrx-matrix-cell").first().evaluate((n) => getComputedStyle(n).backgroundColor);
  expect(Math.abs(lum(ink) - lum(paper))).toBeGreaterThan(120);
  expect(lum(paper)).toBeLessThan(80);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:lessons-matrix", { detail: { inline: false } })));
  const contracts = page.getByRole("button", { name: "Contracts", exact: true });
  await contracts.scrollIntoViewIfNeeded();
  await expect(contracts).toBeInViewport();
});

test("on a phone the lesson grid's load column does not cover subject cells and Close stays visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:lessons-matrix", { detail: { inline: false } })));
  await expect(page.locator(".chrx-matrix-root")).toBeVisible();
  await expect(page.locator(".chrx-matrix-close").first()).toBeInViewport();
  const overlap = await page.evaluate(() => {
    const total = document.querySelector("tbody .chrx-matrix-rowtotal").getBoundingClientRect();
    return [...document.querySelectorAll("tbody tr:first-child .chrx-matrix-cell")].some((td) => {
      const r = td.getBoundingClientRect();
      return r.right > total.left + 1 && r.left < total.right - 1;
    });
  });
  expect(overlap).toBe(false);
});
