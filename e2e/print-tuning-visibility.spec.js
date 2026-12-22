import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const CONTROLS = ".chrx-preview-controls";
const PAGE = ".chrx-preview-doc .chrx-preview-page";

async function openClassReport(page) {
  await loadDemoSchool(page);
  await page.evaluate(() => document.getElementById("chrx-pwa-banner")?.remove());
  await page.evaluate(() => window.dispatchEvent(new Event("app:print-preview")));
  await expect(page.locator(".chrx-preview-overlay.is-open")).toBeVisible();
  await page.selectOption(`${CONTROLS} select`, "class");
  await expect(page.locator(PAGE)).toBeVisible();
}

test("'Show in each box' hides and brings back names, and changing the letter size keeps the choice", async ({ page }) => {
  await openClassReport(page);

  const subjects = page.locator(`${PAGE} [data-chrx-el="subject"]`);
  const teachers = page.locator(`${PAGE} [data-chrx-el="teacher"]`);
  await expect(subjects.first()).toBeVisible();
  await expect(teachers.first()).toBeVisible();

  const subjectToggle = page.getByRole("group", { name: "Show in each box" }).getByRole("button", { name: "Subject", exact: true });
  await subjectToggle.click();
  await expect(page.locator(`${PAGE} [data-chrx-el="subject"]`)).toHaveCount(0);
  await expect(teachers.first()).toBeVisible();
  expect(await page.evaluate(() =>
    window.APP.activePrintReport?.elementStyles?.find((row) => row.key === "subject")?.enabled
  )).toBe(false);

  await subjectToggle.click();
  await expect(subjects.first()).toBeVisible();

  const teacherToggle = page.getByRole("group", { name: "Show in each box" }).getByRole("button", { name: "Teacher", exact: true });
  await teacherToggle.click();
  await expect(page.locator(`${PAGE} [data-chrx-el="teacher"]`)).toHaveCount(0);
  await page.locator(CONTROLS).getByText("More layout choices").click();
  await page.locator(CONTROLS).getByRole("button", { name: /^Letters and borders/ }).click();
  await page.locator('#chrx-preview-tuning input[type="range"]').nth(1).fill("12");
  await expect(page.locator(`${PAGE} [data-chrx-el="teacher"]`)).toHaveCount(0);
  await expect(subjects.first()).toBeVisible();

  await teacherToggle.click();
  await expect(teachers.first()).toBeVisible();
});
