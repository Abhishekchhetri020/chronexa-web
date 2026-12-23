import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Lane W3-3: Model Advisor & Statistics with Gap Windows and Exhaustion Table", () => {
  test("Advisor displays model findings, expands offending lessons, and supports reversible ignore", async ({ page }) => {
    await loadDemoSchool(page);

    // Open Advisor
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:advisor")));
    const advPanel = page.locator(".chrx-adv-panel");
    await expect(advPanel).toBeVisible({ timeout: 10_000 });
    await expect(advPanel.locator("h2")).toContainText("Advice");

    // Summary bar shows counts for model checks and suggestions
    const summary = advPanel.locator(".chrx-adv-summary");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText(/thing(s)? to look at/i);
    await expect(summary).toContainText(/suggestion/i);

    // Both sections (Model Checks and Suggestions) should be present
    const modelHeading = advPanel.locator("h3:has-text('Before you generate')");
    await expect(modelHeading).toBeVisible();
    const suggHeading = advPanel.locator("h3:has-text('Ideas you can use now')");
    await expect(suggHeading).toBeVisible();

    // Verify 1-click action buttons appear in the Suggestions section (e.g. Improve)
    const improveBtn = advPanel.locator("button:text-is('Improve')").first();
    await expect(improveBtn).toBeVisible();

    // At least one card is visible
    const cards = advPanel.locator(".chrx-adv-card");
    const count = await cards.count();
    expect(count).toBeGreaterThan(0);

    // Find a card with "Show lessons"
    const showLessonsBtn = advPanel.locator(".chrx-adv-card button:has-text('Show lessons')").first();
    if (await showLessonsBtn.isVisible()) {
      await showLessonsBtn.click();
      const drawer = advPanel.locator(".chrx-adv-lesson-drawer").first();
      await expect(drawer).toBeVisible();
      await expect(drawer.locator("table")).toBeVisible();

      // Toggle off
      const hideLessonsBtn = advPanel.locator(".chrx-adv-card button:has-text('Hide lessons')").first();
      await hideLessonsBtn.click();
      await expect(drawer).toBeHidden();
    }

    // Test reversible Ignore on the first model check card
    const firstModelCard = advPanel.locator(".chrx-adv-card button:has-text('Ignore')").first();
    await firstModelCard.click();

    // Summary should indicate ignored count
    await expect(summary).toContainText(/ignored/i);

    // Toggle "Show ignored checks"
    const showIgnoredCheckbox = advPanel.locator(".chrx-adv-toggle-ignored input[type='checkbox']");
    await showIgnoredCheckbox.check();

    const ignoredCard = advPanel.locator(".chrx-adv-card.is-ignored").first();
    await expect(ignoredCard).toBeVisible();
    await expect(ignoredCard.locator(".chrx-adv-badge--ignored")).toContainText("Ignored");

    // Unignore it
    const unignoreBtn = ignoredCard.locator("button:has-text('Unignore')");
    await unignoreBtn.click();
    await expect(advPanel.locator(".chrx-adv-card.is-ignored")).toHaveCount(0);

    // Close Advisor
    await advPanel.locator(".chrx-adv-close").click();
    await expect(advPanel).toBeHidden();
  });

 test("Reports shows each teacher's week, who waits, and full days", async ({ page }) => {
    await loadDemoSchool(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:statistics")));
    const reports = page.locator('#chrx-page[data-page="reports"]');
    const load = await page.evaluate(() => {
      const S = window.APP.school, t = S.teachers.find(x => x.name === "Mr. Santu");
      return S.lessons.filter(l => l.teacherIds.includes(t.id)).reduce((n, l) => n + l.periodsPerWeek, 0);
    });
    await expect(reports.getByRole("button", { name: `Mr. Santu, ${load} periods a week` })).toBeVisible();
    for (const name of ["Who waits between lessons", "Teachers free in each period", "Full days with no free period"]) {
      await expect(reports.getByRole("heading", { name })).toBeVisible();
    }
  });
});
