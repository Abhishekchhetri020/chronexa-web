import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await loadDemoSchool(page, { view: null });
});
const dialog = (page) => page.locator('.chrx-ent-dialog[data-entity="lessons"]');
const rooms = (page, id) => page.evaluate((id) => {
  const l = APP.school.lessons.find((x) => x.id === id);
  return { preferred: l.preferredRoomId ?? null, required: l.requiredRoomIds ?? null, imported: l._lessonRoomIds ?? null };
}, id);
const importedRoom = (page) => page.evaluate(() => {
  const l = APP.school.lessons.find((x) => x.requiredRoomIds?.length && x.classIds.length === 1);
  const to = APP.school.classrooms.find((r) => !l.requiredRoomIds.includes(r.id));
  EntityLessons.open({ selectId: l.id });
  return { id: l.id, to: to.id, had: l.requiredRoomIds };
});

test("deleting a lesson takes its placed cards with it, and undo brings both back", async ({ page }) => {
  const before = await page.evaluate(() => {
    const l = APP.school.lessons.find((x) => APP.school.cards.filter((c) => c.lessonId === x.id).length > 2);
    EntityLessons.open({ selectId: l.id });
    return { id: l.id, cards: APP.school.cards.length, own: APP.school.cards.filter((c) => c.lessonId === l.id).length };
  });
  await dialog(page).locator('[data-act="delete"]').click();
  await expect(page.locator(".chrx-ask")).toBeVisible();
  await page.locator('.chrx-ask [data-ask="yes"]').click();
  const state = () => page.evaluate((id) => [APP.school.lessons.some((l) => l.id === id), APP.school.cards.filter((c) => c.lessonId === id).length, APP.school.cards.length], before.id);
  await expect.poll(state).toEqual([false, 0, before.cards - before.own]);
  await page.evaluate(() => APP.undo());
  await expect.poll(state).toEqual([true, before.own, before.cards]);
});

test("a new room chosen for several lessons replaces the imported one", async ({ page }) => {
  const l = await importedRoom(page);
  await dialog(page).locator('[data-act="change"]').click();
  await page.getByText("Available classrooms", { exact: true }).click();
  const sheet = page.locator("select").filter({ has: page.locator(`option[value="${l.to}"]`) }).filter({ visible: true }).last();
  await sheet.selectOption(l.to);
  await page.getByRole("button", { name: "OK", exact: true }).filter({ visible: true }).last().click();
  await expect.poll(() => rooms(page, l.id)).toEqual({ preferred: l.to, required: null, imported: null });
  await page.evaluate(() => APP.undo());
  await expect.poll(async () => (await rooms(page, l.id)).required).toEqual(l.had);
});

test("a new room chosen in Edit lesson replaces the imported one", async ({ page }) => {
  const l = await importedRoom(page);
  await dialog(page).locator('[data-act="edit"]').click();
  const sheet = page.locator(".chrx-ent-sheet").last();
  await sheet.locator("select").filter({ has: page.locator(`option[value="${l.to}"]`) }).first().selectOption(l.to);
  await sheet.getByRole("button", { name: /^(Save|OK)$/ }).first().click();
  await expect.poll(() => rooms(page, l.id)).toEqual({ preferred: l.to, required: null, imported: null });
});

test("saving a lesson without touching its room keeps the imported room", async ({ page }) => {
  const l = await importedRoom(page);
  const before = await rooms(page, l.id);
  await dialog(page).locator('[data-act="edit"]').click();
  const sheet = page.locator(".chrx-ent-sheet").last();
  await sheet.getByRole("button", { name: /^(Save|OK)$/ }).first().click();
  await expect(sheet).toHaveCount(0);
  expect(await rooms(page, l.id)).toEqual(before);
});

test("a room's lessons include one where it is a card's second room", async ({ page }) => {
  const id = await page.evaluate(() => {
    const [a, b] = APP.school.classrooms, uses = (l, r) => l.preferredRoomId === r || l.requiredRoomIds?.includes(r);
    const card = APP.school.cards.find((c) => !uses(APP.school.lessons.find((l) => l.id === c.lessonId), b.id));
    card.classroomId = a.id;
    card._cardRoomIds = [a.id, b.id];
    EntityLessons.open({ scopeKey: "classroomId", filterId: b.id });
    return card.lessonId;
  });
  await expect(dialog(page).locator(`.chrx-ent-tr[data-id="${id}"]`)).toHaveCount(1);
});
