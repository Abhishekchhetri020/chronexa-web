// Substitution, the jobs beyond "who is away": each done by real clicks, on a
// laptop and on a phone, and read back from the notice.
import { test, expect } from "@playwright/test";

const MONDAY = "2026-12-28", SATURDAY = "2027-01-02", SUNDAY = "2026-12-27";
const board = page => page.locator('.dy [data-region="board"]');
const panel = page => page.locator(".dy-panel");
const paper = page => page.locator(".nt-paper");

async function open(page, date = MONDAY) {
  await page.goto("/substitution.html?demo=blank");
  await page.locator("#subs[data-ready]").waitFor();
  await page.evaluate(d => window.Subs.setDate(d, "day"), date);
  await page.locator(".dy-head h1").waitFor();
}
const toDay = (page, date = MONDAY) => page.locator('.sb-nav [data-nav="day"]').click();
const notice = async page => { await page.locator('.sb-nav [data-nav="notice"]').click(); await paper(page).waitFor(); };
const addToToday = async (page, choice) => {
  await page.getByRole("button", { name: "Add to today" }).click();
  await panel(page).getByRole("button", { name: choice }).click();
};
/** A lesson of the day: its class, room and teacher, by name. */
const lessonOn = (page, pick) => page.evaluate(n => {
  const S = window.Subs.school, plan = window.Subs.plan(), i = S._idx;
  const all = window.Substitution.lessonOptions(S, plan).filter(s => s.classIds.length === 1 && s.classroomId && s.teacherIds.length === 1);
  const s = all[n || 0];
  return { key: s.slotKey, period: s.period, classId: s.classId, className: i.classById[s.classId].name, roomId: s.classroomId, room: i.classroomById[s.classroomId].name, teacherId: s.teacherIds[0], teacher: i.teacherById[s.teacherIds[0]].name, subjectId: s.subjectId };
}, pick);
const nobodyTwiceInARoom = page => page.evaluate(() => {
  const plan = window.Subs.plan(), seen = new Set(), out = [];
  for (const s of plan.slots) if (s.newRoomId) { const k = `${s.newRoomId}|${s.period}`; if (seen.has(k)) out.push(k); seen.add(k); }
  return out;
});
const noSideways = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

const SIZES = [["laptop", { width: 1440, height: 900 }, false], ["phone", { width: 390, height: 844 }, true]];
for (const [name, viewport, touch] of SIZES) test.describe(name, () => {
  test.use({ viewport, hasTouch: touch });

  test("a room that cannot be used: its lessons get free rooms, one by one or all at once", async ({ page }) => {
    await open(page);
    const lesson = await lessonOn(page);
    await addToToday(page, /Room not usable/);
    await panel(page).getByLabel("Room", { exact: true }).selectOption({ label: lesson.room });
    await panel(page).getByLabel("Why (optional)").fill("Painting");
    await panel(page).getByRole("button", { name: "Mark not usable" }).click();
    const out = panel(page).getByRole("region", { name: `${lesson.room} is not usable` });
    await expect(out).toContainText("Painting");
    const lessons = out.locator("li"), count = await lessons.count();
    expect(count).toBeGreaterThan(1);
    await lessons.first().locator('[data-act="room"]').first().click();
    await expect(lessons.first()).toContainText("Now in");
    await out.getByRole("button", { name: /Give all \d+ the best room/ }).click();
    await expect(out.getByText("Now in")).toHaveCount(count);
    expect(await nobodyTwiceInARoom(page)).toEqual([]);
    expect(await noSideways(page)).toBe(true);
    await panel(page).getByRole("button", { name: "Close" }).click();
    await notice(page);
    await expect(paper(page)).toContainText("Room changed to");
    await expect(paper(page)).not.toContainText("Another room needed");
  });

  test("a lesson changed for one date: a new teacher and room, then taken back", async ({ page }) => {
    await open(page);
    const lesson = await lessonOn(page);
    await addToToday(page, /Change a lesson/);
    await panel(page).getByLabel("Class", { exact: true }).selectOption({ label: lesson.className });
    await panel(page).locator(`[data-slot="${lesson.key}"]`).click();
    await panel(page).getByRole("button", { name: "Teacher, room or subject" }).click();
    const teacher = panel(page).getByLabel("Teacher", { exact: true });
    const free = await teacher.locator("option", { hasText: "(free)" }).first().getAttribute("value");
    await teacher.selectOption(free);
    const chosen = await page.evaluate(id => window.Subs.school._idx.teacherById[id].name, free);
    await panel(page).getByRole("button", { name: "Save the change" }).click();
    await expect(panel(page).locator(".dy-changed")).toContainText(`Teacher changed to ${chosen}`);
    await panel(page).getByRole("button", { name: "Close" }).click();
    await expect(board(page)).toContainText(chosen);
    await notice(page);
    await expect(paper(page)).toContainText(`Teacher changed to ${chosen}`);
    await toDay(page);
    await board(page).locator(".dy-block").first().click();
    await panel(page).getByRole("button", { name: "Take it back" }).click();
    await expect(board(page).locator(".dy-block")).toHaveCount(0);
  });

  test("an extra lesson, refused when it clashes, shown on the notice, taken back", async ({ page }) => {
    await open(page);
    const lesson = await lessonOn(page);
    await addToToday(page, /Extra lesson/);
    const form = panel(page);
    await form.getByLabel("Period").selectOption(String(lesson.period));
    await form.getByLabel("Class", { exact: true }).selectOption({ label: lesson.className });
    await form.getByLabel("Subject").selectOption(lesson.subjectId);
    await form.getByLabel("Teacher", { exact: true }).selectOption(lesson.teacherId);
    await expect(form.getByRole("alert")).toContainText("already has a lesson");
    await expect(form.getByRole("button", { name: "Add the lesson" })).toBeDisabled();
    const spare = await page.evaluate(() => {
      const S = window.Subs.school, plan = window.Subs.plan(), rows = window.SmartPlanner.timetableRows(S).filter(r => r.card.day === plan.day);
      const last = Math.max(...S.cards.map(c => c.period));
      for (let p = last; p; p--) {
        const now = rows.filter(r => r.card.period === p);
        const room = S.classes.find(c => !now.some(r => r.classIds.includes(c.id)));
        const teacher = S.teachers.find(t => !now.some(r => r.teacherIds.includes(t.id)));
        if (room && teacher) return { p, classId: room.id, teacher: teacher.id, name: teacher.name };
      }
      return null;
    });
    expect(spare, "the sample has a period where some class has nothing").toBeTruthy();
    await form.getByLabel("Period").selectOption(String(spare.p));
    await form.getByLabel("Class", { exact: true }).selectOption(spare.classId);
    await form.getByLabel("Teacher", { exact: true }).selectOption(spare.teacher);
    await form.getByRole("button", { name: "Add the lesson" }).click();
    await expect(board(page)).toContainText(spare.name);
    await notice(page);
    await expect(paper(page)).toContainText(`Extra lesson: ${spare.name}`);
    await toDay(page);
    await board(page).locator(".dy-block").first().click();
    await panel(page).getByRole("button", { name: "Take it back" }).click();
    await expect(board(page).locator(".dy-block")).toHaveCount(0);
  });

  test("a date follows another weekday, from a day with no school", async ({ page }) => {
    await open(page, SUNDAY);
    await page.getByRole("button", { name: /follow another weekday/ }).click();
    await panel(page).getByRole("button", { name: "Monday", exact: true }).click();
    await expect(page.getByRole("button", { name: "Runs as Monday" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Who is away" })).toBeVisible();
    await page.getByRole("button", { name: "Runs as Monday" }).click();
    await panel(page).getByRole("button", { name: /Back to its own day, Sunday/ }).click();
    await expect(page.getByRole("heading", { name: /No lessons on/ })).toBeVisible();
  });

  /** Everybody who is free in one period is out for that period, and one class teacher is away for it. */
  const squeeze = (page, fromEnd) => page.evaluate(back => {
    const S = window.Subs.school, plan = window.Subs.plan(), rows = window.SmartPlanner.timetableRows(S).filter(r => r.card.day === plan.day);
    const periods = [...new Set(rows.map(r => r.card.period))].sort((a, b) => a - b), p = periods.at(back);
    const teaching = new Set(rows.filter(r => r.card.period === p).flatMap(r => r.teacherIds));
    const spare = S.teachers.filter(t => !teaching.has(t.id)).map(t => t.id);
    window.Subs.away(spare, { periods: `${p}-${p}`, fill: false });
    // A teacher whose lesson has a chain to offer, so the panel has every kind of way.
    const tried = rows.filter(r => r.card.period === p && r.classIds.length === 1);
    for (const r of tried) {
      window.Subs.away(r.teacherIds, { periods: `${p}-${p}`, fill: false });
      const day = window.Subs.plan(), slot = day.slots.find(s => s.period === p && s.absentTeacherId === r.teacherIds[0]);
      if (slot && window.Substitution.chainOptions(S, day, slot).length) return { p, key: slot.slotKey };
      window.Subs.back(r.teacherIds[0]);
    }
    const r = tried[0];
    window.Subs.away(r.teacherIds, { periods: `${p}-${p}`, fill: false });
    return { p, key: window.Subs.plan().slots.find(s => s.period === p && s.absentTeacherId === r.teacherIds[0]).slotKey };
  }, fromEnd);
  const slotOn = (page, key) => board(page).locator(`.dy-block[data-slot="${key}"]`);

  test("nobody good is free: a chain of two teachers, or a way that needs nobody", async ({ page }) => {
    await open(page);
    const { key } = await squeeze(page, -1);
    await slotOn(page, key).click();
    await expect(panel(page)).toContainText("Nobody is free in period");
    const chain = panel(page).locator('[data-act="chain"]').first();
    if (await chain.count()) {
      const line = await chain.locator("xpath=..").locator("b").innerText();
      const taker = line.replace(" takes this", "");
      await chain.click();
      await expect(page.locator(".sb-toast")).toContainText("takes this");
      await notice(page);
      await expect(paper(page)).toContainText(taker);
      await toDay(page);
      await slotOn(page, key).click();
      await panel(page).getByRole("button", { name: "Take back the chain" }).click();
      await expect(slotOn(page, key)).toContainText("Needs someone");
    }
    await panel(page).getByRole("button", { name: /Use this: Let .* finish early/ }).click();
    await expect(page.locator(".sb-toast")).toContainText("finishes early");
    await notice(page);
    await expect(paper(page)).toContainText("Cancelled");
    await page.getByRole("button", { name: "Undo" }).first().click();
    await toDay(page);
    await expect(slotOn(page, key)).toContainText("Needs someone");
    expect(await noSideways(page)).toBe(true);
  });

  test("the work for a class goes on the notice and into the message", async ({ page }) => {
    await open(page);
    const lesson = await lessonOn(page);
    await page.getByRole("combobox", { name: "Who is away" }).fill(lesson.teacher);
    await page.getByRole("combobox", { name: "Who is away" }).press("Enter");
    await board(page).locator(".dy-block").first().click();
    const work = panel(page).getByLabel("Work for the class");
    await work.fill("Read page 12 aloud");
    await work.press("Tab");
    await expect(board(page).locator(".dy-block").first()).toContainText("Read page 12 aloud");
    await panel(page).getByRole("button", { name: "Close" }).click();
    await notice(page);
    await expect(paper(page)).toContainText("Class work: Read page 12 aloud");
    const links = await page.locator(".nt-people a").evaluateAll(a => a.map(x => decodeURIComponent(x.href)));
    expect(links.join("\n")).toContain("Class work: Read page 12 aloud");
  });
});
