// Substitution, the Today screen: who is away, and someone for every lesson.
import { test, expect } from "@playwright/test";

const MONDAY = "2026-12-28", TUESDAY = "2026-12-29", SUNDAY = "2026-12-27";
const board = page => page.locator('.dy [data-region="board"]');
const panel = page => page.locator(".dy-panel");
const toast = page => page.locator(".sb-toast");
const slots = page => page.evaluate(() => window.Subs.plan().slots.map(s => ({ ...s })));
const slot = async (page, key) => (await slots(page)).find(s => s.slotKey === key);
const block = (page, key) => board(page).locator(`.dy-block[data-slot="${key}"]`);

async function open(page, date = MONDAY) {
  await page.goto("/substitution.html?demo=blank");
  await page.locator("#subs[data-ready]").waitFor();
  await page.evaluate(d => window.Subs.setDate(d, "day"), date);
  await page.locator(".dy-head h1").waitFor();
}
/** Teachers by how much they teach on Monday, busiest first. */
const busiest = page => page.evaluate(() => {
  const S = window.Subs.school, load = new Map();
  for (const c of S.cards) if (c.day === 0) for (const id of S._idx.lessonById[c.lessonId]?.teacherIds || []) load.set(id, (load.get(id) || 0) + 1);
  return [...load].sort((a, b) => b[1] - a[1]).map(([id]) => ({ id, name: S._idx.teacherById[id].name }));
});
async function type(page, name) {
  const box = page.getByRole("combobox", { name: "Who is away" });
  await box.fill(name);
  await expect(page.getByRole("option").first()).toContainText(name);
  await box.press("Enter");
}
async function away(page, n = 1) {
  const list = (await busiest(page)).slice(0, n);
  await page.evaluate(ids => { window.Subs.away(ids, { fill: false }); window.Subs.fill(); }, list.map(t => t.id));
  return list;
}
/** Nobody in two places, nobody away chosen. */
const faults = page => page.evaluate(() => {
  const S = window.Subs.school, plan = window.Subs.plan(), out = [], seen = new Map();
  for (const s of plan.slots) {
    const id = s.substituteTeacherId;
    if (!id) continue;
    if (plan.absent.includes(id) && plan.absentPeriods[id] === "all") out.push("away teacher chosen");
    const key = `${id}|${s.period}`;
    if (seen.has(key) && seen.get(key) !== s.mergedWithKey) out.push(`twice in period ${s.period}`);
    seen.set(key, s.slotKey);
    if ((S._idx.cardsByTeacher[id] || []).some(c => c.day === plan.day && c.period === s.period && c.lessonId !== s.lessonId)) out.push(`already teaching in period ${s.period}`);
  }
  return out;
});

test("two or three letters and Enter mark a teacher away, fill the day, and one Undo takes it all back", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("combobox", { name: "Who is away" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Everyone is in" })).toBeVisible();
  const [first] = await busiest(page);
  const box = page.getByRole("combobox", { name: "Who is away" });
  await box.fill(first.name.replace(/^\S+\s+/, "").slice(0, 3));
  await expect(box).toHaveAttribute("aria-expanded", "true");
  await box.press("ArrowDown");
  await box.press("ArrowUp");
  await box.fill("");
  await type(page, first.name);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  await expect(board(page).getByRole("rowheader", { name: new RegExp(first.name.replace(/[()]/g, "\\$&")) })).toBeVisible();
  await expect(page.locator(".dy-sum")).toContainText(/covered/);
  await expect(page.getByRole("button", { name: "Make the notice" })).toBeVisible();
  expect((await slots(page)).length).toBeGreaterThan(3);
  expect(await faults(page)).toEqual([]);
  await page.getByRole("button", { name: "Make the notice" }).click();
  await expect(page).toHaveURL(/#notice\?date=2026-12-28/);
  await page.getByRole("link", { name: "Today" }).click();
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: "Everyone is in" })).toBeVisible();
  expect(await page.evaluate(d => (window.Subs.school.absences || []).filter(a => a.date === d).length, MONDAY)).toBe(0);
});

test("pressing a lesson offers teachers with reasons, choosing moves on to the next, Escape returns to the lesson", async ({ page }) => {
  await open(page);
  await away(page);
  const [a, b] = (await slots(page)).map(s => s.slotKey);
  await page.evaluate(keys => window.Subs.change("open two", plan => { for (const k of keys) window.Substitution.setSubstitute(plan, k, null); }), [a, b]);
  await expect(page.locator(".dy-sum")).toContainText("2 of");
  await block(page, a).press("Enter");
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole("heading").first()).toBeFocused();
  const cand = panel(page).locator(".dy-cand").first();
  await expect(cand).toContainText("today");
  await expect(cand.locator(".dy-strip > .is-now")).toHaveCount(1);
  const id = (await cand.getAttribute("data-drag")).slice(2);
  await cand.click();
  expect((await slot(page, a)).substituteTeacherId).toBe(id);
  await expect(block(page, b)).toHaveAttribute("aria-expanded", "true");
  // A busy teacher is found by name, with the reason they cannot.
  const busy = await page.evaluate(k => {
    const S = window.Subs.school, s = window.Subs.plan().slots.find(x => x.slotKey === k);
    const c = S.cards.find(c => c.day === 0 && c.period === s.period && c.lessonId !== s.lessonId && !window.Subs.plan().absent.includes(S._idx.lessonById[c.lessonId].teacherIds[0]));
    return S._idx.teacherById[S._idx.lessonById[c.lessonId].teacherIds[0]].name;
  }, b);
  const find = panel(page).getByRole("searchbox", { name: "Find any teacher" });
  await find.fill(busy);
  await expect(panel(page).locator(".dy-cant").first()).toContainText("Teaching");
  // Typed text and focus survive a change made elsewhere.
  await page.evaluate(() => window.Subs.edit("note", s => { s.holidays = [{ startDate: "2027-01-26", endDate: "2027-01-26", name: "Republic Day" }]; }));
  await expect(find).toHaveValue(busy);
  await expect(find).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeHidden();
  await expect(block(page, b)).toBeFocused();
  await page.getByRole("button", { name: "Fill the rest" }).click();
  await expect(page.locator(".dy-sum")).toContainText("covered");
  expect((await slot(page, a)).substituteTeacherId).toBe(id);
  expect(await faults(page)).toEqual([]);
});

test("only watches, note, name off, cancel with a reason, bring back", async ({ page }) => {
  await open(page);
  await away(page);
  const all = await slots(page), key = all[0].slotKey;
  await block(page, key).click();
  await panel(page).getByRole("button", { name: "Only watches the class" }).click();
  expect((await slot(page, key)).status).toBe("SUPERVISED");
  await expect(block(page, key)).toContainText("Only watches");
  const note = panel(page).getByRole("textbox", { name: "Note for the teacher" });
  await note.fill("Page 42");
  // The very next press saves the note and still does its own job.
  await panel(page).getByRole("button", { name: "Teaches the lesson" }).click();
  await expect(note).toHaveValue("Page 42");
  expect((await slot(page, key)).note).toBe("Page 42");
  await panel(page).getByRole("button", { name: "Take this name off" }).click();
  expect((await slot(page, key)).status).toBe("PENDING");
  await expect(block(page, key)).toContainText("Needs someone");
  await panel(page).getByRole("button", { name: "Cancel the lesson" }).click();
  await panel(page).getByRole("textbox", { name: "Why is it cancelled?" }).fill("School assembly");
  await panel(page).locator('[data-k="docancel"]').click();
  expect((await slot(page, key)).cancellationReason).toBe("School assembly");
  await expect(block(page, key)).toContainText("Cancelled");
  await panel(page).getByRole("button", { name: "Bring the lesson back" }).click();
  expect((await slot(page, key)).status).toBe("PENDING");
});

test("a lesson with nobody away can be moved or cancelled, and a move is shown", async ({ page }) => {
  await open(page);
  // A lesson whose class and teachers are free in some other period, if any; cancel one to make room if not.
  const found = await page.evaluate(() => {
    const S = window.Subs.school, Sub = window.Substitution, plan = window.Subs.plan();
    const options = Sub.lessonOptions(S, plan);
    for (const gap of options) {
      const tried = structuredClone(plan);
      tried.slots.push(structuredClone(gap));
      Sub.setCancelled(tried, gap.slotKey, true, "x");
      for (const other of options) if (other.classId === gap.classId && other.period !== gap.period && !Sub.shiftConflict(S, tried, other, gap.period)) return { gap: gap.slotKey, other: other.slotKey, from: other.period, to: gap.period };
    }
    return null;
  });
  expect(found).not.toBeNull();
  const lessons = page.getByRole("combobox", { name: "Change another lesson" });
  await lessons.selectOption(found.gap);
  await panel(page).getByRole("button", { name: "Cancel the lesson" }).click();
  await panel(page).getByRole("textbox", { name: "Why is it cancelled?" }).fill("Assembly");
  await panel(page).locator('[data-k="docancel"]').click();
  await expect(board(page)).toContainText("Cancelled");
  await lessons.selectOption(found.other);
  await panel(page).getByRole("button", { name: "Move to another period" }).click();
  await panel(page).locator(`[data-act="move"][data-id="${found.to}"]`).click();
  expect((await slot(page, found.other)).period).toBe(found.to);
  await expect(block(page, found.other)).toContainText(`Moved from period ${found.from}`);
});

test("two classes that both need cover in one period are joined and share a teacher, then separated", async ({ page }) => {
  await open(page);
  await away(page, 3);
  const all = await slots(page);
  const a = all.find(s => all.some(o => o !== s && o.period === s.period));
  const b = all.find(o => o !== a && o.period === a.period);
  await block(page, a.slotKey).click();
  await panel(page).getByRole("button", { name: "Join with another class" }).click();
  await panel(page).locator(`[data-act="join"][data-id="${b.slotKey}"]`).click();
  const [x, y] = [await slot(page, a.slotKey), await slot(page, b.slotKey)];
  expect(x.mergedWithKey).toBe(b.slotKey);
  expect(x.substituteTeacherId).toBe(y.substituteTeacherId);
  await expect(block(page, a.slotKey)).toContainText("Joined with");
  await panel(page).getByRole("button", { name: "Separate the two classes" }).click();
  expect((await slot(page, a.slotKey)).mergedWithKey).toBeFalsy();
});

test("part of the day, the reason, and here after all", async ({ page }) => {
  await open(page);
  const [t] = await away(page);
  const whole = (await slots(page)).length;
  await board(page).locator(`.dy-name[data-id="${t.id}"]`).click();
  await panel(page).getByRole("combobox", { name: "Reason" }).selectOption("Training");
  await expect(board(page)).toContainText("Training");
  await panel(page).getByRole("button", { name: "Leaves early" }).click();
  await panel(page).getByRole("combobox", { name: "Gone from" }).selectOption("5");
  const part = await slots(page);
  expect(part.length).toBeLessThan(whole);
  expect(part.every(s => s.period >= 5)).toBe(true);
  await expect(board(page)).toContainText("leaves before period 5");
  await panel(page).getByRole("button", { name: "Comes late" }).click();
  await panel(page).getByRole("combobox", { name: "Comes in after" }).selectOption("2");
  expect((await slots(page)).every(s => s.period <= 2)).toBe(true);
  await panel(page).getByRole("button", { name: "Whole day" }).click();
  expect((await slots(page)).length).toBe(whole);
  await panel(page).getByRole("button", { name: "Is here after all" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByRole("heading", { name: "Everyone is in" })).toBeVisible();
});

test("away until a date plans every school day, the week strip counts them, and the same teachers can be taken again", async ({ page }) => {
  await open(page);
  const [t] = await away(page);
  await board(page).locator(`.dy-name[data-id="${t.id}"]`).click();
  await panel(page).getByLabel("Away until").fill("2027-01-01");
  await panel(page).getByRole("button", { name: "Plan every day" }).click();
  await expect(toast(page)).toContainText("school days planned");
  expect(await page.evaluate(() => (window.Subs.school.absences || []).map(a => a.date).sort())).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]);
  await expect(page.getByRole("button", { name: /Tuesday, 29 December 2026, 1 away/ })).toBeVisible();
  // Saturday: nobody yet, one press repeats Friday's list.
  await page.getByRole("button", { name: /Saturday, 2 January/ }).click();
  await page.getByRole("button", { name: /Same teachers as the last school day/ }).click();
  await expect(board(page)).toContainText(t.name);
});

test("a Sunday offers the next school day", async ({ page }) => {
  await open(page, SUNDAY);
  await expect(page.getByRole("heading", { name: /No lessons on Sunday/ })).toBeVisible();
  await page.getByRole("button", { name: "Go to Monday, 28 December" }).click();
  await expect(page.locator(".dy-head h1")).toHaveText("Monday, 28 December");
  await page.getByRole("button", { name: "Next school day" }).click();
  await expect(page.locator(".dy-head h1")).toHaveText("Tuesday, 29 December");
  await page.getByLabel("Any date").fill(MONDAY);
  await expect(page.locator(".dy-head h1")).toHaveText("Monday, 28 December");
});

test("several at once from the list, a class on a trip, duty, class teacher, every name off", async ({ page }) => {
  await open(page);
  const list = (await busiest(page)).slice(0, 2);
  await page.getByRole("button", { name: "Pick from the list" }).click();
  for (const t of list) await page.getByRole("checkbox", { name: t.name, exact: true }).check();
  await page.getByRole("button", { name: "Mark 2 teachers away" }).click();
  await expect(board(page).locator("tbody .dy-name[data-id]")).toHaveCount(2);
  const free = async () => (await page.locator(".dy-freerow b").allInnerTexts()).reduce((n, x) => n + Number(x), 0);
  const before = await free();
  const cls = (await slots(page)).find(s => s.classIds.length === 1);
  await page.getByRole("combobox", { name: "Class that is out" }).selectOption(cls.classIds[0]);
  await page.getByRole("button", { name: "Cancel their lessons" }).click();
  await expect(toast(page)).toContainText("cancelled");
  expect((await slot(page, cls.slotKey)).status).toBe("CANCELLED");
  expect((await slot(page, cls.slotKey)).cancellationReason).toBe("Out on a trip");
  expect(await free()).toBeGreaterThan(before);
  await page.getByRole("button", { name: `${cls.classSection} is in after all` }).click();
  expect((await slots(page)).some(s => s.status === "CANCELLED")).toBe(false);

  const onDuty = page.getByRole("combobox", { name: "Add a teacher on duty" });
  await onDuty.selectOption({ index: 1 });
  expect((await page.evaluate(() => window.Subs.plan().dutyPool)).length).toBe(1);
  const acting = page.getByRole("combobox", { name: /^Class teacher of/ });
  if (await acting.count()) {
    await acting.first().selectOption({ index: 2 });
    expect(Object.keys(await page.evaluate(() => window.Subs.plan().actingCT)).length).toBeGreaterThan(0);
  }
  await page.getByRole("button", { name: "Take every name off" }).click();
  expect((await slots(page)).some(s => s.substituteTeacherId)).toBe(false);
  await toast(page).getByRole("button", { name: "Undo" }).click();
  expect((await slots(page)).some(s => s.substituteTeacherId)).toBe(true);
});

async function drag(page, from, to, { drop = true } = {}) {
  const a = await from.boundingBox(), b = await to.boundingBox();
  await page.mouse.move(a.x + 12, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
  if (drop) await page.mouse.up();
}

test("drag a name onto another lesson of the period to swap, drag a free teacher onto a lesson, Escape lets go", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await away(page, 3);
  const all = (await slots(page)).filter(s => s.substituteTeacherId);
  const pair = all.flatMap(a => all.filter(b => b.period === a.period && b.slotKey > a.slotKey && !a.mergedWithKey && !b.mergedWithKey).map(b => [a, b]))[0];
  const [a, b] = pair;
  const name = key => block(page, key).locator(".dy-who");
  await drag(page, name(a.slotKey), block(page, b.slotKey), { drop: false });
  await expect(page.locator(".dy-ghost")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".dy-ghost")).toHaveCount(0);
  await page.mouse.up();
  expect((await slot(page, a.slotKey)).substituteTeacherId).toBe(a.substituteTeacherId);
  await drag(page, name(a.slotKey), block(page, b.slotKey));
  expect((await slot(page, a.slotKey)).substituteTeacherId).toBe(b.substituteTeacherId);
  expect((await slot(page, b.slotKey)).substituteTeacherId).toBe(a.substituteTeacherId);
  await expect(panel(page)).toBeHidden();

  await page.locator(`.dy-freerow [data-id="${a.period}"]`).click();
  const free = panel(page).locator(".dy-cand.is-free").first(), id = (await free.getAttribute("data-drag")).slice(2);
  await drag(page, free.locator(".dy-cn"), block(page, a.slotKey));
  expect((await slot(page, a.slotKey)).substituteTeacherId).toBe(id);
  expect(await faults(page)).toEqual([]);
});

test("eight away: draws quickly, and the period heads stay while the rows scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await away(page, 8);
  const ms = await page.evaluate(() => { const t = performance.now(); window.Subs.render(); window.Subs.setDate("2026-12-29"); window.Subs.setDate("2026-12-28"); return performance.now() - t; });
  const again = await page.evaluate(() => { const t = performance.now(); window.Subs.render(); return performance.now() - t; });
  expect(again).toBeLessThan(50);
  test.info().annotations.push({ type: "timing", description: `render ${again.toFixed(0)} ms, two day changes ${ms.toFixed(0)} ms` });
  await page.mouse.wheel(0, 700);
  await expect.poll(async () => Math.round((await board(page).locator("thead th").nth(1).boundingBox()).y)).toBe(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("a list, big targets, a sheet that leaves the lesson and the bottom bar in view", async ({ page }) => {
    await open(page, TUESDAY);
    await page.evaluate(d => window.Subs.setDate(d, "day"), MONDAY);
    await away(page, 3);
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
    expect(await wide()).toBeLessThanOrEqual(390);
    await expect(board(page).locator("table")).toHaveCount(0);
    await page.getByRole("button", { name: "By teacher" }).click();
    await expect(board(page).locator("section")).toHaveCount(3);
    await page.getByRole("button", { name: "By period" }).click();
    const small = await page.evaluate(() => [...document.querySelectorAll(".dy button, .dy select, .dy input:not([type=checkbox])")]
      .filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.outerHTML.slice(0, 90)));
    expect(small).toEqual([]);
    const key = (await slots(page)).at(-1).slotKey;
    await block(page, key).tap();
    await expect(panel(page)).toBeVisible();
    await page.waitForTimeout(300);
    const sheet = await panel(page).boundingBox(), lesson = await block(page, key).boundingBox(), nav = await page.locator(".sb-nav").boundingBox();
    expect(lesson.y + lesson.height).toBeLessThanOrEqual(sheet.y + 2);
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(nav.y + 1);
    expect(await wide()).toBeLessThanOrEqual(390);
    await panel(page).locator(".dy-cand").first().tap();
    // On a phone, choosing a cover closes the sheet by itself.
    await expect(panel(page)).toBeHidden();
  });

  test("the first lesson is near the top, the covering teacher is the biggest thing, and no text is tiny", async ({ page }) => {
    await open(page);
    await away(page, 4);
    await page.locator(".sb-toast").evaluate(e => e.remove());
    const first = board(page).locator(".dy-block").first();
    expect((await first.boundingBox()).y).toBeLessThan(430);
    const sizes = await first.evaluate(b => Object.fromEntries([".dy-who", ".dy-what b", ".dy-for"].map(s => [s, parseFloat(getComputedStyle(b.querySelector(s)).fontSize)])));
    expect(sizes[".dy-who"]).toBeGreaterThanOrEqual(17);
    expect(sizes[".dy-who"]).toBeGreaterThanOrEqual(sizes[".dy-what b"]);
    expect(sizes[".dy-who"]).toBeGreaterThan(sizes[".dy-for"]);
    const tiny = () => page.evaluate(() => {
      const out = [], walk = document.createTreeWalker(document.querySelector(".dy"), NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const el = walk.currentNode.parentElement;
        if (!walk.currentNode.textContent.trim() || el.closest(".sb-sr, option, [hidden]") || !el.getClientRects().length) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 12) out.push(`${size}px ${el.className} ${walk.currentNode.textContent.trim()}`);
      }
      return out;
    });
    expect(await tiny()).toEqual([]);
    await first.tap();
    await expect(panel(page)).toBeVisible();
    expect(await tiny()).toEqual([]);
  });

  test("hold a free teacher and drag onto a lesson by touch", async ({ page }) => {
    await open(page);
    await away(page);
    const [s] = await slots(page);
    await page.evaluate(k => window.Subs.change("open", plan => { window.Substitution.setSubstitute(plan, k, null); }), s.slotKey);
    await page.locator(`.dy-freerow [data-id="${s.period}"]`).tap();
    const free = panel(page).locator(".dy-cand.is-free").first(), id = (await free.getAttribute("data-drag")).slice(2);
    await block(page, s.slotKey).evaluate(e => e.scrollIntoView({ block: "start" }));
    await page.evaluate(() => window.scrollBy(0, -90));
    // Synthetic touch pointer: hold, move, lift.
    const from = await free.locator(".dy-cn").boundingBox(), to = await block(page, s.slotKey).boundingBox();
    const fire = (type, x, y) => free.locator(".dy-cn").evaluate((el, [type, x, y]) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: 7, button: 0, clientX: x, clientY: y })), [type, x, y]);
    await fire("pointerdown", from.x + 20, from.y + 8);
    await page.waitForTimeout(450);
    await expect(page.locator(".dy-ghost")).toBeVisible();
    await fire("pointermove", to.x + to.width / 2, to.y + to.height / 2);
    await fire("pointerup", to.x + to.width / 2, to.y + to.height / 2);
    expect((await slot(page, s.slotKey)).substituteTeacherId).toBe(id);
  });
});
