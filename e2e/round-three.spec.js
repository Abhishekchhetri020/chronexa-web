import { test, expect } from "@playwright/test";

// Faults found by doing whole jobs as a school would.
const blankSchool = async (page) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-build-new").click();
  await page.getByRole("button", { name: /^Blank/ }).click();
  await page.waitForFunction(() => window.APP.school?.bell);
};

test("a generated class day starts at the first period, not in the middle of the morning", async ({ page }) => {
  await blankSchool(page);
  await page.evaluate(() => window.APP.mutate("seed", (s) => {
    s.subjects = [{ id: "s1", name: "Maths", short: "Ma" }, { id: "s2", name: "Science", short: "Sc" }];
    s.teachers = [{ id: "t1", name: "Asha Rao", short: "AR" }, { id: "t2", name: "Bimal Sen", short: "BS" }];
    s.classes = [{ id: "c1", name: "VI A", short: "VI A" }, { id: "c2", name: "VI B", short: "VI B" }];
    s.lessons = ["c1", "c2"].flatMap((c) => [["s1", "t1"], ["s2", "t2"]].map(([sub, t]) =>
      ({ id: c + sub, subjectId: sub, teacherIds: [t], classIds: [c], periodsPerWeek: 6 })));
  }));
  await page.getByRole("button", { name: "Generate", exact: true }).first().click();
  await page.locator("#csu-prelaunch-start").click();
  await page.locator("#csu-result-apply").click({ timeout: 60_000 });
  const late = await page.evaluate(() => {
    const S = window.APP.school, first = S.bell.periods.find((p) => p.isTeaching !== false).index, start = {};
    for (const card of S.cards) {
      const key = card.lessonId.slice(0, 2) + " day " + card.day;
      start[key] = Math.min(start[key] ?? 99, card.period);
    }
    return { placed: S.cards.length, late: Object.entries(start).filter(([, p]) => p !== first) };
  });
  expect(late).toEqual({ placed: 24, late: [] });
});

test("a day left starting late is refilled from the top around busy teachers", async ({ page }) => {
  await blankSchool(page);
  const periods = await page.evaluate(() => {
    const S = window.APP.school, p = S.bell.periods.filter((x) => x.isTeaching !== false).map((x) => x.index);
    window.APP.mutate("seed", (s) => {
      s.subjects = [{ id: "s1", name: "Maths" }, { id: "s2", name: "Science" }];
      s.teachers = [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bimal Sen" }];
      s.classes = [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }];
      s.lessons = [["a", "s1", "t1", "c1"], ["b", "s2", "t2", "c1"], ["c", "s1", "t1", "c2"]].map(([id, subjectId, t, c]) =>
        ({ id, subjectId, teacherIds: [t], classIds: [c], periodsPerWeek: 1 }));
    });
    // Asha Rao teaches VI B first, so VI A has to open with the other lesson.
    const rows = [["a", 2], ["b", 3], ["c", 0]].map(([lessonId, i]) => ({ lessonId, day: 0, period: p[i] }));
    return { p, got: window.SolverUI.startDaysOnTime(window.APP.school, rows).map((r) => r.lessonId + r.period) };
  });
  const { p, got } = periods;
  expect(got).toEqual(["a" + p[1], "b" + p[0], "c" + p[0]]);
});

test("a new message replaces the one before it and never blocks a button", async ({ page }) => {
  await blankSchool(page);
  await page.evaluate(() => { window._chrxNotify("Timetable applied."); window._chrxNotify("Saved."); });
  await expect(page.locator(".chrx-toast")).toHaveText("Saved.");
  await expect(page.locator(".chrx-toast")).toHaveCSS("pointer-events", "none");
});
