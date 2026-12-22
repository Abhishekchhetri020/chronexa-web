import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Phase 1 UI Polish (Gemini)", () => {
  test.use({ viewport: { width: 1450, height: 659 } });

  test("lesson grid button in view, slim empty tray, and card-in-hand cleanup on solve apply", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.waitForSelector(".chrx-slim-matrix", { timeout: 10000 });
    await page.waitForSelector("#pending-strip-root", { state: "attached", timeout: 10000 });

    // 1. The "Lesson grid" button must fit cleanly inside the viewport (and above the bottom tray if visible)
    const railGeometry = await page.evaluate(() => {
      const tab = document.querySelector(".chrx-slim-matrix");
      const tray = document.getElementById("pending-strip-root");
      const tr = tab.getBoundingClientRect();
      const pr = tray.getBoundingClientRect();
      return {
        tabBottom: Math.round(tr.bottom),
        trayTop: Math.round(pr.top),
        trayHeight: Math.round(pr.height),
        viewportH: window.innerHeight,
        hasEmptyClass: tray.classList.contains("is-empty-tray"),
      };
    });
    expect(railGeometry.tabBottom).toBeLessThanOrEqual(railGeometry.viewportH);
    if (railGeometry.trayHeight > 0) {
      expect(railGeometry.tabBottom).toBeLessThanOrEqual(railGeometry.trayTop + 2);
      if (railGeometry.hasEmptyClass) {
        expect(railGeometry.trayHeight).toBeLessThanOrEqual(44);
      }
    }

    // 2. Card-in-hand state clears immediately on app:solve-applied
    const cleared = await page.evaluate(() => {
      document.body.classList.add("chrx-card-in-hand");
      window.dispatchEvent(new CustomEvent("app:solve-applied"));
      return !document.body.classList.contains("chrx-card-in-hand");
    });
    expect(cleared).toBe(true);
  });
});
