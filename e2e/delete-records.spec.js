import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const school = (page) => page.evaluate(() => JSON.stringify(APP.school, (k, v) => (k === "_idx" || k === "_meta" ? undefined : v)));
const ghosts = (page) => page.evaluate(() => {
  const s = APP.school, ids = (k) => new Set(s[k].map((x) => x.id)), L = ids("lessons"), T = ids("teachers"), C = ids("classes"), S = ids("subjects"), R = ids("classrooms");
  return s.cards.filter((c) => !L.has(c.lessonId) || (c.classroomId && !R.has(c.classroomId))).length
    + s.lessons.filter((l) => !S.has(l.subjectId) || !l.classIds.length || [...l.classIds].some((x) => !C.has(x)) || l.teacherIds.some((x) => !T.has(x))).length;
});

for (const [entity, kind] of [["Classes", "classes"], ["Teachers", "teachers"], ["Subjects", "subjects"], ["Classrooms", "classrooms"]]) {
  test(`deleting two ${kind} asks by name, removes both cleanly, and undo restores everything`, async ({ page }) => {
    const browserDialogs = [];
    page.on("dialog", (d) => { browserDialogs.push(d.type() + ":" + d.message()); d.dismiss(); });
    await loadDemoSchool(page, { view: null });
    const before = await school(page);
    const [first, second] = await page.evaluate(([entity, kind]) => {
      window[`Entity${entity}`].open();
      return APP.school[kind].slice(0, 2).map((x) => ({ id: x.id, name: x.name }));
    }, [entity, kind]);
    const dialog = page.locator(`.chrx-ent-dialog[data-entity="${kind}"]`);
    const ask = page.locator(".chrx-ask");
    await dialog.locator(`.chrx-ent-tr[data-id="${first.id}"]`).click();
    await dialog.locator('[data-act="delete"]').click();
    await expect(ask).toBeVisible();
    await expect(ask.locator(".chrx-ask__title")).toContainText(`Delete ${first.name}?`);
    await ask.locator('[data-ask="yes"]').click();
    await expect.poll(() => page.evaluate(([k, id]) => APP.school[k].some((x) => x.id === id), [kind, first.id])).toBe(false);
    expect(await ghosts(page)).toBe(0);
    await page.evaluate(() => APP.undo());
    await expect.poll(() => school(page)).toBe(before);

    await page.evaluate((entity) => window[`Entity${entity}`].open(), entity);
    await dialog.locator(`.chrx-ent-tr[data-id="${first.id}"]`).click();
    await dialog.locator(`.chrx-ent-tr[data-id="${second.id}"]`).click({ modifiers: ["ControlOrMeta"] });
    await dialog.locator('[data-act="delete"]').click();
    await expect(ask).toBeVisible();
    await expect(ask.locator(".chrx-ask__title")).toContainText("Delete 2 items?");
    await ask.locator('[data-ask="yes"]').click();
    await expect.poll(() => page.evaluate(([k, ids]) => APP.school[k].filter((x) => ids.includes(x.id)).length, [kind, [first.id, second.id]])).toBe(0);
    expect(await ghosts(page)).toBe(0);
    await page.evaluate(() => APP.undo());
    await expect.poll(() => school(page)).toBe(before);
    expect(browserDialogs).toEqual([]);
  });
}
