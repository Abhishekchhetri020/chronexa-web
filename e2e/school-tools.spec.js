import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function menu(page, key, label) {
  // View and Options live in the classic menu bar (the editor's Menus switch).
  if (await page.locator("#editor-toggle-menus").getAttribute("aria-pressed") !== "true") await page.locator("#editor-toggle-menus").click();
  await page.locator(`#chrx-ribbon .chrx-menubar__item[data-menu="${key}"]`).click();
  if (key === "options") await page.locator(".chrx-menu-item__label").filter({ hasText: /^Tools$/ }).click();
  await page.locator(".chrx-menu-item__label").filter({ hasText: label }).first().click();
}

test.beforeEach(async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const s = window.APP.school;
    const id = document.querySelector("#editor-root .chrx-vkarta").dataset.lessonId;
    const base = s._idx.lessonById[id];
    const lesson = { ...base, periodsPerWeek: 3, lessonLength: 1, isLabDouble: false,
      teacherIds: [s.teachers[0].id], classroomIdsExpanded: ["busy", "free", "current"] };
    const other = { ...lesson, id: "second", teacherIds: [s.teachers[1].id], periodsPerWeek: 1 };
    s.lessons = [lesson, other, { ...lesson, id: "pending" }];
    s.classrooms = ["busy","free","current","excluded"].map(id => ({ id, name: id }));
    s.cards = [
      { lessonId: id, day: 0, period: 1, classroomId: "current" },
      { lessonId: id, day: 1, period: 2, classroomId: "current" },
      { lessonId: other.id, day: 0, period: 1, classroomId: "busy" },
    ];
    s._idx.subjectById[base.subjectId].pictureUrl = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='8' height='8'%3E%3Ccircle cx='4' cy='4' r='4'/%3E%3C/svg%3E";
    window.CreateNew.refreshIndex();
    window.Editor.render(document.getElementById("editor-root"));
    window.APP.history.clear();
  });
});

for (const [label, expected] of [
  ["Swap two days", [[1,1],[0,2],[1,1]]],
  ["Swap two periods", [[0,2],[1,1],[0,2]]],
  ["Lock all", [true,true,true]],
  ["Unlock all", [false,false,false]],
  ["Delete all unplaced cards", [2,1]],
]) {
  test(label + " confirms and undoes as one school-wide change", async ({ page }) => {
    if (label === "Unlock all") await page.evaluate(() => window.APP.school.cards.forEach(c => c.locked = true));
    const snapshot = () => page.evaluate(() => [window.APP.school.cards, window.APP.school.lessons]);
    const before = await snapshot();
    await menu(page, "options", label);
    await page.locator(".chrx-school-dialog").getByText("Cancel").click();
    expect(await snapshot()).toEqual(before);
    await menu(page, "options", label);
    await page.locator(".chrx-school-dialog").getByText("Apply").click();
    const [cards, lessons] = await snapshot();
    expect(label.startsWith("Swap") ? cards.map(c => [c.day,c.period]) :
      label.startsWith("Delete") ? lessons.map(l => l.periodsPerWeek) : cards.map(c => !!c.locked)).toEqual(expected);
    await page.locator("#editor-undo").click();
    expect(await snapshot()).toEqual(before);
    await expect(page.locator("#editor-undo")).toBeDisabled();
  });
}

const first = '#editor-root .chrx-vkarta[data-classroom-id="current"][data-day="0"]';
test("Classroom lists allowed rooms free first and switches just this card", async ({ page }) => {
  await page.locator(first).first().click({ button: "right" });
  await page.locator("#chrx-card-ctx").getByText("Classroom ›").hover();
  const rooms = page.getByRole("menu", { name: "Classroom" }).getByRole("menuitem");
  await expect(rooms).toHaveText(["✓ current", "free", "busy · Busy"]);
  await rooms.nth(1).click();
  expect(await page.evaluate(() => window.APP.school.cards.map(c => c.classroomId))).toEqual(["free","current","busy"]);
});

test("Related timetables follow selection", async ({ page }) => {
  await menu(page, "view", "Related timetables");
  const panel = page.locator("#related-timetables");
  await page.locator(first).first().click({ modifiers: ["Control"] });
  await expect(panel.locator("caption").first()).toContainText("Teacher");
  await expect(panel.locator("caption").last()).toHaveText("Room · current");
  await expect(panel.locator("caption").filter({ hasText: "Class ·" }).first()).toBeVisible();
  await page.locator('#editor-root .chrx-vkarta[data-lesson-id="second"]').first().click({ modifiers: ["Control"] });
  await expect(panel.locator("caption").last()).toHaveText("Room · busy");
  await panel.getByRole("button").click();
  await expect(panel).toBeHidden();
});

test("Quick add works on a populated timetable", async ({ page }) => {
  await menu(page, "view", /^Quick add…$/);
  const dialog = page.locator(".chrx-school-dialog");
  await dialog.locator('[name="name"]').fill("Robotics");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  expect(await page.evaluate(() => window.APP.school.subjects.at(-1).name)).toBe("Robotics");
});

test("Subject pictures appear on zoom", async ({ page }) => {
  const picture = page.locator(first + " img").first();
  await expect(picture).toBeHidden();
  await menu(page, "view", "150%");
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate(img => img.naturalWidth)).toBe(8);
});

test("A swap cannot split a double or leave a partial edit", async ({ page }) => {
  await page.evaluate(() => { window.APP.school.cards[0].span = 2; });
  await menu(page, "options", "Swap two periods");
  const dialog = page.locator(".chrx-school-dialog");
  await dialog.getByLabel("Second period").selectOption("4");
  await dialog.getByText("Apply").click();
  await expect(dialog.getByRole("alert")).toContainText("split a multi-period card");
  expect(await page.evaluate(() => window.APP.school.cards.map(c => c.period))).toEqual([1,2,1]);
  await expect(page.locator("#editor-undo")).toBeDisabled();
});
