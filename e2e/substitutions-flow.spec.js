// Who is away, who takes each lesson, and the notice: one page.
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loadDemoSchool } from "./helpers.js";

const MONDAY = "2026-09-07", NEXT = "2026-09-14";
const box = page => page.locator('#chrx-page[data-page="substitutions"]');
const open = (page, date = MONDAY) => page.evaluate(d => { window.dispatchEvent(new CustomEvent("app:substitutions", { detail: { date: d } })); }, date);
const slots = page => page.evaluate(() => window.APP.substitution.slots.map(s => ({ ...s })));
const row = (page, period) => page.locator(".pg-sub").filter({ has: page.locator(".pg-sub-p b").getByText(String(period), { exact: true }) }).first();
async function more(page, period, label) {
  await row(page, period).locator(".pg-more > summary").click();
  await row(page, period).getByRole("button", { name: label, exact: true }).click();
}
/** Mark the busiest Monday teacher away; returns the name. */
async function away(page, nth = 0) {
  const name = await page.evaluate(n => {
    const S = window.APP.school, load = new Map();
    for (const c of S.cards) if (c.day === 0) for (const id of S._idx.lessonById[c.lessonId]?.teacherIds || []) load.set(id, (load.get(id) || 0) + 1);
    return S._idx.teacherById[[...load].sort((a, b) => b[1] - a[1])[n][0]].name;
  }, nth);
  await box(page).locator('[data-in="add-away"]').fill(name);
  await page.keyboard.press("Enter");
  await expect(box(page).locator(".pg-away").filter({ hasText: name })).toBeVisible();
  return name;
}

test("typing who is away finds someone free for every period, and says it on the notice and the timetable", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  const name = await away(page);
  await expect(box(page).getByRole("status")).toContainText("all have someone");
  const plan = await slots(page);
  expect(plan.length).toBeGreaterThan(3);
  const problems = await page.evaluate(() => {
    const S = window.APP.school, out = [], seen = new Set();
    for (const s of window.APP.substitution.slots) {
      const id = s.substituteTeacherId, key = `${id}|${s.period}`;
      if (!id) out.push(`period ${s.period} has nobody`);
      if (s.absentTeacherId === id) out.push("the teacher who is away was chosen");
      if (seen.has(key)) out.push(`${id} is in two classes`);
      seen.add(key);
      if ((S._idx.cardsByTeacher[id] || []).some(c => c.day === 0 && c.period === s.period && c.lessonId !== s.lessonId)) out.push(`${id} already teaches in period ${s.period}`);
    }
    return out;
  });
  expect(problems).toEqual([]);
  const paper = box(page).locator(".pg-paper");
  await expect(paper).toContainText(`In place of ${name}`);
  for (const s of plan) await expect(paper).toContainText(s.substituteTeacher);
  // The dated timetable shows it on that day only.
  const shown = date => page.evaluate(d => (window.APP.school.substitutions || []).filter(s => s.date === d).length, date);
  expect(await shown(MONDAY)).toBe(plan.length);
  expect(await shown(NEXT)).toBe(0);
});

test("a name chosen by hand stays; the lesson can be watched, cancelled and brought back; Undo works", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  await away(page);
  const [first, second, third] = (await slots(page)).map(s => s.period), mine = (await slots(page))[0].slotKey;
  const pick = row(page, first).locator(".pg-pick"), other = await pick.locator("option").nth(2).getAttribute("value");
  await pick.selectOption(other);
  const now = async p => (await slots(page)).find(s => s.period === p);
  expect((await now(first)).substituteTeacherId).toBe(other);
  await more(page, second, "Only watches the class");
  expect((await now(second)).status).toBe("SUPERVISED");
  await more(page, third, "Cancel the lesson");
  await row(page, third).locator('[data-in="why"]').fill("School assembly");
  await row(page, third).getByRole("button", { name: "Cancel the lesson" }).last().click();
  expect((await now(third)).status).toBe("CANCELLED");
  await expect(box(page).locator(".pg-paper")).toContainText("School assembly");
  // Someone else goes away too: not the person just chosen.
  const chosen = (await now(first)).substituteTeacher;
  for (let n = 1; n < 4; n++) if (await away(page, n) !== chosen) break;
  expect((await slots(page)).find(s => s.slotKey === mine).substituteTeacherId).toBe(other);
  await page.locator(".pg-aways [data-go=back]").last().click();
  await row(page, third).getByRole("button", { name: "Bring the lesson back" }).click();
  await box(page).getByRole("button", { name: "Choose for me" }).click();
  expect((await now(third)).status).toBe("FILLED");
});

test("two classes can share one teacher, and be separated again", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  for (let n = 0; n < 3; n++) await away(page, n);
  const period = await page.evaluate(() => window.APP.substitution.slots.find((s, i, all) => all.some(x => x !== s && x.period === s.period)).period);
  await more(page, period, "Join with another class");
  await page.locator(".pg-ask [data-go=join]").first().click();
  expect((await slots(page)).some(s => s.mergedWithKey)).toBe(true);
  await expect(box(page)).toContainText(/takes two classes together/i);
});

test("a lesson moves only to a period that is free for everyone in it", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  await away(page);
  const period = (await slots(page))[0].period;
  await more(page, period, "Move to another period");
  const ask = page.locator(".pg-ask");
  await expect(ask).toBeVisible();
  const bad = await page.evaluate(p => {
    const S = window.APP.school, plan = window.APP.substitution, slot = plan.slots.find(s => s.period === p);
    return [...document.querySelectorAll(".pg-ask [data-go=move]")].map(b => Number(b.dataset.n)).filter(n => window.Substitution.shiftConflict(S, plan, slot, n));
  }, period);
  expect(bad).toEqual([]);
  await expect(ask).toContainText(/Move it to period|Every other period is taken/);
});

test("teachers on duty are asked first, and part of a day stays part of a day", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  const name = await away(page);
  await box(page).getByRole("button", { name, exact: true }).click();
  await box(page).locator('[data-in="away-to"]').selectOption("3");
  await box(page).locator('[data-in="away-type"]').selectOption({ index: 1 });
  expect((await slots(page)).every(s => s.period <= 3)).toBe(true);
  expect(await page.evaluate(d => window.APP.school.absences.find(a => a.date === d).periods, MONDAY)).toBe("1-3");
  await box(page).locator(".pg-sub-tools .pg-more > summary").click();
  await box(page).getByRole("button", { name: "Who is on duty" }).click();
  const free = await page.evaluate(() => {
    const S = window.APP.school, s = window.APP.substitution.slots[0];
    return S.teachers.find(t => t.id !== s.absentTeacherId && !(S._idx.cardsByTeacher[t.id] || []).some(c => c.day === 0) && (S._idx.cardsByTeacher[t.id] || []).length)?.name
      || S.teachers.find(t => t.id !== s.absentTeacherId && !(S._idx.cardsByTeacher[t.id] || []).some(c => c.day === 0 && c.period <= 3)).name;
  });
  await box(page).locator('[data-in="add-duty"]').fill(free);
  await page.keyboard.press("Enter");
  expect(await page.evaluate(d => window.APP.school.dutyPool.find(p => p.date === d).teacherIds.length, MONDAY)).toBe(1);
});

test("a return date plans every school day, and each day keeps its own changes", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  await away(page);
  await box(page).getByRole("button", { name: "Set a return date" }).click();
  await box(page).locator('[data-in="until"]').fill("2026-09-16");
  await box(page).getByRole("button", { name: "Plan every day" }).click();
  const dates = await page.evaluate(() => [...new Set(window.APP.school.absences.map(a => a.date))].sort());
  expect(dates[0]).toBe(MONDAY);
  expect(dates).toContain(NEXT);
  expect(dates).not.toContain("2026-09-13");   // a Sunday
  expect(dates).not.toContain("2026-09-16");   // back at school
  const first = (await slots(page))[0].period;
  await more(page, first, "Cancel the lesson");
  await box(page).locator('[data-in="why"]').fill("Week one exam");
  await page.keyboard.press("Enter");
  await expect(box(page)).toContainText("Week one exam");
  await open(page, NEXT);
  await expect(box(page).locator(".pg-sub").first()).toBeVisible();
  await expect(box(page)).not.toContainText("Week one exam");
});

test("a day marked final keeps the replies in the saved file, and says when something changed since", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  await away(page);
  await box(page).getByRole("button", { name: "Mark this day final" }).click();
  await expect(box(page)).toContainText("This day is final");
  await box(page).locator('[data-in="reply"]').first().selectOption("confirmed");
  await page.evaluate(() => { const app = window.APP; app.io.importJson(app.io.exportJson(app.school)); });
  await open(page);
  await expect(box(page)).toContainText("This day is final");
  await expect(box(page).locator('[data-in="reply"]').first()).toHaveValue("confirmed");
  const saving = page.waitForEvent("download");
  await box(page).getByRole("button", { name: "Save for staff" }).click();
  const file = await saving;
  expect(file.suggestedFilename()).toContain(MONDAY);
  expect(await readFile(await file.path(), "utf8")).toContain("Substitutions");
  await more(page, (await slots(page))[0].period, "Take this name off");
  await expect(box(page)).toContainText("Changed since you marked it final");
});

test("the points can be changed, wrong ones are refused, and normal points come back", async ({ page }) => {
  await loadDemoSchool(page);
  await open(page);
  const weights = async () => {
    await box(page).locator(".pg-sub-tools .pg-more > summary").click();
    await box(page).getByRole("button", { name: "How substitutes are chosen" }).click();
  };
  await weights();
  const field = page.locator('.pg-weights input[name="sameSubjectBonus"]'), save = page.locator(".pg-weights").getByRole("button", { name: "Save" });
  await expect(field).toHaveValue("100");
  for (const bad of ["-4", "1.5"]) {
    await field.fill(bad);
    await save.click();
    await expect(page.locator(".pg-weights").getByRole("alert")).toContainText("whole numbers");
  }
  await field.fill("7");
  await save.click();
  expect(await page.evaluate(() => window.SmartPlanner.policyFor(window.APP.school).sameSubjectBonus)).toBe(7);
  await weights();
  await page.locator(".pg-weights").getByRole("button", { name: "Normal points" }).click();
  await save.click();
  expect(await page.evaluate(() => window.APP.school.substitutionWeights)).toBeUndefined();
});

test("the page fits a phone, and the notice stays black on white in the dark theme", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await open(page);
  await away(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const paper = await box(page).locator(".pg-paper").evaluate(e => { const c = getComputedStyle(e); return [c.backgroundColor, c.color]; });
  const light = c => c.match(/\d+/g).slice(0, 3).reduce((a, b) => a + Number(b), 0) / 3;
  expect(light(paper[0])).toBeGreaterThan(230);
  expect(light(paper[1])).toBeLessThan(60);
  // The lists to choose from can be read.
  const pick = await box(page).locator(".pg-pick").first().evaluate(e => { const c = getComputedStyle(e); return [c.backgroundColor, c.color]; });
  expect(Math.abs(light(pick[0]) - light(pick[1]))).toBeGreaterThan(110);
});

test("ranked candidates are valid substitutes, and the top score is the one chosen", async ({ page }) => {
  await loadDemoSchool(page);

  const audit = await page.evaluate(() => {
    const S = window.APP.school;
    const idx = S._idx;
    const perDay = {};
    for (const c of S.cards || []) perDay[c.day] = (perDay[c.day] || 0) + 1;
    const day = Object.keys(perDay).map(Number).sort((a, b) => a - b)[0];

    // The busiest teacher that day gives the ranker the most work to do.
    const load = {};
    for (const c of S.cards || []) {
      if (c.day !== day) continue;
      const base = String(c.lessonId).replace(/#\d+$/, "");
      const lesson = idx.lessonById[base];
      for (const t of (lesson && lesson.teacherIds) || []) load[t] = (load[t] || 0) + 1;
    }
    const teacherId = Object.keys(load).sort((a, b) => load[b] - load[a])[0];
    if (!teacherId) return null;

    const assignments = window.SubstitutionRanker.rankAll(S, [teacherId], day, "2026-03-02");
    const busy = (tid, period) =>
      (idx.cardsByTeacher[tid] || []).some((c) => c.day === day && c.period === period);

    const problems = [];
    for (const a of assignments) {
      if (a.originalTeacherId !== teacherId) problems.push("slot belongs to another teacher");
      if (!a.candidates || !a.candidates.length) continue;
      for (const c of a.candidates) {
        if (c.teacherId === teacherId) problems.push(`absent teacher offered as substitute (P${a.period})`);
        if (busy(c.teacherId, a.period)) problems.push(`busy teacher offered (P${a.period})`);
      }
      const scores = a.candidates.map((c) => c.score);
      const max = Math.max(...scores);
      if (a.chosen && a.chosen.score !== max) problems.push(`chose score ${a.chosen.score} over ${max} (P${a.period})`);
      if (!a.chosen && a.candidates.length && max >= 0) problems.push(`no one chosen though a candidate scored ${max} (P${a.period})`);
      // Score arithmetic: "same subject" alone is worth +100.
      for (const c of a.candidates) {
        if ((c.reasons || []).includes("same subject") && c.score < 100) {
          problems.push(`same-subject bonus not applied (score ${c.score})`);
        }
      }
    }

    return {
      slots: assignments.length,
      withChosen: assignments.filter((a) => a.chosen).length,
      uncovered: assignments.filter((a) => !a.chosen).length,
      problems: problems.slice(0, 5),
    };
  });

  expect(audit, "no teacher with lessons on the sample day").not.toBeNull();
  expect(audit.slots, "the ranker found no slots for a teacher who teaches that day").toBeGreaterThan(0);
  expect(audit.problems, `invalid candidates: ${audit.problems.join(" | ")}`).toEqual([]);
  // The demo school has plenty of free teachers, so most slots should be coverable.
  expect(audit.withChosen, "the ranker covered none of the slots").toBeGreaterThan(0);
});

// The same audit on the SCHOOL'S REAL FILE (served as /__school.xml by the
// preview server), because the demo project is small and tidy while the real
// timetable is dense: 951 cards, real teacher names, real gaps.
test("the ranker stays sound on the school's real timetable XML", async ({ page }) => {
  await loadDemoSchool(page);

  const audit = await page.evaluate(async () => {
    const res = await fetch("/__school.xml");
    if (!res.ok) return { skipped: true, reason: "no /__school.xml" };
    const xml = await res.text();
    // The preview server (and GitHub Pages) answer unknown paths with
    // index.html, so a missing fixture arrives as HTML. Parsing that throws
    // "Invalid XML" — skip instead, this test needs the school's real file.
    if (!/^\s*(<\?xml|<timetable)/i.test(xml)) {
      return { skipped: true, reason: "fixture is not XML (served index.html)" };
    }
    const parser = window.parseTimetableXml;
    if (!parser) return { skipped: true, reason: "parser not loaded on this page" };
    const school = typeof parser.parseText === "function"
      ? parser.parseText(xml, "__school.xml")
      : parser(xml);
    if (!school || !Array.isArray(school.cards) || !school.cards.length) return { skipped: true };

    window.APP.school = school;
    window.Editor.render(document.querySelector(".chrx-editor") || document.body);

    const idx = school._idx;
    const perDay = {};
    for (const c of school.cards) perDay[c.day] = (perDay[c.day] || 0) + 1;
    const day = Object.keys(perDay).map(Number).sort((a, b) => a - b)[0];

    // Audit every teacher who works that day, not just one.
    const teachersToday = new Set();
    for (const c of school.cards) {
      if (c.day !== day) continue;
      const base = String(c.lessonId).replace(/#\d+$/, "");
      for (const t of (idx.lessonById[base]?.teacherIds) || []) teachersToday.add(t);
    }

    const problems = [];
    let slots = 0, covered = 0;
    for (const teacherId of teachersToday) {
      const assignments = window.SubstitutionRanker.rankAll(school, [teacherId], day, "2026-03-02");
      for (const a of assignments) {
        slots++;
        if (a.chosen) covered++;
        for (const c of a.candidates || []) {
          if (c.teacherId === teacherId) problems.push(`absent teacher offered (${teacherId} P${a.period})`);
          const busy = (idx.cardsByTeacher[c.teacherId] || [])
            .some((x) => x.day === day && x.period === a.period);
          if (busy) problems.push(`busy teacher ${c.teacherId} offered at P${a.period}`);
        }
        const max = Math.max(-Infinity, ...(a.candidates || []).map((c) => c.score));
        if (a.chosen && a.chosen.score !== max) problems.push(`not top score at P${a.period}`);
      }
    }
    return { skipped: false, day, teachers: teachersToday.size, slots, covered, problems: problems.slice(0, 5) };
  });

  if (audit.skipped) test.skip(true, "/__school.xml not available to the preview server");
  expect(audit.slots, "the real school produced no substitution slots").toBeGreaterThan(0);
  expect(audit.problems, `invalid candidates on the real file: ${audit.problems.join(" | ")}`).toEqual([]);
  // Sanity: a real school with ~40 teachers should be able to cover most slots.
  expect(audit.covered / audit.slots).toBeGreaterThan(0.5);
});
