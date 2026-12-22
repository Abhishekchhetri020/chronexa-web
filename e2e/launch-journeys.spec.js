import { test as base, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadDemoSchool, openMenuSheet } from "./helpers.js";

const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    await use(page);
    expect(errors).toEqual([]);
  },
});

const button = (page, name) => page.getByRole("button", { name, exact: true }).first();
async function start(page, choice) {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await button(page, "New timetable").click();
  await button(page, choice).click();
}

async function sidebar(page, name) {
  const link = page.locator(".chrx-side-link").filter({ hasText: name }).first();
  if (!(await link.boundingBox())?.width) await button(page, "Toggle sidebar").click();
  await link.click();
}

async function generate(page) {
  await button(page, "Generate").click();
  await page.getByRole("radio", { name: /^Quick/ }).click();
  await page.locator("#csu-prelaunch-start").click();
  await expect(page.locator(".csu-result")).toBeVisible({ timeout: 90000 });
  await button(page, "Use this timetable").click();
  await expect(page.locator(".csu-result")).toBeHidden();
}

async function exportXml(page, info) {
  await sidebar(page, "Export…");
  await page.getByText("Classic XML (.xml)", { exact: true }).click();
  const download = page.waitForEvent("download");
  await button(page, "Export").click();
  const path = info.outputPath("roundtrip.xml");
  await (await download).saveAs(path);
  return path;
}

async function reopen(page, path) {
  const chooser = page.waitForEvent("filechooser");
  await sidebar(page, "Import…");
  await (await chooser).setFiles(path);
  // Wait for this file, since autosave can restore an identical timetable.
  await expect.poll(() => page.evaluate(() => window.APP.school?._meta?.sourceFilename)).toBe("roundtrip.xml");
}

function schoolData(page) {
  return page.evaluate(() => {
    const s = window.APP.school;
    const names = rows => rows.map(row => [row.id, row.name]).sort();
    return {
      subjects: names(s.subjects), teachers: names(s.teachers),
      classes: names(s.classes), rooms: names(s.classrooms),
      periods: s.bell.periods.map(p => [p.label, p.startMin, p.endMin]),
      days: s.daysPerWeek,
      lessons: s.lessons.map(l => [l.id, l.classIds, l.subjectId, l.teacherIds, l.periodsPerWeek, l.preferredRoomId]).sort(),
      cards: s.cards.map(c => [c.lessonId, c.day, c.period, c.classroomId ?? null]).sort(),
    };
  });
}

test("blank school through verification, print and file recovery", async ({ page }, info) => {
  await start(page, /Blank —/);
  for (const [kind, names] of Object.entries({
    subjects: ["Math", "Music", "Art"], teachers: ["Alice", "Bob", "Carol"], classes: ["Oak", "Elm"],
  })) {
    for (const name of names) {
      await page.locator("[name=kind]").selectOption(kind);
      await page.locator("[name=name]").fill(name);
      await button(page, "Add").click();
    }
  }
  const tile = text => page.locator(".chrx-hero-tile").filter({ hasText: text });
  await tile("Classrooms").click();
  await button(page, "Bulk-add from list").click();
  await page.locator("textarea:visible").fill("Studio\nHall");
  await button(page, "Add all").click();
  await page.keyboard.press("Escape");

  await tile("Who teaches").click();
  await button(page, /^New/).click();
  for (const label of ["Math", "Studio"]) {
    await page.locator("select").filter({ has: page.locator('option:text-is("' + label + '")') }).last().selectOption({ label });
  }
  for (const name of ["Oak", "Alice"]) await page.getByText(name, { exact: true }).last().click();
  await page.locator('input[max="20"]').fill("3");
  await button(page, "Save").click();
  await page.keyboard.press("Escape");

  await sidebar(page, "Bells");
  await page.getByText("Default", { exact: true }).last().click();
  await button(page, "Periods").click();
  await page.locator("input[type=time]").first().fill("08:00");
  await button(page, "Done").click();
  await page.keyboard.press("Escape");

  await page.locator('[data-menu="view"]').click();
  await page.locator(".chrx-menu-panel").getByText("Lesson grid", { exact: true }).click();
  const music = page.locator(".chrx-matrix-cell input").nth(4); // Elm × Music
  await music.click();
  await music.fill("2");
  const teacher = page.locator(".chrx-matrix-quick-teacher").first();
  await teacher.selectOption(await teacher.locator("option").filter({ hasText: "Bob" }).getAttribute("value"));
  await button(page, "Save Lesson Grid").click();
  await generate(page);
  await openMenuSheet(page);
  await button(page, "Verification").click();
  await expect(page.getByText("No violations found for this selection.")).toBeVisible();
  await page.keyboard.press("Escape");
  await openMenuSheet(page);
  await button(page, "Print preview").click();
  const preview = page.locator(".chrx-preview-doc .chrx-preview-page").first();
  await expect(preview).toContainText("Oak");
  await expect(preview).toContainText("Math");
  await page.getByRole("combobox", { name: "Report template" }).selectOption("teacher");
  await expect(preview).toContainText("Alice");
  await expect(preview).toContainText("Math");
  await page.keyboard.press("Escape");

  const before = await schoolData(page);
  expect([before.subjects, before.classes, before.teachers, before.rooms, before.lessons, before.cards].map(a => a.length))
    .toEqual([3, 2, 3, 2, 2, 5]);
  expect(before.periods[0][1]).toBe(480);
  // Save is a browser snapshot. Export also gives us a portable file.
  await sidebar(page, "Save");
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: "Save as…" }) });
  await dialog.getByLabel("Name").fill("Oak and Elm");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Saved as · Oak and Elm/)).toBeVisible();
  const file = await exportXml(page, info);
  const xml = await readFile(file, "utf8");
  expect([...xml.matchAll(/<card [^>]*days="([01]+)"/g)].map(m => m[1].length)).toEqual([6, 6, 6, 6, 6]);
  await page.reload();
  // Reload during the autosave debounce offers recovery instead of reopening directly.
  const card = page.locator("#editor-root .chrx-vkarta").first();
  const restore = page.locator(".chrx-restore-card [data-restore]");
  await card.or(restore).first().waitFor();
  if (await restore.isVisible()) await restore.click();
  await card.waitFor();
  await reopen(page, file);
  expect(await schoolData(page)).toEqual(before);
});

test("aSc XML fixture generates and round-trips all entities", async ({ page }, info) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  const chooser = page.waitForEvent("filechooser");
  await page.locator("#start-open-card").click();
  await (await chooser).setFiles(fileURLToPath(new URL("../tests/fixtures/parallel-subgroups.xml", import.meta.url)));
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  const counts = () => page.evaluate(() => ["classes", "teachers", "subjects", "classrooms", "lessons", "cards"]
    .map(key => window.APP.school[key].length));
  const original = await counts();
  expect(original).toEqual([7, 5, 3, 5, 14, 65]);
  await generate(page);
  // The fixture lists each period separately. Generation combines eight
  // pairs into doubles, so 57 starts must still cover all 65 periods.
  const generated = await counts();
  expect(generated).toEqual([...original.slice(0, -1), 57]);
  const periodLoads = () => page.evaluate(() => {
    const s = window.APP.school;
    return s.lessons.map(l => [l.id, s.cards.filter(c => c.lessonId === l.id)
      .reduce((sum, c) => sum + (c.span || l.periodsPerCard || 1), 0)]).sort();
  });
  const required = await page.evaluate(() => window.APP.school.lessons.map(l => [l.id, l.periodsPerWeek]).sort());
  expect(await periodLoads()).toEqual(required);
  // Every lesson, day and period that is filled, however its double is stored.
  const filled = () => page.evaluate(() => {
    const s = window.APP.school, rows = new Set(s.cards.map(c => `${c.lessonId}|${c.day}|${c.period}`));
    return s.cards.flatMap(c => {
      const key = p => `${c.lessonId}|${c.day}|${p}`, lesson = s.lessons.find(l => l.id === c.lessonId);
      const paired = rows.has(key(c.period - 1)) || rows.has(key(c.period + 1));
      const length = c.span || (paired ? 1 : lesson.periodsPerCard || 1);
      return Array.from({ length }, (_, i) => key(c.period + i));
    }).sort();
  });
  const placed = await filled();
  expect(new Set(placed).size).toBe(65);
  await reopen(page, await exportXml(page, info));
  // The file has a row for each period again, as aSc writes it.
  expect(await counts()).toEqual(original);
  expect(await filled()).toEqual(placed);
});

test("template supports manual moves, undo, redo and locked regeneration", async ({ page }) => {
  await start(page, /CBSE school/);
  await generate(page);
  await page.locator('[data-menu="view"]').click();
  await page.locator(".chrx-view-tools").getByText("Focus board").click();
  const card = page.locator("#editor-root .chrx-vkarta").first();
  await expect(card).toBeVisible();
  const original = await card.evaluate(el => ({ ...el.dataset }));
  const occupied = (await schoolData(page)).cards.map(([, day, period]) => `[data-day="${day}"][data-period="${period}"]`);
  const slot = page.locator(`#editor-root .chrx-slot.empty:not(${occupied.join(",")})`).first();
  const target = await slot.evaluate(el => ({ ...el.dataset }));
  const at = ({ day, period }) => page.locator(
    `#editor-root .chrx-vkarta[data-lesson-id="${original.lessonId}"][data-day="${day}"][data-period="${period}"]`
  );
  await card.dragTo(slot, { steps: 12 });
  await expect(at(target)).toBeVisible();
  await button(page, "Undo").click();
  await expect(at(original)).toBeVisible();
  await button(page, "Redo").click();
  await expect(at(target)).toBeVisible();
  await at(target).click({ button: "right" });
  await page.locator("#chrx-card-ctx button").filter({ hasText: "Lock" }).click();
  await expect(at(target)).toHaveClass(/locked/);
  await generate(page);
  await expect(at(target)).toHaveClass(/locked/);
});

test("cover today's absence, confirm and print the published day", async ({ page }) => {
  // Today is a teaching Monday even when CI runs on Sunday.
  await page.clock.setFixedTime(new Date(2026, 8, 7, 10));
  await loadDemoSchool(page, { view: null });
  await sidebar(page, "Substitutions");
  await expect(page.getByLabel("Substitution date")).toHaveValue("2026-09-07");
  const teacher = await page.evaluate(() => {
    const s = window.APP.school;
    const lesson = s.cards.filter(c => c.day === 0).map(c => s._idx.lessonById[c.lessonId]).find(l => l?.teacherIds.length);
    return s._idx.teacherById[lesson.teacherIds[0]].name.trim();
  });
  await page.getByRole("searchbox", { name: "Search absent teachers" }).fill(teacher);
  await page.locator(".chrx-sub-opt").filter({ hasText: teacher }).first().click();
  await button(page, "Generate substitutions").click();
  await expect(page.locator(".chrx-sub-table tbody tr").first()).toBeVisible();
  expect(await page.evaluate(() => window.APP.school.substitutions.some(
    row => row.substituteTeacherId && row.substituteTeacherId !== row.absentTeacherId
  ))).toBe(true);
  await button(page, /5. Publish/).click();
  await button(page, "Confirm day").click();
  await expect(page.locator(".chrx-sub-day-state")).toHaveText("Confirmed");
  await page.evaluate(() => window.addEventListener("beforeprint", () => { window.printStarted = true; }));
  await button(page, "Print published copy").click();
  await expect.poll(() => page.evaluate(() => window.printStarted)).toBe(true);
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#chrx-sub-memo-print")).toContainText("2026-09-07");
  await expect(page.locator("#chrx-sub-memo-print table")).toBeVisible();
});

test("phone switches class, opens a lesson and reaches substitutions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page, { view: null });
  await button(page, "Next class").click();
  const grid = page.getByRole("grid", { name: "I B weekly timetable" });
  const card = grid.locator(".chrx-vkarta").first();
  const lesson = await card.getAttribute("data-lesson-id");
  await card.dblclick();
  await expect(page.locator(`.chrx-ent-dialog [data-id="${lesson}"]`)).toHaveClass(/is-selected/);
  const edit = page.getByRole("dialog", { name: "Edit lesson" });
  await edit.getByRole("button", { name: "Close", exact: true }).click();
  await page.locator(".chrx-ent-dialog footer").getByRole("button", { name: "Close", exact: true }).click();
  await sidebar(page, "Substitutions");
  await expect(page.getByRole("heading", { name: "Substitution planner" })).toBeVisible();
});
