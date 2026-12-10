import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("M3-1: school toolbar actions reach their dialogs", async ({ page }) => {
  await loadDemoSchool(page);

  if (await page.locator("#chrx-shell.is-fullscreen").count()) {
    await page.getByRole("button", { name: "Toggle fullscreen editor" }).click();
  }
  const toolbar = page.getByRole("toolbar", { name: "Entity toolbar" });
  await toolbar.getByTitle("Test", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Test the timetable", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  const generate = page.locator(".csu-dialog").filter({
    has: page.getByRole("heading", { name: "Generate timetable", exact: true }),
  });
  await toolbar.getByTitle("Generate in cloud", { exact: true }).click();
  await expect(generate).toBeVisible();
  await expect(generate.locator('input[name="algorithm"][value="cloud"]')).toBeChecked();
  await expect(generate.getByText("Run on cloud", { exact: true })).toBeVisible();
  await generate.getByRole("button", { name: "Cancel", exact: true }).click();

  await toolbar.getByTitle("Generate", { exact: true }).click();
  await expect(generate).toBeVisible();
  await expect(generate.locator('input[name="algorithm"][value="browser"]')).toBeChecked();
  await generate.getByRole("button", { name: "Cancel", exact: true }).click();

  await toolbar.getByTitle("Verification", { exact: true }).click();
  const verification = page.getByRole("dialog", { name: "Verification and suggested fixes" });
  await expect(verification).toBeVisible();
  await verification.getByRole("button", { name: "Close", exact: true }).click();

  await toolbar.getByTitle("Print preview", { exact: true }).click();
  await expect(page.locator(".chrx-preview-overlay")).toBeVisible();
});

test("M3: toolbar cloud generation shows the browser fallback after a 503", async ({ page }) => {
  await loadDemoSchool(page);
  const cloudUrl = "https://mock-cloud-503.example";
  const startUrl = `${cloudUrl}/solve/start`;
  await page.route(startUrl, (route) => route.fulfill({ status: 503, body: "Service Unavailable" }));
  await page.evaluate(url => { window.CHRONEXA_BACKEND_URL = url; }, cloudUrl);

  if (await page.locator("#chrx-shell.is-fullscreen").count()) {
    await page.getByRole("button", { name: "Toggle fullscreen editor" }).click();
  }
  const toolbar = page.getByRole("toolbar", { name: "Entity toolbar" });
  await toolbar.getByTitle("Generate in cloud", { exact: true }).click();
  const response = page.waitForResponse(startUrl);
  await page.getByRole("button", { name: "Build timetable", exact: true }).click();
  expect((await response).status()).toBe(503);

  const progress = page.getByRole("dialog", { name: "Building your timetable…" });
  await expect(progress.getByText("The cloud solver is temporarily unavailable — running on your device instead.")).toBeVisible();
});

test("M3-2: ribbon applies view changes and offers working cloud generation", async ({ page }) => {
  await loadDemoSchool(page, { view: "overview" });
  // The modern shell hides the classic ribbon. Reveal its real buttons to
  // exercise their actual click handlers without opening menus through JS.
  await page.addStyleTag({ content: ".chrx-shell #chrx-ribbon { display: block; }" });
  const ribbon = page.locator("#chrx-ribbon");
  const menu = page.locator(".chrx-menu-panel:visible");
  const choose = (label) => menu.getByRole("menuitem").filter({
    has: page.getByText(label, { exact: true }),
  }).click();

  await ribbon.locator('[data-menu="view"]').click();
  await expect(menu.getByText("Density", { exact: true })).toHaveCount(0);
  const row = page.locator("#editor-root .chrx-row:not(.chrx-row-head)").first();
  const before = await row.evaluate(el => el.getBoundingClientRect().height);
  await choose("125%");
  await expect.poll(() => row.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThan(before);

  await ribbon.locator('[data-menu="view"]').click();
  await choose("Teacher");
  await expect(page.locator("#editor-color-by")).toHaveText("Colour: Teacher");

  await ribbon.locator('[data-menu="files"]').click();
  await expect(menu.getByText("Back", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await ribbon.locator('[data-menu="ai"]').click();
  await expect(menu.getByText("AI assist", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await ribbon.locator('[data-menu="timetable"]').click();
  await choose("Generate in cloud");
  await expect(page.getByText("Run on cloud", { exact: true })).toBeVisible();
  await expect(page.locator('input[name="algorithm"][value="cloud"]')).toBeChecked();
});
