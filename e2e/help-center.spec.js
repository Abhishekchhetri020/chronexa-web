import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// The Help page finds the features people ask about, by their own words.
const help = page => page.locator('#chrx-page[data-page="help"]');
const ask = (page, topic) => page.evaluate(t => window.dispatchEvent(new CustomEvent("app:help-center", { detail: t ? { topic: t } : {} })), topic);

test("Help finds parallel groups, supervision and electives", async ({ page }) => {
  await loadDemoSchool(page);
  await ask(page);
  const find = help(page).locator("input").first(), first = help(page).locator(".pg-help li").first();
  for (const [word, answer] of [["parallel", /same time/i], ["supervision", /supervis/i], ["electives", /electives/i]]) {
    await find.fill(word);
    await expect(first).toContainText(answer);
  }
  await find.fill("zzzz");
  await expect(help(page).locator(".pg-help li")).toHaveCount(0);
  // A link from elsewhere opens its own answer.
  await ask(page, "electives");
  await expect(help(page)).toContainText("Option blocks");
});

test("Help fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await ask(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await help(page).locator("input").first().fill("electives");
  await expect(help(page).locator(".pg-help li").first()).toBeInViewport();
});
