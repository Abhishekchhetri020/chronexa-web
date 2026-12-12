import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// P2-4.1: Generate dialog shows Complexity + Conditions uncollapsed.
// P2-6.1: print preview break headers fit their columns; class-report
// subject sits centred in its cell (classic layout).

test("generate dialog shows Complexity and Conditions without expanding More options", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.locator("button.chrx-btn--primary", { hasText: "Generate" }).first().click();
  const dlg = page.locator(".csu-prelaunch");
  await expect(dlg).toBeVisible({ timeout: 10_000 });

  const complexity = dlg.locator('input[name="complexity"]').first();
  const conditions = dlg.locator('input[name="conditions"]').first();
  await expect(complexity).toBeVisible();
  await expect(conditions).toBeVisible();
  await expect(dlg.getByText("Complexity", { exact: true })).toBeVisible();
  await expect(dlg.getByText("Conditions", { exact: true })).toBeVisible();

  // Side by side: Conditions sits right of Complexity on the same row band.
  const cBox = await complexity.boundingBox();
  const dBox = await conditions.boundingBox();
  expect(dBox.x).toBeGreaterThan(cBox.x + 100);
  expect(Math.abs(dBox.y - cBox.y)).toBeLessThan(60);

  // Algorithm stays behind More options: it lives inside the <details>,
  // which starts closed (its own display:none in Best mode is by design).
  const advanced = dlg.locator("#csu-advanced");
  const algoSection = dlg.locator("#csu-algo-section");
  await expect.poll(() => advanced.evaluate((el) => el.open)).toBe(false);
  await expect(algoSection.getByText("Run on this computer")).toBeHidden();
  expect(await algoSection.evaluate((el) => !!el.closest("#csu-advanced"))).toBe(true);
  await dlg.locator(".csu-advanced__toggle").click();
  await expect.poll(() => advanced.evaluate((el) => el.open)).toBe(true);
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
