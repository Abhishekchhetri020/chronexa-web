// Rules, Check, Reports, Substitutions and Print are pages under the bar.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const open = (page, kind) => page.evaluate(k => { window.ChrxPages.open(k); }, kind);
const box = (page, kind) => page.locator(`#chrx-page[data-page="${kind}"]`);
const clashes = page => page.evaluate(() => window.VerificationPro.countClashes(window.APP.school));

test.beforeEach(({ page }) => loadDemoSchool(page, { view: null }));

test("Check says each problem once, with the number the bar shows, and puts it right", async ({ page }) => {
  await expect(page.locator("#chrx-clash")).toHaveText("2 clashes");
  await page.locator("#chrx-clash").click();
  const check = box(page, "check");
  await expect(check.locator(".pg-issue")).toHaveCount(2);
  await expect(check).toContainText("classes need the");
  await check.locator('[data-go="fix"]').first().click();
  await expect.poll(() => clashes(page)).toBe(1);
  await page.locator("#chrx-page [data-go=undo]:visible").first().click();
  await expect.poll(() => clashes(page)).toBe(2);
  await check.locator('[data-go="fix-all"]').click();
  await expect.poll(() => clashes(page)).toBe(0);
  await expect(page.locator("#chrx-clash")).toBeHidden();
});

test("a teacher over the day's limit is one problem, not one for every lesson", async ({ page }) => {
  await page.evaluate(() => window.APP.mutate("Limit", s => { s.globals = { ...s.globals, constraints: { teacherMaxPerDay: 5 } }; }));
  await open(page, "check");
  await expect(box(page, "check").locator(".pg-issue").nth(3)).toBeVisible();
  const said = await box(page, "check").locator(".pg-issue b").allTextContents();
  const limits = said.filter(t => /limit 5/.test(t));
  expect(limits.length).toBeGreaterThan(3);
  expect(new Set(limits).size).toBe(limits.length);
});

test("Check shows the lesson on the timetable", async ({ page }) => {
  await open(page, "check");
  await box(page, "check").locator('[data-go="show"]').first().click();
  await expect(page.locator("#chrx-page")).toBeHidden();
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
});

test("a rule is said in words, refused when too tight, saved, and undone", async ({ page }) => {
  await open(page, "rules");
  const rules = box(page, "rules"), pick = (name, v) => rules.getByLabel(name, { exact: true }).selectOption(v);
  const teacher = await page.evaluate(() => {
    const S = window.APP.school, load = new Map();
    for (const l of S.lessons) for (const id of l.teacherIds) load.set(id, (load.get(id) || 0) + l.periodsPerWeek);
    return S.teachers.find(t => (load.get(t.id) || 0) > 15);
  });
  const before = await page.evaluate(() => JSON.stringify(window.APP.school.teachers));
  await pick("Who the rule is about", `teachers:${teacher.id}`);
  await pick("How strict", { label: "Always" });
  await pick("When", "onday");
  await rules.getByRole("button", { name: "Save rule" }).click();
  await expect(rules.getByRole("alert")).toContainText("leaves only");
  await pick("When", "notlast");
  await rules.getByRole("button", { name: "Save rule" }).click();
  await rules.getByLabel("Find a rule").fill(teacher.name);
  await expect(rules.locator(".pg-rule-list li").first()).toContainText(`${teacher.name}: every day period 7`);
  await expect(rules.locator(".pg-rule-list li").first()).toContainText("Never");
  await rules.locator("[data-go=undo]:visible").first().click();
  expect(await page.evaluate(() => JSON.stringify(window.APP.school.teachers))).toBe(before);
});

test("limits for the whole school are listed, and Change opens where they are set", async ({ page }) => {
  await page.evaluate(() => window.APP.mutate("Limits", s => { s.globals = { ...s.globals, constraints: { teacherMaxPerDay: 5, subjectDailyLimit: 2 } }; }));
  await open(page, "rules");
  const list = box(page, "rules").locator(".pg-rules");
  await expect(list).toContainText("Teachers max lessons per day: 5");
  await expect(list).toContainText("Subjects per-day limit: 2");
  await list.getByRole("button", { name: /Teachers max lessons per day/ }).click();
  await expect(page.getByLabel("Teachers — max lessons per day")).toHaveValue("5");
});

test("the search on Rules stays while a rule is looked at", async ({ page }) => {
  await open(page, "rules");
  const find = box(page, "rules").getByLabel("Find a rule");
  await find.fill("Language Room");
  await box(page, "rules").locator(".pg-rule-list .pg-link").first().click();
  await expect(page.locator(".chrx-ent-dialog, .chrx-ent-sheet, #chrx-page[data-page=lessons]").first()).toBeVisible();
  for (let i = 0; i < 3 && !await find.isVisible(); i++) await page.keyboard.press("Escape");
  if (!await find.isVisible()) await page.locator('[data-job="rules"]').click();
  await expect(find).toHaveValue("Language Room");
});

test("Reports counts only the chosen terms and keeps the keyboard where it was", async ({ page }) => {
  const name = await page.evaluate(() => {
    const S = window.APP.school, t = S.teachers.find(x => S.lessons.some(l => l.teacherIds.includes(x.id)));
    window.APP.mutate("Terms", s => {
      s.termsDefs = [{ id: "YR", name: "Whole year", short: "YR", bits: "11" }, { id: "T1", name: "Term 1", short: "T1", bits: "10" }, { id: "T2", name: "Term 2", short: "T2", bits: "01" }];
      for (const l of s.lessons) l.termsDefId = "YR";
      s.lessons.find(l => l.teacherIds.includes(t.id) && s.cards.some(c => c.lessonId === l.id)).termsDefId = "T2";
    });
    return t.name;
  });
  await open(page, "reports");
  const reports = box(page, "reports"), periods = async () => Number((await reports.getByRole("button", { name: new RegExp(`^${name}, \\d+ periods`) }).first().getAttribute("aria-label")).match(/, (\d+) periods/)[1]);
  const all = await periods();
  const term = reports.getByRole("button", { name: "Term 2" });
  await term.focus();
  await page.keyboard.press("Enter");
  await expect(reports.getByRole("button", { name: "Term 2" })).toHaveAttribute("aria-pressed", "false");
  expect(await periods()).toBeLessThan(all);
  await expect(reports.getByRole("button", { name: "Term 2" })).toBeFocused();
});

test("Print is a page with one choice of report, and closes back to the timetable", async ({ page }) => {
  await page.locator('[data-job="print"]').click();
  const print = page.locator(".chrx-preview-overlay.is-open");
  await expect(print.locator(".chrx-preview-page").first()).toBeVisible();
  await expect(page.locator('[data-job="print"]')).toHaveAttribute("aria-current", "page");
  await page.locator('[data-job="timetable"]').click();
  await expect(print).toHaveCount(0);
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
});
