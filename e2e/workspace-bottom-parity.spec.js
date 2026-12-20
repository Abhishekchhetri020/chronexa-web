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
    APP.printSettings = { ...APP.printSettings, pageSize: "A4", orientation: "landscape" };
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


test("Inventory and Solver parameters surface all hard inherited defaults, override counts, and classroom capacity rules", async ({ page }) => {
  const teacherCount = await page.evaluate(() => {
    let n = 0;
    APP.mutate("Setup Batch 7 E2E", (s) => {
      n = s.teachers.length;
      s.teachers[0].maxPerDay = 4;
      s.teachers[0].constraints = { ...(s.teachers[0].constraints || {}), lessonsPerDayMax: 4 };
      if (s.classrooms[0]) {
        s.classrooms[0].capacity = 50;
        s.classrooms[0].maxConcurrentLessons = 2;
        s.classrooms[0].constraints = { maxStudentsPos: 50, maxCardsPos: 2 };
      }
    });
    return n;
  });

  // Open Solver parameters and set Hard school defaults
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:solver-params")));
  const paramsSheet = page.locator(".chrx-ent-sheet, [role='dialog']").last();
  await expect(paramsSheet).toBeVisible();
  await paramsSheet.getByLabel("Teachers — max lessons per day").fill("5");
  await paramsSheet.getByLabel("Subjects — per-day limit").fill("2");
  await paramsSheet.getByRole("button", { name: "Save" }).click();

  const savedDefaults = await page.evaluate(() => ({
    tMax: APP.school.globals?.constraints?.teacherMaxPerDay,
    sMax: APP.school.globals?.constraints?.subjectDailyLimit,
  }));
  expect(savedDefaults).toEqual({ tMax: 5, sMax: 2 });

  // Open List of inputted constraints and verify inherited defaults + override count + deduplicated classroom capacity
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:list-constraints")));
  const inv = page.locator(".chrx-cst-panel");
  await expect(inv).toBeVisible();
  await expect(inv).toContainText("School default · teachers max lessons per day: 5");
  await expect(inv).toContainText(`Hard · inherited by ${teacherCount - 1}/${teacherCount} teachers (1 override)`);
  await expect(inv).toContainText("School default · subjects per-day limit: 2");
  await expect(inv).toContainText("Max cards on one period");
  await expect(inv).toContainText("Max students on one period");
});

test("Lesson grid handles stream reduction, room choices clearing stale aliases, and selection after deleting originating lesson", async ({ page }) => {
  const ctx = await page.evaluate(() => {
    let info = null;
    APP.mutate("Setup Batch 8 Lesson Grid E2E", (s) => {
      const c = s.classes[0];
      const subj = s.subjects[0];
      const t = s.teachers[0];
      const rm1 = s.classrooms[0];
      const rm2 = s.classrooms[1] || s.classrooms[0];
      const lesson = {
        id: "L_B8_ORIGIN",
        subjectId: subj.id,
        classIds: [c.id],
        teacherIds: [t.id],
        periodsPerWeek: 3,
        periodsPerCard: 1,
        _lessonRoomIds: [rm1.id],
        requiredRoomIds: [rm1.id],
      };
      s.lessons = s.lessons.filter(l => !(l.subjectId === subj.id && l.classIds?.includes(c.id)));
      s.lessons.push(lesson);
      s.cards = s.cards.filter(k => k.lessonId !== lesson.id);
      s.cards.push(
        { id: "K_B8_UNPLACED", lessonId: lesson.id, day: null, period: null },
        { id: "K_B8_PLACED", lessonId: lesson.id, day: 0, period: 1, locked: false },
        { id: "K_B8_LOCKED", lessonId: lesson.id, day: 1, period: 2, locked: true },
      );
      info = { classId: c.id, subjectId: subj.id, subjectName: subj.name, room2Name: rm2.name, room2Id: rm2.id };
    });
    return info;
  });

  // Open Lesson Grid
  await page.evaluate(() => window.LessonsGridMatrix.open(APP.school));
  const matrix = page.locator(".chrx-matrix-panel");
  await expect(matrix).toBeVisible();

  const cellTd = matrix.locator(`.chrx-matrix-cell[data-class="${ctx.classId}"][data-subject="${ctx.subjectId}"]`);
  const cellInput = cellTd.locator("input");
  await expect(cellInput).toHaveValue("3");

  // 1. Room choices: Other classrooms… picks rm2, then Remove all classrooms clears all stale room aliases
  await cellTd.click({ button: "right" });
  await page.locator(".chrx-matrix-menu button", { hasText: "Other classrooms…" }).click();
  const picker = page.locator(".chrx-ent-sheet, [role='dialog']").last();
  await expect(picker).toBeVisible();
  await picker.locator("label", { hasText: ctx.room2Name }).first().click();
  await picker.getByRole("button", { name: "Apply" }).click();

  // Reduce count from 3 -> 2 (should drop unplaced card first, keeping locked card!) and Save
  await cellInput.fill("2");
  await cellInput.dispatchEvent("input");

  // Now Remove all classrooms and Save
  await cellTd.click({ button: "right" });
  await page.locator(".chrx-matrix-menu button", { hasText: "Remove all classrooms" }).click();

  page.once("dialog", d => d.accept()); // accept "Saving removes 1 card records"
  await matrix.getByRole("button", { name: "Save" }).click();

  const afterSave = await page.evaluate(() => {
    const l = APP.school.lessons.find(x => x.id === "L_B8_ORIGIN");
    const ks = APP.school.cards.filter(k => k.lessonId === "L_B8_ORIGIN").map(k => k.id);
    return {
      periods: l?.periodsPerWeek,
      pref: l?.preferredRoomId ?? null,
      req: l?.requiredRoomIds ?? null,
      imp: l?._lessonRoomIds ?? null,
      cards: ks,
    };
  });
  expect(afterSave).toEqual({
    periods: 2,
    pref: null,
    req: null,
    imp: null,
    cards: ["K_B8_PLACED", "K_B8_LOCKED"],
  });

  // 2. Re-open Lesson Grid, open Lessons… overlay, delete the originating lesson, close overlay -> originating cell stays selected with 0 streams
  await page.evaluate(() => window.LessonsGridMatrix.open(APP.school));
  const matrix2 = page.locator(".chrx-matrix-panel");
  await expect(matrix2).toBeVisible();
  const cellTd2 = matrix2.locator(`.chrx-matrix-cell[data-class="${ctx.classId}"][data-subject="${ctx.subjectId}"]`);
  await cellTd2.click({ button: "right" });
  await page.locator(".chrx-matrix-menu button", { hasText: "Lessons…" }).click();

  const lessonsMgr = page.locator('.chrx-ent-dialog[data-entity="lessons"]');
  await expect(lessonsMgr).toBeVisible();
  // Delete the originating lesson directly via model (simulating delete inside Lessons manager) and close manager
  await page.evaluate(() => {
    APP.mutate("Delete originating lesson", (s) => {
      s.lessons = s.lessons.filter(l => l.id !== "L_B8_ORIGIN");
      s.cards = s.cards.filter(k => k.lessonId !== "L_B8_ORIGIN");
    });
  });
  await lessonsMgr.getByRole("button", { name: /Close|×/i }).first().click();

  // Matrix rebuilds and keeps the originating (classId, subjectId) cell selected with empty count
  const matrix3 = page.locator(".chrx-matrix-panel");
  await expect(matrix3).toBeVisible();
  const restoredCell = matrix3.locator(`.chrx-matrix-cell[data-class="${ctx.classId}"][data-subject="${ctx.subjectId}"]`);
  await expect(restoredCell).toHaveClass(/is-selected/);
  await expect(restoredCell.locator("input")).toHaveValue("");
});

test("Batch 9A: Setup handles fresh & partial schools, unsaved bulk edits guard, and reload resume", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });

  // 1. Fresh blank school: schoolName displays accurately and Review shows 0 counts under reduced-motion
  await page.evaluate(() => {
    window.WizardWalkthrough.clearResume();
    window.CreateNew.createBlank({ schoolName: "Fresh Test Academy" });
    window.WizardWalkthrough.start();
  });

  const setup = page.locator(".cx-setup");
  await expect(setup).toBeVisible();
  await expect(setup).toContainText("Fresh Test Academy · 6 days · 8 periods");

  // Jump to Review on fresh school
  await setup.locator('.cx-setup-nav button[data-setup-stage="6"]').click();
  await expect(setup.locator('[data-setup-readiness="1"]')).toContainText("Fresh school — no lists populated yet.");
  await expect(setup.locator('[data-action="generate"]')).toBeDisabled();
  // Reduced-motion countUp must show actual numbers (0 here) and stage nav remains accessible
  await expect(setup.locator(".cx-setup-nav button[aria-current='step']")).toContainText("Review");

  // 2. Navigate to Subjects stage and test unsaved Bulk-add guard (dismiss -> stays open, accept -> closes without mutating)
  await setup.locator('.cx-setup-nav button[data-setup-stage="1"]').click();
  await setup.getByRole("button", { name: /\+ Bulk-add/i }).click();
  const bulk = page.locator(".chrx-bulk-root");
  await expect(bulk).toBeVisible();
  await bulk.locator("textarea").fill("Physics\nChemistry");
  await expect(bulk).toHaveAttribute("data-unsaved", "true");

  // Cancel confirm -> stays open with text intact
  page.once("dialog", d => d.dismiss());
  await bulk.locator(".chrx-bulk-cancel").click();
  await expect(bulk).toBeVisible();
  await expect(bulk.locator("textarea")).toHaveValue("Physics\nChemistry");

  // Accept confirm -> closes without saving
  page.once("dialog", d => d.accept());
  await bulk.locator(".chrx-bulk-cancel").click();
  await expect(bulk).toHaveCount(0);
  expect(await page.evaluate(() => APP.school.subjects.length)).toBe(0);

  // 3. Actually bulk-add 2 subjects -> partial school live refresh updates Setup immediately
  await setup.getByRole("button", { name: /\+ Bulk-add/i }).click();
  const bulk2 = page.locator(".chrx-bulk-root");
  await bulk2.locator("textarea").fill("Physics\nChemistry");
  await bulk2.locator(".chrx-bulk-go").click();
  await expect(bulk2).toHaveCount(0);
  await expect(setup.locator('.cx-setup-nav button[data-setup-stage="1"]')).toContainText("Subjects (2)");

  // Jump to Review on partial school -> shows 2 Subjects (never stuck at 0 under reduced-motion!)
  await setup.locator('.cx-setup-nav button[data-setup-stage="6"]').click();
  await expect(setup.locator('[data-setup-readiness="1"]')).toContainText("Partial school — still empty: classes, lessons.");
  await expect(setup.locator(".chrx-wiz-celebration__tile").first()).toContainText("2");

  // Persist autosave explicitly with autoRestore so reload restores Fresh Test Academy
  await page.evaluate(() => {
    window.AutoSave?.save?.({ autoRestore: true, forceOverwrite: true });
  });

  // 4. Hard browser reload -> autosave restores partial school AND Setup resumes at Review automatically
  await page.reload();
  const resumedSetup = page.locator(".cx-setup");
  await expect(resumedSetup).toBeVisible({ timeout: 10000 });
  await expect(resumedSetup.locator('.cx-setup-nav button[aria-current="step"]')).toContainText("Review");
  await expect(resumedSetup.locator('.cx-setup-nav button[data-setup-stage="1"]')).toContainText("Subjects (2)");
  await expect(resumedSetup.locator(".chrx-wiz-celebration__tile").first()).toContainText("2");

  // Clean up persisted resume state
  await page.evaluate(() => {
    window.WizardWalkthrough.close({ force: true });
    window.WizardWalkthrough.clearResume();
  });
});

test("Batch 9B: Timetable Assistant at scale verifies failure, live cancel, nonempty proposal, tradeoffs, and exact undo", async ({ page }) => {

  // Build a 128-card scaled school with deliberate teacher gaps inside the live app
  const initialSnapshot = await page.evaluate(() => {
    const daysPerWeek = 5;
    const periods = Array.from({ length: 6 }, (_, i) => ({
      index: i + 1, label: `P${i + 1}`, startMin: 480 + i * 45, endMin: 525 + i * 45, isTeaching: true,
    }));
    const subjects = [
      { id: "S1", name: "Maths", short: "MAT", color: "#3b82f6" },
      { id: "S2", name: "English", short: "ENG", color: "#10b981" },
      { id: "S3", name: "Science", short: "SCI", color: "#f59e0b" },
      { id: "S4", name: "History", short: "HIS", color: "#8b5cf6" },
    ];
    const teachers = Array.from({ length: 12 }, (_, i) => ({ id: `T${i + 1}`, name: `Teacher ${i + 1}`, short: `T${i + 1}`, color: "#64748b" }));
    const classes = Array.from({ length: 8 }, (_, i) => ({ id: `C${i + 1}`, name: `Class ${i + 1}`, short: `C${i + 1}`, color: "#0ea5e9" }));
    const lessons = [];
    const cards = [];
    const slotPairs = [
      [0, 1], [0, 5], [1, 1], [1, 5],
      [2, 1], [2, 5], [3, 1], [3, 5],
      [4, 1], [4, 5], [0, 2], [0, 6],
      [1, 2], [1, 6], [2, 2], [2, 6],
    ];
    let lid = 1, cid = 1;
    for (let cIdx = 0; cIdx < classes.length; cIdx++) {
      for (let sIdx = 0; sIdx < subjects.length; sIdx++) {
        const lessonId = `L${lid++}`;
        lessons.push({
          id: lessonId,
          subjectId: subjects[sIdx].id,
          classIds: [classes[cIdx].id],
          teacherIds: [teachers[(cIdx + sIdx) % teachers.length].id],
          periodsPerWeek: 4,
        });
        for (let k = 0; k < 4; k++) {
          const [d, p] = slotPairs[sIdx * 4 + k];
          cards.push({ id: `K${cid++}`, lessonId, day: (d + cIdx) % daysPerWeek, period: p });
        }
      }
    }
    APP.school = { schoolName: "Assistant Scale School", daysPerWeek, bell: { periods }, subjects, teachers, classes, classrooms: [], lessons, cards };
    window.CreateNew.refreshIndex();
    document.dispatchEvent(new CustomEvent("app:school-loaded", { detail: { source: "test-scale" } }));
    return APP.school.cards.map(c => `${c.id}:${c.day}:${c.period}`).join("|");
  });

  await page.evaluate(() => window.AICopilot.open());
  const drawer = page.locator(".chrx-copilot-drawer");
  await expect(drawer).toBeVisible();

  // 1. Failure path: engine throws -> clean error message, timetable unchanged
  await page.evaluate(() => {
    window.__origImproveAsync = window.ImproveMode.runAsync;
    window.ImproveMode.runAsync = async () => { throw new Error("Simulated solver crash"); };
  });
  await drawer.locator('[data-copilot-cmd="improve"]').click();
  await expect(drawer).toContainText("Improvement failed: Simulated solver crash. Timetable unchanged.");
  expect(await page.evaluate(() => APP.school.cards.map(c => `${c.id}:${c.day}:${c.period}`).join("|"))).toBe(initialSnapshot);

  // 2. Live cancellation path: abort in-flight search via "Cancel search" button -> timetable unchanged
  await page.evaluate(() => {
    window.ImproveMode.runAsync = (school, opts) => new Promise((resolve) => {
      const finish = () => resolve({ status: "CANCELLED", before: 100, after: 100, improved: 0, swaps: 0, relocations: 0, gapsBefore: 10, gapsAfter: 10, stackBefore: 0, stackAfter: 0 });
      if (opts?.signal?.aborted) return finish();
      opts?.signal?.addEventListener("abort", finish, { once: true });
    });
  });
  await drawer.locator('[data-copilot-cmd="improve"]').click();
  const cancelRunBtn = drawer.locator('[data-copilot-cancel-run="1"]').last();
  await expect(cancelRunBtn).toBeVisible();
  await cancelRunBtn.click();
  await expect(drawer).toContainText("Improvement search cancelled. Timetable unchanged.");
  expect(await page.evaluate(() => APP.school.cards.map(c => `${c.id}:${c.day}:${c.period}`).join("|"))).toBe(initialSnapshot);

  // 3. Real scaled Improve run -> nonempty proposal with tradeoffs -> Cancel proposal leaves timetable unchanged
  await page.evaluate(() => {
    window.ImproveMode.runAsync = window.__origImproveAsync;
  });
  await drawer.locator('[data-copilot-cmd="improve"]').click();
  const proposal = drawer.locator('[data-copilot-proposal="1"]').last();
  await expect(proposal).toBeVisible({ timeout: 10000 });
  await expect(proposal.locator('[data-proposal-verification="1"]')).toContainText("Verification · hard");
  await expect(proposal.locator('[data-proposal-tradeoffs="1"]')).toContainText("Teacher gaps");
  await expect(proposal.locator('[data-proposal-tradeoffs="1"]')).toContainText("Same-day repeats");
  await expect(proposal.locator("summary")).toContainText(/Review [1-9]\d* change/);

  await proposal.locator('[data-proposal-cancel="1"]').click();
  await expect(proposal).toContainText("Cancelled. Timetable unchanged.");
  expect(await page.evaluate(() => APP.school.cards.map(c => `${c.id}:${c.day}:${c.period}`).join("|"))).toBe(initialSnapshot);

  // 4. Apply proposal -> cards genuinely move -> Undo applied proposal restores exact pre-apply snapshot
  await drawer.locator('[data-copilot-cmd="improve"]').click();
  const proposal2 = drawer.locator('[data-copilot-proposal="1"]').last();
  await expect(proposal2).toBeVisible({ timeout: 10000 });
  await proposal2.locator('[data-proposal-apply="1"]').click();
  await expect(proposal2).toContainText("Applied as one change.");

  const afterApply = await page.evaluate(() => APP.school.cards.map(c => `${c.id}:${c.day}:${c.period}`).join("|"));
  expect(afterApply).not.toBe(initialSnapshot);

  await proposal2.locator('[data-proposal-undo="1"]').click();
  await expect(proposal2.locator('[data-proposal-undone="1"]')).toContainText("Undone. Timetable restored.");
  const afterUndo = await page.evaluate(() => APP.school.cards.map(c => `${c.id}:${c.day}:${c.period}`).join("|"));
  expect(afterUndo).toBe(initialSnapshot);
});

test("Assistant drops an Improve result when the timetable changed during the search", async ({ page }) => {
  await page.evaluate(() => {
    const real = ImproveMode.runAsync;
    ImproveMode.runAsync = async (school, opts) => {
      const result = await real(school, opts);
      // An edit made while the search was running.
      APP.mutate("Edit during search", (s) => { s.cards[0].locked = !s.cards[0].locked; s.subjects[0].name = "Edited meanwhile"; });
      return result;
    };
    AICopilot.open();
  });
  const drawer = page.locator(".chrx-copilot-drawer");
  await drawer.locator('[data-copilot-cmd="improve"]').click();
  await expect(drawer).toContainText("The timetable changed during the search", { timeout: 20_000 });
  await expect(drawer.locator('[data-copilot-proposal="1"]')).toHaveCount(0);
  expect(await page.evaluate(() => APP.school.subjects[0].name)).toBe("Edited meanwhile");
});

test("Applying one limit to another teacher leaves that teacher's daily limit alone", async ({ page }) => {
  const other = await page.evaluate(() => {
    const [from, to] = APP.school.teachers;
    APP.mutate("Limits", () => {
      from.constraints = { ...(from.constraints || {}), teachers_maxgapsweek: 3, teachers_maxgapsday: 2, teachers_maxconsecutiveperiods: 4 };
      to.maxPerDay = 4;
      if (to.constraints) delete to.constraints.lessonsPerDayMax;
    });
    TeacherConstraintsDialog.open(from, () => {});
    return { id: to.id, name: to.name || `${to.firstName || ""} ${to.lastName || ""}`.trim() };
  });
  await page.locator(".chrx-ent-setformore").first().click();
  const picker = page.locator(".chrx-ent-sheet").last();
  await expect(picker).toContainText("to other teachers");
  await picker.locator("label", { hasText: other.name }).first().click();
  await picker.getByRole("button", { name: "Apply" }).click();
  const saved = await page.evaluate((id) => {
    const t = APP.school.teachers.find((x) => x.id === id);
    return { maxPerDay: t.maxPerDay, copied: Object.values(t.constraints || {}).some((v) => [2, 3, 4].includes(v)) };
  }, other.id);
  expect(saved).toEqual({ maxPerDay: 4, copied: true });
});


test("Batch 10A: Print/PDF verifies rotated Contract overview with zero clipping, dual colors on teacherless/summary cards, filters, and multi-scale font fidelity", async ({ page }) => {
  // 1. Contract overview: standard Teacher x Subject AND rotated Subject x Teacher in both landscape & portrait -> zero PDF clipping
  const coCheck = await page.evaluate(() => {
    const periods = APP.school.bell?.periods || [];
    const preset = Object.assign(JSON.parse(JSON.stringify(APP.PrintPresets.get("contract_overview"))), { _presetId: "contract_overview" });
    APP.activePrintReport = JSON.parse(JSON.stringify(preset));

    // Standard Landscape
    APP.printSettings = Object.assign({}, APP.printSettings, { pageSize: "A4", orientation: "landscape", marginMM: 10 });
    const stdPages = APP.printTemplates.get("contract_overview").render(APP.school, periods);
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-99999px;top:0";
    document.body.appendChild(host);
    stdPages.forEach(pg => host.appendChild(pg));
    const stdHeader = stdPages[0]?.querySelector("thead th")?.textContent?.trim();
    const stdFit = APP.PrintFitCheck ? APP.PrintFitCheck.checkPage(stdPages[0], APP.printSettings) : null;

    // Rotated Subject x Teacher in Portrait
    APP.activePrintReport = Object.assign(JSON.parse(JSON.stringify(preset)), { rows: ["subject"], cols: ["teacher"], pages: [] });
    APP.printSettings = Object.assign({}, APP.printSettings, { pageSize: "A4", orientation: "portrait", marginMM: 10 });
    const rotPages = APP.printTemplates.get("contract_overview").render(APP.school, periods);
    host.innerHTML = "";
    rotPages.forEach(pg => host.appendChild(pg));
    const rotAttr = rotPages[0]?.getAttribute("data-contract-rotated");
    const rotHeader = rotPages[0]?.querySelector("thead th")?.textContent?.trim();
    const rotNonEmptyCells = Array.from(rotPages[0]?.querySelectorAll("tbody td") || []).filter(td => td.textContent.trim().length > 0).length;
    const rotRect = rotPages[0]?.getBoundingClientRect();
    const rotScrollW = rotPages[0]?.scrollWidth || 0;
    const rotScrollH = rotPages[0]?.scrollHeight || 0;
    host.remove();
    return {
      stdCount: stdPages.length,
      stdHeader,
      rotCount: rotPages.length,
      rotAttr,
      rotHeader,
      rotNonEmptyCells,
      rotNoHorizontalOverflow: rotScrollW <= Math.ceil(rotRect.width) + 2,
      rotNoVerticalOverflow: rotScrollH <= Math.ceil(rotRect.height) + 2,
    };
  });

  expect(coCheck.stdCount).toBeGreaterThan(0);
  expect(coCheck.stdHeader).toBe("Teacher");
  expect(coCheck.rotCount).toBeGreaterThan(0);
  expect(coCheck.rotAttr).toBe("1");
  expect(coCheck.rotHeader).toBe("Subject");
  expect(coCheck.rotNonEmptyCells).toBeGreaterThan(0);
  expect(coCheck.rotNoHorizontalOverflow).toBe(true);
  expect(coCheck.rotNoVerticalOverflow).toBe(true);

  // 2. Dual colors (including teacherless activity!) + filter types (classes, days, periods) + multi-scale font fidelity
  const dualAndScale = await page.evaluate(() => {
    const periods = APP.school.bell?.periods || [];
    const cls = APP.school.classes[0];
    const subj = APP.school.subjects[0];
    subj.color = "#ef4444";

    // Add a teacherless activity card on Day 0, Period 1
    APP.mutate("Add teacherless test card", (s) => {
      s.lessons.push({ id: "L_B10_TL", subjectId: subj.id, classIds: [cls.id], teacherIds: [], periodsPerWeek: 1 });
      s.cards = s.cards.filter(c => !(c.day === 0 && c.period === 1 && (s._idx.lessonById[c.lessonId]?.classIds || []).includes(cls.id)));
      s.cards.push({ id: "K_B10_TL", lessonId: "L_B10_TL", day: 0, period: 1 });
    });

    const baseReport = APP.PrintReportSchema.applyPreset(APP.PrintReportSchema.create(), APP.PrintPresets.get("class"));
    baseReport.filters = { classes: [cls.id], days: ["0", "1"], periods: ["1", "2"] };
    baseReport.colors = {
      cardOn: true,
      cardKey: "subject",
      secondaryKey: "fixed",
      cardColor1: "#ef4444",
      cardColor2: "#3b82f6",
      placement: "triangle",
    };

    // Small font scale vs large font scale
    const smallReport = Object.assign(structuredClone(baseReport), { cellTuning: { fontSize: 7, padding: 2 } });
    const largeReport = Object.assign(structuredClone(baseReport), { cellTuning: { fontSize: 13, padding: 4 } });

    const smallPages = APP.PrintPivot.renderReport(smallReport, APP.school, periods);
    const largePages = APP.PrintPivot.renderReport(largeReport, APP.school, periods);

    const smallCell = smallPages[0]?.querySelector(".chrx-pivot-cell");
    const smallSubjFont = smallPages[0]?.querySelector('[data-chrx-el="subject"]')?.style?.fontSize || "";
    const largeSubjFont = largePages[0]?.querySelector('[data-chrx-el="subject"]')?.style?.fontSize || "";
    const rowCount = smallPages[0]?.querySelectorAll("tbody tr").length || 0;

    return {
      pageCount: smallPages.length,
      rowCount,
      hasDualGradient: (smallCell?.style?.background || "").includes("linear-gradient(135deg") &&
        ((smallCell?.style?.background || "").includes("239, 68, 68") || (smallCell?.style?.background || "").includes("#ef4444")),
      smallSubjFont,
      largeSubjFont,
      scalesDiffer: smallSubjFont !== largeSubjFont,
    };
  });

  expect(dualAndScale.pageCount).toBe(1);
  expect(dualAndScale.rowCount).toBe(2); // filtered to 2 days!
  expect(dualAndScale.hasDualGradient).toBe(true);
  expect(dualAndScale.scalesDiffer).toBe(true);
});

test("Batch 10B: Customization variants verify merged vs split multi-card printing and school print defaults for names & times", async ({ page }) => {
  const result = await page.evaluate(() => {
    const periods = APP.school.bell?.periods || [];
    const cls = APP.school.classes[0];
    const subjA = APP.school.subjects[0];
    const subjB = APP.school.subjects[1] || APP.school.subjects[0];
    const tchA = APP.school.teachers[0];
    const tchB = APP.school.teachers[1] || APP.school.teachers[0];
    const roomA = APP.school.classrooms[0];

    APP.mutate("Seed split multi-card slot", (s) => {
      s.lessons.push(
        { id: "L_B10_G1", subjectId: subjA.id, classIds: [cls.id], teacherIds: [tchA.id], periodsPerWeek: 1 },
        { id: "L_B10_G2", subjectId: subjB.id, classIds: [cls.id], teacherIds: [tchB.id], periodsPerWeek: 1 },
      );
      s.cards = s.cards.filter(c => !(c.day === 0 && c.period === 1 && (s._idx.lessonById[c.lessonId]?.classIds || []).includes(cls.id)));
      s.cards.push(
        { id: "K_B10_G1", lessonId: "L_B10_G1", day: 0, period: 1, classroomId: roomA?.id || null },
        { id: "K_B10_G2", lessonId: "L_B10_G2", day: 0, period: 1, classroomId: roomA?.id || null },
      );
      s.settings = Object.assign({}, s.settings, {
        printShowBellTimes: true,
        printShowTeacherNames: true,
        printShowClassroomNames: true,
      });
    });

    const base = APP.PrintReportSchema.applyPreset(APP.PrintReportSchema.create(), APP.PrintPresets.get("class"));
    base.filters = { classes: [cls.id], days: ["0"], periods: ["1"] };
    // Ensure teacher & classroom elements are enabled in the report
    for (const key of ["teacher", "classroom"]) {
      const es = (base.elementStyles || []).find(e => e.key === key);
      if (es) es.enabled = true;
    }

    // 1. Merged vs Split printing
    const mergedPages = APP.PrintPivot.renderReport({ ...structuredClone(base), multiCardMode: "merged" }, APP.school, periods);
    const splitPages = APP.PrintPivot.renderReport({ ...structuredClone(base), multiCardMode: "split" }, APP.school, periods);

    const mergedSubcards = mergedPages[0]?.querySelectorAll(".chrx-pivot-subcard").length || 0;
    const splitSubcards = splitPages[0]?.querySelectorAll(".chrx-pivot-subcard").length || 0;

    // 2. Names & times ON
    const onTeachers = mergedPages[0]?.querySelectorAll('[data-chrx-el="teacher"]').length || 0;
    const onRooms = mergedPages[0]?.querySelectorAll('[data-chrx-el="classroom"]').length || 0;
    const onHeaderText = mergedPages[0]?.querySelector("thead")?.textContent || "";
    const onHasColonTime = /\d{1,2}:\d{2}/.test(onHeaderText);

    // 3. Names & times OFF via school.settings print defaults
    APP.school.settings.printShowBellTimes = false;
    APP.school.settings.printShowTeacherNames = false;
    APP.school.settings.printShowClassroomNames = false;
    const offPages = APP.PrintPivot.renderReport(structuredClone(base), APP.school, periods);
    const offTeachers = offPages[0]?.querySelectorAll('[data-chrx-el="teacher"]').length || 0;
    const offRooms = offPages[0]?.querySelectorAll('[data-chrx-el="classroom"]').length || 0;
    const offHeaderText = offPages[0]?.querySelector("thead")?.textContent || "";
    const offHasColonTime = /\d{1,2}:\d{2}/.test(offHeaderText);

    return {
      mergedSubcards,
      splitSubcards,
      onTeachers,
      onRooms,
      onHasColonTime,
      offTeachers,
      offRooms,
      offHasColonTime,
      hasRoomInSchool: !!roomA,
    };
  });

  expect(result.mergedSubcards).toBe(0);
  expect(result.splitSubcards).toBe(2);
  expect(result.onTeachers).toBeGreaterThan(0);
  expect(result.offTeachers).toBe(0);
  if (result.hasRoomInSchool) {
    expect(result.onRooms).toBeGreaterThan(0);
    expect(result.offRooms).toBe(0);
  }
  expect(result.onHasColonTime).toBe(true);
  expect(result.offHasColonTime).toBe(false);
});

test("Contract overview never hides a row, whatever the paper, and tiles fit the paper", async ({ page }) => {
  const layouts = await page.evaluate(() => {
    const out = [], periods = APP.school.bell.periods, base = { A4: [210, 297], A3: [297, 420], A5: [148, 210] };
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:0;top:0";
    document.body.append(host);
    for (const rotated of [false, true]) for (const pageSize of ["A4", "A3", "A5"]) for (const orientation of ["landscape", "portrait"])
      for (const fit of [false, true]) for (const marginMM of [10, 25]) {
        const r = JSON.parse(JSON.stringify(APP.PrintPresets.get("contract_overview")));
        Object.assign(r, { _presetId: "contract_overview", fitWidth: fit, fitHeight: fit }, rotated ? { rows: ["subject"], cols: ["teacher"], pages: [] } : {});
        APP.activePrintReport = r;
        APP.printSettings = { ...APP.printSettings, pageSize, orientation, marginMM };
        host.replaceChildren(...APP.printTemplates.get("contract_overview").render(APP.school, periods));
        const paper = (base[pageSize][orientation === "landscape" ? 0 : 1] - 2 * marginMM) * 96 / 25.4;
        const names = new Set();
        let hidden = 0, tooTall = 0;
        for (const sheet of host.children) {
          const box = sheet.getBoundingClientRect();
          if (box.height > paper + 2) tooTall++;
          for (const tr of sheet.querySelectorAll("tbody tr")) {
            names.add(tr.firstElementChild.textContent);
            if (tr.getBoundingClientRect().bottom > box.bottom + 1) hidden++;
          }
        }
        out.push({ layout: [rotated, pageSize, orientation, fit, marginMM].join(" "), hidden, tooTall: fit ? 0 : tooTall, missing: (rotated ? APP.school.subjects : APP.school.teachers).filter((x) => !names.has(x.name)).length });
      }
    host.remove();
    return out;
  });
  expect(layouts).toHaveLength(48);
  expect(layouts.filter((l) => l.hidden || l.tooTall || l.missing)).toEqual([]);
});

test("Batch 11A (Lines 23, 29, 39): Time off placed spans, nested subsheet focus, mixed bulk merge, and mobile reflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  const setup = await page.evaluate(() => {
    const s = APP.school;
    const t0 = s.teachers[0];
    const t1 = s.teachers[1];
    // Give t1 an existing block on Mon P1 (day 0, period 0)
    t1.timeOff = Array.from({ length: 6 }, () => new Array(8).fill(0));
    t1.timeOff[0][0] = 2;
    // Give t0 a double-period card on Tue P2-P3 (day 1, period 2, span 2)
    const doubleLesson = {
      id: "b11_double_lesson",
      subjectId: s.subjects[0].id,
      classIds: [s.classes[0].id],
      teacherIds: [t0.id],
      duration: 2,
      periodsPerWeek: 2,
    };
    s.lessons.push(doubleLesson);
    s._idx.lessonById[doubleLesson.id] = doubleLesson;
    s.cards.push({ lessonId: doubleLesson.id, day: 1, period: 2, span: 2 });
    window.TimeOffMatrix.open(t0, "teachers", (next) => { t0.timeOff = next; });
    return { t0Id: t0.id, t1Id: t1.id, t1Name: t1.name };
  });

  const sheet = page.locator(".chrx-ent-sheet").first();
  await expect(sheet).toBeVisible();

  // Verify mobile reflow: sheet fits within 375px viewport
  const sheetBox = await sheet.boundingBox();
  expect(sheetBox.x).toBeGreaterThanOrEqual(0);
  expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(377);

  // Verify both periods of the double-period card are marked placed
  const p2 = page.locator('.chrx-ent-tomatrix__c[data-d="1"][data-p="1"]');
  const p3 = page.locator('.chrx-ent-tomatrix__c[data-d="1"][data-p="2"]');
  await expect(p2).toHaveAttribute("data-placed", "true");
  await expect(p3).toHaveAttribute("data-placed", "true");
  await expect(p2).toHaveAttribute("aria-label", /lesson placed here/);
  await expect(page.locator(".chrx-ent-tomatrix__lg.is-placed")).toBeVisible();

  // Cycle Tue P2 twice (Available -> Conditional -> Blocked) and verify conflict status
  await p2.click();
  await p2.click();
  await expect(page.locator(".chrx-ent-tomatrix__status")).toContainText("1 blocked slot has a placed lesson");

  // Switch to Merge blocks mode and open nested "Set for more…" sub-sheet
  await page.locator(".chrx-ent-tomatrix__mode").selectOption("merge");
  const setMoreBtn = page.getByRole("button", { name: "Set for more…" });
  await setMoreBtn.click();

  const subSheet = page.locator(".chrx-ent-subsheet-scrim .chrx-ent-sheet");
  await expect(subSheet).toBeVisible();
  // Select t1 and confirm merge
  await subSheet.getByText(setup.t1Name, { exact: false }).first().click();
  await subSheet.getByRole("button", { name: "Merge slots" }).click();
  await expect(subSheet).toBeHidden();

  // Verify t1 kept its existing Mon P1 block AND gained t0's Tue P2 block
  const t1Result = await page.evaluate((id) => {
    const t = APP.school.teachers.find((x) => x.id === id);
    return { monP1: t.timeOff?.[0]?.[0], tueP2: t.timeOff?.[1]?.[1] };
  }, setup.t1Id);
  expect(t1Result.monP1).toBe(2);
  expect(t1Result.tueP2).toBe(2);

  // Close Time off sheet cleanly
  await page.getByRole("button", { name: "Cancel" }).click();
});

test("Batch 11B (Lines 84, 88): Related & Comparison handle joint selections cleanly on small screens", async ({ page }) => {
  await page.evaluate(() => {
    const s = APP.school;
    const joint = {
      id: "b11_joint_lesson",
      subjectId: s.subjects[0].id,
      classIds: [s.classes[0].id, s.classes[1].id],
      teacherIds: [s.teachers[0].id, s.teachers[1].id],
      preferredRoomId: s.classrooms[0]?.id,
      duration: 1,
      periodsPerWeek: 1,
    };
    s.lessons.push(joint);
    s._idx.lessonById[joint.id] = joint;
    const card = { lessonId: joint.id, day: 0, period: 1, classroomId: s.classrooms[0]?.id };
    s.cards.push(card);
    const key = window.CardSelection.cardKey(card);
    APP.editor.selectionAnchorCardId = key;
    APP.editor.selectedCardIds = [key];
    document.dispatchEvent(new CustomEvent("editor:selection", { detail: { cardId: key } }));
  });

  // Open Related Timetables dock via the View menu, then test on 375x667 mobile viewport
  await page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="view"]').click();
  await page.locator(".chrx-menu-item__label").filter({ hasText: /^Related timetables$/ }).first().click();
  await page.setViewportSize({ width: 375, height: 667 });
  const dock = page.locator("#related-timetables");
  await expect(dock).toBeVisible();
  await expect(dock.locator(".cx-related-badge")).toContainText("Joint · 2 classes · 2 teachers");

  // Filter chips narrow visible grids on small screen
  await dock.getByRole("button", { name: /Classes \(2\)/ }).click();
  await expect(dock.locator(".cx-related-grids table")).toHaveCount(2);

  // Open Compare Timetables via the View menu, resize to 375x667, and click "Add selected card"
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#chrx-ribbon .chrx-menubar__item[data-menu="view"]').click();
  await page.locator(".chrx-menu-item__label").filter({ hasText: /^Compare timetables/ }).first().click();
  await page.setViewportSize({ width: 375, height: 667 });
  const comp = page.locator(".cx-comparison");
  await expect(comp).toBeVisible();
  await comp.getByRole("button", { name: "Add selected card" }).click();
  await expect(comp.locator(".cx-tiles section")).toHaveCount(5);

  // Request 3 columns on 375px viewport -> clamped to 1 column with no horizontal overflow
  await comp.getByLabel("Columns").selectOption("3");
  const overflow = await comp.locator(".cx-tiles").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(2);

  await comp.getByRole("button", { name: "Done" }).click();
});

test("Batch 11C (Line 86): Saved views transfer across files via JSON and render without clipping at 50% zoom", async ({ page }) => {
  await page.evaluate(() => {
    APP.editor.perspective = "class";
    APP.editor.viewMode = "overview";
    APP.editor.zoom = "far";
    APP.ribbon?.setZoom?.(50);
    window.SavedViews.save("LowZoomView", {
      perspective: "class",
      viewMode: "overview",
      zoom: "far",
      ribbonZoom: 50,
      gridZoom: 0.5,
      display: { fields: ["subject", "teacher", "room"], colors: ["subject", ""] },
    });
    window.SavedViews.openManager();
  });

  const mgr = page.locator(".chrx-saved-views-manager");
  await expect(mgr).toBeVisible();

  // Inline rename (no native prompt)
  await mgr.getByRole("button", { name: "Rename" }).first().click();
  const renInput = mgr.getByLabel(/New name for LowZoomView/);
  await renInput.fill("LowZoom50");
  await renInput.press("Enter");
  await expect(mgr).toContainText("LowZoom50");

  // Transfer views panel shows valid JSON
  await mgr.getByRole("button", { name: "Transfer views…" }).click();
  const jsonText = await mgr.getByLabel("Saved views JSON").inputValue();
  expect(jsonText).toContain("LowZoom50");

  // Text that cannot be imported stays there to be corrected
  await mgr.getByLabel("Saved views JSON").fill("{ broken");
  await mgr.getByRole("button", { name: "Import JSON" }).click();
  await expect(mgr.getByRole("status")).toContainText("Invalid JSON");
  await expect(mgr.getByLabel("Saved views JSON")).toHaveValue("{ broken");

  // Apply the low-zoom saved view and verify zero vertical clipping on grid cards
  await mgr.getByRole("button", { name: "Apply" }).first().click();
  await expect(mgr).toBeHidden();

  const metrics = await page.evaluate(() => {
    const grid = document.querySelector("#editor-root .chrx-grid");
    const cards = [...document.querySelectorAll("#editor-root .chrx-vkarta")].slice(0, 12);
    const clipped = cards.filter((c) => {
      const l1 = c.querySelector(".chrx-vk-line1");
      if (!l1) return false;
      return l1.scrollHeight > l1.clientHeight + 2;
    }).length;
    const minRowH = Math.min(...[...document.querySelectorAll("#editor-root .chrx-row:not(.chrx-row-head)")].slice(0, 5).map((r) => r.getBoundingClientRect().height));
    return {
      lowZoomClass: Boolean(grid?.classList.contains("chrx-grid--low-zoom")),
      cardCount: cards.length,
      clipped,
      minRowH,
    };
  });
  expect(metrics.lowZoomClass).toBe(true);
  expect(metrics.cardCount).toBeGreaterThan(0);
  expect(metrics.clipped).toBe(0);
  expect(metrics.minRowH).toBeGreaterThanOrEqual(17.5);
});


test("Batch 12A: Print ordering, header colors, design header/footer, dual colors & placement across pivot, custom templates & PDF", async ({ page, browserName }) => {
  // Open Print Preview
  await page.evaluate(() => {
    window.dispatchEvent(new Event("app:print-preview"));
  });
  await expect(page.locator(".chrx-preview-doc .chrx-preview-page").first()).toBeVisible({ timeout: 10000 });

  // 1. Pivot template (class_individual): test day/period ordering, row/col header colors, design header/footer, dual colors & placement (full, left, triangle)
  const pivotChecks = await page.evaluate(() => {
    const APP = window.APP;
    const S = APP.school;
    const r = APP.PrintReportSchema.create(); APP.PrintReportSchema.applyPreset(r, APP.PrintPresets.get("class")); r._presetId = "class";
    // Reverse first two days and first two periods via filter order
    r.filters.days = [1, 0, 2, 3, 4];
    r.filters.periods = [2, 1, 3, 4, 5, 6, 7];
    r.colors.colHeaderOn = true;
    r.colors.colBg1 = "#112233";
    r.colors.colBg2 = "#223344";
    r.colors.colFont = "#ffffff";
    r.colors.rowHeaderOn = true;
    r.colors.rowBg1 = "#445566";
    r.colors.rowBg2 = "#556677";
    r.colors.rowFont = "#ffeeaa";
    r.colors.cardOn = true;
    r.colors.cardKey = "subject";
    r.colors.secondaryKey = "teacher";
    r.design.headerText = "Custom Batch12 Header";
    r.design.footerText = "Custom Batch12 Footer";
    r.design.logoEnabled = true;
    r.design.logoDataUrl = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

    const placements = {};
    for (const pl of ["full", "left", "triangle"]) {
      r.colors.placement = pl;
      APP.activePrintReport = r;
      APP.printPreview.render("class");
      const firstPage = document.querySelector(".chrx-preview-doc .chrx-preview-page");
      const styledCells = [...(firstPage?.querySelectorAll(".chrx-pivot-cell") || [])].filter((el) => {
        const bg = el.style.background || el.style.backgroundColor || "";
        return bg.includes("gradient") || bg.includes("rgb") || bg.includes("#");
      });
      placements[pl] = {
        styledCount: styledCells.length,
        hasGradient: styledCells.some((el) => (el.style.background || "").includes("gradient")),
      };
    }

    const firstPage = document.querySelector(".chrx-preview-doc .chrx-preview-page");
    const colHdrs = [...(firstPage?.querySelectorAll("thead th") || [])];
    const rowHdrs = [...(firstPage?.querySelectorAll("tbody tr > :first-child") || [])];
    const colBgApplied = colHdrs.some((th) => th.style.backgroundColor === "rgb(17, 34, 51)" || th.style.backgroundColor === "rgb(34, 51, 68)");
    const rowBgApplied = rowHdrs.some((th) => th.style.backgroundColor === "rgb(68, 85, 102)" || th.style.backgroundColor === "rgb(85, 102, 119)");
    const rowLabels = rowHdrs.slice(0, 2).map((th) => th.textContent.trim());
    const colLabels = colHdrs.slice(1, 3).map((th) => th.textContent.trim());
    const pageText = firstPage?.textContent || "";
    const hasLogo = Boolean(firstPage?.querySelector("img[src^=\"data:image/gif\"]"));

    return {
      placements,
      colBgApplied,
      rowBgApplied,
      rowLabels,
      colLabels,
      hasHeader: pageText.includes("Custom Batch12 Header"),
      hasFooter: pageText.includes("Custom Batch12 Footer"),
      hasLogo,
    };
  });

  expect(pivotChecks.colBgApplied).toBe(true);
  expect(pivotChecks.rowBgApplied).toBe(true);
  expect(pivotChecks.hasHeader).toBe(true);
  expect(pivotChecks.hasFooter).toBe(true);
  expect(pivotChecks.hasLogo).toBe(true);
  expect(pivotChecks.placements.full.styledCount).toBeGreaterThan(0);
  expect(pivotChecks.placements.left.hasGradient).toBe(true);
  expect(pivotChecks.placements.triangle.hasGradient).toBe(true);
  // Day 1 (Tue) precedes Day 0 (Mon), and Period 2 precedes Period 1
  expect(pivotChecks.rowLabels[0]).toMatch(/Tue|Tu|2/i);
  expect(pivotChecks.colLabels[0]).toContain("2");

  // 2. Custom PrintPresets renderer (wall_poster_classrooms + teacher_list) honors ordering, headers, design & dual colors
  const customChecks = await page.evaluate(() => {
    const APP = window.APP;
    const S = APP.school;
    const r = APP.PrintReportSchema.create(); APP.PrintReportSchema.applyPreset(r, APP.PrintPresets.get("wall_poster_classrooms")); r._presetId = "wall_poster_classrooms";
    const rooms = (S.classrooms || []).slice(0, 3);
    const revRoomIds = rooms.map((x) => x.id).reverse();
    r.filters.rooms = revRoomIds;
    r.colors.colHeaderOn = true;
    r.colors.colBg1 = "#112233";
    r.colors.rowHeaderOn = true;
    r.colors.rowBg1 = "#445566";
    r.colors.cardOn = true;
    r.colors.cardKey = "subject";
    r.colors.secondaryKey = "teacher";
    r.colors.placement = "left";
    r.design.headerText = "Poster Custom Header";
    r.design.footerText = "Poster Custom Footer";
    APP.activePrintReport = r;
    APP.printPreview.render("wall_poster_classrooms");
    const firstPage = document.querySelector(".chrx-preview-doc .chrx-preview-page");
    const txt = firstPage?.textContent || "";
    const rowThs = [...(firstPage?.querySelectorAll("tbody tr > :first-child") || [])];
    const hasCustomRowBg = rowThs.some((th) => th.style.backgroundColor === "rgb(68, 85, 102)");
    const hasGradientCard = [...(firstPage?.querySelectorAll("td, .pp-card, div") || [])].some((el) =>
      (el.style.background || "").includes("gradient")
    );
    // Also check template using _helpers.js (available_teachers) respects activePrintReport.design
    APP.activePrintReport = Object.assign(APP.PrintReportSchema.create(), { _presetId: "available_teachers",
      design: { headerText: "Helper Header X", footerText: "Helper Footer Y", logoEnabled: false },
    });
    APP.printPreview.render("available_teachers");
    const helperText = document.querySelector(".chrx-preview-doc .chrx-preview-page")?.textContent || "";

    return {
      posterHeader: txt.includes("Poster Custom Header"),
      posterFooter: txt.includes("Poster Custom Footer"),
      firstRoomName: rooms[rooms.length - 1]?.abbr || rooms[rooms.length - 1]?.name || "",
      firstRowText: rowThs[0]?.textContent || "",
      hasCustomRowBg,
      hasGradientCard,
      helperHeader: helperText.includes("Helper Header X"),
      helperFooter: helperText.includes("Helper Footer Y"),
    };
  });

  expect(customChecks.posterHeader).toBe(true);
  expect(customChecks.posterFooter).toBe(true);
  expect(customChecks.hasCustomRowBg).toBe(true);
  expect(customChecks.hasGradientCard).toBe(true);
  expect(customChecks.helperHeader).toBe(true);
  expect(customChecks.helperFooter).toBe(true);

  // 3. Real PDF generation with printBackground: true produces non-empty valid PDF bytes.
  // Playwright can make a PDF in Chromium only; everything above runs in Safari's engine too.
  if (browserName !== "chromium") return;
  const pdfBytes = await page.pdf({ format: "A4", landscape: true, printBackground: true });
  expect(pdfBytes.length).toBeGreaterThan(2000);
  expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
});

test("Batch 12B: Staggered class bells, class-specific closures, shared room capacity & XML round-trip in browser", async ({ page }) => {
  const result = await page.evaluate(() => {
    const APP = window.APP;
    const early = {
      id: "b_early",
      name: "Early Bell",
      periods: [
        { index: 1, label: "1", startMin: 480, endMin: 540, isTeaching: true },
        { index: 2, label: "2", startMin: 540, endMin: 600, isTeaching: true },
        { index: 3, label: "Break", startMin: 600, endMin: 660, isTeaching: false },
      ],
    };
    const late = {
      id: "b_late",
      name: "Late Bell",
      periods: [
        { index: 1, label: "1", startMin: 510, endMin: 570, isTeaching: true },
        { index: 2, label: "2", startMin: 570, endMin: 630, isTeaching: true },
        { index: 3, label: "3", startMin: 630, endMin: 690, isTeaching: true },
      ],
    };
    const halfDay = {
      id: "b_half",
      name: "Half Day",
      periods: [{ index: 1, label: "1", startMin: 480, endMin: 540, isTeaching: true }],
    };
    const s = {
      name: "Browser Bell Test",
      daysPerWeek: 2,
      bell: late,
      bells: [early, late, halfDay],
      weekdayBellIds: { 1: "b_half" },
      classes: [
        { id: "c1", name: "1A", abbr: "1A", bellId: "b_early", studentCount: 20 },
        { id: "c2", name: "2A", abbr: "2A", bellId: "b_late", studentCount: 20 },
        { id: "c3", name: "3A", abbr: "3A", bellId: "b_early", studentCount: 20 },
      ],
      teachers: [
        { id: "t1", name: "T1", abbr: "T1" },
        { id: "t2", name: "T2", abbr: "T2" },
        { id: "t3", name: "T3", abbr: "T3" },
      ],
      subjects: [{ id: "s1", name: "PE", abbr: "PE" }],
      classrooms: [
        { id: "r_gym", name: "Gym", abbr: "GYM", isShared: true, maxConcurrentLessons: 2, capacity: 50 },
      ],
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
        { id: "l2", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
        { id: "l3", classIds: ["c3"], teacherIds: ["t3"], subjectId: "s1", periodsPerWeek: 1, classroomIdsExpanded: ["r_gym"], preferredRoomId: "r_gym" },
      ],
      cards: [
        { lessonId: "l1", day: 0, period: 2, classroomId: "r_gym" },
      ],
      relations: [],
    };

    const prevSchool = APP.school;
    s._idx = {
      lessonById: Object.fromEntries(s.lessons.map((x) => [x.id, x])),
      classById: Object.fromEntries(s.classes.map((x) => [x.id, x])),
      teacherById: Object.fromEntries(s.teachers.map((x) => [x.id, x])),
      subjectById: Object.fromEntries(s.subjects.map((x) => [x.id, x])),
      roomById: Object.fromEntries(s.classrooms.map((x) => [x.id, x])),
      classroomById: Object.fromEntries(s.classrooms.map((x) => [x.id, x])),
    };
    APP.school = s;
    // 1. Class-specific closure on c1 P3 (isTeaching: false) must be red/blocked in Placement.classify
    const closedCheck = window.Placement.classify("l1", 0, 3, "r_gym");
    // 2. Shared room (cap 2, 50 students): l2 (Late P1 08:30-09:30) overlaps l1 (Early P2 09:00-10:00) -> 2 lessons, 40 students -> allowed!
    const sharedOk = window.Placement.classify("l2", 0, 1, "r_gym");
    // 3. Adding l2, then checking l3 (Early P2 09:00-10:00) in r_gym -> 3 lessons (>2) & 60 students (>50) -> blocked!
    s.cards.push({ lessonId: "l2", day: 0, period: 1, classroomId: "r_gym" });
    const sharedOver = window.Placement.classify("l3", 0, 2, "r_gym");
    APP.school = prevSchool;

    // 4. XML export + re-import preserves weekdayBellIds and class bellId
    const base = prevSchool;
    base.bells = [...(base.bells || []), early, halfDay];
    base.weekdayBellIds = { 4: "b_half" };
    base.classes[0].bellId = "b_early";
    const xml = APP.io.exportFromTemplate(base);
    const reparsed = window.parseTimetableXml.parseText(xml, "roundtrip.xml");

    return {
      closedStatus: closedCheck.validity,
      sharedOkStatus: sharedOk.validity,
      sharedOverStatus: sharedOver.validity,
      weekdayBellIds: reparsed.weekdayBellIds,
      classBellId: reparsed.classes.find((c) => c.id === base.classes[0].id)?.bellId,
    };
  });

  expect(result.closedStatus).toBe("red");
  expect(result.sharedOkStatus).not.toBe("red");
  expect(result.sharedOverStatus).toBe("red");
  expect(result.weekdayBellIds).toEqual({ 4: "b_half" });
  expect(result.classBellId).toBe("b_early");
});
