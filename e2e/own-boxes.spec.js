import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";
import fs from "node:fs";
import path from "node:path";

const SHOT_DIR = "/tmp/claude-1002/boxes";

test.beforeAll(() => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
});

function watchNativeDialogs(page) {
  const seen = [];
  page.on("dialog", (d) => {
    seen.push(`${d.type()}:${d.message()}`);
    d.dismiss().catch(() => {});
  });
  return seen;
}

test("askYesNo handles yes, no, safe focus, Tab trap, Enter, Esc, outside click, drag safety, and focus return", async ({ page }) => {
  const nativeDialogs = watchNativeDialogs(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });

  await page.evaluate(() => {
    const btn = document.createElement("button");
    btn.id = "test-ask-trigger";
    btn.type = "button";
    btn.textContent = "Open box";
    btn.style.cssText = "position:fixed;top:12px;left:12px;z-index:200";
    document.body.appendChild(btn);
    btn.focus();
  });

  const trigger = page.locator("#test-ask-trigger");
  const ask = page.locator(".chrx-ask");

  // 1. Focus starts on safe button; Enter triggers safe (false); focus returns.
  await trigger.focus();
  const enterNoPromise = page.evaluate(() =>
    window.ChrxAsk.askYesNo({
      title: "Delete teacher?",
      text: "This also removes their lessons from the timetable.\n\nUndo brings everything back.",
      yes: "Delete teacher",
      no: "Keep teacher",
      danger: true,
    })
  );
  await expect(ask).toBeVisible();
  await expect(ask).toHaveAttribute("role", "alertdialog");
  await expect(ask).toHaveAttribute("aria-modal", "true");
  await expect(ask.locator('[data-ask="no"]')).toBeFocused();
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-yesno-danger-light-1440.png") });
  // Tab cycles strictly inside the box.
  await page.keyboard.press("Tab");
  await expect(ask.locator('[data-ask="yes"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(ask.locator('[data-ask="no"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(ask.locator('[data-ask="yes"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(ask.locator('[data-ask="no"]')).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await enterNoPromise).toBe(false);
  await expect(ask).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // 2. Tab to yes + Enter returns true.
  const enterYesPromise = page.evaluate(() =>
    window.ChrxAsk.askYesNo({
      title: "Import lesson rules",
      text: "Found 4 rules. Merge them into this timetable?",
      yes: "Import rules",
      no: "Skip import",
      danger: false,
    })
  );
  await expect(ask).toHaveAttribute("role", "dialog");
  await expect(ask.locator('[data-ask="no"]')).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(ask.locator('[data-ask="yes"]')).toBeFocused();
  await page.keyboard.press("Enter");
  expect(await enterYesPromise).toBe(true);
  await expect(trigger).toBeFocused();

  // 3. Clicking No returns false; clicking Yes returns true.
  const clickNo = page.evaluate(() =>
    window.ChrxAsk.askYesNo({ title: "Clear row?", yes: "Clear row", no: "Keep lessons", danger: true })
  );
  await ask.getByRole("button", { name: "Keep lessons" }).click();
  expect(await clickNo).toBe(false);

  const clickYes = page.evaluate(() =>
    window.ChrxAsk.askYesNo({ title: "Clear row?", yes: "Clear row", no: "Keep lessons", danger: true })
  );
  await ask.getByRole("button", { name: "Clear row" }).click();
  expect(await clickYes).toBe(true);

  // 4. Esc cancels; drag from card to scrim does NOT cancel; outside click cancels.
  const escRes = page.evaluate(() =>
    window.ChrxAsk.askYesNo({ title: "Discard?", yes: "Discard", no: "Keep editing", danger: true })
  );
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await escRes).toBe(false);
  await expect(ask).toHaveCount(0);

  const outRes = page.evaluate(() =>
    window.ChrxAsk.askYesNo({ title: "Discard?", yes: "Discard", no: "Keep editing", danger: true })
  );
  await expect(ask).toBeVisible();
  const boxRect = await ask.boundingBox();
  // Drag starting inside the box and releasing on the scrim must stay open.
  await page.mouse.move(boxRect.x + boxRect.width / 2, boxRect.y + 20);
  await page.mouse.down();
  await page.mouse.move(10, 10);
  await page.mouse.up();
  await expect(ask).toBeVisible();
  // Clean outside click cancels.
  await page.mouse.click(10, 10);
  expect(await outRes).toBe(false);
  await expect(ask).toHaveCount(0);
  await expect(trigger).toBeFocused();

  // 5. Real stacking: Esc closes only the ask box, NOT the dirty sheet underneath.
  await page.evaluate(() => window.EntityDialog.act(window.EntityTeachers.open, "new", []));
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();
  const field = sheet.getByRole("textbox").first();
  await field.fill("Temp name");
  await page.keyboard.press("Escape");
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(field).toHaveValue("Temp name");
  await page.keyboard.press("Escape");
  await expect(ask).toBeVisible();
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-over-sheet-light-1440.png") });
  await ask.getByRole("button", { name: "Discard changes" }).click();
  await expect(sheet).toHaveCount(0);

  expect(nativeDialogs).toEqual([]);
});

test("askText validates inline, handles Enter, Esc, outside click, and focus return", async ({ page }) => {
  const nativeDialogs = watchNativeDialogs(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });

  await page.evaluate(() => {
    const btn = document.createElement("button");
    btn.id = "test-text-trigger";
    btn.type = "button";
    btn.textContent = "Rename";
    btn.style.cssText = "position:fixed;top:12px;left:12px;z-index:200";
    document.body.appendChild(btn);
    btn.focus();
  });
  const trigger = page.locator("#test-text-trigger");
  const ask = page.locator(".chrx-ask");
  const input = ask.locator(".chrx-ask__input");

  const textPromise = page.evaluate(() =>
    window.ChrxAsk.askText({
      title: "Rename layout",
      label: "Layout name",
      value: "Morning sheet",
      ok: "Rename layout",
      cancel: "Keep name",
      check: (v) => v.trim() ? null : "Enter a name for this layout.",
    })
  );
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("Morning sheet");
  // Empty submit shows inline error and keeps dialog open.
  await input.fill("   ");
  await page.keyboard.press("Enter");
  await expect(ask).toBeVisible();
  await expect(ask.getByRole("alert")).toHaveText("Enter a name for this layout.");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await page.waitForTimeout(240);
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-text-error-light-1440.png") });
  // Typing clears error; valid Enter resolves text.
  await input.fill("Weekly wall sheet");
  await expect(ask.getByRole("alert")).toBeHidden();
  await page.keyboard.press("Enter");
  expect(await textPromise).toBe("Weekly wall sheet");
  await expect(trigger).toBeFocused();

  // Esc and outside click resolve to null.
  const escNull = page.evaluate(() =>
    window.ChrxAsk.askText({ title: "New tab", label: "Tab name", value: "Tab 1", ok: "Create tab", cancel: "Keep current" })
  );
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await escNull).toBeNull();
  await expect(ask).toHaveCount(0);

  const clickNull = page.evaluate(() =>
    window.ChrxAsk.askText({ title: "New tab", label: "Tab name", value: "Tab 1", ok: "Create tab", cancel: "Keep current" })
  );
  await expect(ask).toBeVisible();
  await page.mouse.click(10, 10);
  expect(await clickNull).toBeNull();
  await expect(ask).toHaveCount(0);

  expect(nativeDialogs).toEqual([]);
});

test("double-clicking Yes only triggers delete once", async ({ page }) => {
  const nativeDialogs = watchNativeDialogs(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: null });

  const startCount = await page.evaluate(() => {
    window.EntityTeachers.open();
    return APP.school.teachers.length;
  });
  const dialog = page.locator('.chrx-ent-dialog[data-entity="teachers"]');
  await dialog.locator(".chrx-ent-tr").first().click();
  await dialog.locator('[data-act="delete"]').click();
  const ask = page.locator(".chrx-ask");
  await expect(ask).toBeVisible();
  const yes = ask.locator('[data-ask="yes"]');
  await yes.dblclick();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => APP.school.teachers.length)).toBe(startCount - 1);

  expect(nativeDialogs).toEqual([]);
});

test("dark mode, 390px phone sizing, and reduced motion", async ({ page }) => {
  const nativeDialogs = watchNativeDialogs(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));

  // Desktop dark screenshots & reduced motion check
  await page.setViewportSize({ width: 1440, height: 900 });
  const darkYesNo = page.evaluate(() =>
    window.ChrxAsk.askYesNo({
      title: "Delete layout",
      text: "Delete layout \"Class timetable\"?\n\nYou can save a new copy at any time.",
      yes: "Delete layout",
      no: "Keep layout",
      danger: true,
    })
  );
  const ask = page.locator(".chrx-ask");
  await expect(ask).toBeVisible();
  const motion = await ask.evaluate((el) => ({
    anim: getComputedStyle(el).animationName,
    z: getComputedStyle(el.parentElement).zIndex,
    font: getComputedStyle(el).fontFamily,
  }));
  expect(motion.anim).toBe("none");
  expect(Number(motion.z)).toBeGreaterThanOrEqual(50000);
  expect(motion.font).toContain("Anek Latin");
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-yesno-danger-dark-1440.png") });
  await page.keyboard.press("Escape");
  expect(await darkYesNo).toBe(false);

  const darkText = page.evaluate(() =>
    window.ChrxAsk.askText({
      title: "Set periods per week",
      label: "Maths periods per week for every class",
      text: "Cells with more than one stream stay as they are.",
      value: "6",
      ok: "Apply count",
      cancel: "Keep counts",
    })
  );
  await expect(ask).toBeVisible();
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-text-dark-1440.png") });
  await page.keyboard.press("Escape");
  expect(await darkText).toBeNull();

  // Phone 390x844 light & dark checks: buttons >= 44px, zero horizontal scroll
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));
  const phoneLight = page.evaluate(() =>
    window.ChrxAsk.askYesNo({
      title: "Delete teacher?",
      text: "This removes the teacher from 4 lessons. Undo brings everything back.",
      yes: "Delete teacher",
      no: "Keep teacher",
      danger: true,
    })
  );
  await expect(ask).toBeVisible();
  const lightMetrics = await page.evaluate(() => {
    const btns = [...document.querySelectorAll(".chrx-ask__btn")].map((b) => Math.round(b.getBoundingClientRect().height));
    const card = document.querySelector(".chrx-ask").getBoundingClientRect();
    return { btns, overflowX: document.documentElement.scrollWidth > window.innerWidth, rightEdge: card.right <= window.innerWidth + 1 };
  });
  expect(lightMetrics.btns.every((h) => h >= 44)).toBe(true);
  expect(lightMetrics.overflowX).toBe(false);
  expect(lightMetrics.rightEdge).toBe(true);
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-yesno-danger-light-390.png") });
  await page.keyboard.press("Escape");
  expect(await phoneLight).toBe(false);

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  const phoneDark = page.evaluate(() =>
    window.ChrxAsk.askText({
      title: "Rename layout",
      label: "Layout name",
      value: "Class timetable",
      ok: "Rename layout",
      cancel: "Keep name",
    })
  );
  await expect(ask).toBeVisible();
  const darkBtns = await page.evaluate(() =>
    [...document.querySelectorAll(".chrx-ask__btn")].map((b) => Math.round(b.getBoundingClientRect().height))
  );
  expect(darkBtns.every((h) => h >= 44)).toBe(true);
  await page.screenshot({ path: path.join(SHOT_DIR, "ask-text-dark-390.png") });
  await page.keyboard.press("Escape");
  expect(await phoneDark).toBeNull();

  expect(nativeDialogs).toEqual([]);
});

test("two things asking for the same unsaved form to go ask once, and both then run", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => {
    const D = window.EntityDialog, box = text => Object.assign(document.createElement("div"), { textContent: text });
    D.openSheet(box("first form"), { title: "First" });
    document.querySelector(".chrx-ent-sheet-scrim").dataset.unsaved = "1";
    D.openSheet(box("second form"), { title: "Second" });
    D.openSheet(box("third form"), { title: "Third" });
  });
  const ask = page.locator(".chrx-ask");
  await expect(ask).toHaveCount(1);
  await ask.getByRole("button", { name: "Discard changes" }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.locator(".chrx-ent-sheet").last()).toContainText("third form");
});
