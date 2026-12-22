import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Phase 2 Speed Engine Benchmark", () => {
  test.use({ viewport: { width: 1450, height: 659 } });

  test("measures cold render and perspective-switch timings", async ({ page }) => {
    await loadDemoSchool(page, { view: null });
    await page.waitForSelector(".chrx-slim-tabs [data-view]", { timeout: 10000 });

    const timings = await page.evaluate(() => {
      const host = document.getElementById("editor-root");
      const clickTab = (pers) => {
        const btn = document.querySelector(`.chrx-slim-tabs [data-view="${pers}"]`);
        const t0 = performance.now();
        btn.click();
        // Force style/layout flush so we measure real main-thread + layout cost, not deferred work
        void host.offsetHeight;
        return +(performance.now() - t0).toFixed(2);
      };

      // Cold switches (first visit to each perspective)
      const coldTeachers = clickTab("teacher");
      const coldRooms = clickTab("room");
      const coldSubjects = clickTab("subject");
      const warmClasses = clickTab("class");

      // Warm switches (returning to already-visited perspectives)
      const warmTeachers = clickTab("teacher");
      const warmRooms = clickTab("room");
      const warmClasses2 = clickTab("class");

      // Fresh full render timing (cold render path)
      const tRender0 = performance.now();
      window.Editor.render(host);
      void host.offsetHeight;
      const fullRenderMs = +(performance.now() - tRender0).toFixed(2);

      return {
        coldTeachers,
        coldRooms,
        coldSubjects,
        warmClasses,
        warmTeachers,
        warmRooms,
        warmClasses2,
        fullRenderMs,
      };
    });

    console.log("PHASE2_TIMINGS:", JSON.stringify(timings));
    expect(timings.fullRenderMs).toBeLessThan(1500);
  });
});
