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
  await page.getByRole("button", { name: "Lock 2 selected", exact: true }).click();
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

test("a generated double blocks its second period, and a room change covers a whole imported double", async ({ page }) => {
  await loadDemoSchool(page);
  const set = await page.evaluate(() => {
    const S = window.APP.school, classId = document.querySelector("#editor-root .chrx-vkarta").closest(".chrx-slot").dataset.row;
    const [double, single] = S.lessons.filter(l => l.classIds.length === 1 && l.classIds[0] === classId);
    const [roomA, roomB] = S.classrooms;
    window.APP.mutate("Set up", s => {
      Object.assign(s.lessons.find(l => l.id === double.id), { lessonLength: 2, periodsPerCard: 2, periodsPerWeek: 4, isLabDouble: true,
        cardPatterns: undefined, requiredRoomIds: undefined, _lessonRoomIds: undefined, preferredRoomId: undefined, classroomIdsExpanded: [roomA.id, roomB.id] });
      s.cards = [{ lessonId: double.id, day: 1, period: 3 }, { lessonId: single.id, day: 0, period: 4 },
        { lessonId: double.id, day: 3, period: 1, classroomId: roomA.id }, { lessonId: double.id, day: 3, period: 2, classroomId: roomA.id }];
    });
    window.Editor.render(document.getElementById("editor-root"));
    return { double: double.id, single: single.id, roomB: roomB.id, roomName: roomB.name };
  });
  const cards = (id) => page.evaluate(id => window.APP.school.cards.filter(c => c.lessonId === id).map(c => [c.day, c.period, c.classroomId || null]), id);

  // Tuesday period 4 is the second half of the generated double.
  await selectCards(page, [{ lessonId: set.single, day: 0, period: 4 }]);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("editor:bulk-action", { detail: { action: "move-day", delta: 1 } })));
  await expect(page.locator(".chrx-toast__msg").filter({ hasText: /skipped|conflict|could not/i }).first()).toBeVisible();
  expect(await cards(set.single)).toEqual([[0, 4, null]]);

  await page.locator(`#editor-root .chrx-vkarta[data-lesson-id="${set.double}"][data-day="3"]`).first().click({ button: "right" });
  await page.getByRole("button", { name: /Classroom ›/ }).or(page.getByRole("menuitem", { name: /Classroom ›/ })).first().click();
  await page.getByRole("menuitem", { name: set.roomName, exact: true }).click();
  await expect.poll(() => cards(set.double)).toEqual([[1, 3, null], [3, 1, set.roomB], [3, 2, set.roomB]]);
});

test("moving a selection by a day never lands on a selected card that stays", async ({ page }) => {
  await loadDemoSchool(page);
  const ids = await page.evaluate(() => {
    const S = window.APP.school, classId = document.querySelector("#editor-root .chrx-vkarta").closest(".chrx-slot").dataset.row;
    const [a, b] = S.lessons.filter(l => l.classIds.length === 1 && l.classIds[0] === classId && (l.lessonLength || 1) === 1);
    window.APP.mutate("Set up", s => { s.cards = [{ lessonId: a.id, day: 0, period: 1 }, { lessonId: b.id, day: 1, period: 1, locked: true }]; });
    window.Editor.render(document.getElementById("editor-root"));
    return [a.id, b.id];
  });
  await selectCards(page, [{ lessonId: ids[0], day: 0, period: 1 }, { lessonId: ids[1], day: 1, period: 1 }]);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent("editor:bulk-action", { detail: { action: "move-day", delta: 1 } })));
  await expect(page.locator(".chrx-toast__msg").first()).toBeVisible();
  expect(await page.evaluate(() => window.APP.school.cards.map(c => [c.lessonId, c.day]))).toEqual([[ids[0], 0], [ids[1], 1]]);
});
