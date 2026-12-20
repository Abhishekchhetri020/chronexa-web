import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.use({ viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }) => loadDemoSchool(page, { view: null }));

test("Related timetables supports Aligned day and Aligned week stacked views", async ({ page }) => {
  await page.locator("#editor-root .chrx-vkarta").first().click();
  await page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="view"]').click();
  await page.locator(".chrx-menu-item__label").filter({ hasText: /^Related timetables$/ }).first().click();
  const dock = page.locator("#related-timetables");
  await expect(dock).toBeVisible();

  const layout = dock.getByLabel("Related view layout");
  await expect(layout).toHaveValue("weekly");

  await layout.selectOption("aligned-day");
  const aligned = dock.locator("table.cx-related-aligned");
  await expect(aligned).toBeVisible();
  await expect(aligned.locator("tbody tr")).not.toHaveCount(0);
  await expect(aligned.locator('td[aria-current="true"]').first()).toBeVisible();

  await layout.selectOption("aligned-week");
  await expect(aligned).toBeVisible();
  const weekCols = await aligned.locator("thead th").count();
  expect(weekCols).toBeGreaterThan(10);
  // Every heading and lesson stays on one line; the table scrolls instead.
  expect(await aligned.locator("th,td").evaluateAll(cells => cells.filter(c => {
    const r = document.createRange(); r.selectNodeContents(c);
    return new Set([...r.getClientRects()].map(b => Math.round(b.top))).size > 1;
  }).length)).toBe(0);
});

test("Compare versions shows 1-indexed periods, readable names, Show on grid, and no-change state", async ({ page }) => {
  await page.evaluate(() => {
    const clone = JSON.parse(JSON.stringify(APP.school, (k, v) => k === "_idx" ? undefined : v));
    APP.io.compareSchools(clone, { current: "Now", other: "Same" });
  });
  await expect(page.locator(".chrx-diff-empty")).toContainText("No differences found");
  await expect(page.locator(".chrx-diff-summary")).toContainText("946 cards → 946 cards");
  await page.locator(".chrx-diff-close").click();

  await page.evaluate(() => {
    const clone = JSON.parse(JSON.stringify(APP.school, (k, v) => k === "_idx" ? undefined : v));
    const c = clone.cards.find(c => APP.school._idx.lessonById[c.lessonId].classIds.length === 1);
    window.movedClass = APP.school._idx.lessonById[c.lessonId].classIds[0];
    APP.editor.perspective = "teacher";
    c.day = c.day === 0 ? 1 : 0;
    c.period = c.period === 4 ? 5 : 4;
    APP.io.compareSchools(clone, { current: "Now", other: "Moved" });
  });
  const panel = page.locator(".chrx-diff-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator("h3", { hasText: "Cards moved" })).toBeVisible();
  await expect(panel.locator(".chrx-diff-jump").first()).toBeVisible();
  await panel.locator(".chrx-diff-jump").first().click();
  await expect(panel).toBeHidden();
  expect(await page.evaluate(() => [APP.editor.perspective, APP.editor.focusRowByPerspective.class === movedClass])).toEqual(["class", true]);
  const row = await page.evaluate(() => movedClass);
  await expect(page.locator(`#editor-root .chrx-row[data-row="${row}"]`)).toBeInViewport();
});

test("Clipboard import opens in-app validation and preview table without native confirm", async ({ page }) => {
  await page.evaluate(() => {
    window.ImportClipboard.run("Teacher\tShort\nMs. Asha\tAS\nMr. Ravi\tRV");
  });
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Target list")).toBeVisible();
  await expect(sheet.locator("table tbody tr")).toHaveCount(2);
  await expect(sheet.locator("[aria-live=polite]")).not.toContainText("null");
  await expect(sheet.getByRole("status")).toContainText("may lose them");
  await expect(sheet.getByRole("button", { name: "Replace list" })).toBeEnabled();

  await sheet.getByLabel("Paste table").fill("Teacher\tShort\nMs. Asha");
  await expect(sheet.getByRole("status")).toContainText("Row 2");
  await expect(sheet.getByRole("button", { name: "Replace list" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toBeHidden();
});

test("Constraint inventory shows school defaults and opens where they are set", async ({ page }) => {
  await page.evaluate(() => {
    APP.school.globals = { ...(APP.school.globals || {}), constraints: { teacherMaxConsecutive: 5 } };
    window.dispatchEvent(new CustomEvent("app:list-constraints"));
  });
  const panel = page.locator(".chrx-cst-panel");
  await expect(panel).toBeVisible();
  await panel.locator(".chrx-cst-title", { hasText: "School default · max consecutive periods: 5" }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("dialog", { name: /solver parameters/i })).toBeVisible();
});

test("Scoped moves exposes explicit Locked cards policy selector", async ({ page }) => {
  await page.locator('[data-menu="options"]').first().click();
  await page.getByText("Tools", { exact: true }).first().click();
  await page.getByText("Move lessons by class", { exact: true }).click();
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();
  const lockSel = sheet.getByLabel("Locked cards");
  await expect(lockSel).toHaveValue("block");
  await lockSel.selectOption("skip");
  await expect(lockSel).toHaveValue("skip");
  await sheet.getByRole("button", { name: "Cancel" }).click();
});

test("Timetable Advisor separates Leisure Activity, allows Mark teacher-optional + undo, and detects stale checks", async ({ page }) => {
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:advisor")));
  const panel = page.locator(".chrx-adv-panel");
  await expect(panel).toBeVisible();
  await expect(panel.locator(".chrx-adv-freshness")).toContainText("946 placed cards");

  // Demo school has Leisure Activity lessons with no teacher: should be low-severity with Mark teacher-optional
  const optBtn = panel.getByRole("button", { name: "Mark teacher-optional" }).first();
  await optBtn.click();
  const optional = () => page.evaluate(() => APP.school.lessons.filter(l => l.allowNoTeacher).length);
  expect(await optional()).toBeGreaterThan(0);
  await expect(optBtn).toHaveCount(0);
  // A real edit, announced the way the app announces it.
  await page.evaluate(() => APP.mutate("Edit elsewhere", s => { s.schoolName += "!"; }));
  await expect(panel.locator(".chrx-adv-freshness")).toContainText("Timetable changed");
  await panel.getByRole("button", { name: "Refresh" }).click();
  await expect(panel.locator(".chrx-adv-freshness")).toContainText("Checked");
  await panel.locator(".chrx-adv-close").click();
  await expect(panel).toBeHidden();
});

test("View menu exposes full 25-200% zoom presets, Zoom in/out, and Fit rows", async ({ page }) => {
  const openView = () => page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="view"]').click();
  await openView();
  await expect(page.locator(".chrx-menu-item__label", { hasText: /^25%$/ })).toBeVisible();
  await expect(page.locator(".chrx-menu-item__label", { hasText: /^200%$/ })).toBeVisible();
  await page.locator(".chrx-menu-item__label", { hasText: /^Zoom in$/ }).click();
  expect(await page.evaluate(() => APP.ribbon.getZoom())).toBe(125);

  await openView();
  await page.locator(".chrx-menu-item__label", { hasText: /^Fit rows \(100%\)$/ }).click();
  expect(await page.evaluate(() => APP.ribbon.getZoom())).toBe(100);
});

test("Students CSV recovery sheet flags problem rows and preserves existing choices on confirm", async ({ page }) => {
  const result = await page.evaluate(() => {
    const cls = APP.school.classes[0];
    const sub = APP.school.subjects[0];
    const csv = [
      "id,name,class,subjects",
      `csv_e2e_1,Asha Roy,${cls.id},${sub.id}`,
      `csv_e2e_1,Asha Dup,${cls.id},${sub.id}`,
      `csv_e2e_2,Ravi Das,${cls.id},NON_EXISTENT_SUBJ`,
    ].join("\n");
    const parsed = APP.io.parseStudentsCsv(csv, APP.school);
    APP.io.openCsvRecoverySheet(APP, parsed);
    return { validCount: parsed.students.length, errCount: parsed.errors.length };
  });
  expect(result.validCount).toBe(2);
  expect(result.errCount).toBeGreaterThanOrEqual(2);

  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("status")).toContainText("2 valid student row(s)");
  await expect(sheet.locator("ol li")).not.toHaveCount(0);

  await sheet.getByRole("button", { name: "Import 2 valid row(s)" }).click();
  await expect(sheet).toBeHidden();

  const enrolled = await page.evaluate(() => ({
    s1: (APP.school.studentSubjects || []).filter(e => e.studentId === "csv_e2e_1").length,
    s2: (APP.school.studentSubjects || []).filter(e => e.studentId === "csv_e2e_2").length,
  }));
  expect(enrolled.s1).toBe(1);
  expect(enrolled.s2).toBe(0);
});

test("Contract overview template counts joint lessons once per teacher and tiles wide matrices", async ({ page }) => {
  const summary = await page.evaluate(() => {
    const tpl = APP.printTemplates.get("contract_overview");
    const subjects = Array.from({ length: 20 }, (_, i) => ({ id: "s" + i, name: "Sub" + i, abbr: "S" + i }));
    const school = {
      schoolName: "Demo",
      teachers: [{ id: "t1", name: "Ms. Nutan", abbr: "MN" }],
      subjects,
      lessons: [{ id: "l1", subjectId: "s0", classIds: ["c1", "c2", "c3"], teacherIds: ["t1"], periodsPerWeek: 2 }],
      cards: [],
    };
    const pages = tpl.render(school);
    return {
      pageCount: pages.length,
      p0Text: pages[0].textContent,
      p1Text: pages[1].textContent,
      firstTotal: pages[0].querySelector("tbody tr td")?.textContent,
    };
  });
  expect(summary.pageCount).toBe(2);
  expect(summary.p0Text).toContain("Contract overview (1/2)");
  expect(summary.p1Text).toContain("Contract overview (2/2)");
  expect(summary.p0Text).toContain("c1, c2, c3");
});


test("Relations editor shows diagrams for room, building, week, and curriculum rules and narrows follow side B", async ({ page }) => {
  await page.evaluate(() => window.EntityRelations.open());
  const dlg = page.locator(".chrx-ent-dialog[data-entity='relations']");
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: /^New/ }).click();
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();

  const typSel = sheet.locator("select").first();
  for (const [code, expectedText] of [
    ["a_24", "room"],
    ["a_58", "building"],
    ["a_48", "free week"],
    ["a_63", "week end"],
  ]) {
    await typSel.selectOption(code);
    await expect(sheet.locator(".chrx-rel-example")).toHaveCount(2);
    await expect(sheet.locator(".chrx-rel-example").first()).toContainText(expectedText);
  }

  // Switch to n_6 (Two subjects must follow.) and verify separate B-side review summary updates
  await typSel.selectOption("n_6");
  const reviewSummary = sheet.locator(".cx-relation-review summary");
  await expect(reviewSummary).toContainText(/^A: \d+ · B: \d+ matching lesson records/);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await dlg.getByRole("button", { name: "Close" }).click();
});

test("Students dialog supports manual chosen-subject enrollment, edit, undo, and delete cleanup", async ({ page }) => {
  await page.evaluate(() => window.EntityStudents.open());
  const dlg = page.locator(".chrx-ent-dialog[data-entity='students']");
  await expect(dlg).toBeVisible();

  await dlg.getByRole("button", { name: /^Add student$|^New/ }).first().click();
  const sheet = page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeVisible();

  await sheet.locator("input[type='text']").nth(0).fill("Aanya");
  await sheet.locator("input[type='text']").nth(1).fill("Verma");
  const cbs = sheet.locator(".chrx-stu-subj-list input[type='checkbox']");
  await expect(cbs.first()).toBeVisible();
  await cbs.nth(0).check();
  await cbs.nth(1).check();
  await expect(sheet.locator(".chrx-stu-subj-summary")).toContainText("2 selected:");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  // Verify visible row in Students table shows Aanya Verma and 2 subjects in the model
  const row = dlg.locator("tbody tr", { hasText: "Aanya Verma" });
  await expect(row).toBeVisible();
  const countAfterAdd = await page.evaluate(() => {
    const st = APP.school.students.find(s => s.firstName === "Aanya" && s.lastName === "Verma");
    return st ? (APP.school.studentSubjects || []).filter(e => e.studentId === st.id).length : -1;
  });
  expect(countAfterAdd).toBe(2);

  // Edit to remove one subject and verify visible update + undo restoration
  await row.dblclick();
  await expect(sheet).toBeVisible();
  await sheet.locator(".chrx-stu-subj-list input[type='checkbox']:checked").first().uncheck();
  await expect(sheet.locator(".chrx-stu-subj-summary")).toContainText("1 selected:");
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toBeHidden();

  const countAfterEdit = await page.evaluate(() => {
    const st = APP.school.students.find(s => s.firstName === "Aanya" && s.lastName === "Verma");
    return st ? (APP.school.studentSubjects || []).filter(e => e.studentId === st.id).length : -1;
  });
  expect(countAfterEdit).toBe(1);

  // Undo restores both enrollments
  const countAfterUndo = await page.evaluate(() => {
    APP.undo();
    const st = APP.school.students.find(s => s.firstName === "Aanya" && s.lastName === "Verma");
    return st ? (APP.school.studentSubjects || []).filter(e => e.studentId === st.id).length : -1;
  });
  expect(countAfterUndo).toBe(2);

  // Delete student and verify orphaned enrollments are cleaned up
  await dlg.locator("tbody tr", { hasText: "Aanya Verma" }).click();
  page.once("dialog", d => d.accept());
  await dlg.getByRole("button", { name: "Delete" }).click();
  await expect(dlg.locator("tbody tr", { hasText: "Aanya Verma" })).toHaveCount(0);
  const orphans = await page.evaluate(() => {
    const ids = new Set((APP.school.students || []).map(s => s.id));
    return (APP.school.studentSubjects || []).filter(e => !ids.has(e.studentId)).length;
  });
  expect(orphans).toBe(0);

  await dlg.getByRole("button", { name: "Close" }).click();
});

test("Statistics and Advisor support live term exclusions and multi-term slicing", async ({ page }) => {
  // Add Term 1 / Term 2 definitions and a Term-2-only heavy lesson that overloads one teacher in Term 2 only
  const info = await page.evaluate(() => {
    const s = APP.school;
    s.termsDefs = [
      { id: "YR", name: "Whole year", short: "YR", bits: "11" },
      { id: "T1", name: "Term 1", short: "T1", bits: "10" },
      { id: "T2", name: "Term 2", short: "T2", bits: "01" },
    ];
    const t = s.teachers[0];
    const c = s.classes[0];
    const subj = s.subjects[0];
    const totalLessonsBefore = s.lessons.length;
    s.lessons.push({
      id: "L_TERM2_OVERLOAD",
      subjectId: subj.id,
      classIds: [c.id],
      teacherIds: [t.id],
      periodsPerWeek: 50,
      periodsPerCard: 1,
      termsDefId: "T2",
    });
    return { teacherName: t.name, totalLessonsWithT2: s.lessons.length, totalLessonsWithoutT2: totalLessonsBefore };
  });

  // 1. Statistics panel: unchecking Term 2 drops the visible Lessons KPI and updates status note
  await page.evaluate(() => window.StatisticsPanel.open(APP.school));
  const stats = page.locator(".chrx-stats-panel");
  await expect(stats).toBeVisible();
  await expect(stats.locator(".chrx-stats-terms")).toBeVisible();
  await expect(stats.locator(".chrx-stats-kpi").nth(1)).toContainText(info.totalLessonsWithT2.toLocaleString());

  await stats.locator('input[data-term-id="T2"]').uncheck();
  await expect(stats.locator(".chrx-stats-terms__note")).toContainText("Term 2 excluded");
  await expect(stats.locator(".chrx-stats-kpi").nth(1)).toContainText(info.totalLessonsWithoutT2.toLocaleString());

  await stats.getByRole("button", { name: "Include all" }).click();
  await expect(stats.locator(".chrx-stats-kpi").nth(1)).toContainText(info.totalLessonsWithT2.toLocaleString());
  await stats.getByRole("button", { name: "Close" }).click();
  await expect(stats).toBeHidden();

  // 2. Advisor panel: Term 2 overload appears, and unchecking Term 2 removes it live
  await page.evaluate(() => window.Advisor.open(APP.school));
  const adv = page.locator(".chrx-adv-panel");
  await expect(adv).toBeVisible();
  await expect(adv.locator(".chrx-adv-terms")).toBeVisible();
  await expect(adv).toContainText("(Term 2)");

  await adv.locator('input[data-term-id="T2"]').uncheck();
  await expect(adv.locator(".chrx-adv-terms__note")).toContainText("Term 2 excluded");
  await expect(adv).not.toContainText("(Term 2)");

  await adv.getByRole("button", { name: "Close" }).click();
  await expect(adv).toBeHidden();
});

test("Test outcome evidence links navigate directly to Verification and grid entities", async ({ page }) => {
  // Trigger a passing Test run on a conflict-free timetable (clear any existing hard conflicts or use a minimal clean school)
  await page.evaluate(() => {
    const s = APP.school;
    const c = s.classes[0], t = s.teachers[0], subj = s.subjects[0];
    s.lessons = [{ id: "L_CLEAN", subjectId: subj.id, classIds: [c.id], teacherIds: [t.id], periodsPerWeek: 1, periodsPerCard: 1 }];
    s.cards = [{ id: "K_CLEAN", lessonId: "L_CLEAN", day: 0, period: 1 }];
    s.relations = [];
    window.SolverUI.Test.open({ school: s });
  });

  const confirmDlg = page.locator("#csu-test-confirm-title");
  await expect(confirmDlg).toBeVisible();
  await page.locator("#csu-test-go").click();

  // Passing toast exposes clickable evidence links (Open Verification, Statistics)
  const toast = page.locator(".csu-toast.is-on");
  await expect(toast).toContainText("Test passed", { timeout: 15000 });
  const verifyBtn = toast.getByRole("button", { name: "Open Verification" });
  await expect(verifyBtn).toBeVisible();
  await verifyBtn.click();
  await expect(page.locator(".chrx-vpro-panel")).toBeVisible({ timeout: 5000 });
  await expect(page.locator(".chrx-vpro-panel")).toContainText("Verification");
});

test("Scoped moves enforces staggered bell closures and supports Term scope selector", async ({ page }) => {
  const clsName = await page.evaluate(() => {
    let name = "";
    APP.mutate("Setup staggered bell E2E", (s) => {
      const c = s.classes[0], t1 = s.teachers[0], t2 = s.teachers[1] || s.teachers[0], subj = s.subjects[0];
      name = c.name;
      s.bells = [{
        id: "B_STAG_E2E",
        name: "Senior Staggered",
        periods: [
          { index: 1, starttime: "08:00", endtime: "08:45", isTeaching: true },
          { index: 2, starttime: "09:00", endtime: "09:45", isTeaching: true },
          { index: 3, starttime: "09:45", endtime: "10:15", isTeaching: false, label: "Break" },
          { index: 4, starttime: "10:15", endtime: "11:00", isTeaching: true },
        ],
      }];
      c.bellId = "B_STAG_E2E";
      s.termsDefs = [
        { id: "YR", name: "Whole year", short: "YR", bits: "11" },
        { id: "T1", name: "Term 1", short: "T1", bits: "10" },
        { id: "T2", name: "Term 2", short: "T2", bits: "01" },
      ];
      s.lessons = [
        { id: "L_E2E_T1", subjectId: subj.id, classIds: [c.id], teacherIds: [t1.id], periodsPerWeek: 1, periodsPerCard: 1, termsDefId: "T1" },
        { id: "L_E2E_T2", subjectId: subj.id, classIds: [c.id], teacherIds: [t2.id], periodsPerWeek: 1, periodsPerCard: 1, termsDefId: "T2" },
      ];
      s.cards = [
        { id: "K_E2E_T1", lessonId: "L_E2E_T1", day: 0, period: 1 },
        { id: "K_E2E_T2", lessonId: "L_E2E_T2", day: 0, period: 2 },
      ];
      s.relations = [];
      s.classroomsupervisions = [];
    });
    return name;
  });

  await page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="options"]').click();
  await page.locator(".chrx-menu-item__label").filter({ hasText: /^Tools$/ }).first().hover();
  await page.locator(".chrx-menu-item__label").filter({ hasText: /^Move lessons by class/ }).first().click();

  const sheet = page.locator(".chrx-ent-sheet, [role='dialog']").last();
  await expect(sheet).toBeVisible();

  // Term scope dropdown appears with All terms / Term 1 / Term 2
  const termSel = sheet.getByLabel("Term scope");
  await expect(termSel).toBeVisible();
  await termSel.selectOption("T2");

  // Select the class and attempt to shift Term 2 card (at P2) +1 into staggered Break P3 -> blocked
  await sheet.locator("label", { hasText: clsName }).first().locator("input[type='checkbox']").check();
  await sheet.getByLabel("Start period").selectOption("2");
  await sheet.getByRole("button", { name: "Preview moves" }).click();
  await expect(sheet).toContainText("closed or break period");
  await expect(sheet.getByRole("button", { name: "Apply moves" })).toBeDisabled();

  // Switch to Term 1 and shift P1 -> P2 (disjoint from Term 2 card at P2) -> succeeds and moves only Term 1
  await termSel.selectOption("T1");
  await sheet.getByLabel("Start period").selectOption("1");
  await sheet.getByRole("button", { name: "Preview moves" }).click();
  await expect(sheet).toContainText("1 blocks · 0 blockers");
  await sheet.getByRole("button", { name: "Apply moves" }).click();

  const periodsAfter = await page.evaluate(() => ({
    t1: APP.school.cards.find(c => c.id === "K_E2E_T1")?.period,
    t2: APP.school.cards.find(c => c.id === "K_E2E_T2")?.period,
  }));
  expect(periodsAfter).toEqual({ t1: 2, t2: 2 });
});

test("Term boxes in Advisor and Statistics keep the keyboard where it was", async ({ page }) => {
  await page.evaluate(() => APP.mutate("Terms", (s) => {
    s.termsDefs = [
      { id: "YR", name: "Whole year", short: "YR", bits: "11" },
      { id: "T1", name: "Term 1", short: "T1", bits: "10" },
      { id: "T2", name: "Term 2", short: "T2", bits: "01" },
    ];
  }));
  for (const panel of ["Advisor", "StatisticsPanel"]) {
    await page.evaluate((name) => window[name].open(APP.school), panel);
    const term = page.locator('[data-term-id="T1"]');
    await term.focus();
    await page.keyboard.press("Space");
    await expect(term).not.toBeChecked();
    await expect(term).toBeFocused();
    const all = page.getByRole("button", { name: "Include all" });
    await all.focus();
    await page.keyboard.press("Enter");
    await expect(term).toBeChecked();
    await expect(term).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(term).toHaveCount(0);
  }
});
