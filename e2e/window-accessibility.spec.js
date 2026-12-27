import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loadDemoSchool } from "./helpers.js";

const windows = {
  "Timetable grid": ["0", 'APP.editor.perspective = "teacher"; Editor.render(document.getElementById("editor-root"))'],
  "Print settings": ["sizes", "sheet", "globals", "structure"].map((tab) => `PrintSettingsDialog.open("${tab}")`),
  "Saved views": ["SavedViews.openManager()"],
  "Pages": ["start", "help", "bells", "rules", "check", "substitutions", "reports", "versions", "print"].map((kind) => `ChrxPages.open("${kind}")`),
  "Generate": ['document.getElementById("cta-generate").click()'],
  "Advisor": ["Advisor.open(APP.school)"],
  "Parameters": ['window.dispatchEvent(new CustomEvent("app:solver-params"))'],
  "Time off": ['TimeOffMatrix.open(APP.school.teachers[0], "teachers", () => {})'],
  "Limits": ["TeacherConstraintsDialog.open(APP.school.teachers[0], () => {})"],
  "Lists": ["EntityTeachers.open()", "LessonsGridMatrix.open(APP.school)"],
};

test.use({ reducedMotion: "reduce" });
for (const [name, opens] of Object.entries(windows)) {
  test(`${name}: controls have names and text is readable`, async ({ page }) => {
    test.slow(); // nine full checks in one test: Safari on a busy machine needs longer
    await loadDemoSchool(page, { view: null });
    for (const open of opens) {
      await page.evaluate((code) => { (0, eval)(code); return 0; }, open);
      await page.waitForTimeout(400);
      // The grid behind a window has its own test; checking its 971 cards again
      // for every window would take minutes.
      const axe = new AxeBuilder({ page });
      if (name !== "Timetable grid") axe.exclude("#editor-root");
      const { violations } = await axe.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const serious = violations.filter((v) => ["critical", "serious"].includes(v.impact))
        .map((v) => `${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 140)).join(" | ")}`);
      expect(serious, open).toEqual([]);
      await page.keyboard.press("Escape");
    }
  });
}

test("lessons sharing a slot can be printed one box each, and the choice is kept", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => {
    const at = {};
    for (const c of APP.school.cards) for (const id of APP.school._idx.lessonById[c.lessonId]?.classIds || []) {
      const key = `${id}|${c.day}|${c.period}`;
      (at[key] ||= new Set()).add(c.lessonId);
    }
    const shared = Object.keys(at).find((key) => at[key].size > 1).split("|")[0];
    const report = APP.PrintReportSchema.applyPreset(APP.PrintReportSchema.create(), APP.PrintPresets.get("class"));
    APP.activePrintReport = { ...report, _presetId: "class", filters: { classes: [shared] } };
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  });
  const boxes = page.locator(".chrx-preview-page .chrx-pivot-subcard");
  await expect(page.locator(".chrx-preview-page")).toBeVisible();
  await expect(boxes).toHaveCount(0);
  for (const [choice, value] of [["One box each", "split"], ["Together in one box", "merged"]]) {
    await page.evaluate(() => PrintSettingsDialog.open("globals"));
    await page.getByLabel("Lessons sharing a slot").selectOption({ label: choice });
    await page.locator(".chrx-ent-sheet").getByRole("button", { name: "Save" }).click();
    if (value === "split") await expect.poll(() => boxes.count()).toBeGreaterThan(1);
    else await expect(boxes).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("chronexa.printSettings")).multiCardMode)).toBe(value);
  }
});
