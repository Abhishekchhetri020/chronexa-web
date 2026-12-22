import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Dropping a card onto an OCCUPIED slot must never lose a card, and never
// decide for the user: the "Collisions found" menu opens at the drop point and
// lists the clashing lessons. "Remove collisions" sends them to Unplaced,
// "Ignore conflicts" keeps both, and Cancel changes nothing.
//
// Fixture: the report's exact four-card state. The bundled demo file has cells
// that already hold two cards, so it cannot express "a clean swap" reliably;
// this seeds A@MonP1, B@MonP2, A@TueP3, B@TueP4 onto two real demo lessons, with
// BOTH lessons repeating (a single-occurrence lesson cannot show a lost card).

const MON = 0;
const TUE = 1;
const A_CELL = { day: MON, period: 1 };
const B_CELL = { day: MON, period: 2 };
const A_MIRROR = { day: TUE, period: 3 };
const B_MIRROR = { day: TUE, period: 4 };

const slotSel = (cell) =>
  `#editor-root .chrx-slot[data-day="${cell.day}"][data-period="${cell.period}"]`;

async function seedRepro(page) {
  const pair = await page.evaluate(
    ({ cells }) => {
      const S = window.APP.school;
      // Two lessons that already share a class row on screen, so the four cards
      // land in cells the editor actually renders.
      const cards = Array.from(document.querySelectorAll("#editor-root .chrx-vkarta")).filter(
        (el) => !el.closest(".chrx-landing-demo__cell")
      );
      const list = [];
      for (const el of cards) {
        const slot = el.closest(".chrx-slot");
        if (!slot) continue;
        const lesson = S._idx.lessonById[el.dataset.lessonId];
        if (!lesson) continue;
        // Single-period lessons only: a double-period block cannot be swapped
        // (it routes to commit's replace path), so it would not exercise the
        // swap being tested here.
        const len = lesson.lessonLength || (lesson.isLabDouble ? 2 : 1);
        if (len !== 1) continue;
        if (el.dataset.blockLen && el.dataset.blockLen !== "1") continue;
        if (el.classList.contains("locked")) continue;
        list.push({ lessonId: el.dataset.lessonId, row: slot.dataset.row });
      }
      const a = list[0];
      const b = a && list.find((x) => x.row === a.row && x.lessonId !== a.lessonId);
      if (!a || !b) return null;
      S.cards = [
        { lessonId: a.lessonId, day: cells.A.day, period: cells.A.period },
        { lessonId: b.lessonId, day: cells.B.day, period: cells.B.period },
        { lessonId: a.lessonId, day: cells.AM.day, period: cells.AM.period },
        { lessonId: b.lessonId, day: cells.BM.day, period: cells.BM.period },
      ];
      window.Editor.render(document.querySelector(".chrx-editor") || document.body);
      const lesson = S._idx.lessonById[b.lessonId];
      const subject = S._idx.subjectById[lesson.subjectId];
      return {
        a: a.lessonId,
        b: b.lessonId,
        row: a.row,
        label: (subject && (subject.abbr || subject.abbreviation || subject.shortName || subject.name)) || "",
      };
    },
    { cells: { A: A_CELL, B: B_CELL, AM: A_MIRROR, BM: B_MIRROR } }
  );
  expect(pair, "need two lessons sharing a class row").not.toBeNull();
  // The injected state needs a completed render before any drag: otherwise the
  // pointer hits the demo grid that is still on screen.
  await expect
    .poll(async () => page.locator("#editor-root .chrx-vkarta").count(), { timeout: 10_000 })
    .toBe(4);
  await expect(page.locator(`${slotSel(B_CELL)} .chrx-vkarta`).first()).toBeVisible();
  return pair;
}

function state(page) {
  return page.evaluate(() => {
    const S = window.APP.school;
    const per = {};
    for (const el of document.querySelectorAll("#editor-root .chrx-vkarta")) {
      const slot = el.closest(".chrx-slot");
      const key = `${slot.dataset.row}@${slot.dataset.day}/${slot.dataset.period}`;
      per[key] = (per[key] || 0) + 1;
    }
    return {
      placed: (S.cards || []).length,
      keys: (S.cards || []).map((c) => `${c.lessonId}@${c.day}/${c.period}`).sort(),
      stacked: Object.entries(per).filter(([, n]) => n > 1),
      inHand: !!window.APP.editor.cardInHand,
      toasts: Array.from(document.querySelectorAll(".chrx-toast__msg")).map((e) => e.textContent),
      collisionMenu: !!document.querySelector(".chrx-collision-popup__option"),
    };
  });
}

async function drag(page, fromCell, toCell) {
  const from = await page.locator(slotSel(fromCell)).first().boundingBox();
  const to = await page.locator(slotSel(toCell)).first().boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 6, from.y + from.height / 2 + 2, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 14 });
  await page.mouse.up();
  await page.waitForTimeout(450);
}

const MENU = ".chrx-collision-menu";
const cell = (id, c) => `${id}@${c.day}/${c.period}`;

test("dropping on an occupied slot opens the collision menu there; Cancel changes nothing", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await loadDemoSchool(page);
  const pair = await seedRepro(page);
  const before = await state(page);
  const slot = await page.locator(slotSel(B_CELL)).first().boundingBox();
  await drag(page, A_CELL, B_CELL);

  const menu = page.locator(MENU);
  await expect(menu).toContainText("Collisions found");
  await expect(menu.locator(".chrx-collision-popup__item")).toHaveCount(1);
  await expect(menu.locator("button:not([data-act=swap])")).toHaveText([
    "Remove collisions and place the card", "Ignore conflicts and place the card", "Cancel"]);
  await expect(menu.locator("button").first()).toBeFocused();
  // Beside the drop, not a dialog in the middle of the screen.
  const box = await menu.boundingBox();
  expect(Math.abs(box.x - (slot.x + slot.width / 2))).toBeLessThan(40);
  expect(Math.abs(box.y - (slot.y + slot.height / 2))).toBeLessThan(40);
  // The carried card and its popup do not sit under or over the menu.
  await expect(page.locator(".chrx-card-ghost")).toBeHidden();
  await page.mouse.move(box.x + 20, box.y + 12);
  await page.waitForTimeout(120);
  await expect(page.locator(".chrx-drag-tooltip")).toBeHidden();
  expect((await state(page)).keys).toEqual(before.keys);

  await menu.getByRole("button", { name: "Cancel" }).click();
  await expect(menu).toHaveCount(0);
  const after = await state(page);
  expect(after.keys).toEqual(before.keys);
  expect(after.inHand).toBe(false);
  expect(pair.a).not.toBe(pair.b);
  expect(errors).toEqual([]);
});

test("Remove collisions places the card and sends the other to Unplaced", async ({ page }) => {
  await loadDemoSchool(page);
  const pair = await seedRepro(page);
  const before = await state(page);
  await drag(page, A_CELL, B_CELL);
  await page.keyboard.press("Enter");          // the first choice is the default
  await expect(page.locator(MENU)).toHaveCount(0);
  const after = await state(page);
  expect(after.inHand, "nothing may jump into the user's hand").toBe(false);
  expect(after.keys).toEqual([cell(pair.a, B_CELL), cell(pair.a, A_MIRROR), cell(pair.b, B_MIRROR)].sort());
  expect(after.toasts.some((t) => /unplaced/i.test(t))).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await state(page)).keys).toEqual(before.keys);
});

test("Ignore conflicts keeps both cards in the slot", async ({ page }) => {
  await loadDemoSchool(page);
  const pair = await seedRepro(page);
  await drag(page, A_CELL, B_CELL);
  await page.locator(MENU).getByRole("button", { name: /Ignore conflicts/ }).click();
  const after = await state(page);
  expect(after.keys).toEqual([cell(pair.a, B_CELL), cell(pair.b, B_CELL), cell(pair.a, A_MIRROR), cell(pair.b, B_MIRROR)].sort());
});

test("click-carry asks too, even where the teacher is busy in another class", async ({ page }) => {
  await loadDemoSchool(page);
  const pair = await seedRepro(page);
  // A lesson of another class taught by A's teacher, at a slot free in A's row.
  const other = await page.evaluate(({ a, row }) => {
    const S = window.APP.school, L = S._idx.lessonById[a];
    const o = S.lessons.find((l) => (l.classIds || []).length && !l.classIds.includes(row) &&
      (l.lessonLength || 1) === 1 && !l.isLabDouble);
    S._idx.lessonById[o.id].teacherIds = [...L.teacherIds];
    S.cards.push({ lessonId: o.id, day: 2, period: 2 });
    window.Editor.render(document.querySelector(".chrx-editor"));
    return o.id;
  }, { a: pair.a, row: pair.row });
  const free = { day: 2, period: 2 };
  await page.locator(`${slotSel(A_CELL)} .chrx-vkarta`).first().click();
  await page.waitForFunction(() => !!window.APP.editor.cardInHand);
  await page.locator(slotSel(free)).first().click();
  await expect(page.locator(MENU).locator(".chrx-collision-popup__item")).toHaveCount(1);
  await page.locator(MENU).getByRole("button", { name: /Remove collisions/ }).click();
  const keys = (await state(page)).keys;
  expect(keys).toContain(cell(pair.a, free));
  expect(keys).not.toContain(cell(other, free));
});

test("a double is removed whole, and split groups of one class do not clash", async ({ page }) => {
  await loadDemoSchool(page);
  const pair = await seedRepro(page);
  // B becomes an imported double: two rows, one lesson.
  await page.evaluate(({ b, cells }) => {
    const S = window.APP.school;
    S._idx.lessonById[b].lessonLength = 2;
    S.cards = S.cards.filter((c) => !(c.lessonId === b && c.day === cells.day));
    S.cards.push({ lessonId: b, day: cells.day, period: 2 }, { lessonId: b, day: cells.day, period: 3 });
    window.Editor.render(document.querySelector(".chrx-editor"));
  }, { b: pair.b, cells: B_CELL });
  await drag(page, A_CELL, B_CELL);
  await expect(page.locator(".chrx-collision-popup__item")).toHaveCount(1);
  await page.keyboard.press("Enter");
  expect((await state(page)).keys).toEqual([cell(pair.a, B_CELL), cell(pair.a, A_MIRROR), cell(pair.b, B_MIRROR)].sort());

  // Two halves of the class, different teachers and rooms: no question to ask.
  await page.evaluate(({ a, b, row }) => {
    const S = window.APP.school, I = S._idx.lessonById;
    S.groups = [...(S.groups || []), { id: "ga", classId: row, divisionTag: 9 }, { id: "gb", classId: row, divisionTag: 9 }];
    Object.assign(I[a], { groupIds: ["ga"], teacherIds: ["ta"], preferredRoomId: null });
    Object.assign(I[b], { groupIds: ["gb"], teacherIds: ["tb"], preferredRoomId: null, lessonLength: 1 });
    S.cards = [{ lessonId: a, day: 0, period: 1 }, { lessonId: b, day: 0, period: 2 }];
    window.Editor.render(document.querySelector(".chrx-editor"));
  }, pair);
  await drag(page, A_CELL, B_CELL);
  await expect(page.locator(MENU)).toHaveCount(0);
  expect((await state(page)).keys).toEqual([cell(pair.a, B_CELL), cell(pair.b, B_CELL)].sort());
});
