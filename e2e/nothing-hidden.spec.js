// Nothing opens out of sight, under something else, or takes more with it than asked
// when it closes.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const PHONE = { width: 390, height: 844 };
const openPage = (page, kind) => page.evaluate(k => window.ChrxPages.open(k), kind);
const printPage = async page => {
  await openPage(page, "print");
  await page.locator(".chrx-pp-indicator").waitFor();
};
/** True when the middle of the element is really what a click there would hit. */
const onTop = locator => locator.evaluate(e => {
  const r = e.getBoundingClientRect();
  return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});
const inWindow = locator => locator.evaluate(e => {
  const r = e.getBoundingClientRect();
  return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
});

test("Escape puts away a help bubble and leaves the form open with what was typed", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await openPage(page, "classes");
  await page.locator('#chrx-page .pg-side [data-act="edit"]').click();
  const sheet = page.locator(".chrx-ent-sheet");
  const field = sheet.locator('input[type="text"]').first();
  await field.fill("I A new");
  await sheet.locator(".chrx-help-tip").first().click();
  await expect(page.locator(".chrx-help-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".chrx-help-popover")).toHaveCount(0);
  await expect(field).toHaveValue("I A new");
});

test("a bubble that is up only because the mouse rests there does not use up the Escape", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await openPage(page, "classes");
  await page.locator('#chrx-page .pg-side [data-act="edit"]').click();
  const sheet = page.locator(".chrx-ent-sheet");
  await sheet.locator(".chrx-help-tip").first().hover();
  await expect(page.locator(".chrx-help-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("Escape still closes Generate and Test after a click on their own text", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  const open = page.locator(".csu-backdrop.is-open");
  for (const button of ['[data-entbar-action="app:generate"]', '[data-desk="app:test"]']) {
    await page.locator(button).locator("visible=true").first().click();
    await open.locator("h2").click();
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
  }
});

test("a long list in the lesson menu stays on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await loadDemoSchool(page, { view: null });
  // The lesson shared by the most classes and teachers gives the longest list.
  const id = await page.evaluate(() => {
    const size = l => l.classIds.length + l.teacherIds.length;
    return [...window.APP.school.lessons].sort((a, b) => size(b) - size(a))[0].id;
  });
  await page.locator(`#editor-root .chrx-vkarta[data-lesson-id="${id}"]`).first().click({ button: "right" });
  await page.getByText("Time off", { exact: true }).locator("visible=true").last().click();
  const menu = page.getByText("← Time off").locator("xpath=..");
  await expect(menu).toBeVisible();
  expect(await inWindow(menu)).toBe(true);
});

test("the page number box: Escape leaves the page as it was, without a fault", async ({ page }) => {
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await loadDemoSchool(page, { view: null });
  await printPage(page);
  const where = page.locator(".chrx-pp-indicator");
  await where.click();
  await page.locator(".chrx-pp-goto").fill("5");
  await page.keyboard.press("Escape");
  await expect(where).toHaveText(/^Page 1 of/);
  expect(errors).toEqual([]);
});

test("Escape closes the right-click menu of a printed sheet and stays on Print", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await printPage(page);
  await page.getByText("Ms. Barkha").first().click({ button: "right" });
  const menu = page.locator(".chrx-menu-panel:visible");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(await page.evaluate(() => window.ChrxPages.current())).toBe("print");
});

test("Letters and borders opens where it can be seen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await loadDemoSchool(page, { view: null });
  await printPage(page);
  await page.getByText("More layout choices").click();
  await page.getByRole("button", { name: /Letters and borders/ }).click();
  await expect(page.getByLabel("Box colours")).toBeInViewport({ ratio: 1 });
});

test("Lesson grid: the chosen box stays in sight and its right-click menu opens", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await loadDemoSchool(page, { view: null });
  const openGrid = async () => {
    await page.locator(".chrx-slim-matrix").click();
    await page.locator(".chrx-matrix-cell input").first().waitFor();
  };
  // The box furthest right that can be seen before the details panel opens.
  const corner = () => page.evaluate(() => [...document.querySelectorAll(".chrx-matrix-cell input")].map(e => {
    const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    return document.elementFromPoint(x, y) === e ? { x, y, cell: e.parentElement.dataset.class + "|" + e.parentElement.dataset.subject } : null;
  }).filter(Boolean).sort((a, b) => (b.x + b.y) - (a.x + a.y))[0]);
  const input = at => page.locator(`.chrx-matrix-cell[data-class="${at.cell.split("|")[0]}"][data-subject="${at.cell.split("|")[1]}"] input`);

  await openGrid();
  let at = await corner();
  await page.mouse.click(at.x, at.y);
  await expect(input(at)).toBeFocused();
  expect(await onTop(input(at))).toBe(true);

  await page.keyboard.press("Escape");
  await openGrid();
  at = await corner();
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(page.locator(".chrx-matrix-menu")).toBeVisible();
});

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("the grid tools stay inside the screen", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.locator("#editor-tools-more").click();
    const tools = page.locator("#editor-quick-tools");
    await expect(tools).toHaveClass(/is-tools-expanded/);
    expect(await inWindow(tools)).toBe(true);
  });

  test("the list of classrooms does not lie across the button that opened it", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.locator("#editor-root .chrx-vkarta").first().click({ button: "right" });
    const button = page.getByRole("button", { name: /^Classroom/ });
    await button.click();
    const list = page.getByRole("menu", { name: "Classroom" });
    await expect(list).toBeVisible();
    expect(await inWindow(list)).toBe(true);
    const a = await button.boundingBox(), b = await list.boundingBox();
    const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
    expect(overlap).toBe(false);
  });

  test("a teacher's thread shows the name and the buttons", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await openPage(page, "teachers");
    await page.locator('#chrx-page [data-go="thread"]').click();
    const dock = page.locator("#woven-dock");
    await expect(dock.getByRole("button", { name: "Hide thread" })).toBeVisible();
    expect(await onTop(dock.locator("h2"))).toBe(true);
  });
});

test("zooming out a whole school already at its smallest says so; one that shrinks says nothing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await loadDemoSchool(page, { view: null });
  const toast = page.locator(".chrx-toast", { hasText: "already as small" });
  await page.locator(".chrx-fit-all").click(); // the whole school on one screen
  const zoom = z => page.evaluate(v => window.dispatchEvent(new CustomEvent("app:zoom", { detail: { zoom: v } })), z);
  await zoom(200);
  await page.waitForTimeout(600);
  await zoom(100);
  await page.waitForTimeout(700);
  await expect(toast).toHaveCount(0);
  await zoom(50);
  await expect(toast).toHaveCount(1);
});
