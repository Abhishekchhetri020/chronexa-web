import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.setTimeout(60_000);
const school = (page) => page.evaluate(() => JSON.stringify(APP.school, (k, v) => (k === "_idx" || k === "_meta" ? undefined : v)));
const open = (page) => page.evaluate(() => {
  const s = APP.school, n = (l) => s.cards.filter((c) => c.lessonId === l.id).length;
  const l = s.lessons.find((l) => l.periodsPerWeek >= 4 && n(l) === l.periodsPerWeek && l.classIds.length === 1 && l.teacherIds.length === 1 && !(l.periodsPerCard > 1));
  EntityLessons.open({ selectId: l.id });
  return l.id;
});
const state = (page, id) => page.evaluate((id) => {
  const l = APP.school.lessons.find((x) => x.id === id);
  return [l.periodsPerWeek, l.periodsPerCard, APP.school.cards.filter((c) => c.lessonId === id).reduce((n, c) => n + (c.span || 1), 0)];
}, id);
const ok = (page) => page.getByRole("button", { name: "OK", exact: true }).filter({ visible: true }).last();
test.beforeEach(async ({ page }) => loadDemoSchool(page, { view: null }));

for (const [name, change, want] of [
  ["Count", (p) => p.locator('input[type=number][max="20"]').filter({ visible: true }).last().fill("2"), ([week, , used]) => week === 2 && used === 2],
  ["Length", (p) => p.locator("select").filter({ has: p.locator("option", { hasText: "Triple" }) }).filter({ visible: true }).last().selectOption("2"), ([week, card, used]) => card === 2 && used <= week % 2],
  ["Subject", (p) => p.locator("select").filter({ visible: true }).last().selectOption({ index: 5 }), ([week, , used]) => week === used],
]) test(`bulk ${name} keeps the cards in step, and undo is exact`, async ({ page }) => {
  const id = await open(page), before = await school(page);
  await page.locator('.chrx-ent-dialog [data-act="change"]').click();
  await page.getByText(name, { exact: true }).filter({ visible: true }).last().click();
  await change(page);
  await ok(page).click();
  await expect.poll(() => school(page)).not.toBe(before);
  const now = await state(page, id);
  expect(want(now), JSON.stringify(now)).toBe(true);
  await page.evaluate(() => APP.undo());
  await expect.poll(() => school(page)).toBe(before);
});

test("lowering an ordinary lesson's count in Edit lesson takes the extra cards off", async ({ page }) => {
  const id = await open(page);
  await page.locator('.chrx-ent-dialog [data-act="edit"]').click();
  const sheet = page.locator(".chrx-ent-sheet").last();
  await expect(sheet).toContainText("Lessons/week");
  const before = await school(page); // opening it fills in the standard day, week and term lists
  await sheet.locator(".chrx-ent-field", { hasText: "Lessons/week" }).locator("input").first().fill("2");
  await expect(sheet).toContainText("placements will be removed");
  await sheet.getByRole("button", { name: /^(Save|OK)$/ }).first().click();
  await expect.poll(() => state(page, id)).toEqual([2, 1, 2]);
  await page.evaluate(() => APP.undo());
  await expect.poll(() => school(page)).toBe(before);
});

test("a lesson copied to another class uses that class's own groups", async ({ page }) => {
  const id = await open(page);
  const target = await page.evaluate((id) => {
    const own = APP.school.lessons.find((l) => l.id === id).classIds;
    const c = APP.school.classes.find((x) => !own.includes(x.id));
    return { id: c.id, name: c.name, lessons: APP.school.lessons.length };
  }, id);
  await page.locator('.chrx-ent-dialog [data-act="copy"]').click();
  await page.getByText("To another class").click();
  await page.locator(".chrx-ent-sheet").last().getByText(target.name, { exact: true }).first().click();
  await ok(page).click();
  await expect.poll(() => page.evaluate(() => APP.school.lessons.length)).toBe(target.lessons + 1);
  const groups = await page.evaluate(() => APP.school.lessons.at(-1).groupIds.map((g) => APP.school.groups.find((x) => x.id === g).classId));
  expect(groups).toEqual([target.id]);
});
