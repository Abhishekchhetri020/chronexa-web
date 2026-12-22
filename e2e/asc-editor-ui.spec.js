import { test, expect } from "@playwright/test";
import { loadDemoSchool, openMenuSheet } from "./helpers.js";

test("overview rows stretch to fill the window like aSc", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const grid = page.locator("#editor-root .chrx-grid");
  await expect(grid).toHaveAttribute("data-fit-rows", "");
  const box = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#editor-root .chrx-grid .chrx-row:not(.chrx-row-head)")];
    const last = rows.at(-1).getBoundingClientRect();
    return { bottom: last.bottom, rowH: rows[0].getBoundingClientRect().height };
  });
  // Rows fit the window; with all 26 demo classes (floors included) that is
  // about 26px here, never below the 16px minimum.
  expect(box.rowH).toBeGreaterThanOrEqual(16);
  expect(box.rowH).toBeLessThanOrEqual(64);
  expect(box.bottom).toBeLessThanOrEqual(900);
  expect(900 - box.bottom).toBeLessThan(120);
});

test("the editor bar carries aSc's timetable actions", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const bar = page.locator(".chrx-command-strip");
  for (const [event, name] of [["app:generate-cloud", "Generate in cloud"], ["app:verify", "Verification"], ["app:print-preview", "Print preview"]]) {
    await openMenuSheet(page);
    const btn = bar.getByRole("button", { name, exact: true });
    await expect(btn).toBeVisible();
    const fired = page.evaluate((ev) => new Promise((res) => {
      window.addEventListener(ev, (e) => { e.stopImmediatePropagation(); res(true); }, { once: true, capture: true });
    }), event);
    await btn.click();
    expect(await fired).toBe(true);
    await page.keyboard.press("Escape");
  }
});

test("the bar's tabs switch the overview between classes, teachers, rooms and subjects", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const tabs = page.getByRole("tablist", { name: "Show timetable for" });
  await expect(tabs.getByRole("tab")).toHaveCount(4);
  await expect(tabs.getByRole("tab", { name: "Classes" })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: "Teachers" }).click();
  await expect.poll(() => page.evaluate(() => window.APP.editor.perspective)).toBe("teacher");
  await expect(page.getByRole("tablist", { name: "Show timetable for" }).getByRole("tab", { name: "Teachers" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tablist", { name: "Show timetable for" }).getByRole("tab", { name: "Classrooms" }).click();
  await expect.poll(() => page.evaluate(() => window.APP.editor.perspective)).toBe("room");
});

test("the bar opens the lesson grid and the running period is marked yellow", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-14T09:05:00"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const opened = page.evaluate(() => new Promise((res) => window.addEventListener("app:lessons-matrix", () => res(true), { once: true })));
  await page.getByRole("button", { name: "Lesson grid", exact: true }).click();
  expect(await opened).toBe(true);
  await page.keyboard.press("Escape");
  const now = page.locator("#editor-root .chrx-h-period.is-now");
  const bell = await page.evaluate(() => (window.APP.school.bell?.periods || []).some((p) => Number.isFinite(p.startMin) && p.startMin <= 545 && 545 < p.endMin));
  if (bell) {
    await expect(now).toHaveCount(1);
    await expect(now).toHaveAttribute("data-day", "0");
  } else {
    await expect(now).toHaveCount(0);
  }
});

test("empty cells blocked by the row's time off show a cross", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const target = await page.evaluate(() => {
    const S = window.APP.school;
    const used = new Set(S.cards.map((c) => `${c.day}_${c.period}`));
    // Find a teacher with a free slot, then mark that slot as time off.
    for (const t of S.teachers) {
      const busy = new Set(S.cards.filter((c) => (S._idx?.lessonById?.[c.lessonId]?.teacherIds || []).includes(t.id)).map((c) => `${c.day}_${c.period}`));
      for (let d = 0; d < 5; d++) for (let p = 1; p <= 7; p++) {
        if (!busy.has(`${d}_${p}`)) { t.timeOff = { ...(t.timeOff || {}), [`${d}_${p}`]: 2 }; return { id: t.id, d, p }; }
      }
    }
    return null;
  });
  expect(target).not.toBeNull();
  await page.getByRole("tablist", { name: "Show timetable for" }).getByRole("tab", { name: "Teachers" }).click();
  const cell = page.locator(`#editor-root .chrx-slot[data-row="${target.id}"][data-day="${target.d}"][data-period="${target.p}"]`);
  await expect(cell).toHaveClass(/is-time-off/);
  await expect(cell).toHaveAttribute("aria-label", /^Time off,/);
});

test("the teacher timetable is coloured by teacher until the user picks a colour axis", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.getByRole("tablist", { name: "Show timetable for" }).getByRole("tab", { name: "Teachers" }).click();
  const rowColours = await page.evaluate(() => {
    const row = [...document.querySelectorAll("#editor-root .chrx-row:not(.chrx-row-head)")]
      .find((r) => r.querySelectorAll(".chrx-vkarta").length >= 3);
    return [...new Set([...row.querySelectorAll(".chrx-vkarta")].map((c) => getComputedStyle(c).backgroundColor))];
  });
  expect(rowColours).toHaveLength(1);
});

test("the bar opens the lesson grid inline under the view tabs, with the cell inspector on the right", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.getByRole("button", { name: "Lesson grid", exact: true }).click();
  const root = page.locator(".chrx-matrix-root.is-inline");
  await expect(root).toBeVisible();
  // The bar stays usable; the grid sits where the timetable was.
  const tabs = await page.locator(".chrx-slim-tabs").boundingBox();
  const box = await root.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(tabs.y + tabs.height - 1);
  await page.locator(".chrx-matrix-cell input").first().click();
  const table = await page.locator(".chrx-matrix-table").boundingBox();
  const insp = await page.locator(".chrx-matrix-inspector").boundingBox();
  expect(insp.x).toBeGreaterThanOrEqual(table.x);
  expect(insp.y).toBeLessThan(table.y + table.height);
  // Switching to another view leaves the grid.
  await page.getByRole("tablist", { name: "Show timetable for" }).getByRole("tab", { name: "Teachers" }).click();
  await expect(root).toHaveCount(0);
});

test("Desktop opens with one slim row, every menu one click away, and keeps the editor grid in view", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const bar = page.locator("#chrx-ribbon .chrx-menubar");
  await expect(page.locator("#editor-toggle-menus")).toHaveCount(0);
  await expect(page.locator(".chrx-slim-view").getByRole("menuitem", { name: "View", exact: true })).toBeVisible();
  await expect(bar).toBeHidden();
  await openMenuSheet(page);
  for (const name of ["Everyday tools", "File", "School data", "Timetable", "Settings", "Help"]) {
    await expect(bar.getByRole("menuitem", { name, exact: true }).or(bar.getByRole("button", { name, exact: true })).first()).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(bar).toBeHidden();
  // The grid fills the space under the bar.
  const gridTop = async () => (await page.locator("#editor-root .chrx-grid-scroll").boundingBox()).y;
  await expect.poll(gridTop).toBeLessThanOrEqual(60);
  const ribbon = await page.locator("header.chrx-topbar").boundingBox();
  expect(await gridTop()).toBeGreaterThanOrEqual(ribbon.y + ribbon.height - 1);
  expect(ribbon.height).toBeLessThanOrEqual(50);
  await page.reload();
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await expect(page.locator("#chrx-menu-button")).toBeVisible();
});

test("the topbar search finds classic menu commands and only one palette opens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.locator(".chrx-kbd-search").click();
  const input = page.locator("#chrx-palette input");
  await expect(input).toBeVisible();
  for (const name of ["Compare with last saved", "Print preview"]) {
    await input.fill(name);
    await expect(page.locator("#chrx-palette .chrx-palette-item", { hasText: name }).first()).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input).toBeVisible();
  await expect(page.locator(".chrx-cmdp__overlay")).toHaveCount(0);
});

test("picking up a card colours the period headers by where it can go, like aSc", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  const card = page.locator("#editor-root .chrx-vkarta").first();
  await card.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => !!window.APP?.editor?.cardInHand)).toBe(true);
  const painted = page.locator("#editor-root .chrx-h-period[data-availability]");
  await expect.poll(() => painted.count()).toBeGreaterThan(0);
  const states = await painted.evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("data-availability")))]);
  expect(states.every((s) => ["ok", "soft-conflict", "hard-conflict"].includes(s))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(painted).toHaveCount(0);
});

test("Verification docks full width under the grid with the issue list beside the summary", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.locator('[data-entbar-action="app:verify"]').first().click();
  const panel = page.locator(".chrx-vpro-panel");
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box.width).toBeGreaterThan(1400);
  const list = await page.locator(".chrx-vpro-list").boundingBox();
  const summary = await page.locator(".chrx-vpro-summary").boundingBox();
  expect(list.x).toBeGreaterThan(summary.x + summary.width - 1);
  expect(list.height).toBeGreaterThan(box.height * 0.6);
});

test("Options > Customize sets theme, card colours, density in one place", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.locator(".chrx-kbd-search").click();
  await page.locator("#chrx-palette input").fill("Customize");
  await page.locator("#chrx-palette .chrx-palette-item", { hasText: "Customize" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Customize" });
  await expect(dlg).toBeVisible();
  await dlg.getByLabel("Theme").selectOption("dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await dlg.getByLabel("Colour cards by").selectOption("teacher");
  await expect.poll(() => page.evaluate(() => window.APP.editor.colorBy)).toBe("teacher");
  await dlg.getByLabel("Grid density").selectOption("mid");
  await expect.poll(() => page.evaluate(() => window.APP.editor.zoom)).toBe("mid");
  await expect(page.locator("#chrx-menu-button")).toBeVisible();
  await dlg.getByLabel("Theme").selectOption("system");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.+/);
});

test("Classes list in school order: Roman numerals sort as numbers and empty pseudo-classes go last", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "classes" } })));
  const dlg = page.locator('[data-entity="classes"]');
  await expect(dlg).toBeVisible();
  const names = (await dlg.locator(".chrx-ent-tr td:nth-child(2), .chrx-ent-tr td:nth-child(1)").allTextContents()).map((t) => t.trim()).filter((t) => /^(I|V|X|\d)/.test(t));
  const iVIII = names.findIndex((n) => /^VIII\b/.test(n));
  const iIX = names.findIndex((n) => /^IX\b/.test(n));
  const iII = names.findIndex((n) => /^II\b/.test(n));
  expect(iII).toBeGreaterThan(-1);
  expect(iIX).toBeGreaterThan(iVIII);
  const floor = names.findIndex((n) => /Floor/.test(n));
  if (floor > -1) expect(floor).toBeGreaterThan(names.findIndex((n) => /^X\b/.test(n)));
});

test("Lessons dialog shows every column, through Classrooms, beside the contracts panel at 1440", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "lessons" } })));
  const dlg = page.locator('[data-entity="lessons"]');
  await expect(dlg).toBeVisible();
  const wrap = await dlg.locator(".chrx-ent-table-wrap").first().boundingBox();
  const head = dlg.locator("th", { hasText: /^\s*classroom/i }).first();
  await expect(head).toBeVisible();
  const box = await head.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(wrap.x + wrap.width + 1);
});

test("the menu sheet fits at 1024px and changes view without leaving the editor", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await loadDemoSchool(page, { view: null });
  const strip = page.locator(".chrx-command-strip");
  await openMenuSheet(page);
  await expect(strip.getByRole("button", { name: "Close editor" })).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#chrx-bottom-entities")).toBeHidden();
  await expect(page.locator("#chrx-tray-stats")).toContainText("placed");
  const picker = strip.getByTitle("Timetable view");
  const menu = page.locator(".chrx-menu-panel");
  await picker.click();
  await menu.getByText("Teachers", { exact: true }).click();
  await expect(page.locator("#editor-root .chrx-grid")).toHaveAttribute("data-perspective", "teacher");
  await openMenuSheet(page);
  await expect(picker).toContainText("Teachers");
  await picker.click();
  await menu.getByText("Lesson grid").click();
  await expect(page.locator(".chrx-matrix-root.is-inline")).toBeVisible();
  await openMenuSheet(page);
  await expect(picker).toContainText("Lesson grid");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await openMenuSheet(page);
  await expect(picker).toContainText("Teachers");
  await strip.getByRole("button", { name: "More save options" }).click();
  await expect(menu.getByText("Open…")).toBeVisible();
  await expect(menu.getByText("Save as…")).toBeVisible();
  const download = page.waitForEvent("download");
  await menu.getByText("Download project").click();
  expect((await download).suggestedFilename()).toMatch(/\.chronexa$/);
});
