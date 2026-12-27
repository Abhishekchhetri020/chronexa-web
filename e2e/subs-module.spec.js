// Substitution as a module of its own: the ways in, the notice, the register,
// staff and rules, a changed timetable, and a copy to keep.
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

const MONDAY = "2026-12-28", SAMPLE = "docs/demo_sample-school.xml";
const ready = page => page.locator("#subs[data-ready]").waitFor();
const toast = page => page.locator(".sb-toast");
const saved = page => expect(page.locator(".sb-saved")).toHaveText("Saved");

async function demo(page, view = "day", params = {}) {
  await page.goto("/substitution.html?demo=blank");
  await ready(page);
  await page.evaluate(([d, v, p]) => { window.Subs.setDate(d, "day"); if (v !== "day") window.Subs.go(v, { date: d, ...p }); }, [MONDAY, view, params]);
  await expect(page.locator(`#subs[data-view="${view}"]`)).toBeVisible();
}
const busiest = (page, n = 1) => page.evaluate(n => {
  const S = window.Subs.school, load = new Map();
  for (const c of S.cards) if (c.day === 0) for (const id of S._idx.lessonById[c.lessonId]?.teacherIds || []) load.set(id, (load.get(id) || 0) + 1);
  return [...load].sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => ({ id, name: S._idx.teacherById[id].name.trim() }));
}, n);
const away = async (page, n = 1) => { const list = await busiest(page, n); await page.evaluate(ids => window.Subs.away(ids), list.map(t => t.id)); return list; };

test("the front page has two doors, and a file dropped into Substitution opens today", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Timetable", exact: true, level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Substitution", exact: true, level: 2 })).toBeVisible();
  await page.locator("#sub-xml-file").setInputFiles(SAMPLE);
  await page.waitForURL(/substitution\.html/);
  await ready(page);
  await expect(page.locator('#subs[data-view="day"]')).toBeVisible();
  expect(await page.evaluate(() => window.Subs.school.teachers.length)).toBeGreaterThan(5);
});

test("a wrong file is refused in plain words, a right one is checked, named and remembered", async ({ page }) => {
  await page.goto("/substitution.html#start");
  await ready(page);
  await page.locator("#sb-start-file").setInputFiles({ name: "marks.xml", mimeType: "application/xml", buffer: Buffer.from("<marks><m/></marks>") });
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator("#sb-start-file").setInputFiles(SAMPLE);
  await expect(page.getByRole("heading", { name: "Check what was found" })).toBeVisible();
  await page.getByLabel("School name").fill("Riverside School");
  await page.getByRole("button", { name: "Start with today" }).click();
  await expect(page.locator(".sb-school")).toHaveText("Riverside School");
  await page.goto("/substitution.html");
  await ready(page);
  await expect(page.locator(".sb-school")).toHaveText("Riverside School");
  await page.goto("/substitution.html#start");
  await page.reload();
  await ready(page);
  await expect(page.getByRole("button", { name: /^Riverside School/ })).toBeVisible();
});

test("Cover in the timetable editor brings that timetable here", async ({ page }) => {
  await page.goto("/");
  await page.locator("#cta-landing-demo").click();
  await page.locator('[data-job="substitutions"]').click();
  await page.waitForURL(/substitution\.html/);
  await ready(page);
  await expect(page.locator('#subs[data-view="day"]')).toBeVisible();
  expect(await page.evaluate(() => window.Subs.school.cards.length)).toBeGreaterThan(20);
});

test("the notice names everyone, keeps its note, and records the answers", async ({ page }) => {
  await demo(page);
  const [gone] = await away(page);
  await page.getByRole("link", { name: "Notice" }).click();
  await expect(page.locator(".nt-page")).toContainText(gone.name);
  const subs = await page.evaluate(() => [...new Set(window.Subs.plan().slots.filter(s => s.substituteTeacherId).map(s => window.Subs.school._idx.teacherById[s.substituteTeacherId].name.trim()))]);
  expect(subs.length).toBeGreaterThan(0);
  for (const name of subs) await expect(page.locator(".nt-page")).toContainText(name);
  await page.locator('[data-in="note"]').fill("Assembly is in the hall");
  await page.locator('[data-in="note"]').blur();
  await page.getByRole("button", { name: "Mark this day final" }).click();
  await page.locator('[data-in="reply"]').first().selectOption({ index: 1 });
  await saved(page);
  await page.reload();
  await ready(page);
  await expect(page.locator('[data-in="note"]')).toHaveValue("Assembly is in the hall");
  await expect(page.getByRole("button", { name: "Mark this day final" })).toHaveCount(0);
});

test("the register counts who was away and who covered, and saves an Excel file", async ({ page }) => {
  await demo(page);
  const list = await away(page, 2);
  const filled = await page.evaluate(() => window.Subs.plan().slots.filter(s => s.substituteTeacherId).length);
  await page.getByRole("link", { name: "Register" }).click();
  await expect(page.locator(".rg h1")).toHaveText("December 2026");
  await expect(page.locator(".rg-head")).toContainText(`2 days away, ${filled} lessons covered`);
  for (const t of list) await expect(page.locator(".rg-away")).toContainText(t.name);
  await page.locator('.rg-away [data-do="person"]').first().click();
  await expect(page.locator(".rg-away ol")).toContainText("Monday, 28 December");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Excel", exact: true }).click()]);
  expect(file.suggestedFilename()).toMatch(/^substitution-register-2026-12-01-to-2026-12-31\.(xlsx|csv)$/);
  await page.getByRole("button", { name: "Month after" }).click();
  await expect(page.locator(".rg-head")).toContainText("Nobody was away in these days");
});

test("someone who may not be asked is never chosen, and a day limit holds", async ({ page }) => {
  await demo(page);
  await away(page, 1);
  const first = await page.evaluate(() => { const S = window.Subs.school, id = window.Subs.plan().slots.find(s => s.substituteTeacherId).substituteTeacherId; return { id, name: S._idx.teacherById[id].name.trim() }; });
  await page.evaluate(() => window.Subs.undo());
  await page.getByRole("link", { name: "Staff and rules" }).click();
  await page.locator(`[data-do="ask"][data-id="${first.id}"]`).click();
  await expect(page.locator(`[data-do="ask"][data-id="${first.id}"]`)).toHaveAttribute("aria-checked", "false");
  await page.locator('[name="maxDay"]').fill("1");
  await page.getByRole("button", { name: "Set for all" }).click();
  await page.getByRole("link", { name: "Today" }).click();
  await away(page, 2);
  const load = await page.evaluate(() => { const n = {}; for (const s of window.Subs.plan().slots) if (s.substituteTeacherId) (n[s.substituteTeacherId] ||= new Set()).add(s.period); return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v.size])); });
  expect(load[first.id]).toBeUndefined();
  expect(Math.max(...Object.values(load))).toBe(1);
});

test("a protected lesson waits for a person and is not filled", async ({ page }) => {
  await demo(page);
  const [gone] = await busiest(page);
  await page.evaluate(() => window.Subs.go("staff", { part: "keep" }));
  await page.locator('[data-form="keep"] [name="teacherId"]').selectOption(gone.id);
  await page.locator('[data-form="keep"] [name="why"]').fill("Board class");
  await page.getByRole("button", { name: "Protect these lessons" }).click();
  await expect(page.locator(".st-list")).toContainText("Board class");
  await away(page);
  expect(await page.evaluate(() => window.Subs.plan().slots.filter(s => s.substituteTeacherId).length)).toBe(0);
});

test("a holiday has no substitutions", async ({ page }) => {
  await demo(page, "staff", { part: "holidays" });
  await page.locator('[name="startDate"]').fill("2026-12-29");
  await page.locator('[name="name"]').fill("Founders Day");
  await page.getByRole("button", { name: "Add holiday" }).click();
  await expect(page.locator(".st-list")).toContainText("Founders Day");
  await page.evaluate(() => window.Subs.go("day", { date: "2026-12-29" }));
  await expect(page.locator(".dy")).toContainText(/holiday/i);
});

test("a changed timetable starts on its day, and earlier days keep the old one", async ({ page }) => {
  await demo(page);
  const [gone] = await away(page);
  const before = await page.evaluate(() => window.Subs.school.cards.length);
  const xml = await readFile(SAMPLE, "utf8"), last = xml.lastIndexOf("<card ");
  const less = xml.slice(0, last) + xml.slice(xml.indexOf(">", last) + 1);
  await page.evaluate(() => window.Subs.go("staff", { part: "timetable" }));
  await page.locator('[data-in="timetable"]').setInputFiles({ name: "new.xml", mimeType: "application/xml", buffer: Buffer.from(less) });
  await expect(page.getByRole("heading", { name: "What changes in new.xml" })).toBeVisible();
  await page.locator('[data-form="update"] [name="from"]').fill("2027-01-04");
  await page.getByRole("button", { name: "Use this timetable" }).click();
  await expect(toast(page)).toContainText("The new timetable starts");
  const cards = d => page.evaluate(d => { window.Subs.setDate(d, "day"); return window.Subs.school.cards.length; }, d);
  expect(await cards("2027-01-04")).toBeLessThan(before);
  expect(await cards(MONDAY)).toBe(before);
  expect(await page.evaluate(id => window.Subs.plan().absent.includes(id), gone.id)).toBe(true);
});

test("a copy brings everything back on another computer", async ({ page, browser, baseURL }) => {
  await demo(page);
  const [gone] = await away(page);
  await saved(page);
  await page.evaluate(() => window.Subs.go("staff", { part: "copy" }));
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download a copy" }).click()]);
  const buffer = await readFile(await file.path());
  const other = await browser.newContext({ baseURL }), there = await other.newPage();
  await there.goto("/substitution.html#start");
  await ready(there);
  await there.locator("#sb-restore-file").setInputFiles({ name: "copy.json", mimeType: "application/json", buffer });
  await expect(there.locator('#subs[data-view="day"]')).toBeVisible();
  await there.evaluate(d => window.Subs.setDate(d, "day"), MONDAY);
  expect(await there.evaluate(id => window.Subs.plan().absent.includes(id), gone.id)).toBe(true);
  await other.close();
});

test("two tabs: the older one says so and does not overwrite", async ({ page, context }) => {
  await demo(page);
  await saved(page).catch(() => {});
  const second = await context.newPage();
  await second.goto("/substitution.html");
  await ready(second);
  await second.evaluate(d => window.Subs.setDate(d, "day"), MONDAY);
  const [gone] = await away(second);
  await saved(second);
  await page.evaluate(() => window.Subs.edit("Add a holiday", s => { s.holidays = [{ startDate: "2027-01-26", endDate: "2027-01-26", name: "Republic Day" }]; }));
  await expect(toast(page)).toContainText("another tab");
  await page.getByRole("button", { name: "Reload" }).click();
  await ready(page);
  await page.evaluate(d => window.Subs.setDate(d, "day"), MONDAY);
  expect(await page.evaluate(id => window.Subs.plan().absent.includes(id), gone.id)).toBe(true);
});

for (const [view, params] of [["start"], ["day"], ["notice"], ["register"], ["staff", { part: "people" }], ["staff", { part: "timetable" }]])
  test(`${view}${params ? ` ${params.part}` : ""} fits a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (view === "start") { await page.goto("/substitution.html#start"); await ready(page); }
    else { await demo(page); await away(page, 2); await page.evaluate(([v, p, d]) => window.Subs.go(v, { date: d, ...p }), [view, params || {}, MONDAY]); }
    await expect(page.locator(`#subs[data-view="${view}"]`)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

test("after one visit it opens without internet, and nothing is lost", async ({ browser, browserName, baseURL }) => {
  test.skip(browserName !== "chromium", "offline switch is only reliable in Chrome");
  const context = await browser.newContext({ baseURL, serviceWorkers: "allow" }), page = await context.newPage();
  await demo(page);
  const [gone] = await away(page);
  await saved(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => !!(await (await caches.open(k)).match("./substitution.html"))))).some(Boolean))).toBe(true);
  await context.setOffline(true);
  await page.goto("/substitution.html");
  await ready(page);
  await page.evaluate(d => window.Subs.setDate(d, "day"), MONDAY);
  expect(await page.evaluate(id => window.Subs.plan().absent.includes(id), gone.id)).toBe(true);
  await context.close();
});

test("a file without a school name: the notice asks for it once", async ({ page }) => {
  await page.goto("/substitution.html?demo=blank");
  await ready(page);
  await page.evaluate(d => { window.Subs.ws.name = "My school"; window.Subs.setDate(d, "day"); }, MONDAY);
  await away(page);
  await page.getByRole("link", { name: "Notice" }).click();
  await page.getByRole("button", { name: "Add the name" }).click();
  await page.getByLabel("School name").fill("Hill View School");
  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByRole("link", { name: "Notice" }).click();
  await expect(page.locator(".nt-page")).toContainText("Hill View School");
});
