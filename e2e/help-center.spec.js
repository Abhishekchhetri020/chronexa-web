import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Help Center coverage for today's shipped features: searchable entries
// for parallel subgroups, supervision duties, electives (and friends),
// reachable from the sidebar / guide, phone-friendly at 390px.

async function openHelpCenter(page) {
  const link = page.locator(".chrx-side-link", { hasText: "Help center (search)" }).first();
  if (!(await link.boundingBox())?.width) {
    await page.locator(".chrx-shell-toggle").first().click();
    await expect.poll(async () => (await link.boundingBox())?.width ?? 0).toBeGreaterThan(0);
  }
  await link.click();
  await expect(page.locator(".chrx-help-panel")).toBeVisible({ timeout: 10_000 });
}

test("help center search finds parallel, supervision and electives entries", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await openHelpCenter(page);

  const search = page.locator(".chrx-help-search");
  await search.fill("parallel");
  const parallelItem = page.locator(".chrx-help-item", { hasText: "parallel subgroup" });
  await expect(parallelItem.first()).toBeVisible({ timeout: 10_000 });
  await parallelItem.first().click();
  await expect(page.locator(".chrx-help-detail")).toContainText("Parallel subgroups");

  await search.fill("supervision");
  const dutyItem = page.locator(".chrx-help-item", { hasText: "Supervision duties" });
  await expect(dutyItem.first()).toBeVisible({ timeout: 10_000 });
  await dutyItem.first().click();
  await expect(page.locator(".chrx-help-detail")).toContainText("Needs supervision");

  await search.fill("electives");
  const electivesItem = page.locator(".chrx-help-item", { hasText: "Electives" });
  await expect(electivesItem.first()).toBeVisible({ timeout: 10_000 });
  await electivesItem.first().click();
  await expect(page.locator(".chrx-help-detail")).toContainText("Option blocks");

  // Deep link preselects the topic.
  await page.locator(".chrx-help-close").click();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:help-center", { detail: { topic: "electives" } })));
  await expect(page.locator(".chrx-help-detail")).toContainText("Option blocks");
});

test("help center is phone-friendly at 390px via the guide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-help-guide")));
  await page.locator("#chrx-help-guide-topics").click();
  await expect(page.locator(".chrx-help-panel")).toBeVisible({ timeout: 10_000 });

  const bounds = await page.locator(".chrx-help-panel").boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(overflow).toBeLessThanOrEqual(390);

  await page.locator(".chrx-help-search").fill("electives");
  await expect(page.locator(".chrx-help-item", { hasText: "Electives" }).first()).toBeVisible({ timeout: 10_000 });
  await page.locator(".chrx-help-item", { hasText: "Electives" }).first().click();
  await expect(page.locator(".chrx-help-detail")).toContainText("Option blocks");
});
