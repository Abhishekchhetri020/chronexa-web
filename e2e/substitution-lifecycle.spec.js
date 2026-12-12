import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loadDemoSchool } from "./helpers.js";

const start = "2026-09-07";
const nextWeek = "2026-09-14";
const end = "2026-09-20";
const wideReason = "Hall booked for InterSchoolAssemblyRehearsal2026";

async function openPlanner(page, date = start) {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:substitutions")));
  await expect(page.getByRole("heading", { name: "Substitution planner" })).toBeVisible();
  await page.getByLabel("Substitution date").fill(date);
}

async function addAbsent(page) {
  const teacher = await page.evaluate(() => {
    const { school } = window.APP;
    const teaching = new Map();
    for (const card of school.cards.filter((card) => card.day === 0)) {
      for (const id of school._idx.lessonById[card.lessonId]?.teacherIds || []) {
        teaching.set(id, (teaching.get(id) || 0) + 1);
      }
    }
    const [id] = [...teaching].sort((a, b) => b[1] - a[1])[0];
    return school._idx.teacherById[id].name.trim();
  });
  const search = page.getByRole("searchbox", { name: "Search absent teachers" });
  await search.fill(teacher);
  await page.locator(".chrx-sub-opt").filter({ hasText: teacher }).first().click();
}

async function expectDialogFitsViewport(page) {
  const dialogBody = page.locator(".chrx-sub-body");
  expect(await dialogBody.evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize().width);
}

async function expectScrollableTable(page, region, lastColumn, previousTabStop) {
  const header = region.getByRole("columnheader", { name: lastColumn, exact: true });
  await expectDialogFitsViewport(page);
  await expect(header).toBeAttached();
  expect(await region.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0);

  await expect(region).toHaveAttribute("tabindex", "0");
  await previousTabStop.focus();
  await page.keyboard.press("Tab");
  await expect(region).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => region.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  const lastColumnFits = await region.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
    const left = node.getBoundingClientRect().left + node.clientLeft;
    const right = left + node.clientWidth;
    return [...node.querySelectorAll("tr > :last-child")].every((cell) => {
      const bounds = cell.getBoundingClientRect();
      return bounds.left >= left - 1 && bounds.right <= right + 1;
    });
  });
  expect(lastColumnFits).toBe(true);
  expect(await page.locator(".chrx-sub-body").evaluate((body) => body.scrollLeft)).toBe(0);
}

test("cancel a scheduled lesson on a phone and show the reason in each output", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await openPlanner(page);
  const close = page.getByRole("button", { name: "Close", exact: true });
  const tabs = await page.locator(".chrx-sub-tabs").getByRole("button").all();
  expect(tabs).toHaveLength(5);
  for (const target of [close, ...tabs]) {
    const { width, height } = await target.boundingBox();
    expect(width).toBeGreaterThanOrEqual(44);
    expect(height).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("button", { name: /Class-wise/ }).click();
  await page.getByRole("button", { name: "Change a scheduled lesson" }).click();
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await page.getByRole("textbox", { name: /Cancellation reason/ }).fill(wideReason);
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await expect(page.locator(".chrx-sub-cancelled")).toContainText(wideReason);
  await page.getByRole("button", { name: /Teacher-wise/ }).click();
  await expect(page.getByText(wideReason, { exact: false })).toBeVisible();
  await page.getByRole("button", { name: /4. Print memo/ }).click();
  await expect(page.locator(".chrx-sub-memo")).toContainText(wideReason);
  const printRegion = page.getByRole("region", { name: "Class-wise substitutions" });
  await expectScrollableTable(page, printRegion, "Sign", page.getByRole("button", { name: "Print memo", exact: true }));
  await page.emulateMedia({ media: "print" });
  await expect(printRegion.getByRole("table")).toHaveCSS("display", "table");
  await expect(printRegion).toHaveCSS("overflow-x", "visible");
  await expect(page.locator(".chrx-sub-print-toolbar")).toBeHidden();
});

test("the memo fits tablet widths and tab stops follow actual overflow", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page);
  await openPlanner(page);
  await addAbsent(page);
  await page.getByRole("button", { name: "Generate substitutions" }).click();
  await page.getByRole("button", { name: "cancel", exact: true }).first().click();
  await page.getByRole("textbox", { name: /Cancellation reason/ }).fill(
    "Hall booked for InterSchoolAssemblyRehearsalAndDistrictChampionship2026");
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await page.getByRole("button", { name: /4. Print memo/ }).click();

  const classwise = page.getByRole("region", { name: "Class-wise substitutions", exact: true });
  const summary = page.getByRole("region", { name: "Substitute teacher summary", exact: true });
  const print = page.getByRole("button", { name: "Print memo", exact: true });
  const notes = page.locator(".chrx-sub-memo__notes");
  await expect(summary).toBeVisible();
  for (const region of [classwise, summary]) {
    expect(await region.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    expect(await region.getAttribute("tabindex")).toBeNull();
  }
  await print.focus();
  await page.keyboard.press("Tab");
  await expect(notes).toBeFocused();

  for (const width of [768, 561]) {
    await page.setViewportSize({ width, height: 1024 });
    await classwise.evaluate((node) => { node.scrollLeft = 0; });
    await expectScrollableTable(page, classwise, "Sign", print);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => classwise.getAttribute("tabindex")).toBeNull();
  await print.focus();
  await page.keyboard.press("Tab");
  await expect(notes).toBeFocused();
});

test("both teacher-wise tables can be reached and scrolled with a keyboard at 390px", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await openPlanner(page);
  await addAbsent(page);
  await page.getByRole("button", { name: "Generate substitutions" }).click();
  await expect(page.getByRole("button", { name: "Change a scheduled lesson" })).toBeVisible();
  const longName = "Venkatanarasimharajasekharasubramaniam";
  await page.evaluate((name) => {
    const { school, substitution } = window.APP;
    const slot = substitution.slots.find(({ substituteTeacherId }) => substituteTeacherId);
    school._idx.teacherById[slot.substituteTeacherId].name = name;
  }, longName);
  await page.getByRole("button", { name: /3. Teacher-wise/ }).click();
  const teacherwise = page.getByRole("region", { name: "Teacher-wise substitutions", exact: true });
  const workload = page.getByRole("region", { name: "Workload — today & past 7 days", exact: true });
  await expect(teacherwise).toContainText(longName);
  await expect(workload).toContainText(longName);
  await expectScrollableTable(page, teacherwise, "Load", page.getByRole("button", { name: "Close", exact: true }));
  await expectScrollableTable(page, workload, "Combined", teacherwise);
});

test("the draft and published Change columns are reachable at 390px and publication prints in A4", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadDemoSchool(page);
  await openPlanner(page);
  await addAbsent(page);
  await page.getByRole("button", { name: "Generate substitutions" }).click();
  await page.getByRole("button", { name: "cancel", exact: true }).first().click();
  await page.getByRole("textbox", { name: /Cancellation reason/ }).fill(wideReason);
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await page.getByRole("button", { name: /5. Publish/ }).click();
  const publish = page.getByRole("button", { name: "Publish day", exact: true });
  await expectScrollableTable(page, page.getByRole("region", { name: "Substitution changes", exact: true }), "Change", publish);
  await publish.click();
  await expect(page.getByRole("status")).toContainText("Published in this browser.");
  const published = page.getByRole("region", { name: "Published substitution changes", exact: true });
  await expectScrollableTable(page, published, "Change", page.getByRole("button", { name: "Print published copy" }));

  await page.emulateMedia({ media: "print" });
  await expect(published).toHaveCSS("overflow-x", "visible");
  await expect(published).toHaveCSS("overflow-y", "visible");
  await expect(published.getByRole("table")).toHaveCSS("display", "table");
  await expect(page.getByRole("button", { name: "Print published copy" })).toBeHidden();
  const pdf = await page.pdf({ path: testInfo.outputPath("published-a4.pdf"), preferCSSPageSize: true });
  const pages = [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/g)];
  expect(pages).toHaveLength(1);
  const [, width, height] = pages[0];
  expect(Math.abs(Number(width) - 595.28)).toBeLessThan(1);
  expect(Math.abs(Number(height) - 841.89)).toBeLessThan(1);
});

test("a same-day shift rejects a clash and keeps its new period when reopened", async ({ page }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await page.getByRole("button", { name: /Class-wise/ }).click();
  // Demo classes have full days. Cancel one lesson to open a real destination.
  const pair = await page.evaluate(() => {
    const { school, substitution: plan } = window.APP;
    const options = window.Substitution.lessonOptions(school, plan);
    for (const [index, vacancy] of options.entries()) {
      const proposed = { ...plan, slots: [{ ...vacancy, status: "CANCELLED" }] };
      const lesson = options.find((slot) => slot.period !== vacancy.period &&
        slot.classId === vacancy.classId && !window.Substitution.shiftConflict(school, proposed, slot, vacancy.period));
      if (!lesson) continue;
      const blocked = school.bell.periods.map((p) => p.index).find((p) =>
        p !== lesson.period && window.Substitution.shiftConflict(school, proposed, lesson, p));
      if (blocked) return { index, cardId: lesson.cardId, from: lesson.period, free: vacancy.period, blocked };
    }
  });
  expect(pair).toBeTruthy();
  const changeLesson = page.getByRole("button", { name: "Change a scheduled lesson" });
  await changeLesson.click();
  await page.getByLabel("Scheduled lesson", { exact: true }).selectOption(String(pair.index));
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await page.getByRole("textbox", { name: /Cancellation reason/ }).fill("Class meeting");
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();

  const index = await page.evaluate((id) => {
    const { school, substitution: plan } = window.APP;
    return window.Substitution.lessonOptions(school, plan).findIndex((slot) => slot.cardId === id);
  }, pair.cardId);
  await changeLesson.click();
  await page.getByLabel("Scheduled lesson", { exact: true }).selectOption(String(index));
  await page.getByRole("button", { name: "Move lesson" }).click();
  const blocked = page.getByRole("button", { name: `P${pair.blocked}, unavailable`, exact: true });
  await blocked.click();
  await blocked.click();
  await expect(page.locator(".chrx-sub-shift-message")).not.toBeEmpty();
  await page.getByRole("button", { name: `P${pair.free}`, exact: true }).click();
  await expect(page.getByText(`moved from P${pair.from}`)).toBeVisible();
  await page.getByRole("button", { name: /Print memo/ }).first().click();
  await expect(page.locator(".chrx-sub-memo")).toContainText(`P${pair.from} → P${pair.free}`);
  await page.getByRole("button", { name: /Class-wise/ }).click();
  await expect(page.getByText(`moved from P${pair.from}`)).toBeVisible();
});

test("a two-week cover opens separate editable daily assignments", async ({ page }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await addAbsent(page);
  await page.getByLabel("Absent until").fill(end);
  await page.getByRole("button", { name: "Generate long-term cover" }).click();
  await expect(page.getByRole("status")).toContainText(/Cover planned for \d+ school days/);
  await page.getByRole("button", { name: `Edit cover for ${start}` }).click();
  await expect(page.locator(".chrx-sub-table tbody tr").first()).toBeVisible();
  await page.locator(".chrx-sub-table tbody tr").first().getByRole("button", { name: "cancel", exact: true }).click();
  await page.getByRole("textbox", { name: /Cancellation reason/ }).fill("Week one exam");
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await page.getByRole("button", { name: /Absent teachers/ }).click();
  await page.getByRole("button", { name: `Edit cover for ${nextWeek}` }).click();
  await expect(page.locator(".chrx-sub-table tbody tr").first()).toBeVisible();
  await expect(page.getByText("Week one exam", { exact: false })).toHaveCount(0);
  await page.getByRole("button", { name: /Absent teachers/ }).click();
  await page.getByRole("button", { name: `Edit cover for ${start}` }).click();
  await expect(page.getByText("Week one exam", { exact: false })).toBeVisible();
});

test("publish, download and save teacher responses while offline", async ({ page, context }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await addAbsent(page);
  await page.getByRole("button", { name: "Generate substitutions" }).click();
  await expect(page.locator(".chrx-sub-table tbody tr").first()).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("button", { name: /5. Publish/ }).click();
  await page.getByRole("button", { name: "Publish day", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Published in this browser.");
  await expect(page.getByText(/Responses are not sent or synced/)).toBeVisible();
  const teachers = page.locator(".chrx-sub-response");
  expect(await teachers.count()).toBeGreaterThan(1);
  await teachers.nth(0).getByRole("radio", { name: "Confirmed", exact: true }).check();
  await teachers.nth(1).getByRole("radio", { name: "Declined", exact: true }).check();
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download staff HTML" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`substitutions-${start}.html`);
  const html = await readFile(await download.path(), "utf8");
  expect(html).toContain("Daily substitutions");
  expect(html).toContain("Tell the coordinator");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await openPlanner(page);
  await page.getByRole("button", { name: /5. Publish/ }).click();
  await expect(teachers.nth(0).getByRole("radio", { name: "Confirmed", exact: true })).toBeChecked();
  await expect(teachers.nth(1).getByRole("radio", { name: "Declined", exact: true })).toBeChecked();
  await expect(page.getByRole("button", { name: "Print published copy" })).toBeEnabled();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".chrx-sub-memo")).toBeVisible();
  await expect(page.locator(".chrx-sub-head")).toBeHidden();
  await expect(teachers.first()).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect.poll(() => page.evaluate((date) => {
    const saved = JSON.parse(localStorage.getItem("chronexa.autosave.v1") || "{}");
    return Object.values(saved.payload?.substitutionPublications?.[date]?.responses || {}).sort();
  }, start)).toEqual(["confirmed", "declined"]);
  await context.setOffline(false);
  await page.reload();
  await page.waitForFunction(() => window.APP?.school?.substitutionPublications);
  await openPlanner(page);
  await page.getByRole("button", { name: /5. Publish/ }).click();
  await expect(teachers.nth(0).getByRole("radio", { name: "Confirmed", exact: true })).toBeChecked();
  await expect(teachers.nth(1).getByRole("radio", { name: "Declined", exact: true })).toBeChecked();
});

test("day confirmation survives a file round trip and is specific to the published plan", async ({ page }) => {
  await loadDemoSchool(page);
  await openPlanner(page);
  await addAbsent(page);
  await page.getByRole("button", { name: "Generate substitutions" }).click();
  await expect(page.locator(".chrx-sub-table tbody tr").first()).toBeVisible();
  const publishTab = page.getByRole("button", { name: /5. Publish/ });
  const badge = page.locator(".chrx-sub-day-state");
  const confirm = page.getByRole("button", { name: "Confirm day" });
  await publishTab.click();
  await expect(badge).toHaveText("Draft");
  await confirm.click();
  await expect(badge).toHaveText("Confirmed");
  await expect(confirm).toBeDisabled();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => {
    const app = window.APP;
    app.io.importJson(app.io.exportJson(app.school));
  });
  await openPlanner(page, nextWeek);
  await publishTab.click();
  await expect(badge).toHaveText("Draft");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await openPlanner(page);
  await publishTab.click();
  await expect(badge).toHaveText("Confirmed");
  await page.getByRole("button", { name: /Class-wise/ }).click();
  await page.getByRole("button", { name: "Change a scheduled lesson" }).click();
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await page.getByRole("textbox", { name: /Cancellation reason/ }).fill("Assembly");
  await page.getByRole("button", { name: "Cancel lesson", exact: true }).click();
  await publishTab.click();
  await expect(badge).toHaveText("Draft");
  await expect(confirm).toBeEnabled();
});
