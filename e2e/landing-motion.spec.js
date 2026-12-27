import { test, expect } from "@playwright/test";

const ready = page => page.waitForFunction(() => window.__CHRX_READY__);

test("the doors tell their stories, and one button stops them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ready(page);
  const say = page.locator("[data-week-say]"), day = page.locator(".cx-morning-pic__bar strong");
  await expect(say).toHaveText("1 clash", { timeout: 15_000 });
  await expect(say).toHaveText("No clashes", { timeout: 15_000 });
  await expect(day).not.toHaveText("Monday morning", { timeout: 20_000 });
  await expect(page.locator(".cx-mp-badge")).toHaveText("Covered", { timeout: 15_000 });
  await page.getByRole("button", { name: "Pause the moving pictures" }).click();
  await expect(page.getByRole("button", { name: "Play the moving pictures" })).toBeVisible();
  // The story under way ends, and no other begins.
  await page.waitForTimeout(6500);
  const still = await page.locator("#cx-doors, .cx-doors").first().innerText();
  await page.waitForTimeout(4000);
  expect(await page.locator("#cx-doors, .cx-doors").first().innerText()).toBe(still);
  await page.reload();
  await ready(page);
  await expect(page.getByRole("button", { name: "Play the moving pictures" })).toBeVisible();
});

test("the steps play by themselves until someone chooses", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ready(page);
  await page.locator("#cx-sub").evaluate(el => el.scrollIntoView({ behavior: "instant" }));
  await page.mouse.move(700, 20);
  await expect(page.locator("#sub-tab-board")).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
  await page.locator("#sub-tab-away").click();
  await page.mouse.move(700, 20);
  await page.waitForTimeout(8000);
  await expect(page.locator("#sub-tab-away")).toHaveAttribute("aria-selected", "true");
});

test("with reduced motion everything is there and nothing moves", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await ready(page);
  await expect(page.locator("#cx-motion-toggle")).toBeHidden();
  expect(await page.locator(".will-arrive").count()).toBe(0);
  await page.waitForTimeout(3500);
  await expect(page.locator("[data-week-say]")).toHaveText("Mon to Sat");
});

test("every part below the fold arrives, and no link leads to another site", async ({ page }) => {
  await page.goto("/");
  await ready(page);
  for (const id of ["cx-tt", "cx-sub", "cx-print", "cx-privacy", "cx-faq"]) {
    await page.locator(`#${id}`).evaluate(el => el.scrollIntoView({ behavior: "instant" }));
    const parts = page.locator(`#${id} [data-arrive]`);
    for (let i = 0; i < await parts.count(); i++) {
      await parts.nth(i).scrollIntoViewIfNeeded();
      await expect(parts.nth(i)).toHaveCSS("opacity", "1");
    }
  }
  expect(await page.evaluate(() => [...document.querySelectorAll("a[href]")].filter(a => a.origin !== location.origin).map(a => a.href))).toEqual([]);
});
