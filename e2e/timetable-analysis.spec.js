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

test("Timetable Analyze menu starts a cancellable worker", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const entries = window.APP.ribbon.menus.find(menu => menu.key === "timetable").build();
    const analyze = entries.find(entry => entry.label === "Analyze");
    analyze.sub.find(entry => entry.label === "Analyze by generation").run();
    const sheet = document.querySelector(".chrx-relation-test");
    if (!sheet.querySelector("progress") || sheet.querySelector("button").textContent !== "Cancel") {
      throw new Error("Missing progress or cancellation");
    }
    sheet.querySelector("button").click();
  });
  await expect(page.getByRole("dialog", { name: "Analyze by generation" })).toHaveCount(0);
});
