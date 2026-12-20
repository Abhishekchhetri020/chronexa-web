import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Gaps #6/#7: multi-select bulk transforms on the demo school.
// Cards are located via window.APP.school (deterministic singles), then
// clicked with Meta to build the selection the selection bar acts on.

async function pickCards(page, predicateSrc) {
  // Pick from DOM-rendered cards only (the demo grid shows one focused row).
  return page.evaluate((src) => {
    const S = window.APP.school;
    const lessonById = new Map((S.lessons || []).map(l => [l.id, l]));
    const spanOf = (l) => Math.max(1, l.lessonLength || l.periodsPerCard || (l.isLabDouble ? 2 : 1));
    const pred = new Function("card", "lesson", `return (${src});`);
    const out = [];
    for (const el of document.querySelectorAll("#editor-root .chrx-vkarta")) {
      const d = el.dataset;
      const lesson = lessonById.get(d.lessonId);
      if (!lesson || el.classList.contains("locked")) continue;
      if (lesson.fixedDay != null || lesson.fixedPeriod != null) continue;
      if (spanOf(lesson) !== 1) continue;
      const card = { lessonId: d.lessonId, day: Number(d.day), period: Number(d.period) };
      if (pred(card, lesson)) out.push(card);
      if (out.length >= 2) break;
    }
    return out;
  }, predicateSrc);
}

async function selectCards(page, picked) {
  for (const p of picked) {
    const el = page.locator(
      `#editor-root .chrx-vkarta[data-lesson-id="${p.lessonId}"][data-day="${p.day}"][data-period="${p.period}"]`
    ).first();
    await expect(el).toBeVisible({ timeout: 15_000 });
    await el.click({ modifiers: ["Meta"] });
  }
  await expect.poll(() => page.evaluate(() => window.APP.editor.selectedCardIds.length)).toBe(picked.length);
}

test("swap periods exchanges the two selected cards' periods (one undo step)", async ({ page }) => {
  await loadDemoSchool(page);
  const picked = await pickCards(page, "card.day === 0 && card.period <= 3");
  expect(picked.length).toBeGreaterThanOrEqual(2);
  const [a, b] = picked;
  await selectCards(page, [a, b]);
  await page.locator('[data-selection-action="swap-periods"]').click();
  await expect.poll(() => page.evaluate(({ a, b }) => {
    const S = window.APP.school;
    const at = (lessonId, period) => S.cards.some(c => c.lessonId === lessonId && c.day === 0 && c.period === period);
    return at(a.lessonId, b.period) && at(b.lessonId, a.period);
  }, { a, b })).toBe(true);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => page.evaluate(({ a, b }) => {
    const S = window.APP.school;
    return S.cards.some(c => c.lessonId === a.lessonId && c.day === 0 && c.period === a.period);
  }, { a, b })).toBe(true);
});

test("swap days exchanges the two selected days, then undo restores", async ({ page }) => {
  await loadDemoSchool(page);
  // Same-period pair on Mon/Tue with no teacher clash at the swap targets
  // (the demo grid is dense; arbitrary pairs would rightly be skipped).
  const pair = await page.evaluate(() => {
    const S = window.APP.school;
    const lessonById = new Map((S.lessons || []).map(l => [l.id, l]));
    const spanOf = (l) => Math.max(1, l.lessonLength || l.periodsPerCard || (l.isLabDouble ? 2 : 1));
    const dom = [...document.querySelectorAll("#editor-root .chrx-vkarta")]
      .map(el => ({ lessonId: el.dataset.lessonId, day: Number(el.dataset.day), period: Number(el.dataset.period) }))
      .filter(c => {
        const l = lessonById.get(c.lessonId);
        return l && spanOf(l) === 1 && l.fixedDay == null && l.fixedPeriod == null;
      });
    const teacherBusy = (tid, day, period, exceptKey) => (S.cards || []).some(c => {
      const l = lessonById.get(c.lessonId);
      return l && (l.teacherIds || []).includes(tid) && c.day === day && c.period === period
        && `${c.lessonId}|${c.day}|${c.period}` !== exceptKey;
    });
    for (const a of dom) {
      if (a.day > 1) continue;
      const b = dom.find(c => c.day === 1 - a.day && c.period === a.period && c.lessonId !== a.lessonId);
      if (!b) continue;
      const la = lessonById.get(a.lessonId), lb = lessonById.get(b.lessonId);
      const ka = `${a.lessonId}|${a.day}|${a.period}`, kb = `${b.lessonId}|${b.day}|${b.period}`;
      const clash = (la.teacherIds || []).some(t => teacherBusy(t, b.day, b.period, kb))
        || (lb.teacherIds || []).some(t => teacherBusy(t, a.day, a.period, ka));
      if (!clash) return { a, b };
    }
    return null;
  });
  expect(pair).toBeTruthy();
  const { a, b } = pair;
  await selectCards(page, [a, b]);
  await page.locator('[data-selection-action="swap-days"]').click();
  await expect.poll(() => page.evaluate(({ a, b }) => {
    const S = window.APP.school;
    const dayOf = (lessonId) => (S.cards.find(c => c.lessonId === lessonId && (c.day === 0 || c.day === 1) || c.lessonId === lessonId) || {}).day;
    const findDay = (lessonId, period) => (S.cards.find(c => c.lessonId === lessonId && c.period === period) || {}).day;
    return findDay(a.lessonId, a.period) === b.day && findDay(b.lessonId, b.period) === a.day;
  }, { a, b })).toBe(true);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => page.evaluate(({ a, b }) => {
    const S = window.APP.school;
    const findDay = (lessonId, period) => (S.cards.find(c => c.lessonId === lessonId && c.period === period) || {}).day;
    return findDay(a.lessonId, a.period) === a.day && findDay(b.lessonId, b.period) === b.day;
  }, { a, b })).toBe(true);
});

test("context menu selection section bulk-locks and undo restores", async ({ page }) => {
  await loadDemoSchool(page);
  const picked = await pickCards(page, "card.day === 2");
  expect(picked.length).toBeGreaterThanOrEqual(2);
  await selectCards(page, [picked[0], picked[1]]);
  const target = page.locator(
    `#editor-root .chrx-vkarta[data-lesson-id="${picked[0].lessonId}"][data-day="${picked[0].day}"][data-period="${picked[0].period}"]`
  ).first();
  await target.click({ button: "right" });
  await page.getByRole("button", { name: /🔒 Lock 2 selected/i }).click();
  await expect.poll(() => page.evaluate(({ a, b }) => {
    const S = window.APP.school;
    const locked = (x) => (S.cards.find(c => c.lessonId === x.lessonId && c.day === x.day && c.period === x.period) || {}).locked === true;
    return locked(a) && locked(b);
  }, { a: picked[0], b: picked[1] })).toBe(true);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => page.evaluate(({ a }) => {
    const S = window.APP.school;
    return !(S.cards.find(c => c.lessonId === a.lessonId && c.day === a.day && c.period === a.period) || {}).locked;
  }, { a: picked[0] })).toBe(true);
});

test("Lock on an imported double locks and unlocks both of its periods", async ({ page }) => {
  await loadDemoSchool(page);
  const double = await page.evaluate(() => {
    const S = window.APP.school;
    const c = S.cards.find(c => S._idx.lessonById[c.lessonId].lessonLength === 2
      && S.cards.some(n => n.lessonId === c.lessonId && n.day === c.day && n.period === c.period + 1)
      && document.querySelector(`#editor-root .chrx-vkarta[data-lesson-id="${c.lessonId}"][data-day="${c.day}"][data-period="${c.period}"]`));
    return { lessonId: c.lessonId, day: c.day, period: c.period };
  });
  const card = page.locator(`#editor-root .chrx-vkarta[data-lesson-id="${double.lessonId}"][data-day="${double.day}"][data-period="${double.period}"]`).first();
  const locks = () => page.evaluate(d => window.APP.school.cards.filter(c => c.lessonId === d.lessonId && c.day === d.day).map(c => !!c.locked), double);
  await card.click({ button: "right" });
  await page.locator('[role="menuitem"], button').filter({ hasText: /Lock/ }).filter({ hasNotText: /Unlock|selected/ }).filter({ visible: true }).last().click();
  await expect.poll(locks).toEqual([true, true]);
  await card.click({ button: "right" });
  await page.locator('[role="menuitem"], button').filter({ hasText: /Unlock/ }).filter({ visible: true }).last().click();
  await expect.poll(locks).toEqual([false, false]);
});
