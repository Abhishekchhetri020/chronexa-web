import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("lessons dialog contract sidebar updates live as periods change", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "lessons" } })));
  const sidebar = page.locator("[data-contract-sidebar]");
  await expect(sidebar).toBeVisible({ timeout: 15_000 });
  const before = await page.evaluate(() => {
    const S = window.APP.school;
    const lesson = (S.lessons || []).find(l => (l.teacherIds || []).length && !l.fixedDay);
    const tid = lesson.teacherIds[0];
    const row = document.querySelector(`[data-contract-row="${tid}"]`);
    const text = row ? row.textContent : "";
    const m = text.match(/(\d+) periods\/week/);
    return { tid, text, load: m ? Number(m[1]) : 0 };
  });
  expect(before.text).toContain("periods/week");
  expect(before.load).toBeGreaterThan(0);
  await page.evaluate(({ tid }) => {
    const S = window.APP.school;
    window.APP.mutate("Bump periods", () => {
      const l = (S.lessons || []).find(x => (x.teacherIds || []).includes(tid) && !x.fixedDay);
      l.periodsPerWeek = (l.periodsPerWeek || 1) + 1;
    });
    window.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "lessons" } }));
  }, { tid: before.tid });
  await expect.poll(() => page.evaluate((tid) => {
    const row = document.querySelector(`[data-contract-row="${tid}"]`);
    return row ? row.textContent : "";
  }, before.tid)).toContain(`${before.load + 1} periods/week`);
});

test("Advisor lists a seeded over-committed teacher with a fix", async ({ page }) => {
  await loadDemoSchool(page);
  const teacherName = await page.evaluate(() => {
    const S = window.APP.school;
    const t = (S.teachers || []).find(t => (S.lessons || []).some(l => (l.teacherIds || []).includes(t.id)));
    window.APP.mutate("Seed overload", () => {
      const lesson = S.lessons.find(l => (l.teacherIds || []).includes(t.id));
      lesson.periodsPerWeek = 40;
      const off = {};
      for (let d = 0; d < (S.daysPerWeek || 6); d++) for (let p = 1; p <= 4; p++) off[`${d}_${p}`] = "unavailable";
      t.timeOff = { ...(t.timeOff || {}), ...off };
    });
    return t.name || t.id;
  });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:advisor")));
  const panel = page.locator(".chrx-adv-panel");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel).toContainText(teacherName);
  await expect(panel).toContainText(/exceeds|over the contract/i);
  await expect(panel.locator(".chrx-adv-fix").first()).toContainText(/Fix:/);
});
