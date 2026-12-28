// Faults a person met while doing real work: pasting a school in, copying lessons,
// the phone's Back button, the school day, and empty pages.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

const front = async page => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor && window.BulkAddWizard);
};
async function blank(page) {
  await front(page);
  await page.getByRole("button", { name: "New timetable", exact: true }).first().click();
  await page.getByRole("button", { name: /Blank:/ }).click();
  await expect(page.locator("#chrx-page")).toBeVisible();
}
const fire = (page, name) => page.evaluate(n => window.dispatchEvent(new CustomEvent(n)), name);
const school = (page, fn) => page.evaluate(fn);
const sheet = page => page.locator(".chrx-ent-sheet").last();
const tool = (page, name) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name, exact: true }).click();

test("the paste box shows what it will make, skips headings and serial numbers, and adds nobody twice", async ({ page }) => {
  await blank(page);
  await school(page, () => window.APP.mutate("seed", s => { s.teachers.push({ id: "t0", name: "Anita Rao", abbr: "AR" }); }));
  await page.evaluate(() => window.BulkAddWizard.open("teachers", window.APP.school));
  await page.locator(".chrx-bulk-text").fill("S.No\tTeacher Name\tSubject\n1\tAnita Rao\tEnglish\n2\tArun Roy\tMaths\n3\tAsha Rai\tHindi\n4\tArun Roy\tArt");
  const rows = page.locator(".chrx-bulk-table tbody tr");
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText("already there");
  await expect(rows.nth(3)).toContainText("twice in your list");
  await expect(page.locator(".chrx-bulk-column")).toHaveValue("1");
  await page.locator(".chrx-bulk-column").selectOption({ label: "Subject" });
  await expect(rows.first()).toContainText("English");
  await page.locator(".chrx-bulk-column").selectOption({ label: "Teacher Name" });
  await page.getByRole("button", { name: "Add 2", exact: true }).click();
  const teachers = await school(page, () => window.APP.school.teachers.map(t => [t.name, t.abbr]));
  expect(teachers).toEqual([["Anita Rao", "AR"], ["Arun Roy", "ARo"], ["Asha Rai", "ARa"]]);
});

test("a class cannot be copied onto itself, and the class page goes straight to the class list", async ({ page }) => {
  await front(page);
  await loadDemoSchool(page);
  const source = await school(page, () => {
    const c = window.APP.school.classes.find(k => window.APP.school.lessons.some(l => l.classIds.includes(k.id)));
    return { id: c.id, name: c.name };
  });
  await tool(page, "Lessons");
  await page.locator(`#chrx-page .pg-names [data-id="${source.id}"]`).click();
  await page.locator("#chrx-page").getByRole("button", { name: "Copy to another class" }).click();
  const list = page.locator(".chrx-ent-sheet").filter({ hasText: "Available classes" });
  await expect(list).toBeVisible();
  await expect(list.getByText(source.name, { exact: true })).toHaveCount(0);
  await list.getByRole("button", { name: "Select all" }).click();
  await expect(list.getByText(source.name, { exact: true })).toHaveCount(0);
});

test("a name already on the list is refused out loud, beside the field", async ({ page }) => {
  await blank(page);
  for (const [open, field, name, noun] of [
    ["EntitySubjects", "Name", "Maths", "subject"], ["EntityClasses", "Name", "5A", "class"],
    ["EntityClassrooms", "Name", "Hall", "classroom"], ["EntityTeachers", "Last name", "Rao", "teacher"],
  ]) {
    const add = async () => {
      await page.evaluate(o => window.EntityDialog.act(window[o].open, "new", []), open);
      await sheet(page).getByRole("textbox", { name: new RegExp(`^${field}`) }).first().fill(name);
      await sheet(page).getByRole("button", { name: "Save", exact: true }).click();
    };
    await add();
    await add();
    await expect(sheet(page).getByRole("alert")).toHaveText(`A ${noun} with this name is already on the list.`);
    await page.keyboard.press("Escape");
    const ask = page.locator(".chrx-ask");
    if (await ask.count()) {
      await ask.getByRole("button", { name: "Discard changes" }).click();
    }
    if (await page.locator(".chrx-ent-sheet").count()) {
      await page.locator(".chrx-ent-sheet__x").last().click();
      if (await ask.count()) await ask.getByRole("button", { name: "Discard changes" }).click();
    }
  }
});

test("Save and add another keeps adding, and rare fields are one press away under More", async ({ page }) => {
  await blank(page);
  await page.evaluate(() => window.EntityDialog.act(window.EntitySubjects.open, "new", []));
  await expect(sheet(page).getByText("Contract weight")).toBeHidden();
  await sheet(page).getByText("More", { exact: true }).click();
  await expect(sheet(page).getByText("Contract weight")).toBeVisible();
  await sheet(page).getByRole("textbox", { name: /^Name/ }).fill("Maths");
  await sheet(page).getByRole("button", { name: "Save and add another" }).click();
  await expect(sheet(page).getByRole("textbox", { name: /^Name/ })).toHaveValue("");
  expect(await school(page, () => window.APP.school.subjects.map(s => s.name))).toEqual(["Maths"]);
});

test("the school day says it is not saved, on the page and on the guide, and warns before a reload", async ({ page }) => {
  await blank(page);
  await page.locator("#chrx-page").getByRole("button", { name: /School day/ }).first().click();
  await page.getByRole("button", { name: "Remove last period" }).click();
  await expect(page.locator("#chrx-page .pg-unsaved")).toHaveText("Not saved yet");
  await fire(page, "app:new");
  await expect(page.locator("#chrx-page")).toContainText("Not saved yet");
  const warned = page.waitForEvent("dialog");
  page.reload().catch(() => {});
  const dialog = await warned;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
});

test("the guide counts the breaks in the day, and the top bar follows the school's name", async ({ page }) => {
  await blank(page);
  await school(page, () => window.APP.mutate("seed", s => {
    s.breaks = [];
    s.bell = { periods: [[1, 480, 520], [2, 520, 560], [3, 580, 620], [4, 640, 680]].map(([index, startMin, endMin]) => ({ index, label: String(index), startMin, endMin })) };
    s.schoolName = "Test Valley School";
  }));
  await fire(page, "app:new");
  await expect(page.locator("#chrx-page")).toContainText("4 periods, 2 breaks");
  await expect(page.locator("#woven-school-name")).toHaveText("Test Valley School");
});

test("a photo opened as a timetable says so where it can be seen", async ({ page }) => {
  await front(page);
  await page.locator("#xml-file").setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from("x") });
  await expect(page.getByText("Can't open .jpg.", { exact: false }).last()).toBeInViewport();
});

test("empty pages say how to begin and never claim there are no clashes", async ({ page }) => {
  await blank(page);
  const guide = page.locator("#chrx-page .pg-guided");
  await fire(page, "app:verify");
  await expect(page.locator("#chrx-page h1")).toHaveText("Nothing to check yet");
  await expect(page.locator("#chrx-page")).not.toContainText("No clashes");
  await expect(page.locator("#chrx-page").getByRole("button", { name: "Print timetables" })).toHaveCount(0);
  await fire(page, "app:list-constraints");
  await expect(guide).toContainText("add your lessons first");
  await expect(page.locator("#chrx-page")).not.toContainText("in period 1 1 to");
  await guide.getByRole("button", { name: "Add lessons" }).click();
  await expect(guide).toContainText("add your classes first");
  for (const [tab, button] of [["teachers", "Add teacher"], ["classes", "Add class"], ["subjects", "Add subject"], ["classrooms", "Add classroom"]]) {
    await page.locator(`#chrx-page [data-go="tab"][data-id="${tab}"]`).first().click();
    await expect(guide.getByRole("button", { name: button, exact: true })).toBeVisible();
    await expect(guide.getByRole("button", { name: "Paste from Excel" })).toBeVisible();
  }
  await fire(page, "app:statistics");
  const chooser = page.waitForEvent("filechooser");
  await guide.getByRole("button", { name: "Open a file" }).click();
  await chooser;
});

test("lessons left without a teacher are counted on the Teachers page, with a way to give them one", async ({ page }) => {
  await front(page);
  await loadDemoSchool(page);
  const n = await school(page, () => {
    const s = window.APP.school, id = s.lessons.find(l => l.teacherIds.length === 1).teacherIds[0];
    window.APP.mutate("seed", () => { for (const l of s.lessons) l.teacherIds = l.teacherIds.filter(t => t !== id); });
    return s.lessons.filter(l => !l.teacherIds.length).length;
  });
  await tool(page, "Teachers");
  const line = page.locator("#chrx-page .pg-orphans");
  await expect(line).toContainText(`${n} lesson`);
  await line.getByRole("button", { name: "Choose a teacher" }).click();
  await expect(page.locator(".chrx-ent-sheet")).toContainText(`${n} lessons selected`);
});

async function substitution(page) {
  await page.goto("/substitution.html?demo");
  await page.locator("#subs[data-ready]").waitFor();
  await page.evaluate(() => window.Subs.setDate("2026-12-28", "day"));
  await page.locator(".dy-head h1").waitFor();
  await page.evaluate(() => {
    const S = window.Subs.school, load = new Map();
    for (const c of S.cards) if (c.day === 0) for (const id of S._idx.lessonById[c.lessonId]?.teacherIds || []) load.set(id, (load.get(id) || 0) + 1);
    window.Subs.away([[...load].sort((a, b) => b[1] - a[1])[0][0]], { fill: false });
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const block = page => page.locator('.dy [data-region="board"] .dy-block[data-slot]').first();
  const panel = page => page.locator(".dy-panel");

  test("Back closes the lesson sheet and stays on Today", async ({ page }) => {
    await substitution(page);
    await page.locator('.sb-nav [data-nav="notice"]').click();
    await page.locator('.sb-nav [data-nav="day"]').click();
    await block(page).tap();
    await expect(panel(page)).toBeVisible();
    await page.goBack();
    await expect(panel(page)).toBeHidden();
    await expect(page).toHaveURL(/#day/);
    await block(page).tap();
    await panel(page).getByRole("button", { name: "Close" }).tap();
    await expect(panel(page)).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(/#notice/);
  });

  test("choosing a teacher closes the sheet, and Undo is still offered", async ({ page }) => {
    await substitution(page);
    await block(page).tap();
    await panel(page).locator(".dy-cand").first().tap();
    await expect(panel(page)).toBeHidden();
    await expect(page.locator(".sb-toast").getByRole("button", { name: "Undo" })).toBeVisible();
  });
});

test("Copy as text names nobody for a cancelled lesson", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await substitution(page);
  const present = await page.evaluate(() => {
    const plan = window.Subs.plan(), S = window.Subs.school;
    const slot = window.Substitution.lessonOptions(S, plan).find(s => !plan.slots.some(p => p.slotKey === s.slotKey) && s.teacherIds?.length === 1);
    window.Subs.change("Cancel lesson", p => { p.slots.push(slot); window.Substitution.setCancelled(p, slot.slotKey, true, "Trip"); });
    return S._idx.teacherById[slot.teacherIds[0]].name;
  });
  await page.evaluate(() => window.Subs.go("notice", { date: "2026-12-28" }));
  await page.getByRole("button", { name: "Copy as text" }).click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("*Other lesson changes*");
  expect(text).not.toContain(`In place of ${present}`);
});

test("leaving a limit box keeps the focus on the next one", async ({ page }) => {
  await substitution(page);
  await page.evaluate(() => window.Subs.go("staff", { part: "people" }));
  const boxes = page.locator('.st [data-in="limit"]');
  await boxes.first().fill("2");
  await page.keyboard.press("Tab");
  await expect(boxes.nth(1)).toBeFocused();
  await boxes.nth(1).fill("3");
  await boxes.nth(2).click();
  await expect(boxes.nth(2)).toBeFocused();
});
