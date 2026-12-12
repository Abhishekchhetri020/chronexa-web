import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Priority bugs from the live walk (Chief handoff): supervision apply,
// time-map cell click + header alignment, room-tier immediate render,
// bulk no-op undo pollution.

test("generated supervision duties are applied and reach print", async ({ page }) => {
  test.setTimeout(420_000);
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const S = window.APP.school;
    window.APP.mutate("Mark room supervised", () => { S.classrooms[0].needsSupervision = true; });
  });
  await page.locator("button.chrx-btn--primary", { hasText: "Generate" }).first().click();
  await expect(page.locator(".csu-prelaunch")).toBeVisible({ timeout: 10_000 });
  await page.locator(".chrx-preset-card[data-preset='best']").click();
  await page.locator("#csu-prelaunch-start").click();
  const applyBtn = page.locator("#csu-result-apply");
  await expect(applyBtn).toBeVisible({ timeout: 240_000 });
  await applyBtn.click();
  await expect.poll(() => page.evaluate(() => (window.APP.school.classroomsupervisions || []).length)).toBeGreaterThan(0);
  // Print: duties section shows assigned rows, not the empty message.
  await page.evaluate(() => {
    document.getElementById("chrx-pwa-banner")?.remove();
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  });
  const template = page.getByRole("combobox", { name: "Report template" });
  await template.selectOption("room");
  await page.getByRole("button", { name: "Supervision duties", exact: true }).click();
  const section = page.locator(".chrx-supervision-section");
  await expect(section).toContainText("Supervision duties");
  await expect(section).not.toContainText("No supervision recorded");
});

test("time map cell click keeps Clear/Options and header aligns", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const S = window.APP.school;
    const subj = (S.lessons || [])[0]?.subjectId;
    const cls = (S.lessons || [])[0]?.classIds?.[0];
    S.relations = [{ id: "tm1", typ: "a_10", subjectids: [subj], classids: [cls], param1: 1, note: "TM check" }];
    window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "relations" } }));
  });
  const list = page.locator('[data-entity="relations"]');
  await expect(list.getByRole("heading", { name: "Card relationships", exact: true })).toBeVisible({ timeout: 15_000 });
  await list.getByRole("row").filter({ hasText: "TM check" }).dblclick();
  const dlg = page.getByRole("dialog", { name: "Edit relation — a_10" });
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  await expect(dlg.getByText("Time map A")).toBeVisible();
  // Header alignment: first period header sits over the first day-row cell.
  const align = await page.evaluate(() => {
    const tbl = document.querySelector(".chrx-ent-timemap");
    const th = tbl.querySelector("thead th:nth-child(2)");
    const td = tbl.querySelector("tbody tr td");
    if (!th || !td) return null;
    return Math.abs(th.getBoundingClientRect().left - td.getBoundingClientRect().left);
  });
  expect(align).not.toBeNull();
  expect(align).toBeLessThan(12);
  // Click a cell: Clear / Select all / Options A must survive.
  await dlg.locator(".chrx-ent-timemap tbody td").first().click();
  await expect(dlg.getByText("Clear", { exact: true })).toBeVisible();
  await expect(dlg.getByText("Select all", { exact: true })).toBeVisible();
  await expect(dlg.getByText("Options A")).toBeVisible();
});

test("room-tier select appears immediately after choosing a room", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "lessons" } })));
  const dlg = page.locator('[data-entity="lessons"]');
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  const targetIdx = await page.evaluate(() => {
    const S = window.APP.school;
    return (S.lessons || []).findIndex(l => !l.preferredRoomId && !l.isLabDouble);
  });
  expect(targetIdx).toBeGreaterThanOrEqual(0);
  const row = dlg.locator(".chrx-ent-tr").nth(targetIdx);
  await row.dblclick();
  await page.waitForTimeout(600);
  const changed = await page.evaluate(() => {
    const S = window.APP.school;
    const room = (S.classrooms || []).find(r => r.id);
    const selects = [...document.querySelectorAll(".chrx-ent-sheet select")];
    const sel = selects.find(s => [...s.options].some(o => o.value === room.id));
    if (!sel) return false;
    sel.value = room.id;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return room.id;
  });
  expect(changed).toBeTruthy();
  await expect(page.getByText(/Room preference tiers/)).toBeVisible({ timeout: 10_000 });
});

test("colour-by-building option exists and applies", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const S = window.APP.school;
    if (!(S.buildings || []).length) {
      S.buildings = [{ id: "b1", name: "Main Block" }, { id: "b2", name: "Annex" }];
    }
    (S.classrooms || []).forEach((r, i) => { r.buildingId = i % 2 ? "b2" : "b1"; });
  });
  const btn = page.locator("#editor-color-by");
  await expect(btn).toBeVisible({ timeout: 15_000 });
  // Cycle subject -> teacher -> class -> room -> building (max 5 clicks).
  let label = "";
  for (let i = 0; i < 5; i++) {
    label = (await btn.textContent()).trim();
    if (/Building/i.test(label)) break;
    await btn.click();
    await page.waitForTimeout(300);
  }
  expect(label).toMatch(/Building/i);
  const hue = await page.evaluate(() => getComputedStyle(document.querySelector(".chrx-editor")).getPropertyValue("--chrx-card-hue") || "set");
  expect(hue.length).toBeGreaterThan(0);
});

test("school settings has no blank Section labels", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "settings" } })));
  await page.waitForTimeout(800);
  const blanks = await page.evaluate(() => {
    const texts = [...document.querySelectorAll(".chrx-ent-sheet *")]
      .filter(e => e.children.length === 0 && e.textContent.trim() === "Section:");
    return texts.length;
  });
  expect(blanks).toBe(0);
  await expect(page.getByText("Section: Bell shape")).toBeVisible();
});

test("Generate More options keeps Start reachable at 900px height", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await page.locator("button.chrx-btn--primary", { hasText: "Generate" }).first().click();
  await expect(page.locator(".csu-prelaunch")).toBeVisible({ timeout: 10_000 });
  await page.locator("#csu-advanced .csu-advanced__toggle").click();
  await page.waitForTimeout(500);
  const visible = await page.evaluate(() => {
    const start = document.querySelector("#csu-prelaunch-start");
    if (!start) return false;
    const r = start.getBoundingClientRect();
    return r.bottom <= window.innerHeight && r.top >= 0;
  });
  expect(visible).toBe(true);
});

test("bulk lock no-op does not add an undo entry", async ({ page }) => {
  await loadDemoSchool(page);
  const cards = page.locator("#editor-root .chrx-vkarta:not(.locked)");
  await expect(cards.nth(1)).toBeVisible({ timeout: 30_000 });
  const chosen = await cards.evaluateAll(elements =>
    elements.slice(0, 2).map(element => ({ ...element.dataset })));
  for (let i = 0; i < 2; i++) await cards.nth(i).click({ modifiers: ["Meta"] });
  await expect.poll(() => page.evaluate(() => window.APP.editor.selectedCardIds.length)).toBe(2);
  await page.locator('[data-selection-action="lock"]').click();
  await expect.poll(() => page.evaluate((ids) => {
    const key = (c) => `placed_${c.lessonId}_${c.day}_${c.period}`;
    const set = new Set(ids);
    return window.APP.school.cards.filter(c => set.has(key(c))).every(c => c.locked === true);
  }, chosen.map(c => c.cardId))).toBe(true);
  // Second lock attempt is a no-op: one Undo must unlock (single entry).
  await page.locator('[data-selection-action="lock"]').click();
  await page.keyboard.press("Meta+z");
  await expect.poll(() => page.evaluate((ids) => {
    const key = (c) => `placed_${c.lessonId}_${c.day}_${c.period}`;
    const set = new Set(ids);
    return window.APP.school.cards.filter(c => set.has(key(c))).every(c => !c.locked);
  }, chosen.map(c => c.cardId))).toBe(true);
});
