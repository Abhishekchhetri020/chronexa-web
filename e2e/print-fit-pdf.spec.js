import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// The paper must match the preview, so count the pages of a real PDF.
test.skip(({ browserName }) => browserName !== "chromium", "only Chromium can write a PDF here");

const sheets = (pdf) => (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;

for (const [report, fits] of [["summary", true], ["class", true], ["summary_of_teachers", false]]) {
  test(`fit to page prints ${report} ${fits ? "on as many sheets as the preview shows" : "over more sheets and says so"}`, async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.evaluate(() => {
      APP.printSettings = { ...APP.printSettings, pageSize: "A4", orientation: "landscape", marginMM: 10, fitToPage: true };
      window.dispatchEvent(new CustomEvent("app:print-preview"));
    });
    const select = page.locator(".chrx-preview-overlay select").filter({ has: page.locator(`option[value="${report}"]`) }).first();
    await select.selectOption(report);
    const overlay = page.locator(".chrx-preview-overlay");
    await expect(overlay.locator(".chrx-pp-indicator")).toHaveText(/Page 1 of \d+/);
    const shown = Number((await overlay.locator(".chrx-pp-indicator").textContent()).split(" of ")[1]);
    const badge = await overlay.locator(".chrx-pp-fit").textContent();
    const printed = sheets(await page.pdf({ preferCSSPageSize: true, printBackground: true }));
    if (fits) {
      expect(printed, `preview: ${shown} pages, ${badge}`).toBe(shown);
      expect(badge).toMatch(/^(fits on one page|made smaller to fit)/);
    } else {
      expect(badge).toContain("too big for A4, even at half size");
      expect(printed).toBeGreaterThan(shown);
    }
    // The preview comes back as it was.
    await expect(overlay.locator(".chrx-preview-page")).toHaveCount(1);
  });
}
