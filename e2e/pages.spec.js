import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const go = (page, kind, detail = {}) => page.evaluate(d => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: d })), { kind, ...detail });
const lesson = (page, cls, subject) => page.evaluate(([c, s]) => {
  const S = window.APP.school, C = S.classes.find(x => x.name === c).id, id = S.subjects.find(x => x.name === s).id;
  const l = S.lessons.find(x => x.classIds.includes(C) && x.subjectId === id);
  return { id: l.id, n: l.periodsPerWeek, placed: S.cards.filter(k => k.lessonId === l.id && k.day != null).length };
}, [cls, subject]);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
});

test("School data opens as a page under the bar, and Timetable goes back", async ({ page }) => {
  const jobs = page.getByRole("navigation", { name: "Main" });
  await jobs.getByRole("button", { name: "School data" }).click();
  await expect(page.getByRole("heading", { name: "Teachers", level: 1 })).toBeVisible();
  await expect(page.locator(".chrx-ent-dialog")).toHaveCount(0);
  for (const [tab, title] of [["Classes", "Classes"], ["Subjects", "Subjects"], ["Classrooms", "Classrooms"], ["Lessons", /learns each week/]]) {
    await page.getByRole("navigation", { name: "School data" }).getByRole("button", { name: new RegExp("^" + tab) }).click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  }
  await jobs.getByRole("button", { name: "Timetable" }).click();
  await expect(page.locator("#chrx-page")).toHaveCount(0);
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
});

test("a free period can be closed on the teacher's week, and undone", async ({ page }) => {
  await go(page, "teachers");
  const free = page.locator(".pg-cell.is-free").first();
  const [d, p] = [await free.getAttribute("data-d"), await free.getAttribute("data-p")];
  await free.click();
  const cell = page.locator(`.pg-cell[data-d="${d}"][data-p="${p}"]`);
  await expect(cell).toHaveText("Closed");
  await expect(cell).toBeFocused();
  await expect(page.locator(".pg-side .pg-list")).toContainText("Time off");
  await page.locator(".pg-undo").click();
  await expect(cell).toHaveText("Free");
});

test("periods a week change from the Subjects page, and one placed period is taken off", async ({ page }) => {
  await go(page, "subjects");
  const before = await lesson(page, "IX B", "MATHS");
  await page.getByRole("button", { name: "Maths in IX B: 5" }).click();
  const bar = page.locator(".pg-bar.is-cell");
  await expect(bar).toContainText("IX B is full at 42");
  await bar.getByRole("button", { name: "One less" }).click();
  await expect(page.getByRole("button", { name: "Maths in IX B: 4" })).toBeVisible();
  const after = await lesson(page, "IX B", "MATHS");
  expect([after.n, after.placed]).toEqual([before.n - 1, before.placed - 1]);
  await expect(bar).toContainText("room for 1 more period");
  await page.locator(".pg-undo").click();
  await expect(page.getByRole("button", { name: "Maths in IX B: 5" })).toBeVisible();
  expect(await lesson(page, "IX B", "MATHS")).toEqual(before);
});

test("a lesson is added by typing one line, and a wrong name is explained", async ({ page }) => {
  await go(page, "lessons", { scopeKey: "classId", filterId: await page.evaluate(() => APP.school.classes.find(c => c.name === "X A").id) });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What X A learns each week");
  const box = page.getByRole("textbox", { name: "Add a lesson" });
  await box.fill("Library, Ms. Nobody, 1");
  await expect(page.locator(".pg-say")).toContainText("No teacher called “Ms. Nobody”");
  const count = await page.evaluate(() => APP.school.lessons.length);
  await box.press("Enter");
  expect(await page.evaluate(() => APP.school.lessons.length)).toBe(count);
  await box.fill("Library, Ms. Tresha, 1");
  await expect(page.locator(".pg-say")).toContainText("no free period");
  await box.press("Enter");
  await expect(page.locator(".is-lessons")).toContainText("Library");
  expect(await page.evaluate(() => APP.school.lessons.length)).toBe(count + 1);
});

test("red on the Classrooms page is a real clash, and more room clears it", async ({ page }) => {
  await go(page, "classrooms");
  await page.locator(".pg-tr", { hasText: "Indoor Sports Room" }).click();
  await expect(page.locator(".pg-cell.is-clash")).toHaveCount(2);
  await page.getByRole("button", { name: "Let it hold 2 classes" }).click();
  await expect(page.locator(".pg-cell.is-clash")).toHaveCount(0);
  await expect(page.locator("#chrx-clash")).toBeHidden({ timeout: 10_000 });
});

test("details open alone, and Escape closes one thing at a time", async ({ page }) => {
  await go(page, "teachers");
  await page.locator(".pg-tr", { hasText: "Ms. Anuja" }).click();
  await page.getByRole("button", { name: "Edit details" }).click();
  await expect(page.getByRole("dialog", { name: /Edit teacher — Ms. Anuja/ })).toBeVisible();
  await expect(page.locator(".chrx-ent-dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: /Edit teacher/ })).toHaveCount(0);
  await expect(page.locator("#chrx-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#chrx-page")).toHaveCount(0);
});

test("several rows can be picked and changed together", async ({ page }) => {
  await go(page, "teachers");
  await page.locator(".pg-tr", { hasText: "Ms. Anuja" }).click();
  await page.locator(".pg-tr", { hasText: "Ms. Ruchi" }).click({ modifiers: ["ControlOrMeta"] });
  await expect(page.locator(".pg-side h2")).toHaveText("2 teachers selected");
  await page.getByRole("button", { name: "Change together" }).click();
  await expect(page.getByRole("dialog", { name: /Batch edit/ })).toBeVisible();
});

test("search lists every tool, and a name offers what can be done with it", async ({ page }) => {
  await page.locator(".chrx-kbd-search").click();
  await expect(page.getByRole("heading", { name: "Everything Chronexa can do" })).toBeVisible();
  await page.keyboard.type("anuja");
  await expect(page.locator(".pg-about h2")).toHaveText("Ms. Anuja");
  await page.keyboard.press("Enter");
  await expect(page.locator(".pg-side h2")).toHaveText("Ms. Anuja");
  await expect(page.locator("#chrx-palette")).toHaveCount(0);
});

for (const theme of ["light", "dark"]) test(`the pages can be read by everyone (${theme})`, async ({ page }) => {
  const { default: Axe } = await import("@axe-core/playwright");
  await page.evaluate(t => document.documentElement.setAttribute("data-theme", t), theme);
  for (const kind of ["teachers", "classes", "subjects", "classrooms", "lessons"]) {
    await go(page, kind);
    if (kind === "subjects") await page.locator(".pg-n[style]").first().click();
    const { violations } = await new Axe({ page }).include("#chrx-page").analyze();
    expect(violations.map(v => `${kind} ${v.id}: ${v.nodes.length} ${v.nodes[0].target} ${v.nodes[0].failureSummary}`)).toEqual([]);
  }
});

for (const width of [390, 820]) test(`the pages fit a ${width}px screen`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  for (const kind of ["teachers", "classes", "subjects", "classrooms", "lessons"]) {
    await go(page, kind);
    expect(await page.locator("#chrx-page").evaluate(n => n.scrollWidth - n.clientWidth), kind).toBeLessThanOrEqual(0);
  }
  await page.getByRole("button", { name: "Timetable", exact: true }).first().click();
  await expect(page.locator("#chrx-page")).toHaveCount(0);
});
