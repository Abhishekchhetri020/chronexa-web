import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.use({ viewport: { width: 1450, height: 672 } });
const count = page => page.evaluate(() => window.APP.school.cards.length);
const hand = page => page.evaluate(() => window.APP.editor.cardInHand?.lessonId || null);
const rowCard = (page, i) => page.locator("#editor-root .chrx-row[data-row]").nth(i).locator(".chrx-vkarta:not(.locked)").first();
const center = async el => {
  const r = await el.boundingBox();
  return [r.x + r.width / 2, r.y + r.height / 2];
};

test("rapid park, wrong-row miss and return preserve lesson identity and column position", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  const card = rowCard(page, 4);
  const id = await card.getAttribute("data-lesson-id");
  const before = await count(page);
  const [x,y] = await center(card);
  const first = page.locator("#editor-root .chrx-h-period").first();
  const start = (await first.boundingBox()).x;
  await page.mouse.click(x,y);
  await page.mouse.click(...await center(page.locator("#chrx-curtain-handle")));
  const pending = page.locator(`.chrx-vk-pending[data-lesson-id="${id}"]`);
  await expect(pending).toBeVisible();
  expect(await count(page)).toBe(before - 1);
  expect((await first.boundingBox()).x).toBeCloseTo(start, 0);
  await pending.click();
  await expect(pending).toBeVisible();
  await expect(page.getByText("Every lesson is on the timetable.")).toBeHidden();
  await rowCard(page, 5).click();
  expect(await hand(page)).toBe(id);
  await page.mouse.move(x,y);
  const ghost = page.locator(".chrx-card-ghost");
  await expect.poll(async () => {
    const box = await ghost.boundingBox();
    return box.y + box.height < y - 7 || box.y > y + 7;
  }).toBe(true);
  await page.screenshot({path: test.info().outputPath("return.png")});
  await page.mouse.click(x,y);
  await expect(pending).toHaveCount(0);
  expect(await count(page)).toBe(before);
  expect(await card.getAttribute("data-lesson-id")).toBe(id);
});

test("picking a waiting lesson reveals a row hidden behind the tray", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  const card = rowCard(page, 15);
  const id = await card.getAttribute("data-lesson-id");
  await card.click();
  await expect(page.locator("#chrx-held-tile")).toBeVisible();
  await page.getByRole("button", { name: /^Move to tray/ }).click();
  const pending = page.locator(`.chrx-vk-pending[data-lesson-id="${id}"]`);
  await expect(pending).toBeVisible();
  const handle = page.locator("#chrx-curtain-handle");
  const [x,y] = await center(handle);
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,300,{steps:8});
  await page.mouse.up();

  // A lesson shared by several classes may land in any of their rows.
  const classIds = await page.evaluate(i => window.APP.school._idx.lessonById[i].classIds, id);
  const visible = () => page.locator("#editor-root .chrx-row[data-row]").evaluateAll((els, ids) => els.filter(el => ids.includes(el.dataset.row)).some(el => {
    const r = el.getBoundingClientRect();
    return r.top >= Math.max(document.querySelector("#chrx-main").getBoundingClientRect().top,
      document.querySelector(".chrx-row-head").getBoundingClientRect().bottom) &&
      r.bottom <= document.querySelector("#chrx-curtain").getBoundingClientRect().top;
  }), classIds);
  await expect.poll(visible).toBe(false);
  await pending.click();
  await expect.poll(visible).toBe(true);
  await page.keyboard.press("Escape");
  await expect(pending).toBeVisible();
});

test("Escape during pickup and editing a search do not unplace lessons", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  const before = await count(page);
  const card = rowCard(page, 4);
  await card.click();
  await page.keyboard.press("Escape");
  await card.click();
  await expect(page.locator("#chrx-held-tile")).toBeVisible();
  await page.locator("#chrx-curtain-toggle").click();
  const search = page.getByLabel("Search unplaced lessons").first();
  await search.fill("test");
  await search.press("Backspace");
  await expect(search).toHaveValue("tes");
  expect(await count(page)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(page.locator("#chrx-held-tile")).toHaveCount(0);
  expect(await count(page)).toBe(before);
});

test("inspector tracks the same occurrence through dragging, placement, Undo and Redo", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  const card = page.locator("#editor-root .chrx-row[data-row]").nth(3).locator(".chrx-vkarta").first();
  await card.hover();
  const panel = page.locator("#chrx-card-panel");
  const foot = panel.locator(".chrx-card-panel__foot");
  const slot = panel.locator("dd").last();
  const placement = await slot.innerText();
  const title = await panel.locator(".chrx-card-panel__title").textContent();
  const total = Number((await foot.innerText()).match(/(\d+) of/)[1]);
  const target = await center(card);
  const stationary = await rowCard(page, 15).boundingBox();
  const verify = async placed => {
    await expect(slot).toHaveText(placed ? placement : "Unplaced");
    await expect(foot).toContainText(placed ? "On the timetable" : "ready to place");
    await expect(foot).toContainText(`${total - (placed ? 0 : 1)} of ${total} placed`);
    expect(await panel.locator(".chrx-card-panel__title").textContent()).toBe(title);
    expect(await rowCard(page, 15).boundingBox()).toEqual(stationary);
  };
  await page.mouse.down();
  await page.mouse.move(750, 646, { steps: 8 });
  await page.mouse.up();
  await verify(false);
  const pending = page.locator(".chrx-vk-pending").first();
  await pending.click();
  await page.mouse.click(...target);
  await verify(true);
  await page.locator("#editor-undo").click();
  await verify(false);
  await page.locator("#editor-redo").click();
  await verify(true);
});
