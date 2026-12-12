import { test, expect } from "@playwright/test";
import { electiveSchool } from "../tests/fixtures/elective_school.mjs";
import { buildOptionBlocks, studentClashes } from "../js/solver/student_blocks.js";
import { loadDemoSchool } from "./helpers.js";

async function solveWasm(page, school) {
  return page.evaluate(school => new Promise((resolve, reject) => {
    const worker = new Worker('/js/solver/wasm/cp_sat_worker.js', { type: 'module' });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('wasm solver did not finish')); }, 120_000);
    const finish = () => { clearTimeout(timeout); worker.terminate(); };
    worker.onerror = e => { finish(); reject(new Error(e.message)); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'done') { finish(); resolve(data.result); }
      if (data.type === 'error') { finish(); reject(new Error(data.message)); }
    };
    worker.postMessage({ type: 'solve', school, options: { timeLimitSec: 30, soft: false, seed: 5 } });
  }), school);
}

test("WASM solves the 60-student elective fixture with zero student clashes", async ({ page }) => {
  await page.goto('/');
  const school = electiveSchool();
  school.optionBlocks = buildOptionBlocks(school);
  expect(school.optionBlocks.length).toBeGreaterThanOrEqual(2);
  const result = await solveWasm(page, school);
  const total = school.lessons.reduce((n, l) => n + l.periodsPerWeek, 0);
  expect(result.assignment.length).toBeGreaterThanOrEqual(Math.floor(total * 0.95));
  expect(studentClashes(school, result.assignment)).toEqual([]);
});

test("students CSV import adds students and choices", async ({ page }) => {
  await loadDemoSchool(page);
  const csv = await page.evaluate(() => {
    const S = window.APP.school;
    const cls = (S.classes || [])[0];
    const subs = (S.subjects || []).slice(0, 2).map(s => s.name || s.abbr || s.id);
    return {
      text: [
        "id,name,class,subjects",
        `csvstu1,Import Test,${cls.name || cls.id},${subs.join(";")}`,
      ].join("\n"),
      before: (S.students || []).length,
    };
  });
  await page.evaluate(() => { void window.APP.io.importStudentsCsv(); });
  const input = page.locator('input[type="file"][accept*="csv"]').first();
  await input.setInputFiles({ name: "students.csv", mimeType: "text/csv", buffer: Buffer.from(csv.text) });
  await expect.poll(() => page.evaluate(() =>
    (window.APP.school.students || []).some(s => s.id === "csvstu1"))).toBe(true);
  const count = await page.evaluate(() => (window.APP.school.students || []).length);
  expect(count).toBe(csv.before + 1);
});

test("option blocks view builds and saves blocks with a clash report", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate((fixture) => {
    const S = window.APP.school;
    S.students = fixture.students.slice(0, 12);
    S.studentSubjects = fixture.studentSubjects.filter(e => S.students.some(s => s.id === e.studentId));
    window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "optionblocks" } }));
  }, electiveSchool());
  const panel = page.locator(".chrx-ent-sheet");
  await expect(panel).toBeVisible({ timeout: 15_000 });
  await expect(panel).toContainText(/Block 1|No elective choices/);
  await panel.getByRole("button", { name: /Build blocks from choices/i }).click();
  await expect.poll(() => page.evaluate(() => (window.APP.school.optionBlocks || []).length)).toBeGreaterThan(0);
  await expect(panel).toContainText(/No student chose two subjects|double-booked/);
});

test("per-student timetable print template renders a student page", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate((fixture) => {
    const school = structuredClone(fixture);
    school.students = school.students.slice(0, 3);
    const keep = new Set(school.students.map(s => s.id));
    school.studentSubjects = school.studentSubjects.filter(e => keep.has(e.studentId));
    school.optionBlocks = [];
    window.APP.school = school;
    if (window.CreateNew && typeof window.CreateNew.refreshIndex === "function") window.CreateNew.refreshIndex();
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  }, electiveSchool());
  const template = page.getByRole("combobox", { name: "Report template" });
  await template.selectOption("student_timetable");
  await expect(page.locator(".chrx-preview, .chrx-print-preview, body")).toContainText("Student1", { timeout: 20_000 });
});
