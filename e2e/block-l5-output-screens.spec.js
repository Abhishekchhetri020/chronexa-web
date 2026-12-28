import { test, expect } from "@playwright/test";
import { loadDemoSchool, runTool } from "./helpers.js";
import fs from "node:fs";
import path from "node:path";

const SHOT_DIR = path.resolve("docs/neon/ui-shots/l5");
const testInKolkata = test.extend({ timezoneId: "Asia/Kolkata" });


test.describe("Block L5/L6 — Output screens, local-date exports & strict substitutions E2E (real menu clicks)", () => {
  testInKolkata("L5-1: Export every file format uses LOCAL date after midnight IST (2026-11-23, never UTC 2026-11-22), bytes > 0, plain English", async ({ page }) => {
    test.setTimeout(90_000);
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    // 00:30 IST on 2026-11-23 is 19:00 UTC on 2026-11-22 — proves local date is used, not UTC
    await page.clock.install({ time: new Date("2026-11-23T00:30:00+05:30") });
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);

    const expectedLocalDate = await page.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    expect(expectedLocalDate).toBe("2026-11-23");

    const formats = [
      { id: "excel", ext: ".xlsx" },
      { id: "csv",   ext: ".csv" },
      { id: "ics",   ext: ".ics" },
      { id: "html",  ext: ".html" },
      { id: "xml",   ext: ".xml" },
      { id: "png",   ext: ".png" },
    ];

    for (const fmt of formats) {
      await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:export-dialog")));
      const dlg = page.locator('[data-testid="chrx-export-dialog"]');
      await expect(dlg).toBeVisible({ timeout: 5_000 });

      const dlgText = await dlg.innerText();
      expect(dlgText).not.toContain("📤");
      expect(dlgText).not.toMatch(/zero dependencies|zero app chrome|Round-trip XML/i);

      if (fmt.id === "excel") {
        await page.screenshot({ path: path.join(SHOT_DIR, "export-dialog-1440-light.png") });
      }

      await page.locator(`[data-testid="chrx-export-format-${fmt.id}"]`).click();
      if (fmt.id === "png") {
        await page.locator('[data-testid="chrx-export-scope-class"]').click();
      }

      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: 20_000 }),
        page.locator('[data-testid="chrx-export-submit"]').click(),
      ]);
      const fname = download.suggestedFilename();
      expect(fname.endsWith(fmt.ext)).toBe(true);
      expect(fname).toContain("2026-11-23");
      expect(fname).not.toContain("2026-11-22");
      expect(fname.toLowerCase()).toMatch(/sample-school|goenka|chronexa/);

      const dlPath = await download.path();
      expect(dlPath).toBeTruthy();
      expect(fs.statSync(dlPath).size).toBeGreaterThan(100);
    }

    expect(errors).toEqual([]);
  });

  test("L5-3: Print preview (dark prints white), Focus board nowrap, Version History in-app confirm + Compare/What changed, 390px All classes, School settings persist", async ({ page }) => {
    test.setTimeout(90_000);
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));

    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);

    // L6 item 6: at 1440 with sidebar open, "Focus board" button in overview stays on ONE line
    const allClassesBtn = page.locator('.chrx-focus-boardbar__overview');
    if (await allClassesBtn.isVisible().catch(() => false)) {
      await allClassesBtn.click();
      await page.waitForTimeout(150);
    }
    await page.locator('[data-menu="view"]').click();
    const focusBtnBox = await page.locator('.chrx-view-tools button:has-text("Focus board")').first().boundingBox();
    expect(focusBtnBox).not.toBeNull();
    expect(focusBtnBox.height).toBeLessThanOrEqual(40);
    await page.locator('.chrx-view-tools button:has-text("Focus board")').first().click();
    await page.waitForTimeout(150);

    // 1. Pre-launch 2 clashes + progress hides Balance + Result explains earlier conflicts resolved
    await page.locator("#chrx-shell .chrx-slim-main").click();
    await expect(page.locator(".csu-prelaunch")).toBeVisible({ timeout: 5_000 });
    expect(await page.locator("#csu-prelaunch-summary").innerText()).toMatch(/2 clashes/i);

    await page.locator('.chrx-preset-card[data-preset="fast"]').click();
    await page.evaluate(() => {
      const dlg = document.querySelector(".csu-prelaunch");
      if (dlg) dlg.dataset.timeLimitSec = "3";
    });
    await page.locator("#csu-prelaunch-start").click();
    // Verify opaque Balance tile stays hidden when progress renders
    await expect(page.locator("#csu-stat-soft")).toBeHidden();

    await expect(page.locator(".csu-result")).toBeVisible({ timeout: 45_000 });
    expect(await page.locator("#csu-result-status").innerText()).toMatch(/The earlier clashes are gone/i);
    // Discard asks first: "no" keeps the result open, "yes" closes it.
    for (const [choice, visible] of [["no", true], ["yes", false]]) {
      await page.locator("#csu-result-reject").click();
      const ask = page.locator(".chrx-ask");
      await expect(ask).toBeVisible();
      await expect(ask.locator(".chrx-ask__title")).toContainText("Throw this timetable away?");
      await ask.locator(`[data-ask="${choice}"]`).click();
      await expect(page.locator(".csu-result")).toBeVisible({ visible, timeout: 5_000 });
    }

    // 2. Dark mode Print preview prints white paper
    await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
    await page.locator('[data-job="print"]').click();
    await expect(page.locator(".chrx-preview-overlay.is-open .chrx-preview-page").first()).toBeVisible({ timeout: 8_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "print-preview-1440-dark.png") });
    await page.emulateMedia({ media: "print" });
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => getComputedStyle(document.querySelector(".chrx-preview-page")).backgroundColor)).toBe("rgb(255, 255, 255)");
    await page.emulateMedia({ media: "screen" });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // 3. 390px "All classes" zero right-edge overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const boxCheck = await page.evaluate(() => {
      const ov = document.querySelector(".chrx-focus-boardbar__overview");
      const bar = document.querySelector(".chrx-focus-boardbar");
      return {
        innerW: window.innerWidth,
        scrollW: document.documentElement.scrollWidth,
        ovRight: ov ? ov.getBoundingClientRect().right : 0,
        barRight: bar ? bar.getBoundingClientRect().right : 0,
      };
    });
    expect(boxCheck.scrollW).toBeLessThanOrEqual(boxCheck.innerW);
    expect(boxCheck.ovRight).toBeLessThanOrEqual(boxCheck.innerW + 0.5);
    expect(boxCheck.barRight).toBeLessThanOrEqual(boxCheck.innerW + 0.5);
    await page.screenshot({ path: path.join(SHOT_DIR, "editor-390-dark.png") });

    // 4. Version history: "Compare" button, "What changed" heading, in-app confirm dialog on Restore (Escape cancels)
    await page.setViewportSize({ width: 1440, height: 900 });
    await runTool(page, "Earlier versions");
    const vh = page.locator('#chrx-version-history, .chrx-vh-panel').first();
    await expect(vh).toBeVisible({ timeout: 5_000 });
    const compareBtn = vh.locator('[data-vh-act="diff"]').first();
    await expect(compareBtn).toHaveText("Compare");
    await compareBtn.click();
    await expect(vh).toContainText("What changed");
    await vh.locator('[data-vh-act="back"]').click();
    await vh.locator('[data-vh-act="restore"]').first().click();
    const confirmBox = page.locator(".chrx-vh-confirm-scrim [role='alertdialog']");
    await expect(confirmBox).toBeVisible({ timeout: 3_000 });
    await page.keyboard.press("Escape");
    await expect(confirmBox).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOT_DIR, "version-history-1440-dark.png") });
    await page.keyboard.press("Escape");

    // 5. Publish dialog via sidebar click
    await runTool(page, "Publish timetable…");
    await expect(page.locator('[data-testid="chrx-pub-dialog"]')).toBeVisible({ timeout: 5_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "publish-1440-dark.png") });
    await page.keyboard.press("Escape");

    // 6. The school's name is changed on the School day page and is still there after a reload
    await page.evaluate(() => window.ChrxPages.open("bells"));
    await page.locator('#chrx-page [data-in="schoolName"]').fill("Oakridge Academy L6");
    await page.locator('#chrx-page [data-in="schoolName"]').press("Enter");
    await page.locator("#chrx-page").getByRole("button", { name: /^Save/ }).first().click();
    await page.waitForTimeout(300);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.APP?.school?.schoolName === "Oakridge Academy L6", { timeout: 15_000 });

    expect(errors).toEqual([]);
  });
});
