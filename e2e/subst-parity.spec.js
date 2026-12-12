import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// aSc/EduPage parity for the substitution planner: it closes like every other
// dialog, its four tabs fit a phone, its dropdowns stay readable in dark mode,
// and the school can set its own substitution weights (EduPage "criteria").

const DIALOG = ".chrx-sub-dialog";

async function openPlanner(page) {
  const link = page.locator(".chrx-side-link", { hasText: "Substitutions" }).first();
  const vw = page.viewportSize()?.width ?? 1280;
  if (vw >= 800) {
    if (!(await link.boundingBox())?.width) {
      await page.locator(".chrx-shell-toggle").first().click();
      await expect.poll(async () => (await link.boundingBox())?.width ?? 0).toBeGreaterThan(0);
    }
    await link.click();
  } else {
    // Phone: the sidebar is a drawer; fire the same event its link fires.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:substitutions")));
  }
  await expect(page.locator(DIALOG)).toBeVisible({ timeout: 10_000 });
}

test("Escape closes the substitution planner, even with focus in a field", async ({ page }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(DIALOG)).toHaveCount(0);
  await openPlanner(page);
  await page.locator(".chrx-sub-date").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(DIALOG)).toHaveCount(0);
});

test("all four planner tabs are reachable at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await openPlanner(page);
  const tab = page.locator('.chrx-sub-tab[data-tab="print"]');
  await tab.scrollIntoViewIfNeeded();
  const box = await tab.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await tab.click();
  await expect(tab).toHaveClass(/is-active/);
});

test("planner dropdowns are readable in dark mode", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await openPlanner(page);
  // Dropdowns are per absent teacher now (Reason + From/To per chip row):
  // add one absent teacher so the selects exist, then contrast-check all.
  const teacherName = await page.evaluate(() => {
    const school = window.APP.school;
    const card = (school.cards || []).find((c) => c.day === 0);
    const lesson = card && school._idx?.lessonById?.[String(card.lessonId).replace(/#\d+$/, "")];
    const tid = lesson?.teacherIds?.[0];
    return tid ? (school._idx?.teacherById?.[tid]?.name || "").trim() : "";
  });
  if (teacherName) {
    const search = page.getByRole("searchbox", { name: "Search absent teachers" });
    await search.fill(teacherName);
    await page.locator(".chrx-sub-opt").filter({ hasText: teacherName }).first().click();
  }
  const selects = page.locator(`${DIALOG} select`);
  const n = await selects.count();
  expect(n).toBeGreaterThanOrEqual(3);
  for (let i = 0; i < n; i++) {
    const { bg, fg } = await selects.nth(i).evaluate((s) => {
      const cs = getComputedStyle(s);
      return { bg: cs.backgroundColor, fg: cs.color };
    });
    const lum = (c) => {
      const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => {
        v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [a, b] = [lum(bg), lum(fg)].sort((x, y) => y - x);
    expect((a + 0.05) / (b + 0.05), `select ${i} bg=${bg} fg=${fg}`).toBeGreaterThanOrEqual(4.5);
  }
});

test("the school can change substitution weights, and ranking uses them", async ({ page }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await page.locator("#chrx-sub-weights-open").click();
  const field = page.locator('#chrx-sub-weights input[name="sameSubjectBonus"]');
  await expect(field).toHaveValue("100");
  await field.fill("7");
  await page.locator("#chrx-sub-weights-save").click();
  await expect(page.locator("#chrx-sub-weights-status")).toContainText("1 weight");
  const saved = await page.evaluate(() => window.APP.school.substitutionWeights);
  expect(saved).toEqual({ sameSubjectBonus: 7 });
  expect(await page.evaluate(() => window.SmartPlanner.policyFor(window.APP.school).sameSubjectBonus)).toBe(7);
  // Bad input is refused, not saved.
  await field.fill("-4");
  await page.locator("#chrx-sub-weights-save").click();
  await expect(page.locator("#chrx-sub-weights-status")).toContainText("0 or more");
  expect(await page.evaluate(() => window.APP.school.substitutionWeights)).toEqual({ sameSubjectBonus: 7 });
  // Fractions are refused too.
  await field.fill("1.5");
  await page.locator("#chrx-sub-weights-save").click();
  await expect(page.locator("#chrx-sub-weights-status")).toContainText("whole number");
  // Reset + save goes back to the defaults.
  await page.locator("#chrx-sub-weights-reset").click();
  await page.locator("#chrx-sub-weights-save").click();
  await expect(page.locator("#chrx-sub-weights-status")).toContainText("default weights");
  expect(await page.evaluate(() => window.APP.school.substitutionWeights)).toBeUndefined();
});

test("Back from Weights returns to the tab you came from", async ({ page }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await page.locator('.chrx-sub-tab[data-tab="teacherwise"]').click();
  await page.locator("#chrx-sub-weights-open").click();
  await expect(page.locator("#chrx-sub-weights-open")).toHaveClass(/is-active/);
  await page.locator("#chrx-sub-weights button", { hasText: "Back" }).click();
  await expect(page.locator('.chrx-sub-tab[data-tab="teacherwise"]')).toHaveClass(/is-active/);
  await expect(page.locator("#chrx-sub-weights-open")).not.toHaveClass(/is-active/);
});

test("print memo stays black-on-white in dark mode and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await openPlanner(page);
  // Mark one teacher absent on a teaching day and generate, as a user would.
  const { date, name } = await page.evaluate(() => {
    const S = window.APP.school;
    const card = (S.cards || []).find((c) => c.day >= 0 && c.day <= 4);
    const l = S._idx.lessonById[String(card.lessonId).replace(/#\d+$/, "")];
    const d = new Date(); while (d.getDay() !== card.day + 1) d.setDate(d.getDate() + 1);
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { date: ymd, name: S._idx.teacherById[l.teacherIds[0]].name };
  });
  await page.locator(".chrx-sub-date").fill(date);
  await page.locator(".chrx-sub-date").dispatchEvent("change");
  await page.locator("#chrx-sub-absent-search").click();
  await page.locator("#chrx-sub-absent-search").fill(name);
  await page.locator(".chrx-sub-opt").first().click();
  await page.getByRole("button", { name: /Generate substitutions/i }).click();
  await expect(page.locator(".chrx-sub-tab.is-active")).toHaveText(/Class-wise/i);
  await page.locator('.chrx-sub-tab[data-tab="print"]').click();
  const memo = page.locator(".chrx-sub-memo");
  await expect(memo).toBeVisible();
  {
    const colors = await memo.evaluate((m) => [...m.querySelectorAll("h1,h2,th")].map((n) => getComputedStyle(n).color));
    for (const c of colors) expect(c).toBe("rgb(0, 0, 0)");
    const box = await memo.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
});
