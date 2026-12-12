import { test, expect } from "@playwright/test";
import { statSync } from "node:fs";
import { loadDemoSchool } from "./helpers.js";
import { electiveSchool } from "../tests/fixtures/elective_school.mjs";
import { buildOptionBlocks } from "../js/solver/student_blocks.js";
import { solve } from "../js/solver/csp_solver.js";

// Regression checks for the six p309 live-walk bugs (Agy walk, 2026-12-12):
// 1 contract sidebar covering the Lessons footer / eating a phone screen,
// 2 available-teachers xlsx failing silently on a fresh load,
// 3 missing Shell v3 / export-modal / palette entries,
// 4 blank per-student print grids,
// 5 contextAction TypeError from a stale Lessons row handler,
// 6 version-history side-by-side grids overlapping.

test("contract sidebar is in-flow on desktop and a closed drawer on phone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "lessons" } })));
  const sidebar = page.locator("[data-contract-sidebar]");
  await expect(sidebar).toBeVisible({ timeout: 15_000 });

  const desktop = await page.evaluate(() => {
    const panel = document.querySelector('.chrx-ent-dialog[data-entity="lessons"] .chrx-ent-panel');
    const aside = panel.querySelector("[data-contract-sidebar]");
    const foot = panel.querySelector(".chrx-ent-foot");
    const closeBtn = [...foot.querySelectorAll("button")].find(b => b.textContent.trim() === "Close");
    const r = (n) => { const b = n.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; };
    return { panel: r(panel), aside: r(aside), foot: r(foot), close: closeBtn ? r(closeBtn) : null };
  });
  // Sidebar sits inside the panel flow and ends above the footer — it must
  // never cover the footer or its Close button.
  expect(desktop.aside.right).toBeLessThanOrEqual(desktop.panel.right + 1);
  expect(desktop.aside.bottom).toBeLessThanOrEqual(desktop.foot.top + 1);
  expect(desktop.close).not.toBeNull();
  const overlap = !(desktop.aside.bottom <= desktop.close.top || desktop.aside.top >= desktop.close.bottom
    || desktop.aside.right <= desktop.close.left || desktop.aside.left >= desktop.close.right);
  expect(overlap).toBe(false);

  // Phone: closed by default (off-canvas), opened by the Contracts toggle.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const closed = await page.evaluate(() => {
    const panel = document.querySelector('.chrx-ent-dialog[data-entity="lessons"] .chrx-ent-panel');
    const aside = panel.querySelector("[data-contract-sidebar]");
    const pr = panel.getBoundingClientRect();
    const ar = aside.getBoundingClientRect();
    return { panelRight: pr.right, asideLeft: ar.left, asideRight: ar.right };
  });
  expect(closed.asideLeft).toBeGreaterThanOrEqual(closed.panelRight - 4);

  const toggle = page.locator(".chrx-contract-toggle");
  await expect(toggle).toBeVisible({ timeout: 10_000 });
  await toggle.click();
  await page.waitForTimeout(400);
  const open = await page.evaluate(() => {
    const panel = document.querySelector('.chrx-ent-dialog[data-entity="lessons"] .chrx-ent-panel');
    const aside = panel.querySelector("[data-contract-sidebar]");
    const wrap = panel.querySelector(".chrx-ent-table-wrap");
    const pr = panel.getBoundingClientRect();
    const ar = aside.getBoundingClientRect();
    return {
      isOpen: aside.classList.contains("is-open"),
      asideLeft: ar.left, panelRight: pr.right,
      tableWidth: wrap ? wrap.getBoundingClientRect().width : 0,
    };
  });
  expect(open.isOpen).toBe(true);
  expect(open.asideLeft).toBeLessThan(open.panelRight);
  // The table no longer loses 238px of a 390px screen to the sidebar.
  expect(open.tableWidth).toBeGreaterThan(300);
});

test("available teachers export downloads on a fresh load (no prior XLSX)", async ({ page }) => {
  test.setTimeout(180_000);
  await loadDemoSchool(page);
  const downloadPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.evaluate(() => {
    // Deliberately do NOT call APP.ensureXlsx() first — that was the bug.
    window.dispatchEvent(new CustomEvent("app:export-excel", { detail: { kind: "available" } }));
  });
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/available_teachers.*\.xlsx$/);
  const path = await download.path();
  expect(path).toBeTruthy();
  expect(statSync(path).size).toBeGreaterThan(0);
});

test("shell, export modal and palette expose the p309 entries", async ({ page }) => {
  test.setTimeout(300_000);
  await loadDemoSchool(page);

  // Shell v3 sidebar: Files entries always present (DOM presence, as in
  // w3-1 — the rail itself starts hidden/collapsed in the editor shell).
  await expect(page.locator(".chrx-side-link", { hasText: "Available teachers (.xlsx)" })).toHaveCount(1);
  await expect(page.locator(".chrx-side-link", { hasText: "Import students CSV" })).toHaveCount(1);
  await expect(page.locator(".chrx-side-link", { hasText: "Option blocks" })).toHaveCount(1);
  await expect(page.locator(".chrx-side-link", { hasText: "Elective enrollment" })).toHaveCount(1);
  // Advanced group is a collapsed <details> inside a hidden rail, so open it
  // via the DOM and click the link through its real handler.
  await page.evaluate(() => {
    const details = document.querySelector('.chrx-side-group[data-section="advanced"]');
    if (details) details.open = true;
    const link = [...document.querySelectorAll(".chrx-side-link")]
      .find(a => a.textContent.includes("Option blocks"));
    if (link) link.click();
  });
  await expect(page.getByText("Option blocks (elective streams)")).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);

  // Export modal carries the format and it really downloads.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:export-dialog")));
  const card = page.locator('[data-testid="chrx-export-format-available-teachers"]');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.click();
  const modalDownload = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const dl1 = await modalDownload;
  expect(dl1.suggestedFilename()).toMatch(/available_teachers.*\.xlsx$/);

  // Command palette: available-teachers runs, students-CSV is listed,
  // option blocks opens its sheet.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator("#chrx-palette input")).toBeVisible({ timeout: 10_000 });
  await page.locator("#chrx-palette input").fill("Available teachers");
  const paletteDownload = page.waitForEvent("download", { timeout: 60_000 });
  await page.locator("#chrx-palette .chrx-palette-item", { hasText: "Available teachers" }).first().click();
  expect((await paletteDownload).suggestedFilename()).toMatch(/available_teachers.*\.xlsx$/);

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator("#chrx-palette input")).toBeVisible({ timeout: 10_000 });
  await page.locator("#chrx-palette input").fill("Import students CSV");
  await expect(page.locator("#chrx-palette .chrx-palette-item", { hasText: "Import students CSV" }).first()).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("Escape");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator("#chrx-palette input")).toBeVisible({ timeout: 10_000 });
  await page.locator("#chrx-palette input").fill("Option blocks");
  await page.locator("#chrx-palette .chrx-palette-item", { hasText: "Option blocks" }).first().click();
  await expect(page.getByText("Option blocks (elective streams)")).toBeVisible({ timeout: 15_000 });
});

test("per-student pivot preset fills grids from whole-class and elective lessons", async ({ page }) => {
  test.setTimeout(300_000);
  await loadDemoSchool(page);
  const school = electiveSchool();
  school.optionBlocks = buildOptionBlocks(school);
  school.students = school.students.slice(0, 6);
  const keep = new Set(school.students.map(s => s.id));
  school.studentSubjects = school.studentSubjects.filter(e => keep.has(e.studentId));
  const res = solve(school, { timeLimitSec: 30, seed: 3 });
  school.cards = res.assignment;
  expect(res.assignment.length).toBeGreaterThan(0);

  await page.evaluate((sch) => {
    window.APP.school = sch;
    if (window.CreateNew?.refreshIndex) window.CreateNew.refreshIndex();
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  }, school);
  await page.getByRole("combobox", { name: "Report template" }).selectOption("timetable_for_student");
  await page.waitForTimeout(2000);

  const cells = await page.evaluate(() => {
    const tds = [...document.querySelectorAll(".chrx-preview-page td, .chrx-preview-doc td")];
    const texts = tds.map(t => t.textContent.replace(/\s+/g, " ").trim())
      .filter(t => t && t !== "—" && t !== "-" && !/^break$/i.test(t));
    return { count: texts.length, sample: texts.slice(0, 12) };
  });
  expect(cells.count).toBeGreaterThan(10);
  // Whole-class subjects (mat/eng) must be present — the blank-grid bug
  // dropped even those because lessons carried no studentIds.
  expect(cells.sample.join(" ")).toMatch(/mat|maths|eng|english/i);
});

test("stale Lessons row handler does not throw contextAction after close", async ({ page }) => {
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err && err.message || err)));
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "lessons" } })));
  const dlg = page.locator('[data-entity="lessons"]');
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  const row = dlg.locator(".chrx-ent-tr").first();
  await row.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+F10");
  await page.evaluate(() => {
    window.__staleRow = document.querySelector('.chrx-ent-dialog[data-entity="lessons"] .chrx-ent-tr');
  });
  // Close the dialog, then fire the stale row's keydown handlers.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const stale = window.__staleRow;
    if (!stale) return;
    stale.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }));
    stale.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(500);
  expect(pageErrors.filter(m => /contextAction|reading 'rows'|reading "rows"/.test(m))).toEqual([]);
  const bannerVisible = await page.evaluate(() =>
    [...document.querySelectorAll("body *")].some(n =>
      n.children.length === 0 && /Something went wrong/.test(n.textContent || "")
      && n.getBoundingClientRect().height > 0));
  expect(bannerVisible).toBe(false);
});

test("version-history side-by-side grids do not overlap at 1440px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.evaluate(async () => {
    const VH = window.VersionHistory;
    await VH.record(window.APP.school, { force: true });
    window.APP.mutate("Add class 9Z", (s) => {
      s.classes.push({ id: "c99", name: "9Z", bellId: (s.bells && s.bells[0] && s.bells[0].id) || (s.bell && s.bell.id) || "" });
    });
    const S = window.APP.school;
    const lessonById = new Map((S.lessons || []).map(l => [l.id, l]));
    const occupied = new Set((S.cards || []).map(c => `${c.day}|${c.period}|${(lessonById.get(c.lessonId)?.classIds || [])[0]}`));
    const card = (S.cards || []).find(c => {
      const l = lessonById.get(c.lessonId);
      return l && !c.locked && (l.classIds || []).length === 1
        && !occupied.has(`${c.day + 1}|${c.period}|${l.classIds[0]}`);
    });
    if (card) window.APP.mutate("Move card", () => { card.day += 1; });
    await VH.record(window.APP.school, { force: true });
    window.dispatchEvent(new CustomEvent("app:open-version-history"));
  });
  const panel = page.locator(".chrx-vh-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  const compareBtns = panel.locator('[data-vh-act="diff"]');
  expect(await compareBtns.count()).toBeGreaterThanOrEqual(2);
  await compareBtns.last().click();
  const grids = panel.locator("[data-vh-grids] table");
  await expect(grids).toHaveCount(2, { timeout: 15_000 });
  await page.waitForTimeout(400);
  const rects = await page.evaluate(() => {
    const tables = [...document.querySelectorAll("[data-vh-grids] table")];
    return tables.map(t => { const b = t.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; });
  });
  expect(rects).toHaveLength(2);
  const [a, b] = rects;
  const stacked = b.top >= a.bottom - 1;
  const sideBySide = b.left >= a.right - 1 || a.left >= b.right - 1;
  expect(stacked || sideBySide).toBe(true);
});

test("version grid draws double spans and abbreviates weekday headers when narrow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(async () => {
    const VH = window.VersionHistory;
    const S = window.APP.school;
    const src = (S.lessons || []).find(l => (l.classIds || []).length === 1 && l.subjectId);
    // A double stored solver-style: ONE card row at its start period.
    S.lessons.push({
      id: "zz-dbl", subjectId: src.subjectId, teacherIds: src.teacherIds || [],
      classIds: src.classIds, periodsPerWeek: 2, periodsPerCard: 2, lessonLength: 2,
    });
    S.cards.push({ lessonId: "zz-dbl", day: 2, period: 1, classroomId: (src.roomIds || [])[0] || null });
    await VH.record(S, { force: true });
    S.cards = S.cards.filter(c => c.lessonId !== "zz-dbl");
    await VH.record(S, { force: true });
    window.dispatchEvent(new CustomEvent("app:open-version-history"));
  });
  const panel = page.locator(".chrx-vh-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  const compareBtns = panel.locator('[data-vh-act="diff"]');
  await compareBtns.last().click();
  const grids = panel.locator("[data-vh-grids] table");
  await expect(grids).toHaveCount(2, { timeout: 15_000 });
  // Wednesday (day 2) period 2 cell in the Before grid holds the double's
  // subject — the tail period is drawn, not blank.
  const tailText = await page.evaluate(() => {
    const t = document.querySelector("[data-vh-grids] table");
    const rows = t.querySelectorAll("tbody tr");
    // rows are periods in bell order; period 2 is the second row (period 1 first).
    const row = rows[1];
    const cells = row.querySelectorAll("td");
    return cells[2] ? cells[2].textContent.trim() : "MISSING";
  });
  expect(tailText.length).toBeGreaterThan(0);
  // Narrow viewport: abbreviated weekday headers, full names hidden.
  const narrow = await page.evaluate(() => {
    const full = document.querySelector(".chrx-vh-dayfull");
    const short = document.querySelector(".chrx-vh-dayshort");
    return {
      fullVisible: full ? getComputedStyle(full).display !== "none" : null,
      shortVisible: short ? getComputedStyle(short).display !== "none" : null,
      shortText: short ? short.textContent.trim() : null,
    };
  });
  expect(narrow.fullVisible).toBe(false);
  expect(narrow.shortVisible).toBe(true);
  expect(narrow.shortText.length).toBeLessThanOrEqual(3);
  // Wide again: full weekday names return.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  const wide = await page.evaluate(() => {
    const full = document.querySelector(".chrx-vh-dayfull");
    const short = document.querySelector(".chrx-vh-dayshort");
    return {
      fullVisible: full ? getComputedStyle(full).display !== "none" : null,
      shortVisible: short ? getComputedStyle(short).display !== "none" : null,
    };
  });
  expect(wide.fullVisible).toBe(true);
  expect(wide.shortVisible).toBe(false);
});
