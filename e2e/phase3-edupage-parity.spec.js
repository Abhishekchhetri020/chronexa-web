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

    // 1. Verify Phase 3 responsive quick-tools in menubar
    for (const key of ["admin-hub", "buildings", "assign-rooms", "lock-all", "unlock-all", "improve", "analyze"]) {
      const btn = page.locator(`.chrx-menubar__quick [data-quick-tool="${key}"]`);
      await expect(btn).toBeVisible();
    }

    // 2. Verify Visual Multi-Timetable Admin Hub with miniature color-coded SVG preview
    await page.locator('[data-quick-tool="admin-hub"]').click();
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

    // 3. Verify upgraded Non-Modal Docked Verification Panel (Penalty + Filters)
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:verify")));
    const vpro = page.locator(".chrx-vpro-panel");
    await expect(vpro).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/chrx-vpro-docked/);
    await expect(vpro.locator(".chrx-vpro-summary")).toContainText(/Penalty \d+/);
    await expect(vpro.locator('.chrx-vpro-filter-btn[data-filter="all"]')).toBeVisible();
    await expect(vpro.locator('.chrx-vpro-filter-btn[data-filter="hard"]')).toBeVisible();
    await expect(vpro.locator('.chrx-vpro-filter-btn[data-filter="soft"]')).toBeVisible();
    await vpro.locator('.chrx-vpro-filter-btn[data-filter="hard"]').click();
    await expect(vpro.locator('.chrx-vpro-filter-btn[data-filter="hard"]')).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator(".chrx-vpro-panel")).toHaveCount(0);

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

  test("quick tools never run off the screen", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#cta-landing-demo").click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
    for (const width of [1000, 1081, 1100, 1241, 1280, 1421, 1440, 2000]) {
      await page.setViewportSize({ width, height: 800 });
      const cut = await page.evaluate(() => {
        const line = document.querySelector(".chrx-menubar__quick").getBoundingClientRect();
        return [...document.querySelectorAll(".chrx-quick-pill")].filter(pill => {
          const box = pill.getBoundingClientRect();
          if (!box.width || box.top >= line.bottom) return false; // on the hidden line
          return [box.left + 2, box.right - 3].some(x =>
            document.elementFromPoint(x, box.top + box.height / 2) !== pill);
        }).map(pill => pill.textContent);
      });
      expect(cut, `at ${width}px`).toEqual([]);
    }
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

  test("the checking panel stops rescanning when a scan is slow", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#cta-landing-demo").click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
    const summary = (slowMs) => page.evaluate(async (slow) => {
      const check = window.SolverConstraints.checkPlacement;
      let first = true;
      window.SolverConstraints.checkPlacement = (...args) => {
        if (first) { first = false; const end = performance.now() + slow; while (performance.now() < end); }
        return slow ? { hard: [], soft: [] } : check(...args);
      };
      const school = { ...window.APP.school, cards: window.APP.school.cards.slice(0, 20) };
      window.VerificationPro.open(school);
      window.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards" } }));
      await new Promise(resolve => setTimeout(resolve, 600));
      const text = document.querySelector(".chrx-vpro-summary").textContent;
      window.SolverConstraints.checkPlacement = check;
      document.querySelector(".chrx-vpro-close").click();
      return text;
    }, slowMs);
    expect(await summary(300)).toContain("Press Re-scan");
    expect(await summary(0)).toContain("violation(s) found");
  });

  test("a finding without a card is listed and can be clicked safely", async ({ page }) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#cta-landing-demo").click();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
    await page.evaluate(() => {
      const { school } = window.APP;
      const { lessonId } = school.cards[0];
      school.cards = school.cards.filter(card => card.lessonId !== lessonId);
      window.VerificationPro.open(school);
    });
    const row = page.locator(".chrx-vpro-group-body .chrx-vpro-row", { hasText: "sessions scheduled" }).first();
    await row.click();
    await expect(row).toHaveClass(/is-selected/);
    await expect(row.getByRole("button", {name:"Show class"})).toBeVisible();
    await expect(row.getByRole("button", {name:"Suggest fix"})).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
