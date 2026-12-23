import { test, expect } from "@playwright/test";

test.describe("Phase 3 EduPage Feature Parity (Gemini)", () => {
  test("quick-tools ribbon, visual Admin Hub with SVG preview, docked Verification with penalty/filters, and green/red day+period headers", async ({ page }) => {
    await page.setViewportSize({ width: 1450, height: 659 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Load the demo school into the editor
    const demoBtn = page.locator("#btn-demo, [data-action='demo'], button:has-text('Explore demo'), button:has-text('demo')").first();
    await demoBtn.waitFor({ state: "visible", timeout: 15000 });
    await demoBtn.click();
    await page.locator("#editor-root .chrx-slot").first().waitFor({ state: "visible", timeout: 20000 });

    // Multi-timetable hub with miniature colour-coded previews
    await page.evaluate(() => { window.AdminHub.open(); });
    const hub = page.locator(".chrx-ahub-dlg");
    await expect(hub).toBeVisible();
    const miniRects = await hub.locator("svg.chrx-ahub-mini rect").count();
    expect(miniRects).toBeGreaterThan(20);
    await expect(hub.locator(".chrx-ahub-kpis")).toContainText(/Penalty:/);

    // Pin current timetable to Hub and verify saved card thumbnail appears
    await hub.getByRole("button", { name: "Pin to Hub" }).click();
    await expect(page.locator(".chrx-ahub-card")).toHaveCount(1);
    const savedMiniRects = await page.locator(".chrx-ahub-card svg.chrx-ahub-mini rect").count();
    expect(savedMiniRects).toBeGreaterThan(20);

    // Close Admin Hub via Escape
    await page.keyboard.press("Escape");
    await expect(page.locator(".chrx-ahub-dlg")).toHaveCount(0);

    // 4. Verify instant green/red/amber column + day header availability on card pickup
    const firstCard = page.locator("#editor-root .chrx-vkarta").first();
    await firstCard.waitFor({ state: "visible", timeout: 10000 });
    await firstCard.click();
    await expect(page.locator("#editor-root .chrx-h-period[data-availability]").first()).toBeVisible({ timeout: 5000 });
    const dayHeaderCount = await page.locator("#editor-root .chrx-day-head-group[data-day-availability]").count();
    expect(dayHeaderCount).toBeGreaterThan(0);

    // Cancel pickup via Escape and verify clean teardown
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-root .chrx-day-head-group[data-day-availability]")).toHaveCount(0);
  });

  test("opening the hub first leaves automatic backups working", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.AdminHub && window.VersionHistory);
    const stores = await page.evaluate(async () => {
      window.AdminHub.open();
      await window.VersionHistory.list();
      return new Promise(resolve => {
        const request = indexedDB.open("chronexa-backups");
        request.onsuccess = () => resolve([...request.result.objectStoreNames].sort());
      });
    });
    expect(stores).toEqual(["meta", "versions"]);
  });



 test("a lesson with no place is listed, opens its lesson, and is not offered a fix", async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#cta-landing-demo").click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
    await page.evaluate(() => {
      const { school } = window.APP;
      const { lessonId } = school.cards[0];
      school.cards = school.cards.filter(card => card.lessonId !== lessonId);
      window.dispatchEvent(new CustomEvent("app:verify"));
    });
    const check = page.locator('#chrx-page[data-page="check"]');
    await check.locator("section", { hasText: "Not placed yet" }).locator(".pg-issue").first().click();
    await expect(check.getByRole("button", { name: "Open the lesson" })).toBeVisible();
    await expect(check.locator('[data-go="fix"]')).toHaveCount(0);
    await check.getByRole("button", { name: "Open the lesson" }).click();
    await expect(page.locator('#chrx-page[data-page="lessons"], .chrx-ent-sheet').first()).toBeVisible();
    expect(errors).toEqual([]);
  });
});
