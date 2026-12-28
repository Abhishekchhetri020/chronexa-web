import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const fixture = fileURLToPath(new URL("../tests/fixtures/parallel-subgroups.xml", import.meta.url));

async function openFixture(page, file = fixture) {
  await page.goto("/");
  await page.locator("#xml-file").setInputFiles(file);
  await expect(page.locator("#editor-root .chrx-grid, #editor-root .chrx-focus-board").first()).toBeVisible();
}

async function solveWasm(page, school, options = {}) {
  return page.evaluate(({ school, options }) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL("js/solver/wasm/cp_sat_worker.js", document.baseURI), { type: "module" });
    worker.onerror = event => {
      worker.terminate();
      reject(new Error(event.message || "WASM worker did not load"));
    };
    worker.onmessage = ({ data }) => {
      if (data.type !== "done" && data.type !== "error") return;
      worker.terminate();
      if (data.type === "done") resolve(data.result);
      else reject(new Error(data.message));
    };
    worker.postMessage({ type: "solve", school, options: { timeLimitSec: 10, soft: false, ...options } });
  }), { school, options });
}

const slots = (assignment, id) => assignment.filter(c => c.lessonId === id).map(c => c.day * 100 + c.period).sort((a, b) => a - b);

test("F-A/B/C/H/H2: imported parallel lessons appear together and WASM keeps all seven sets aligned", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await openFixture(page);
  await expect(page.locator("#xml-status")).toContainText("7 sets of group lessons will stay at the same time");
  const school = await page.evaluate(() => {
    const { _idx, _meta, ...school } = window.APP.school;
    return { ...school, cards: [] };
  });
  expect(school.relations).toHaveLength(7);
  await page.evaluate(() => {
    window.APP.editor.selectedClassId = "ixa";
    window.Editor.render(document.querySelector("#editor-root"));
  });
  await expect(page.locator("#chrx-class-panel .chrx-class-panel__stats div").filter({ hasText: "clashes" })).toHaveText("0clashes");

  await page.evaluate(() => window.showStep(3));
  const cell = page.locator('#step-3 td[data-row-id="ixa"][data-day="0"][data-period="4"]');
  await expect(cell.getByRole("button")).toHaveCount(3);
  for (const name of ["Hindi", "Urdu", "Sanskrit"]) {
    await expect(cell.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await expect(cell).not.toContainText(/\+\d/);

  const printed = await page.evaluate(() => {
    const app = window.APP;
    const report = app.printTemplates.get("classwise_with_table");
    const ix = report.render(app.school).find(node => node.querySelector('[data-chrx-scope="IX A"]'));
    return ix.querySelectorAll("tbody tr:first-child .chrx-pivot-datacell")[3].textContent;
  });
  for (const name of ["Hindi", "Urdu", "Sanskrit"]) expect(printed).toContain(name);

  const { stats, assignment } = await solveWasm(page, school);
  expect(stats.cpStatus).toMatch(/OPTIMAL|FEASIBLE/);
  expect(stats.unplaced).toBe(0);
  for (const relation of school.relations) {
    const [leader, ...members] = relation.lessonids;
    for (const peer of members) expect(slots(assignment, peer)).toEqual(slots(assignment, leader));
  }
  expect(slots(assignment, "ix-san")).toHaveLength(6);
  expect(slots(assignment, "x-hin")).toHaveLength(4);
  expect(assignment.filter(c => c.lessonId === "x-hin").every(c => ![4, 6, 8].includes(c.period))).toBe(true);

  const occupied = new Set();
  const lessons = new Map(school.lessons.map(lesson => [lesson.id, lesson]));
  for (const card of assignment) {
    const lesson = lessons.get(card.lessonId);
    for (let offset = 0; offset < lesson.periodsPerCard; offset++) {
      for (const id of [...lesson.teacherIds, ...lesson.groupIds, ...(card.classroomId ? [card.classroomId] : [])]) {
        const key = `${id}|${card.day}|${card.period + offset}`;
        expect(occupied.has(key), key).toBe(false);
        occupied.add(key);
      }
    }
  }
  expect(errors).toEqual([]);
});

test("F-D/G: WASM prevents overlapping or cross-division group occupancy and keeps partial solutions", async ({ page }) => {
  await openFixture(page);
  const school = await page.evaluate(() => {
    const { _idx, _meta, ...base } = window.APP.school;
    return { ...base, lessons: base.lessons.filter(lesson => lesson.classIds.includes("vi")),
      relations: base.relations.filter(rel => rel.classids.includes("vi")), cards: [] };
  });
  const cases = [
    [["vi-san"], ["vi-san"]],
    [["vi-san", "vi-urd"], ["vi-san"]],
    [[], ["vi-san"]],
    [["vi-san"], ["vi-extra"]],
    [["vi-san", "vi-extra"], ["vi-urd"]],
  ];
  const narrow = { ...school, daysPerWeek: 1, breaks: [], relations: [],
    bell: { periods: [{ index: 1, isTeaching: true }] },
    groups: [...school.groups, { id: "vi-extra", classId: "vi", divisionTag: 4 }] };
  for (const [i, selection] of cases.entries()) {
    const lessons = school.lessons.map((lesson, index) => ({ ...lesson, groupIds: selection[index], periodsPerWeek: 1 }));
    const result = await solveWasm(page, { ...narrow, lessons }, i === 4 ? { divisionForm: "maxeq" } : {});
    expect(result.assignment, JSON.stringify(selection)).toHaveLength(1);
  }
  const teachers = school.teachers.map(teacher => teacher.id === "tu" ? {
    ...teacher, timeOff: Array.from({ length: 6 }, () => Array(8).fill("unavailable")),
  } : teacher);
  const partial = await solveWasm(page, { ...school, teachers });
  expect(partial.assignment.map(c => c.lessonId)).toEqual(["vi-san", "vi-san", "vi-san"]);
});

test("F-F/E: the import lists a near miss and the relation picker saves the selected lesson IDs", async ({ page }) => {
  const near = readFileSync(fixture, "utf8")
    .replace('lessonid="vi-urd" days="000001" period="3"', 'lessonid="vi-urd" days="000001" period="4"');
  await openFixture(page, { name: "near-miss.xml", mimeType: "application/xml", buffer: Buffer.from(near) });
  const summary = page.getByRole("dialog", { name: "Lessons taught in groups" });
  await expect(summary.getByText("6 sets of group lessons will stay at the same time")).toBeVisible();
  await expect(summary.getByText("VI A · Group set 2 · Sanskrit / Urdu")).toBeVisible();
  await summary.getByRole("button", { name: "Close" }).click();

  await page.evaluate(() => window.EntityRelations.open());
  const dialog = page.locator('[data-entity="relations"]');
  await expect(dialog.getByRole("row").filter({ has: page.locator(".chrx-rel-typ-badge[title=\"Type n_18\"]") })).toHaveCount(6);
  await dialog.getByRole("button", { name: /^New\b/ }).click();
  const form = page.getByRole("dialog", { name: "New rule" });
  // Single-screen two-column sheet: Condition picker + scope all visible at once.
  await form.getByLabel("Search conditions").fill("parallel");
  await form.getByLabel("Condition", { exact: true }).selectOption("n_18");
  await form.getByRole("combobox", { name: "Class", exact: true }).selectOption("vi");
  await form.getByRole("combobox", { name: "Division", exact: true }).selectOption("2");
  await form.getByRole("button", { name: "Choose…" }).click();
  await page.getByRole("checkbox", { name: /^Sanskrit ·/ }).check();
  await page.getByRole("checkbox", { name: /^Urdu ·/ }).check();
  await page.getByRole("button", { name: "Use selection" }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("row").filter({ has: page.locator(".chrx-rel-typ-badge[title=\"Type n_18\"]") })).toHaveCount(7);

  const school = await page.evaluate(() => {
    const { _idx, _meta, ...base } = window.APP.school;
    const lessons = base.lessons.filter(lesson => lesson.classIds.includes("vi"));
    Object.assign(lessons.find(lesson => lesson.id === "vi-san"), { fixedDay: 3, fixedPeriod: 5 });
    return { ...base, lessons, relations: base.relations.filter(rel => rel.classids.includes("vi")), cards: [] };
  });
  expect(school.relations[0]).toMatchObject({ typ: "n_18", lessonids: ["vi-san", "vi-urd"] });
  const { assignment } = await solveWasm(page, school);
  expect(slots(assignment, "vi-urd")).toEqual(slots(assignment, "vi-san"));
  expect(slots(assignment, "vi-urd")).toContain(305);

  await page.evaluate(() => {
    window.APP.school.lessons.find(lesson => lesson.id === "ixb-hin").periodsPerWeek = 7;
  });
  await dialog.getByRole("row").filter({ hasText: "IX B" }).click();
  await dialog.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Edit rule: n_18" });
  await edit.getByLabel("Disabled").check();
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  expect(await page.evaluate(() => window.APP.school.relations.find(relation => relation.classids.includes("ixb"))))
    .toMatchObject({ disabled: true, lessonids: ["ix-san", "ixb-hin"] });
});
