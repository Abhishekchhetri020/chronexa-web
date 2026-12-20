import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// P2-4.1: Generate keeps its default path short; Complexity, Conditions and
// the engine sit together behind More options.
// P2-6.1: print preview break headers fit their columns; class-report
// subject sits centred in its cell (classic layout).

test("More options reveals Complexity and Conditions side by side", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.locator("button.chrx-btn--primary", { hasText: "Generate" }).first().click();
  const dlg = page.locator(".csu-prelaunch");
  await expect(dlg).toBeVisible({ timeout: 10_000 });

  const complexity = dlg.locator('input[name="complexity"]').first();
  const conditions = dlg.locator('input[name="conditions"]').first();
  const advanced = dlg.locator("#csu-advanced");
  await expect.poll(() => advanced.evaluate((el) => el.open)).toBe(false);
  await expect(complexity).toBeHidden();
  await dlg.locator(".csu-advanced__toggle").press("Enter");
  await expect.poll(() => advanced.evaluate((el) => el.open)).toBe(true);
  await expect(complexity).toBeVisible();
  await expect(conditions).toBeVisible();
  await expect(dlg.getByText("Complexity", { exact: true })).toBeVisible();
  await expect(dlg.getByText("Result review", { exact: true })).toBeVisible();

  // Side by side: Conditions sits right of Complexity on the same row band.
  const cBox = await complexity.boundingBox();
  const dBox = await conditions.boundingBox();
  expect(dBox.x).toBeGreaterThan(cBox.x + 100);
  expect(Math.abs(dBox.y - cBox.y)).toBeLessThan(60);

  // It folds away again, and the engine choice stays in plain view.
  await dlg.locator(".csu-advanced__toggle").click();
  await expect(complexity).toBeHidden();
  await expect(dlg.locator("#csu-algo-section")).toBeVisible();
});

test("class print: break headers fit their columns and subject is centred", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
  await page.getByRole("combobox", { name: "Report template" }).selectOption("class");
  await page.waitForTimeout(1500);

  const res = await page.evaluate(() => {
    const ths = [...document.querySelectorAll(".chrx-preview-page th")];
    const breakThs = ths.filter((th) => /break/i.test(th.textContent || ""));
    const overflow = breakThs.map((th) => ({ sw: th.scrollWidth, cw: th.clientWidth, text: th.textContent.trim().slice(0, 20) }));
    const cell = [...document.querySelectorAll(".chrx-pivot-datacell")].find((td) => td.textContent.trim().length > 1);
    let subjCenterOk = null;
    if (cell) {
      const elNode = cell.querySelector("div > *") || cell.firstElementChild;
      const cb = cell.getBoundingClientRect();
      const eb = (elNode || cell).getBoundingClientRect();
      subjCenterOk = Math.abs((eb.x + eb.width / 2) - (cb.x + cb.width / 2)) <= Math.max(18, cb.width * 0.22);
    }
    return { breakHeaders: overflow, subjCenterOk };
  });
  for (const b of res.breakHeaders) {
    expect(b.sw, `break header "${b.text}" overflows its column`).toBeLessThanOrEqual(b.cw + 2);
  }
  expect(res.subjCenterOk).toBe(true);
});
