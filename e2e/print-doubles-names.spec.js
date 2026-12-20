import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

/* Class print pages, as reported against aSc:
 *   - a double period prints as ONE merged cell, also after Generate, which
 *     stores a double as a single card at its first period;
 *   - teacher, room and class labels are never cut off ("Ms. Yogi…",
 *     "Indoor Sports Ro…", "Ms. Bipasha / Ms. Bindu / Ms. Heena …"). */
test("class print merges generated doubles and prints every name in full", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  // Store each double the way an applied Generate does: first period only.
  await page.evaluate(() => {
    const S = window.APP.school;
    const doubles = new Set(S.lessons.filter(l => Number(l.periodsPerCard) > 1).map(l => l.id));
    S.cards = S.cards.filter(c => !(doubles.has(c.lessonId) &&
      S.cards.some(o => o.lessonId === c.lessonId && o.day === c.day && o.period === c.period - 1)));
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  });
  await page.getByRole("combobox", { name: "Report template" }).selectOption("class");
  await page.locator(".chrx-preview-overlay.is-open .chrx-pivot-datacell").first().waitFor({ timeout: 10_000 });

  const check = await page.evaluate(() => {
    const cells = [...document.querySelectorAll(".chrx-preview-overlay.is-open .chrx-pivot-datacell")];
    const sports = cells.find(td => td.textContent.includes("Sports Meet Practice"));
    // A list too long to read in the cell is printed in full under the grid.
    const note = document.querySelector(".chrx-preview-overlay.is-open .chrx-print-notes")?.textContent || "";
    const teachers = sports ? sports.querySelector('[data-chrx-el="teacher"]').textContent : "";
    const cut = [...document.querySelectorAll(".chrx-preview-overlay.is-open [data-chrx-el]")]
      .filter(t => /…$/.test(t.textContent.trim()) || t.scrollWidth > t.clientWidth + 1)
      .map(t => t.textContent.trim());
    return {
      sportsSpan: sports ? sports.colSpan : 0,
      sportsTeachers: /note 1/.test(teachers) ? note.split(", ").length : teachers.split(" / ").length,
      cut,
    };
  });
  expect(check.sportsSpan, "double period must print as one cell").toBe(2);
  expect(check.sportsTeachers, "every Sports Meet teacher is printed").toBeGreaterThan(3);
  expect(check.cut, "labels cut off in print").toEqual([]);
});
