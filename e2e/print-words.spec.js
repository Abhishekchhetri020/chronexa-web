import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function openReport(page, report) {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => {
    const s = APP.school, used = s.lessons.filter((l) => l.classIds.includes(s.classes[0].id)).map((l) => l.subjectId);
    ["Conversation", "Phonics/Story", "Environmental Studies"].forEach((name, i) => Object.assign(s.subjects.find((x) => x.id === [...new Set(used)][i]), { name, abbr: name }));
    s.bell.periods.forEach((p) => { p.isTeaching = true; });
    s.breaks = [{ id: "B1", name: "BREAK", printtext: "BREAK", index: 3, afterPeriod: 3, starttime: "10:20", endtime: "10:45" }];
    APP.printSettings = { ...APP.printSettings, pageSize: "A4", orientation: "landscape", marginMM: 10, fitToPage: false };
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  });
  await page.locator(".chrx-preview-overlay select").filter({ has: page.locator(`option[value="${report}"]`) }).first().selectOption(report);
  await expect(page.locator(".chrx-preview-page .chrx-pivot-cell").first()).toBeVisible();
}

test("a long subject name is made smaller, never cut in the middle of a word", async ({ page }) => {
  await openReport(page, "class");
  const result = await page.evaluate(() => {
    const cut = [], sizes = [], range = document.createRange();
    for (const el of document.querySelectorAll('.chrx-preview-page [data-chrx-el="subject"]')) {
      const node = el.firstChild;
      for (const m of el.textContent.matchAll(/\S+/g)) {
        if (node?.nodeType !== 3 || m.index + m[0].length > node.length) continue;
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1) cut.push(m[0]);
      }
      if (/Conversation|Phonics/.test(el.textContent)) sizes.push(parseFloat(getComputedStyle(el).fontSize));
    }
    return { cut, seen: sizes.length, smallest: Math.min(...sizes) };
  });
  expect(result.seen).toBeGreaterThan(0);
  expect(result.cut).toEqual([]);
  expect(result.smallest).toBeGreaterThanOrEqual(8.5);
});

for (const report of ["class", "summary_of_teachers"]) test(`break labels stay inside their column in ${report}`, async ({ page }) => {
  await openReport(page, report);
  const outside = await page.evaluate(() => {
    const bad = [], range = document.createRange(), cells = [...document.querySelectorAll(".chrx-preview-page th, .chrx-preview-page td")].filter((c) => /^break/i.test(c.textContent.trim()));
    for (const cell of cells) {
      const box = cell.getBoundingClientRect();
      for (const line of cell.querySelectorAll("div")) {
        range.selectNodeContents(line);
        const r = range.getBoundingClientRect();
        if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.top < box.top - 0.5 || r.bottom > box.bottom + 0.5) bad.push(`${line.textContent} ${Math.round(r.width)}x${Math.round(r.height)} in ${Math.round(box.width)}x${Math.round(box.height)}`);
      }
    }
    return { cells: cells.length, bad };
  });
  expect(outside.cells).toBeGreaterThan(0);
  expect(outside.bad).toEqual([]);
});
