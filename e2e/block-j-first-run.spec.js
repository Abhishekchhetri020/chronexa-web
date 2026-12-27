import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

test.describe("Block J — First-run experience (empty school -> printed timetable)", () => {
test("J1: a stranger starting from an empty school reaches a printed timetable without help", async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      window.__printCalls = 0;
      window.print = () => { window.__printCalls += 1; };
    });
    await page.goto("/");
    await page.waitForFunction(() => window.APP && window.SolverUI && window.Editor);

    // 1. "New timetable", then an empty one: the Start page says what is left.
    await page.locator("#cta-build-new").click();
    await page.getByRole("button", { name: /Blank — I'll set up everything/i }).first().click();
    const start = page.locator('#chrx-page[data-page="start"]');
    await expect(start.locator(".pg-steps button")).toHaveCount(7);
    await expect(start.locator(".pg-steps .is-done")).toHaveCount(1);
    await expect(page.locator("#chrx-autosave-pill")).toHaveCount(0);

    // 2. Generate and Print say what is missing instead of opening empty.
    await page.getByRole("button", { name: "Generate", exact: true }).first().click();
    await expect(page.locator("#chrx-no-lessons-overlay")).toContainText(/No lessons to schedule yet/i);
    await page.locator("#chrx-no-lessons-overlay [data-close]").click();
    await expect(page.locator(".csu-prelaunch")).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
    await expect(page.locator(".chrx-preview-overlay.is-open")).toHaveCount(0);

    // 3. Paste each list from Start; its step is ticked.
    let done = 1;
    for (const [name, text] of [["Subjects", "Mathematics"], ["Classes", "Grade 1A"], ["Teachers", "Ms. Priya"]]) {
      await page.evaluate(() => window.ChrxPages.open("start"));
      await start.getByRole("button", { name, exact: true }).click();
      await page.locator(".chrx-bulk-text").fill(text);
      await page.locator(".chrx-bulk-go").click();
      await expect(start.locator(".pg-steps .is-done")).toHaveCount(++done);
    }

    // 4. The empty timetable points at the next thing to do.
    await page.getByRole("button", { name: "Timetable", exact: true }).first().click();
    await expect(page.locator(".chrx-empty")).toContainText("Now add the lessons");
    await page.locator(".chrx-empty").getByRole("button", { name: "Add lessons" }).click();

    // 5. One typed line is a lesson.
    const lessons = page.locator('#chrx-page[data-page="lessons"]');
    await lessons.locator('[data-in="add"], input').first().fill("Mathematics, Ms. Priya, 5");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.APP.school.lessons.map(l => l.periodsPerWeek))).toEqual([5]);

    // 6. Generate, and use it.
    await page.getByRole("button", { name: "Generate", exact: true }).first().click();
    await page.locator("#csu-prelaunch-start").click();
    await expect(page.locator("#csu-result-apply")).toBeVisible({ timeout: 30_000 });
    await page.locator("#csu-result-apply").click();
    await expect(page.locator(".csu-result")).toBeHidden({ timeout: 5_000 });
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(5);

    // 7. The printed page has the lesson and the class.
    await page.keyboard.press("Control+p");
    const paper = page.locator(".chrx-preview-doc .chrx-preview-page").first();
    await expect(paper).toContainText(/Math/i, { timeout: 15_000 });
    await expect(paper).toContainText(/1A/i);
    await page.keyboard.press("Control+p");
    await expect.poll(() => page.evaluate(() => window.__printCalls), { timeout: 10_000 }).toBeGreaterThan(0);
  });

  test("J2: sample school is one click away from an empty school", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/");
    await page.waitForFunction(() => window.APP && window.SolverUI && window.Editor);

    await page.locator("#cta-build-new").click();
    await page.getByRole("button", { name: /Blank — I'll set up everything/i }).first().click();

    await page.locator('#chrx-page[data-page="start"]').getByRole("button", { name: "Open sample" }).click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor({ timeout: 30_000 });

    const cards = await page.evaluate(() => (window.APP?.school?.cards || []).length);
    expect(cards).toBeGreaterThan(500);
  });

  test("J3: template picker polish, and a clean start for an empty school", async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.waitForFunction(() => window.APP && window.SolverUI && window.Editor);

    // 1. Template picker: sans-serif heading, plain subtitles (no raw tags), plain Cancel, balanced full-width Blank card
    await page.locator("#cta-build-new").click();
    const panel = page.locator(".chrx-tpl-modal__panel");
    await expect(panel).toBeVisible({ timeout: 10_000 });
    const panelText = await panel.innerText();
    expect(panelText).not.toMatch(/·\s*(indian|western)\b/i);
    expect(panelText).not.toMatch(/keep my current school/i);
    await expect(panel.locator(".chrx-tpl-cancel")).toHaveText("Cancel");
    const titleFont = await panel.locator(".chrx-tpl-title").evaluate((el) => getComputedStyle(el).fontFamily);
    expect(titleFont).toMatch(/sans-serif/i);
    expect(titleFont).not.toMatch(/times|georgia|fraunces|playfair/i);

    const shotDir = path.resolve("docs/neon/ui-shots/block-j2");
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, "1-templates-after.png") });

    // 2. Pick Blank: the Start page, and nothing else on top of it.
    await panel.getByRole("button", { name: /Blank — I'll set up everything/i }).click();
    await expect(page.getByRole("heading", { name: "Start a timetable" })).toBeVisible();
    await expect(page.locator("#chrx-autosave-pill, .chrx-sidebar")).toHaveCount(0);
    await expect(page.locator("#chrx-tab-bar")).toBeHidden();
    await page.screenshot({ path: path.join(shotDir, "2-empty-school-after.png") });
  });
});
