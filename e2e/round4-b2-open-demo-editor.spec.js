import { test, expect } from "@playwright/test";

test("B2: app:open-demo opens the Editor (step 6) with visible grid like Try demo", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!window.APP && !!window.APP.io?.openDemoFile);

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("app:open-demo"));
  });

  await page.waitForFunction(() => !!window.APP?.school, { timeout: 15000 });
  await page.waitForTimeout(500);

  const state = await page.evaluate(() => {
    const step6 = document.getElementById("step-6");
    const cards = [...document.querySelectorAll("#editor-root .chrx-vkarta")].filter((el) => el.offsetParent !== null);
    return {
      step: window.APP?.step,
      step6Visible: !!step6 && step6.offsetParent !== null && !step6.hidden,
      visibleCards: cards.length,
    };
  });

  expect(state.step).toBe(6);
  expect(state.step6Visible).toBe(true);
  expect(state.visibleCards).toBeGreaterThan(0);
});
