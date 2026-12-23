// Shared E2E helpers.

/** Load the bundled demo school and wait for the editor to render cards. */
export async function loadDemoSchool(page, { view = "focus" } = {}) {
  // The editor remembers its last view and opens on All classes by default.
  // Most specs were written for (and exercise) the Focus board, so they pin
  // it; pass { view: null } to see the real first-run default.
  if (view) await page.addInitScript((v) => { try { localStorage.setItem("chronexa.editor.viewMode", v); } catch (_) {} }, view);
  await page.goto("/");
  // The demo CTA is wired by a delegated listener in main.js — wait for the
  // module graph to finish executing before clicking.
  await page.waitForFunction(() => window.APP && window.SolverUI && window.Editor);
  await page.locator("#cta-landing-demo").click();
  // Demo load parses 946 cards then auto-opens the editor (step 6).
  await page.locator("#editor-root .chrx-vkarta").first().waitFor({ timeout: 30_000 });
}

/** Use a tool by any name people know it by: the first thing the search offers. */
export async function runTool(page, name) {
  await (await page.locator(".chrx-kbd-search").isVisible() ? page.locator(".chrx-kbd-search") : page.locator("[data-toggle=tools]:visible").first()).click();
  await page.locator("#chrx-palette input").fill(name);
  await page.locator("#chrx-palette .chrx-palette-item").first().click();
}

/** Choose one entry of the View menu on the bar. */
export async function pickView(page, name) {
  await page.locator('[data-menu="view"]').first().click();
  await page.locator(".chrx-menu-panel:visible").getByText(name, { exact: true }).first().click();
}

/** The full list window, which now opens only from Check, Advice and Rules. */
export const openList = (page, kind, options) => page.evaluate(([k, o]) => {
  window["Entity" + k[0].toUpperCase() + k.slice(1)].open(o);
}, [kind, options]);
