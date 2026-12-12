import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("room supervision is optional and survives the switch to print", async ({ page }, testInfo) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    document.getElementById("chrx-pwa-banner")?.remove();
    const school = window.APP.school;
    school.classroomsupervisions = [{
      classroomid: school.classrooms[0].id, teacherid: school.teachers[0].id,
      day: 0, period: 1,
    }];
    window.print = () => {
      window.printedSupervision = document.querySelector(".chrx-supervision-section")?.textContent;
    };
    window.dispatchEvent(new Event("app:print-preview"));
  });
  const template = page.getByRole("combobox", { name: "Report template" });
  await template.selectOption("room");
  const toggle = page.getByRole("button", { name: "Supervision duties", exact: true });
  const section = page.locator(".chrx-supervision-section");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(section).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(section).toContainText("Supervision duties");
  await page.screenshot({ path: testInfo.outputPath("print-room-supervision.png") });
  await page.locator(".chrx-preview-controls").getByRole("button", { name: "🖨 Print", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.printedSupervision)).toContain("Supervision duties");
  await toggle.click();
  await expect(section).toHaveCount(0);
  await template.selectOption("timetable_for_each_subject");
  await expect(toggle).toBeHidden();
});

test("generated supervision duties appear in the duties print section", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(async () => {
    document.getElementById("chrx-pwa-banner")?.remove();
    const school = window.APP.school;
    school.classrooms[0].needsSupervision = true;
    school.classrooms[1].needsSupervision = true;
    const mod = await import("/js/solver/supervision_assign.js");
    const { rows } = mod.assignSupervisions(school, school.cards || []);
    window._genSupervisionRows = rows.length;
    school.classroomsupervisions = rows;
    window.dispatchEvent(new Event("app:print-preview"));
  });
  const generated = await page.evaluate(() => window._genSupervisionRows);
  expect(generated).toBeGreaterThan(0);
  const template = page.getByRole("combobox", { name: "Report template" });
  await template.selectOption("room");
  const toggle = page.getByRole("button", { name: "Supervision duties", exact: true });
  await toggle.click();
  const section = page.locator(".chrx-supervision-section");
  await expect(section).toContainText("Supervision duties");
  await expect(section).not.toContainText("No supervision duties");
});
