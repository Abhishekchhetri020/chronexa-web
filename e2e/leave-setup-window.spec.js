import { expect, test } from "@playwright/test";

test("a toolbar button leaves the open setup window and shows its own page", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  const go = (name) => page.locator(".chrx-jobs button").filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click();
  const open = page.locator("body > .csu-backdrop.is-open");
  for (const [from, to] of [["Generate", "Reports"], ["Test", "Rules"], ["Cloud", "Timetable"]]) {
    await go(from);
    await expect(open).toHaveCount(1);
    await go(to);
    await expect(open).toHaveCount(0);
    await expect(page.locator(".chrx-jobs [aria-current]")).toHaveText(to);
  }
  await go("Test");
  await go("Generate");
  await expect(open).toHaveCount(1);
  await expect(open.locator("h2").first()).toHaveText("Generate timetable");
});
