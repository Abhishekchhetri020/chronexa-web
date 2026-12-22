import { test, expect } from "@playwright/test";
import { loadDemoSchool, openMenuSheet } from "./helpers.js";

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
    const toolbar = page.getByRole("navigation", { name: "Specification" });
    const open = async title => { await openMenuSheet(page); await toolbar.getByTitle(title, { exact: true }).click(); };
    async function dismiss(dialog) {
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
    for (const entity of ["Subjects", "Classes", "Classrooms", "Teachers", "Lessons", "Relations"]) {
      await test.step(entity, async () => {
        await open("Open " + entity);
        const key = entity === "Classrooms" ? "classrooms" : entity.toLowerCase();
        await dismiss(page.locator(`.chrx-ent-dialog[data-entity="${key}"]`));
      });
    }
    await open("Verification");
    await dismiss(page.getByRole("dialog", { name: "Verification and suggested fixes" }));
    await open("Print preview");
    await dismiss(page.locator(".chrx-preview-overlay"));
    if (await page.locator("#chrx-shell.is-fullscreen").count()) {
      await page.locator('[data-menu="view"]').click();
      await page.getByRole("button", { name: "Toggle fullscreen editor" }).click();
    }
    const sidebar = page.getByRole("complementary", { name: "Navigation sidebar" });
    if (!await sidebar.isVisible()) await page.getByRole("button", { name: "Toggle sidebar" }).click();
    await sidebar.getByRole("link", { name: "Substitutions" }).click();
    await dismiss(page.locator(".chrx-sub-dialog"));
    await sidebar.getByRole("link", { name: "Statistics", exact: true }).click();
    await dismiss(page.locator(".chrx-stats-panel"));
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
  await expect(page.locator("#cta-landing-demo")).toHaveAccessibleName("Try demo");
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#start-open-card").click();
  expect(await (await chooser).element().getAttribute("id")).toBe("xml-file");
  await page.getByRole("button", { name: "New timetable", exact: true }).click();
  await expect(page.getByRole("button", { name: /Blank — I'll set up everything/i })).toBeVisible();
});
