import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function openTest(page) {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const s = window.APP.school;
    const [a, b] = s.subjects;
    s.lessons = [a, b].map((subject, i) => ({
      id: "analysis-" + i, subjectId: subject.id, periodsPerWeek: 1,
      teacherIds: [s.teachers[i].id], classIds: [s.classes[i].id],
    }));
    s.cards = [];
    s.relations = ["first", "first", "last"].map((positions, i) => ({
      id: "rule-" + i, typ: "n_16", subjectids: [i === 1 ? b.id : a.id],
      positions, note: i === 1 ? "Unrelated" : "Conflict " + i,
    }));
    window.dispatchEvent(new CustomEvent("app:test"));
  });
}

test("generation ranks unplaced lessons and identifies blockers without moving cards", async ({ page }) => {
  await openTest(page);
  await page.getByRole("button", { name: "Analyze by generation" }).click();
  const report = page.getByRole("dialog", { name: "Analyze by generation" });
  await expect(report.getByText("Possible blockers", { exact: true })).toBeVisible({ timeout: 35000 });
  await expect(report).toContainText("5/5");
  await expect(report).toContainText("Teachers");
  await expect(report).toContainText("Classes");
  await expect(report.getByText("Open relation")).toHaveCount(2);
  expect(await page.evaluate(() => window.APP.school.cards)).toEqual([]);
  await report.getByText("Show card").click();
  await expect(page.getByRole("dialog", { name: "Edit lesson" })).toBeVisible();
});

test("extended tests isolate a cross-half conflict and open the exact rule", async ({ page }) => {
  await openTest(page);
  await page.getByRole("button", { name: "Extended tests" }).click();
  const report = page.getByRole("dialog", { name: "Extended tests" });
  await expect(report).toContainText("Smallest group", { timeout: 65000 });
  await expect(report).toContainText("Subject must be first");
  await expect(report).toContainText("Subject must be last");
  await expect(report).not.toContainText("Unrelated");
  await report.getByRole("listitem").filter({ hasText: "Conflict 2" }).getByText("Open relation").click();
  await expect(page.getByRole("dialog", { name: "Edit relation" })).toBeVisible();
  await expect(page.getByPlaceholder("Optional note")).toHaveValue("Conflict 2");
});

test("the Test menu command leads to a cancellable trial generation", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.APP.ribbon.menus.find(menu => menu.key === "timetable").build().find(entry => entry.label === "Test…").run());
  await page.getByRole("button", { name: "Analyze by generation" }).click();
  const sheet = page.getByRole("dialog", { name: "Analyze by generation" });
  await expect(sheet.locator("progress")).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
});
