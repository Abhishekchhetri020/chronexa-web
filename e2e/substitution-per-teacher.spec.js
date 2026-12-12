import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// Per-teacher Reason + Absent-periods selectors: editing one absent
// teacher's row must never rewrite another absent teacher's row.

const start = "2026-09-07";

async function openPlanner(page, date = start) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:substitutions")));
  await expect(page.getByRole("heading", { name: "Substitution planner" })).toBeVisible();
  await page.getByLabel("Substitution date").fill(date);
}

async function mondayTeacherNames(page, count = 2) {
  return page.evaluate((n) => {
    const { school } = window.APP;
    const teaching = new Map();
    for (const card of school.cards.filter((card) => card.day === 0)) {
      for (const id of school._idx.lessonById[card.lessonId]?.teacherIds || []) {
        teaching.set(id, (teaching.get(id) || 0) + 1);
      }
    }
    return [...teaching].sort((a, b) => b[1] - a[1]).slice(0, n)
      .map(([id]) => school._idx.teacherById[id].name.trim());
  }, count);
}

async function addAbsentNamed(page, teacherName) {
  const search = page.getByRole("searchbox", { name: "Search absent teachers" });
  await search.fill(teacherName);
  await page.locator(".chrx-sub-opt").filter({ hasText: teacherName }).first().click();
}

async function absenceRows(page) {
  return page.evaluate((date) => (window.APP.school.absences || [])
    .filter((a) => a.date === date)
    .map((a) => ({ teacherId: a.teacherId, type: a.type, periods: a.periods })),
  start);
}

for (const width of [1440, 390]) {
  test(`per-teacher reason/periods edit only that teacher at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await loadDemoSchool(page);
    await openPlanner(page);
    const [nameA, nameB] = await mondayTeacherNames(page, 2);
    await addAbsentNamed(page, nameA);
    await addAbsentNamed(page, nameB);

    const [idA, idB] = await page.evaluate(([na, nb]) => {
      const byName = new Map(window.APP.school.teachers.map((t) => [t.name.trim(), t.id]));
      return [byName.get(na), byName.get(nb)];
    }, [nameA, nameB]);

    // Teacher A: Leave, periods P2-P3. Teacher B untouched (Sick / all).
    await page.getByLabel(`Reason for ${nameA}`).selectOption("Leave");
    await page.getByLabel(`Absent from period for ${nameA}`).selectOption({ label: "P2" });
    await page.getByLabel(`Absent to period for ${nameA}`).selectOption({ label: "P3" });
    await expect.poll(async () => {
      const rows = await absenceRows(page);
      const a = rows.find((r) => r.teacherId === idA);
      return a && `${a.type}|${a.periods}`;
    }).toBe("Leave|2-3");
    let rows = await absenceRows(page);
    expect(rows.find((r) => r.teacherId === idB)).toMatchObject({ type: "Sick", periods: "all" });

    // Teacher B: Training — A must not change.
    await page.getByLabel(`Reason for ${nameB}`).selectOption("Training");
    await expect.poll(async () => {
      const rs = await absenceRows(page);
      const b = rs.find((r) => r.teacherId === idB);
      return b && b.type;
    }).toBe("Training");
    rows = await absenceRows(page);
    expect(rows.find((r) => r.teacherId === idA)).toMatchObject({ type: "Leave", periods: "2-3" });

    if (width === 390) {
      const bounds = await page.locator(".chrx-sub-panel").boundingBox();
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(overflow).toBeLessThanOrEqual(390);
    }
  });
}
