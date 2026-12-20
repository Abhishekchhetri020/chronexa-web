import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";
test.use({ viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }) => loadDemoSchool(page, { view: null }));

test("labels are never broken mid-word and the tray counts each double once", async ({ page }) => {
  await expect(page.locator("#chrx-tray-stats")).toContainText("946");
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll("#editor-root .chrx-vk-line1")].filter(e => {
    const r = document.createRange(); r.selectNodeContents(e);
    return r.getClientRects().length > 1 && !/[ .]/.test(e.textContent);
  }).length)).toBe(0);
});

test("hovering a card never moves the tray's divider handle", async ({ page }) => {
  const x = () => page.locator("#chrx-curtain-handle").evaluate(e => e.getBoundingClientRect().x);
  await page.mouse.move(5, 5);
  const before = await x();
  await page.locator("#editor-root .chrx-vkarta").nth(40).hover();
  await expect(page.locator("#chrx-compact-preview .chrx-preview-tile")).toBeVisible();
  expect(await x()).toBe(before);
});

test("a split can be added, sized, cancelled, saved and undone; linked groups are protected", async ({ page }) => {
  const id = await page.evaluate(() => APP.school.classes.find(c => c.name === "VI A").id);
  const groups = () => page.evaluate(id => JSON.stringify(APP.school.groups.filter(g => g.classId === id)), id);
  const before = await groups();
  const sheet = page.locator(".chrx-ent-sheet");
  const open = async () => {
    await page.evaluate(id => EntityClasses.open({ focusDivision: id }), id);
    await expect(sheet.locator(".chrx-split")).toHaveCount(6);
    await sheet.getByPlaceholder(/Other groups/).fill("Red, Blue, Green");
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
    await expect(sheet.locator(".chrx-split")).toHaveCount(7);
  };
  await open();
  await expect(sheet.getByRole("button", { name: "Remove group Urdu" })).toBeDisabled();
  await sheet.getByLabel("Students in Red").fill("12");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  expect(await groups()).toBe(before);
  await page.keyboard.press("Escape");
  await open();
  await sheet.getByLabel("Students in Red").fill("12");
  await sheet.getByRole("button", { name: "Save" }).click();
  expect(JSON.parse(await groups()).find(g => g.name === "Red").studentCount).toBe(12);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+z");
  await expect.poll(groups).toBe(before);
});

test("the relation editor draws the rule and follows the chosen scope", async ({ page }) => {
  await page.evaluate(() => EntityRelations.open());
  await page.locator('.chrx-ent-btn[data-act="new"]').click();
  const form = page.getByRole("dialog", { name: "New relation" });
  await expect(form.locator(".chrx-rel-example")).toHaveCount(2);
  await form.getByLabel("Condition", { exact: true }).selectOption("n_6");
  await expect(form.locator(".chrx-rel-explained")).toContainText("B starts right after A");
  await expect(form.locator(".chrx-rel-explained")).toContainText("A: all subjects");
  await form.getByLabel("Condition", { exact: true }).selectOption("a_6");
  await form.getByLabel("Max in a row").fill("3");
  await expect(form.locator(".chrx-rel-explained")).toContainText("3 in a row");
});

test("search lists a room and a subject with the same name, acts on them and keeps the query", async ({ page }) => {
  await page.evaluate(() => { APP.school.classrooms.push({ id: "twin", name: APP.school.subjects[0].name }); CreateNew.refreshIndex(); });
  const name = await page.evaluate(() => APP.school.subjects[0].name);
  await page.keyboard.press("Meta+k");
  const search = page.locator("#chrx-palette input");
  await search.fill(name);
  const hits = page.locator(".chrx-palette-item", { hasText: name });
  await expect(hits.filter({ hasText: "Classroom" })).toHaveCount(1);
  const subject = hits.filter({ has: page.locator(".chrx-palette-item__sub", { hasText: "Subject" }) }).first();
  await subject.hover();
  await subject.getByRole("button", { name: /^Lessons/ }).click();
  await expect(page.locator('[data-entity="lessons"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+k");
  await expect(search).toHaveValue(name);
  await subject.hover();
  await subject.getByRole("button", { name: /^Timetable/ }).click();
  expect(await page.evaluate(() => APP.editor.perspective)).toBe("subject");
});

test("a lesson shared by many teachers prints readable text and still names everyone", async ({ page }) => {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
  const sheet = page.locator(".chrx-preview-page").first();
  await expect(sheet.locator(".chrx-print-notes")).toContainText("Note 1");
  const result = await sheet.evaluate(p => {
    const S = APP.school, idx = S._idx;
    const cls = S.classes[0].id;
    const lesson = S.lessons.filter(l => l.classIds.includes(cls)).sort((a, b) => b.teacherIds.length - a.teacherIds.length)[0];
    const notes = p.querySelector(".chrx-print-notes");
    return {
      missing: lesson.teacherIds.map(id => idx.teacherById[id].name).filter(n => !notes.textContent.includes(n)),
      smallest: Math.min(...[...p.querySelectorAll('[data-chrx-el="teacher"]')].filter(e => e.textContent.trim()).map(e => parseFloat(getComputedStyle(e).fontSize))),
      cells: Math.min(...[...p.querySelectorAll(".chrx-pivot-datacell")].map(e => e.offsetWidth)),
      inside: notes.getBoundingClientRect().bottom <= p.getBoundingClientRect().bottom,
    };
  });
  expect(result.missing).toEqual([]);
  expect(result.inside).toBe(true);
  expect(result.cells).toBeGreaterThan(100);
  expect(result.smallest).toBeGreaterThanOrEqual(8.5);
});

test("Statistics lists supervision duties with minutes from the bell", async ({ page }) => {
  const name = await page.evaluate(() => {
    const S = APP.school, t = S.teachers[0], classroomid = S.classrooms[0].id;
    S.classroomsupervisions = [
      { id: "d1", teacherid: t.id, classroomid, day: 0, period: 1 },
      { id: "d2", teacherid: t.id, classroomid, day: 1, period: 2 },
      { id: "d3", teacherid: t.id, classroomid, day: 2, period: 2, break: true },
    ];
    StatisticsPanel.open();
    return t.name;
  });
  const table = page.locator(".chrx-stats-panel table").filter({ hasText: "Duties" });
  // P1 is 8:00 to 8:50 and P2 is 8:50 to 9:35; the break duty has no length.
  await expect(table.locator("tbody tr", { hasText: name }).first()).toContainText("3 · 95 min *");
});

test("constraints are named in words, every classroom column fits, and Publish counts cards once", async ({ page }) => {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:list-constraints")));
  await expect(page.getByText("Parallel subgroups").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/^N \d+$/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => EntityClassrooms.open());
  const table = page.locator('[data-entity="classrooms"] .chrx-ent-table-wrap');
  await expect(table).toBeVisible();
  expect(await table.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:publish-timetable")));
  await expect(page.getByText(/946 lessons/)).toBeVisible();
});

test("a constraint opens its timetable and returns to the same place in the list", async ({ page }) => {
  await page.evaluate(() => InputtedConstraintsDialog.open());
  const search = page.getByLabel("Search constraints");
  await search.fill("Language Room");
  const target = await page.locator(".chrx-cst-item .chrx-cst-title").first().innerText();
  await page.getByRole("button", { name: "Show timetable: " + target }).first().click();
  await expect(page.locator(".chrx-cst-panel")).toHaveCount(0);
  const name = target.split(" · ").at(-1);
  await expect(page.locator("#editor-root .chrx-rowlabel", { hasText: name }).first()).toBeInViewport();
  await page.getByRole("button", { name: "← Back to constraints" }).click();
  await expect(search).toHaveValue("Language Room");
  await expect(page.locator(".chrx-cst-back")).toHaveCount(0);
});
