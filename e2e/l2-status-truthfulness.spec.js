import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Lane L2 — status truthfulness on the stock demo (102 hard violations, all placed).
// B1: chip must read "All placed · N conflicts" (warning style) and open Verification.
// B9: Suggest-fix shows an explicit Apply proposal + hint; applying re-runs verification.
// B17: footer buttons stay inside the dialog; the toast hides while the modal is open.

test("B1: the tray and the bar say the same number of clashes as Check", async ({ page }) => {
  await loadDemoSchool(page);
  const chip = page.locator("#editor-unplaced-count"), bar = page.locator("#chrx-clash");
  // The recount waits a moment and then reads about 950 cards.
  await expect(chip).toContainText(/clash/i, { timeout: 30_000 });
  await expect(chip).toHaveText(/all placed/i);
  await expect(chip).toHaveClass(/is-conflict/);
  await expect(chip).toHaveAttribute("role", "button");
  const n = s => Number(s.match(/(\d+)\s+clash/)?.[1]);
  const said = n(await chip.innerText());
  expect(said).toBeGreaterThan(0);
  expect(n(await bar.innerText())).toBe(said);
  await chip.click();
  const check = page.locator('#chrx-page[data-page="check"]');
  await expect(check.locator("h1")).toHaveText(`${said} clashes`);
  await page.keyboard.press("Escape");
  await expect(page.locator("#chrx-page")).toHaveCount(0);
});

test("B9: a fix is shown before it is made, and making it lowers the count", async ({ page }) => {
  await loadDemoSchool(page);
  // Three real teacher clashes: a single lesson moved onto one its teacher already has.
  await page.evaluate(() => {
    const A = window.APP, L = A.school._idx.lessonById;
    A.mutate("e2e: make clashes", (school) => {
      let made = 0;
      const single = school.cards.filter((c) => (L[c.lessonId]?.periodsPerCard | 0) <= 1);
      for (const a of single) {
        if (made >= 3) break;
        const t = (L[a.lessonId].teacherIds || [])[0];
        const b = single.find((c) => c !== a && c.day === a.day && c.period !== a.period &&
          (L[c.lessonId].teacherIds || []).includes(t) && !(L[c.lessonId].classIds || []).some((x) => L[a.lessonId].classIds.includes(x)));
        if (b && !b._moved) { b.period = a.period; b._moved = true; made++; }
      }
    });
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:verify")));
  const check = page.locator('#chrx-page[data-page="check"]'), count = () => page.evaluate(() => window.VerificationPro.countClashes(window.APP.school));
  const before = await count();
  expect(before).toBeGreaterThan(2);
  await expect(check.locator(".pg-issue").first()).toBeVisible();
  // Some clashes have no single fix, and say so; walk to one that has.
  const rows = check.locator(".pg-issue.is-bad"), n = await rows.count();
  let fixed = false;
  for (let i = 0; i < n && !fixed; i++) {
    await rows.nth(i).click();
    const fix = check.locator(".pg-fix");
    await expect(fix.locator("h3").first()).toHaveText(/^Best fix: (move|swap) |^No single change puts this right$/);
    const cards = await page.evaluate(() => JSON.stringify(window.APP.school.cards));
    if (!await fix.locator('[data-go="fix"]').count()) continue;
    // Looking at a fix changes nothing.
    expect(await page.evaluate(() => JSON.stringify(window.APP.school.cards))).toBe(cards);
    await fix.locator('[data-go="fix"]').click();
    fixed = true;
  }
  expect(fixed).toBe(true);
  await expect.poll(count, { timeout: 15_000 }).toBeLessThan(before);
});
