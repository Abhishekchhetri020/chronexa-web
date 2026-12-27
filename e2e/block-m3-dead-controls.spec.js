import { test, expect } from "@playwright/test";
import { loadDemoSchool, runTool } from "./helpers.js";

test("M3-1: school toolbar actions reach their dialogs", async ({ page }) => {
  await loadDemoSchool(page);

  await runTool(page, "Test…");
  await expect(page.getByRole("heading", { name: "Test the timetable", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  const generate = page.locator(".csu-dialog").filter({
    has: page.getByRole("heading", { name: "Generate timetable", exact: true }),
  });
  // One dialog with every solver; each entry preselects its own.
  const online = page.locator(".csu-dialog").filter({
    has: page.getByRole("heading", { name: "Generate in cloud", exact: true }),
  });
  await runTool(page, "Generate in cloud");
  await expect(online).toBeVisible();
  await expect(online.locator('input[name="algorithm"][value="cloud"]')).toBeChecked();
  await expect(online.getByText("Run on cloud", { exact: true })).toBeVisible();
  await online.getByRole("button", { name: "Cancel", exact: true }).click();

  await runTool(page, "Generate");
  await expect(generate).toBeVisible();
  await expect(generate.locator('input[name="algorithm"][value="auto"]')).toBeChecked();
  await generate.getByRole("button", { name: "Cancel", exact: true }).click();

  await runTool(page, "Verification");
  await expect(page.locator('#chrx-page[data-page="check"]')).toBeVisible();

  await runTool(page, "Print preview…");
  await expect(page.locator(".chrx-preview-overlay.is-open .chrx-preview-page").first()).toBeVisible();
});

test("M3: toolbar cloud generation stops and says why after a 503", async ({ page }) => {
  await loadDemoSchool(page);
  const cloudUrl = "https://mock-cloud-503.example";
  const startUrl = `${cloudUrl}/solve/start`;
  await page.route(startUrl, (route) => route.fulfill({ status: 503, body: "Service Unavailable" }));
  await page.evaluate(url => { window.CHRONEXA_BACKEND_URL = url; }, cloudUrl);

  await runTool(page, "Generate in cloud");
  const response = page.waitForResponse(startUrl);
  await page.getByRole("button", { name: "Build timetable", exact: true }).click();
  expect((await response).status()).toBe(503);

  const progress = page.getByRole("dialog", { name: "Online search stopped" });
  await expect(progress.getByText("The online search is unavailable right now.")).toBeVisible();
  await expect(progress.getByText(/\bHTTP\s*\d{3}\b/i)).toHaveCount(0);
  await expect(progress.getByRole("button", { name: "Pause", exact: true })).toBeHidden();
  await expect(progress.getByRole("button", { name: "Search on this computer instead", exact: true })).toBeVisible();
  await expect(page.locator("#csu-result-apply")).toBeHidden();
});

test("M3: toolbar cloud generation keeps Best timetable in the cloud", async ({ page }) => {
  await loadDemoSchool(page);
  const cloudUrl = "https://mock-cloud-best.example";
  const startUrl = `${cloudUrl}/solve/start`;
  await page.route(startUrl, route => route.fulfill({ json: { jobId: "best" } }));
  await page.route(`${cloudUrl}/solve/status/best`, route => route.fulfill({ json: { state: "queued" } }));
  await page.evaluate(url => { window.CHRONEXA_BACKEND_URL = url; }, cloudUrl);

  await runTool(page, "Generate in cloud");
  const generate = page.getByRole("dialog", { name: "Generate in cloud", exact: true });
  await generate.locator('[data-preset="best"]').click();
  await expect(generate.locator("#csu-run-location")).toContainText("Will not switch to this computer on its own.");
  const [request] = await Promise.all([
    page.waitForRequest(request => request.url() === startUrl && request.method() === "POST", { timeout: 5000 }),
    generate.getByRole("button", { name: "Build timetable", exact: true }).click(),
  ]);
  expect(request.postDataJSON()).toMatchObject({ options: { mode: "best" } });
});

test("M3: cloud generation stops after repeated polling failures and cancels the online job", async ({ page }) => {
  await loadDemoSchool(page);
  const cloudUrl = "https://mock-cloud-poll.example";
  const jobId = "poll-failure";
  const statusUrl = `${cloudUrl}/solve/status/${jobId}`;
  const cancelUrl = `${cloudUrl}/solve/cancel/${jobId}`;
  const progressByPoll = [123, null, 246, 369];
  let polls = 0;
  const cancellations = [];
  await page.route(`${cloudUrl}/solve/start`, route => route.fulfill({ json: { jobId } }));
  await page.route(statusUrl, route => {
    const iter = progressByPoll[polls];
    polls++;
    if (iter == null) return route.abort("failed");
    return route.fulfill({
      json: { state: "running", progress: { iter, durationMs: iter * 4 } },
    });
  });
  await page.route(cancelUrl, route => {
    cancellations.push(route.request().method());
    return route.fulfill({ status: 204 });
  });
  await page.evaluate(url => { window.CHRONEXA_BACKEND_URL = url; }, cloudUrl);
  const before = await page.evaluate(() => JSON.stringify(APP.school.cards));

  await runTool(page, "Generate in cloud");
  const generate = page.locator(".csu-dialog").filter({
    has: page.getByRole("heading", { name: "Generate in cloud", exact: true }),
  });
  await expect(generate).toBeVisible();
  await generate.evaluate(dialog => { dialog.dataset.timeLimitSec = "4"; });
  await generate.locator(".csu-advanced__toggle").click();
  await generate.getByLabel("Show summary report after run").uncheck();
  await generate.getByRole("button", { name: "Build timetable", exact: true }).click();

  const progress = page.getByRole("dialog", { name: "Building your timetable…" });
  await expect(progress.locator("#csu-stat-iter")).toHaveText("369");
  await expect(progress.getByRole("button", { name: "Use what we have so far" })).toBeDisabled();
  const stopped = page.getByRole("dialog", { name: "Online search stopped" });
  // A hidden button also passes before the window has stopped, so wait for that first.
  await expect(stopped).toBeVisible({ timeout: 20_000 });
  await expect(stopped.getByRole("button", { name: "Pause", exact: true })).toBeHidden();
  await expect(stopped.getByText("The online search is unavailable right now.")).toBeVisible();
  await expect(stopped.getByText(/\bHTTP\s*\d{3}\b/i)).toHaveCount(0);
  await expect(stopped.getByRole("button", { name: "Search on this computer instead", exact: true })).toBeVisible();
  await expect(page.locator("#csu-result-apply")).toBeHidden();
  expect(await page.evaluate(() => JSON.stringify(APP.school.cards))).toBe(before);
  expect(polls).toBe(progressByPoll.length + 5);
  expect(cancellations).toEqual(["POST"]);
});

test("M3: cancelling cloud generation before start returns retires the late job", async ({ page }) => {
  await loadDemoSchool(page);
  const cloudUrl = "https://mock-cloud-cancel.example";
  const startUrl = `${cloudUrl}/solve/start`;
  const jobId = "late-start";
  const cancelUrl = `${cloudUrl}/solve/cancel/${jobId}`;
  const start = Promise.withResolvers();
  let polls = 0;
  await page.route(startUrl, async route => {
    await start.promise;
    await route.fulfill({ json: { jobId } });
  });
  await page.route(`${cloudUrl}/solve/status/${jobId}`, route => {
    polls++;
    return route.fulfill({ json: { state: "done", result: {} } });
  });
  await page.route(cancelUrl, route => route.fulfill({ status: 204 }));
  await page.evaluate(url => { window.CHRONEXA_BACKEND_URL = url; }, cloudUrl);

  await runTool(page, "Generate in cloud");
  const started = page.waitForRequest(startUrl);
  await page.getByRole("button", { name: "Build timetable", exact: true }).click();
  await started;
  const progress = page.getByRole("dialog", { name: "Building your timetable…" });
  await progress.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(progress).toBeHidden();

  const cancelled = page.waitForResponse(cancelUrl);
  start.resolve();
  expect((await cancelled).request().method()).toBe("POST");
  expect(polls).toBe(0);
  await expect(page.locator(".csu-result")).toBeHidden();
});

test("M3-2: ribbon applies view changes and offers working cloud generation", async ({ page }) => {
  await loadDemoSchool(page, { view: "overview" });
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

  await runTool(page, "Generate in cloud");
  await expect(page.getByText("Run on cloud", { exact: true })).toBeVisible();
  await expect(page.locator('input[name="algorithm"][value="cloud"]')).toBeChecked();
});
