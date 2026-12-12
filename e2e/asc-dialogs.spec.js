import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { loadDemoSchool } from "./helpers.js";

test.describe("UI_SPEC P1-5 & P1-6 — aSc entity dialogs", () => {
  test("P1-5: left entity-switcher rail switches all 6 dialogs in place and passes axe", async ({ page }) => {
    await loadDemoSchool(page);

    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "subjects" } })));
    const dialog = page.locator(".chrx-ent-dialog");
    await expect(dialog).toBeVisible();

    const initialHandle = await dialog.elementHandle();
    const expected = [
      { kind: "subjects",   heading: "Subjects" },
      { kind: "classes",    heading: "Classes" },
      { kind: "classrooms", heading: "Classrooms" },
      { kind: "teachers",   heading: "Teachers" },
      { kind: "lessons",    heading: "Lessons" },
      { kind: "relations",  heading: "Card relationships" },
    ];

    const rail = dialog.locator(".chrx-ent-rail");
    await expect(rail).toBeVisible();
    await expect(rail.locator(".chrx-ent-rail__btn")).toHaveCount(6);

    const railClipped = await rail.locator(".chrx-ent-rail__label").evaluateAll((els) =>
      els.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent)
    );
    expect(railClipped).toEqual([]);

    for (const step of expected.slice(1)) {
      const btn = rail.locator(`[data-rail-entity="${step.kind}"]`);
      await btn.click();
      await expect(dialog.locator(".chrx-ent-head h2")).toHaveText(step.heading);
      await expect(btn).toHaveAttribute("aria-current", "page");
      // In-place switch keeps the same outer dialog host mounted.
      const stillSameHost = await page.evaluate(el => document.querySelector(".chrx-ent-dialog") === el, initialHandle);
      expect(stillSameHost).toBe(true);
    }

    // Keyboard navigation in rail: ArrowUp from Relations -> Lessons + Enter switches in place
    await rail.locator('[data-rail-entity="relations"]').focus();
    await page.keyboard.press("ArrowUp");
    await expect(rail.locator('[data-rail-entity="lessons"]')).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog.locator(".chrx-ent-head h2")).toHaveText("Lessons");

    // Accessibility check (0 critical/serious) on rail, filters, table, and action bar
    const axe = await new AxeBuilder({ page })
      .include(".chrx-ent-rail")
      .include(".chrx-ent-filters")
      .include(".chrx-ent-table-wrap")
      .include(".chrx-ent-aside")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const severe = axe.violations.filter(v => v.impact === "critical" || v.impact === "serious");
    expect(severe).toEqual([]);
  });

  test("P1-6: Teachers/Subjects Count, Lessons swatch + Length + 4 filters + unclipped Count + non-colliding actions", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);

    const normHeaders = (arr) => arr.map(h => h.replace(/\s*[▲▼]/g, "").trim().toUpperCase());

    // Teachers Count column
    await page.evaluate(() => window.EntityTeachers.open());
    const dialog = page.locator(".chrx-ent-dialog");
    await expect(dialog).toBeVisible();
    const teacherHeaders = normHeaders(await dialog.locator("th").allInnerTexts());
    expect(teacherHeaders).toContain("COUNT");
    const tCountIdx = teacherHeaders.indexOf("COUNT");
    const tCounts = (await dialog.locator(`tbody tr td:nth-child(${tCountIdx + 1})`).allInnerTexts()).map(Number);
    expect(tCounts.some(n => n > 0)).toBe(true);

    // Switch via rail to Subjects Count column
    await dialog.locator('.chrx-ent-rail__btn[data-rail-entity="subjects"]').click();
    await expect(dialog.locator(".chrx-ent-head h2")).toHaveText("Subjects");
    const subjHeaders = normHeaders(await dialog.locator("th").allInnerTexts());
    expect(subjHeaders).toContain("COUNT");
    const sCountIdx = subjHeaders.indexOf("COUNT");
    const sCounts = (await dialog.locator(`tbody tr td:nth-child(${sCountIdx + 1})`).allInnerTexts()).map(Number);
    expect(sCounts.some(n => n > 0)).toBe(true);

    // Switch via rail to Lessons
    await dialog.locator('.chrx-ent-rail__btn[data-rail-entity="lessons"]').click();
    await expect(dialog.locator(".chrx-ent-head h2")).toHaveText("Lessons");

    // 1) Headers include Subject, Classes, Teachers, Count, Length (with Count unclipped)
    const lessonHeaders = normHeaders(await dialog.locator("th").allInnerTexts());
    expect(lessonHeaders).toContain("SUBJECT");
    expect(lessonHeaders).toContain("COUNT");
    expect(lessonHeaders).toContain("LENGTH");

    const countTh = dialog.locator("th").filter({ hasText: /^Count/i }).first();
    const countBox = await countTh.boundingBox();
    expect(countBox.width).toBeGreaterThanOrEqual(45);
    const thOverflow = await countTh.evaluate(el => el.scrollWidth > el.clientWidth + 1);
    expect(thOverflow).toBe(false);

    // 2) Subject colour swatch box present on rows + numeric Length
    await expect(dialog.locator("tbody .chrx-ent-swatch-box").first()).toBeVisible();
    const lenIdx = lessonHeaders.indexOf("LENGTH");
    const lenSample = await dialog.locator(`tbody tr td:nth-child(${lenIdx + 1})`).first().innerText();
    expect(/^\d+$/.test(lenSample.trim())).toBe(true);

    // 3) Four filter dropdowns work and compose cleanly
    const filterIds = ["subject", "class", "room", "teacher"];
    for (const id of filterIds) {
      await expect(dialog.locator(`.chrx-ent-filter-select[data-filter-id="${id}"]`)).toBeVisible();
    }
    const totalBefore = await dialog.locator("tbody tr").count();
    expect(totalBefore).toBeGreaterThan(100);

    const subjSel = dialog.locator('.chrx-ent-filter-select[data-filter-id="subject"]');
    const bioVal = await subjSel.evaluate((sel) => {
      const opt = Array.from(sel.options).find(o => /biology|english|maths/i.test(o.textContent) && o.value);
      return opt ? opt.value : (sel.options[1]?.value || "");
    });
    await subjSel.selectOption(bioVal);
    const filteredSubj = await dialog.locator("tbody tr").count();
    expect(filteredSubj).toBeGreaterThan(0);
    expect(filteredSubj).toBeLessThan(totalBefore);

    const clsSel = dialog.locator('.chrx-ent-filter-select[data-filter-id="class"]');
    const validClassVal = await clsSel.evaluate((sel) => {
      const firstRowCls = document.querySelector(".chrx-ent-dialog tbody tr td:nth-child(3)")?.textContent?.trim();
      const opt = Array.from(sel.options).find(o => o.value && firstRowCls && firstRowCls.includes(o.textContent.split(" (")[0]));
      return opt ? opt.value : (sel.options[1]?.value || "");
    });
    await clsSel.selectOption(validClassVal);
    const filteredBoth = await dialog.locator("tbody tr").count();
    expect(filteredBoth).toBeGreaterThan(0);
    expect(filteredBoth).toBeLessThanOrEqual(filteredSubj);

    await dialog.locator(".chrx-ent-filter-clear").click();
    expect(await dialog.locator("tbody tr").count()).toBe(totalBefore);

    // Teacher & Room filters also filter cleanly
    const tchSel = dialog.locator('.chrx-ent-filter-select[data-filter-id="teacher"]');
    const validTchVal = await tchSel.evaluate((sel) => {
      const firstRowTch = document.querySelector(".chrx-ent-dialog tbody tr td:nth-child(4)")?.textContent?.trim();
      const opt = Array.from(sel.options).find(o => o.value && firstRowTch && firstRowTch.includes(o.textContent.split(" (")[0]));
      return opt ? opt.value : "";
    });
    if (validTchVal) {
      await tchSel.selectOption(validTchVal);
      const tCnt = await dialog.locator("tbody tr").count();
      expect(tCnt).toBeGreaterThan(0);
      expect(tCnt).toBeLessThan(totalBefore);
      await dialog.locator(".chrx-ent-filter-clear").click();
    }

    const roomSel = dialog.locator('.chrx-ent-filter-select[data-filter-id="room"]');
    const roomVal = await roomSel.evaluate((sel) => {
      const opt = Array.from(sel.options).find(o => /lab|hall|music|sports/i.test(o.textContent) && o.value);
      return opt ? opt.value : "";
    });
    if (roomVal) {
      await roomSel.selectOption(roomVal);
      const rCnt = await dialog.locator("tbody tr").count();
      expect(rCnt).toBeGreaterThan(0);
      expect(rCnt).toBeLessThan(totalBefore);
      await dialog.locator(".chrx-ent-filter-clear").click();
    }

    // 4) Lessons row actions do not collide with Teacher contracts sidebar
    const asideBox = await dialog.locator(".chrx-ent-aside").boundingBox();
    const contractsBox = await dialog.locator("[data-contract-sidebar]").boundingBox();
    expect(asideBox).not.toBeNull();
    expect(contractsBox).not.toBeNull();
    const horizOverlap = Math.min(asideBox.x + asideBox.width, contractsBox.x + contractsBox.width) - Math.max(asideBox.x, contractsBox.x);
    const vertOverlap = Math.min(asideBox.y + asideBox.height, contractsBox.y + contractsBox.height) - Math.max(asideBox.y, contractsBox.y);
    expect(horizOverlap > 1 && vertOverlap > 1).toBe(false);
  });

  test("phone (390px) & dark mode fit cleanly without overflow", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loadDemoSchool(page);
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-theme", "dark");
      window.dispatchEvent(new CustomEvent("app:open-entity", { detail: { kind: "lessons" } }));
    });
    const dialog = page.locator(".chrx-ent-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".chrx-ent-rail")).toBeVisible();
    await expect(dialog.locator(".chrx-ent-filters")).toBeVisible();

    const metrics = await page.evaluate(() => ({
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      panelRect: document.querySelector(".chrx-ent-panel")?.getBoundingClientRect(),
      closeRect: document.querySelector(".chrx-ent-foot .chrx-btn--primary")?.getBoundingClientRect(),
    }));
    expect(metrics.docOverflow).toBeLessThanOrEqual(2);
    expect(metrics.panelRect.right).toBeLessThanOrEqual(392);
    expect(metrics.closeRect.right).toBeLessThanOrEqual(392);
  });
});
