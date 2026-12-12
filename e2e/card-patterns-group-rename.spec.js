import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";
import { alternatePatternWarmStart, infeasiblePatternLockSchool, oneDouble, patternSchool, twoDoubles } from "../tests/fixtures/card-patterns.js";

async function solveInBrowser(page, school, options = {}) {
  return page.evaluate(({ school, options }) => new Promise((resolve, reject) => {
    const worker = new Worker("/js/solver/wasm/cp_sat_worker.js", { type: "module" });
    const timeout = setTimeout(() => finish(reject, new Error("CP-SAT timed out")), 30_000);
    function finish(callback, value) {
      clearTimeout(timeout);
      worker.terminate();
      callback(value);
    }
    worker.onerror = event => finish(reject, new Error(event.message));
    worker.onmessage = ({ data }) => {
      if (data.type === "done") finish(resolve, data.result);
      if (data.type === "error") finish(reject, new Error(data.message));
    };
    worker.postMessage({ type: "solve", school, options: { timeLimitSec: 10, soft: false, seed: 9881, ...options } });
  }), { school, options });
}

for (const [kind, expected] of [["fixed", twoDoubles], ["two-doubles", twoDoubles], ["one-double", oneDouble]]) {
  test(`WASM CP-SAT schedules the complete ${kind} card pattern`, async ({ page }) => {
    await page.goto("/");
    const school = patternSchool(kind);
    const result = await solveInBrowser(page, school);
    expect(result.stats.unplaced).toBe(0);
    expect(result.assignment.map(c => c.span).sort()).toEqual(expected);
    expect(result.assignment.every(c => c.lessonId === "l")).toBe(true);
    if (kind === "two-doubles") expect(result.assignment.find(c => c.span === 1)).toMatchObject({ day: 0, period: 1 });
  });
}

for (const conflict of ["out of bounds", "overlap"]) {
  test(`WASM CP-SAT partially solves when a pattern lock is ${conflict}`, async ({ page }) => {
    await page.goto("/");
    const result = await solveInBrowser(page, infeasiblePatternLockSchool(conflict));
    expect(result.stats).toMatchObject({ placed: 3, unplaced: 1 });
    expect(result.assignment).toContainEqual(expect.objectContaining({ lessonId: "independent" }));
    const doubles = result.assignment.filter(card => card.lessonId === "l" && card.span === 2);
    expect(doubles).toHaveLength(1);
    expect(doubles[0].day).toBe(0);
    expect(conflict === "overlap" ? [1, 2] : [1]).toContain(doubles[0].period);
  });
}

test("WASM Add unplaced only keeps exact patterned starts and their classroom", async ({ page }) => {
  await page.goto("/");
  const school = alternatePatternWarmStart();
  school.classrooms.push({ id: "r1", name: "R1" }, { id: "r2", name: "R2" });
  school.lessons[0].requiredRoomIds = ["r1", "r2"];
  school.cards[0].classroomId = "r2";
  const result = await solveInBrowser(page, school, { mode: "generate", generatorMode: "add_unplaced" });
  expect(result.stats).toMatchObject({ placed: 4, unplaced: 0 });
  expect(result.assignment.map(card => card.span).sort()).toEqual(oneDouble);
  for (const card of school.cards) expect(result.assignment).toContainEqual(expect.objectContaining(card));
});

test("WASM Improve only keeps a compatible alternative with no placed cards lost", async ({ page }) => {
  await page.goto("/");
  const school = alternatePatternWarmStart();
  const result = await solveInBrowser(page, school, { generatorMode: "improve_only" });
  expect(result.stats).toMatchObject({ placed: 4, unplaced: 0 });
  expect(result.assignment.map(card => card.span).sort()).toEqual(oneDouble);
});

test("editing a placed lesson previews and returns incompatible cards to the tray", async ({ page }) => {
  await loadDemoSchool(page);
  const school = patternSchool("fixed");
  school.cards = [
    { lessonId: "l", day: 0, period: 3, span: 1 },
    { lessonId: "l", day: 1, period: 1, span: 2 },
    { lessonId: "l", day: 2, period: 1, span: 2, locked: true },
  ];
  await page.evaluate(school => {
    window.APP.mutate("Load pattern fixture", target => Object.assign(target, school));
    window.EntityLessons.open({ focusLessonId: "l" });
  }, school);
  const sheet = page.locator(".chrx-ent-sheet").first();
  const input = sheet.getByRole("textbox", { name: "Card length pattern", exact: true });
  await input.fill("1+1+1+1+1");
  await expect(sheet.getByText("Unlock incompatible cards before changing this lesson’s card lengths.")).toBeVisible();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeVisible();
  await input.fill("1+1+1+2");
  await expect(sheet.getByText("1 incompatible placement will be removed. The tray will show the updated card lengths.")).toBeVisible();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator("#pending-count")).toHaveText("(2 unplaced)");
  expect(await page.evaluate(() => window.APP.school.cards.map(c => [c.day, c.span, !!c.locked])))
    .toEqual([[0, 1, false], [2, 2, true]]);
});

test("bulk group rename matches embedded division tags and catches flat name collisions", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    const [cls] = window.APP.school.classes;
    window.APP.mutate("Seed mixed division data", school => {
      school.groups.push({ id: "flat-to", classId: cls.id, name: "Existing QA", divisionTag: 2 });
      cls.divisions = [
        { id: "first-qa", name: "Options", groups: [{ id: "other-qa", name: "Source QA" }] },
        { id: "second-qa", name: "Languages", groups: [{ id: "embedded-source", name: "Source QA" }] },
      ];
    });
    window.EntityClasses.open();
  });
  await page.getByRole("button", { name: "Bulk rename groups", exact: true }).click();
  const sheet = page.locator(".chrx-ent-sheet").first();
  await sheet.getByRole("textbox", { name: "Current name", exact: true }).fill("Source QA");
  const destination = sheet.getByLabel("New name");
  await destination.fill("Existing QA");
  await sheet.getByRole("textbox", { name: "Limit to division", exact: true }).fill("Division 2");
  await expect(sheet.getByText(/Existing QA already exists.*Languages/)).toBeVisible();
  expect(await destination.evaluate(input => input.checkValidity())).toBe(false);
  await destination.fill("Changed QA");
  await expect(sheet.getByText("1 group in 1 class")).toBeVisible();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => window.APP.school.classes[0].divisions.map(div => div.groups[0].name)))
    .toEqual(["Source QA", "Changed QA"]);
});

test("lesson dialog validates and reopens alternative card lengths", async ({ page }) => {
  await loadDemoSchool(page);
  const id = await page.evaluate(() => {
    const lesson = window.APP.school.lessons.find(l => l.periodsPerWeek === 5);
    window.EntityLessons.open({ focusLessonId: lesson.id });
    return lesson.id;
  });
  const sheet = page.locator(".chrx-ent-sheet").first();
  const input = sheet.getByRole("textbox", { name: "Card length pattern", exact: true });
  await input.fill("1+2");
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(input).toBeVisible();
  expect(await input.evaluate(el => el.validationMessage)).toContain("add up");
  await input.fill("1+1+1+2 | 1+2+2");
  await expect(sheet.getByLabel("Uniform card length")).toBeDisabled();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("1+1+1+2 | 1+2+2", { exact: true })).toBeVisible();
  await page.evaluate(id => window.EntityLessons.open({ focusLessonId: id }), id);
  await expect(input).toHaveValue("1+1+1+2 | 1+2+2");
});

test("bulk rename previews matches across classes and preserves their memberships", async ({ page }) => {
  await loadDemoSchool(page);
  const classes = await page.evaluate(() => {
    const [a, b] = window.APP.school.classes;
    window.APP.mutate("Seed divisions", school => {
      school.groups.push(
        { id: "test-sans-a", classId: a.id, name: "Sans QA", divisionTag: 2 },
        { id: "test-sans-b", classId: b.id, name: "Sans QA", divisionTag: 2 },
        { id: "test-sans-other", classId: b.id, name: "Sans QA", divisionTag: 3 },
      );
      for (const c of [a, b]) {
        c.divisions = [{ id: `division-${c.id}`, name: "Languages", groups: [] }];
      }
    });
    window.EntityClasses.open();
    return [a.name, b.name];
  });
  await page.getByRole("button", { name: "Bulk rename groups", exact: true }).click();
  const sheet = page.locator(".chrx-ent-sheet").first();
  await sheet.getByRole("textbox", { name: "Current name", exact: true }).fill("Sans QA");
  await sheet.getByRole("textbox", { name: "New name", exact: true }).fill("Sanskrit");
  await sheet.getByRole("textbox", { name: "Limit to division", exact: true }).fill("Division 2");
  await expect(sheet.getByText("2 groups in 2 classes")).toBeVisible();
  for (const cls of classes) await expect(sheet.getByText(`${cls} · Division 2 · Sans QA → Sanskrit`, { exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => window.APP.school.groups.filter(g => g.id.startsWith("test-sans")).map(g => [g.id, g.name, g.divisionTag]))).toEqual([
    ["test-sans-a", "Sanskrit", 2], ["test-sans-b", "Sanskrit", 2], ["test-sans-other", "Sans QA", 3],
  ]);
  await page.getByRole("button", { name: "Bulk rename divisions", exact: true }).click();
  await sheet.getByRole("textbox", { name: "Current name", exact: true }).fill("Languages");
  await sheet.getByRole("textbox", { name: "New name", exact: true }).fill("Language electives");
  await expect(sheet.getByText("2 divisions in 2 classes")).toBeVisible();
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => window.APP.school.classes.slice(0, 2).map(c => [c.divisions[0].id, c.divisions[0].name])))
    .toEqual(await page.evaluate(() => window.APP.school.classes.slice(0, 2).map(c => [`division-${c.id}`, "Language electives"])));
});

test("applying a generated pattern keeps explicit spans and reports zero unplaced", async ({ page }) => {
  await loadDemoSchool(page);
  const school = patternSchool("two-doubles");
  const result = await solveInBrowser(page, school);
  await page.evaluate(({ school, result }) => {
    window.APP.mutate("Load pattern fixture", target => Object.assign(target, school));
    window.SolverUI.Result.open({ school: window.APP.school, result });
  }, { school, result });
  await expect(page.getByText("Timetable ready — everything placed")).toBeVisible();
  await page.getByRole("button", { name: "Use this timetable", exact: true }).click();
  expect(await page.evaluate(() => window.APP.school.cards.map(c => c.span).sort())).toEqual(twoDoubles);
  await expect(page.locator("#pending-count")).toHaveText("(0 unplaced)");
  expect(await page.evaluate(() => window.VerificationPro.countHardConflicts(window.APP.school))).toBe(0);
});
