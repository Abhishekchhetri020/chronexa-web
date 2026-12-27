import { test, expect } from "@playwright/test";
import { loadDemoSchool, runTool } from "./helpers.js";

/* Faults found while the pages replaced the windows: a tool that opened behind the page, a name the search did not know. */
for (const [size, width, height] of [["laptop", 1440, 900], ["phone", 390, 844]]) {
  test(`a window asked for from a page opens over it (${size})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await loadDemoSchool(page, { view: null });
    for (const kind of ["relations", "groups", "buildings"]) {
      await page.evaluate(k => { window.ChrxPages.open("teachers"); window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: k } })); }, kind);
      const head = page.locator(".chrx-ent-dialog h2").first();
      await expect(head).toBeVisible();
      expect(await head.evaluate(h => { const r = h.getBoundingClientRect(); return h.contains(document.elementFromPoint(r.left + 8, r.top + r.height / 2)); }), kind).toBe(true);
      await page.evaluate(() => window.EntityDialog.close());
      await expect(page.locator('#chrx-page[data-page="teachers"]')).toBeVisible();
    }
    await page.evaluate(() => { window.ChrxPages.open("teachers"); window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "students" } })); });
    await expect(page.locator('#chrx-page[data-page="students"]')).toBeVisible();
  });
}

test("the search finds every job by the name on All tools, and by the old names", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await page.locator(".chrx-kbd-search").click();
  const box = page.locator("#chrx-palette");
  const names = await box.locator("[data-tool]").allTextContents();
  expect(names.length).toBeGreaterThan(50);
  const first = box.locator(".chrx-palette-item b").first();
  for (const name of names) {
    await box.locator("input").fill(name);
    await expect(first).toHaveText(name);
  }
  for (const [old, now] of [["statistics", "Reports"], ["advisor", "Advice"], ["verification", "Check for clashes"], ["publish timetable", "Web page for staff"], ["students timetable", "Students’ timetables"]]) {
    await box.locator("input").fill(old);
    await expect(first).toHaveText(now);
  }
});

test("another view of the timetable, asked for from a page, shows the timetable", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => window.ChrxPages.open("teachers"));
  await runTool(page, "Students’ timetables");
  await expect(page.locator("#chrx-page")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.APP.editor.perspective)).toBe("student");
});

test("Escape in a window never turns on full screen, and the Print page can always be left", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:export-dialog")));
  await expect(page.locator(".chrx-export-dialog").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".chrx-export-dialog:visible")).toHaveCount(0);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.ChrxPages.open("print"));
  await page.locator(".chrx-preview-overlay").getByRole("button", { name: "Timetable", exact: true }).click();
  await expect(page.locator(".chrx-preview-overlay")).toBeHidden();
});
