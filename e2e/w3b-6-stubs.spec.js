import { test, expect } from "@playwright/test";
import { loadDemoSchool, openList, runTool } from "./helpers.js";

test.describe("Lane W3b-6: Remove 'Coming soon' stubs & wire dead affordances", () => {
  test.beforeEach(async ({ page }) => {
    await loadDemoSchool(page);
  });

test("All tools has nothing that is not ready, and none of the old empty entries", async ({ page }) => {
    await page.locator("#chrx-menu-button").click();
    const tools = page.locator("#chrx-palette");
    await tools.getByText("Less often").click();
    await expect(tools.getByRole("button", { name: "Print settings" })).toBeVisible();
    await expect(tools).not.toContainText(/coming soon|not wired|Preferences \(account\)|Display settings/i);
  });

test("Print settings opens its form", async ({ page }) => {
    await runTool(page, "Print defaults…");
    await expect(page.locator(".chrx-ent-sheet, .chrx-ent-standalone").first()).toBeVisible();
  });

  test("Lessons specification Change dialog has no dead 'Group' option or 'coming soon' stubs", async ({ page }) => {
    // Open Lessons dialog
    await openList(page, "lessons");
    const lessonsDialog = page.locator(".chrx-ent-dialog");
    await expect(lessonsDialog).toBeVisible();

    // Select first lesson row in table
    const firstRow = lessonsDialog.locator(".chrx-ent-tr").first();
    await firstRow.click();

    // Click Change button in sidebar
    const changeBtn = lessonsDialog.locator('.chrx-ent-btn[data-act="change"]');
    await changeBtn.click();

    // Verify Change sub-sheet is visible
    const subSheet = page.locator(".chrx-ent-subsheet-scrim, .chrx-ent-sheet");
    await expect(subSheet.first()).toBeVisible();

    const subSheetText = (await subSheet.first().textContent()) || "";
    expect(subSheetText).not.toContain("Group");
    expect(subSheetText.toLowerCase()).not.toContain("coming soon");
    expect(subSheetText.toLowerCase()).not.toContain("not wired");

    // Ensure working bulk fields are listed
    expect(subSheetText).toContain("Available classrooms");
    expect(subSheetText).toContain("Subject");
    expect(subSheetText).toContain("Teachers");
    expect(subSheetText).toContain("Count");

    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
  });

  test("Row context menu has zero stubs, Time off and Test actions work", async ({ page }) => {
    // Switch to Overview if in Focus Board so full rows are visible
    const overviewBtn = page.locator('[data-focus-nav="overview"]');
    if (await overviewBtn.isVisible()) {
      await overviewBtn.click();
    }

    const firstRowLabel = page.locator(".chrx-row:not(.chrx-row-head) .chrx-rowlabel").first();
    await expect(firstRowLabel).toBeVisible();

    // Right click row label to open row context menu
    await firstRowLabel.click({ button: "right" });
    const ctxMenu = page.locator("#chrx-row-ctx");
    await expect(ctxMenu).toBeVisible();

    const menuText = (await ctxMenu.textContent()) || "";
    expect(menuText.toLowerCase()).not.toContain("coming soon");
    expect(menuText.toLowerCase()).not.toContain("not wired");

    // Click "Time off"
    const timeOffBtn = ctxMenu.locator("button", { hasText: "Time off" });
    await timeOffBtn.click();

    // Verify Time off matrix dialog / sheet opened
    const timeOffDialog = page.locator(".chrx-timeoff-body, .chrx-ent-tomatrix");
    await expect(timeOffDialog.first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.locator(".chrx-ent-dialog")).not.toBeVisible();

    // Right click row label again to test "Test" action
    await firstRowLabel.click({ button: "right" });
    await expect(ctxMenu).toBeVisible();

    const testBtn = ctxMenu.locator("button", { hasText: "Test" });
    await testBtn.click();

    // Verify Solver Test confirm dialog opened
    const testDialog = page.locator(".csu-confirm, #csu-test-go");
    await expect(testDialog.first()).toBeVisible();
  });
});
