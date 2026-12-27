import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Public launch", () => {
  // Blocking registration injects a Playwright warning and skips the real first visit.
  test.use({ serviceWorkers: "allow" });

  test("console tour through demo, main dialogs and Quick generation", async ({ page }) => {
    test.setTimeout(180_000);
    const issues = [];
    page.on("pageerror", error => issues.push(error.stack || error.message));
    page.on("console", message => {
      if (["warning", "error"].includes(message.type())) {
        issues.push(`${message.type()} ${message.location().url} ${message.text()}`);
      }
    });
    // Let first install take control and complete the app's one-time reload.
    await page.goto("/");
    await page.waitForFunction(() => navigator.serviceWorker.controller && performance.getEntriesByType("navigation")[0].type === "reload");
    await loadDemoSchool(page, { view: null });
    // Every page of the app, one after the other, without a warning or an error.
    for (const kind of ["subjects", "classes", "classrooms", "teachers", "lessons", "bells", "rules", "check", "substitutions", "reports", "print", "start", "help", "versions"]) {
      await test.step(kind, async () => {
        await page.evaluate(k => { window.ChrxPages.open(k); }, kind);
        await expect(page.locator(kind === "print" ? ".chrx-preview-overlay.is-open .chrx-preview-page" : kind === "versions" ? "#chrx-version-history h1" : `#chrx-page[data-page="${kind}"] h1`).first()).toBeVisible();
        await page.locator('[data-job="timetable"]').click();
        await expect(page.locator("#chrx-page:visible, .chrx-preview-overlay:visible")).toHaveCount(0);
      });
    }
    await page.getByRole("button", { name: "Generate", exact: true }).first().click();
    await page.locator('[data-preset="fast"]').click();
    await page.locator("#csu-prelaunch-start").click();
    await expect(page.locator(".csu-result")).toBeVisible({ timeout: 90_000 });
    expect(issues).toEqual([]);
  });
});

test("a missing link returns to the start screen with working file and new actions", async ({ page, request }) => {
  // Reproduce Pages' custom 404 response on a plain static test server.
  const fallback = await request.get("/404.html");
  await page.route("**/missing/link", route => route.fulfill({ response: fallback, status: 404 }));
  await page.goto("/missing/link", { waitUntil: "commit" });
  await expect(page).toHaveURL("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await expect(page.locator("#cta-landing-demo")).toHaveAccessibleName("Try the sample");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#start-open-card").click();
  expect(await (await chooser).element().getAttribute("id")).toBe("xml-file");
  await page.getByRole("button", { name: "New timetable", exact: true }).click();
  await expect(page.getByRole("button", { name: /Blank: I will set up everything/i })).toBeVisible();
});
