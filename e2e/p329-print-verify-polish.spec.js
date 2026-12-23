import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("p329 visual item 6: sans print title, plain 1..7 period headers, verification dock sidebar offset", () => {
  test("class print title is bold sans-serif and period headers use plain 1..7 numbers", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
    await page.getByRole("combobox", { name: "Report template" }).selectOption("class");
    await page.locator(".chrx-preview-overlay.is-open .chrx-pivot-datacell").first().waitFor({ timeout: 10_000 });

    const headerInfo = await page.evaluate(() => {
      const titleEl = document.querySelector('.chrx-preview-page [data-chrx-scope]');
      const cs = titleEl ? getComputedStyle(titleEl) : null;
      const ths = [...document.querySelectorAll(".chrx-preview-page thead th")];
      const periodLabels = ths
        .map((th) => (th.firstElementChild ? th.firstElementChild.textContent.trim() : ""))
        .filter((t) => /^\d+/.test(t));
      const ordinalHits = periodLabels.filter((t) => /^\d+(?:st|nd|rd|th)$/i.test(t));
      return {
        titleText: titleEl ? titleEl.textContent.trim() : null,
        titleWeight: cs ? Number(cs.fontWeight) : 0,
        titleStyle: cs ? cs.fontStyle : null,
        titleFamily: cs ? cs.fontFamily : null,
        periodLabels,
        ordinalHits,
      };
    });

    expect(headerInfo.titleText).toBeTruthy();
    expect(headerInfo.titleWeight).toBeGreaterThanOrEqual(700);
    expect(headerInfo.titleStyle).toBe("normal");
    expect(headerInfo.titleFamily).toMatch(/sans-serif|system-ui|-apple-system/i);
    expect(headerInfo.titleFamily).not.toMatch(/Fraunces|(?<!-)serif/i);
    expect(headerInfo.periodLabels.slice(0, 7)).toEqual(["1", "2", "3", "4", "5", "6", "7"]);
    expect(headerInfo.ordinalHits).toEqual([]);
  });


});
