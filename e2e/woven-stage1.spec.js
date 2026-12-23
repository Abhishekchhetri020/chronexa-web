import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("Woven Stage 1 — Section A regressions", () => {
  test("A1: real mouse click on Show thread, Close, and empty dock never drops the held card into Unplaced", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    const beforeCount = await page.evaluate(() => window.APP.school.cards.length);
    expect(beforeCount).toBeGreaterThan(900);

    // Click a placed card in the Week grid (real mouse click).
    const card = page.locator("#editor-root .chrx-vkarta").first();
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
    await page.mouse.down();
    await page.mouse.up();

    const dock = page.locator("#woven-dock");
    await expect(dock).toBeVisible();

    // 1. Click empty dock area with real mouse: must NOT drop card into Unplaced.
    const dockBox = await dock.boundingBox();
    expect(dockBox).not.toBeNull();
    await page.mouse.move(dockBox.x + dockBox.width - 140, dockBox.y + 12, { steps: 6 });
    await page.mouse.down();
    await page.mouse.up();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(beforeCount);

    // 2. Click "Show thread" with real mouse move + click at button coordinates.
    const showThreadBtn = dock.locator('[data-dock-act="thread"]');
    await expect(showThreadBtn).toBeVisible();
    const btnBox = await showThreadBtn.boundingBox();
    expect(btnBox).not.toBeNull();
    await page.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2, { steps: 8 });
    await page.mouse.down();
    await page.mouse.up();

    // Thread must appear AND placed card count must be unchanged (zero data loss).
    await expect(page.locator("#editor-root .woven-thread-svg")).toBeVisible({ timeout: 5000 });
    await expect(page.locator("#editor-root .woven-thread-card").first()).toBeVisible();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(beforeCount);

    // Hide thread and test Close button with real mouse click while a card is in hand.
    await page.keyboard.press("Escape");
    await expect(page.locator("#editor-root .woven-thread-svg")).toHaveCount(0);

    const card2 = page.locator("#editor-root .chrx-vkarta").nth(1);
    const box2 = await card2.boundingBox();
    await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(dock).toBeVisible();

    const closeBtn = dock.locator('[data-dock-act="close"]');
    const closeBox = await closeBtn.boundingBox();
    await page.mouse.move(closeBox.x + closeBox.width / 2, closeBox.y + closeBox.height / 2, { steps: 6 });
    await page.mouse.down();
    await page.mouse.up();
    await expect(dock).toBeHidden();
    expect(await page.evaluate(() => window.APP.school.cards.length)).toBe(beforeCount);
  });

  test("A2: dock and unplaced tray never overlap, and last class row stays reachable above the dock", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await loadDemoSchool(page, { view: null });

    const card = page.locator("#editor-root .chrx-vkarta").first();
    await card.click();
    await expect(page.locator("#woven-dock")).toBeVisible();

    // Tray and dock must NOT both be visible and overlapping.
    const overlap = await page.evaluate(() => {
      const dock = document.getElementById("woven-dock");
      const curtain = document.getElementById("chrx-curtain");
      if (!dock || !curtain) return false;
      const ds = getComputedStyle(dock);
      const cs = getComputedStyle(curtain);
      if (dock.hidden || ds.display === "none" || curtain.hidden || cs.display === "none") return false;
      const dr = dock.getBoundingClientRect();
      const cr = curtain.getBoundingClientRect();
      return dr.width > 0 && cr.width > 0 && dr.top < cr.bottom && cr.top < dr.bottom;
    });
    expect(overlap, "dock and unplaced tray must not overlap").toBe(false);

    // Last class row must be scrollable clear of the dock.
    const gap = await page.evaluate(() => {
      const rows = document.querySelectorAll("#editor-root .chrx-row[data-row]:not(.chrx-row-head)");
      const last = rows[rows.length - 1];
      for (let el = last.parentElement; el; el = el.parentElement) el.scrollTop = 1e6;
      const dockTop = document.getElementById("woven-dock").getBoundingClientRect().top;
      const lastBottom = last.getBoundingClientRect().bottom;
      return dockTop - lastBottom;
    });
    expect(gap, "last class row must clear the open dock").toBeGreaterThanOrEqual(0);
  });

  test("A3: bottom bar and tray never slide under the 84px left rail", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    const railBox = await page.locator("#woven-rail").boundingBox();
    const curtainBox = await page.locator("#chrx-curtain").boundingBox();
    expect(railBox).not.toBeNull();
    expect(curtainBox).not.toBeNull();
    expect(curtainBox.x, "curtain must start to the right of the left rail").toBeGreaterThanOrEqual(railBox.x + railBox.width - 1);
  });

  test("A4: clash pill shows calm 'No clashes' instead of red '0 clashes' when clean", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    // Force a clean 0-clash state on the sample school if any clash exists, or check when 0.
    const state = await page.evaluate(() => {
      const clash = document.getElementById("chrx-clash");
      if (!clash) return null;
      const txt = clash.textContent.trim();
      const bg = getComputedStyle(clash).backgroundColor;
      return { txt, bg, hidden: clash.hidden, cls: clash.className };
    });
    expect(state).not.toBeNull();
    // Sample school has 0 clashes by default: must never say red "0 clashes".
    if (/0\s*clash/i.test(state.txt) || /no\s*clash/i.test(state.txt)) {
      expect(state.txt).toMatch(/no clashes/i);
      expect(state.bg).not.toBe("rgb(216, 30, 79)");
    }
  });

  test("A5: Saved indicator never overlaps the clash pill or Generate button after a change", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    // Trigger an autosave pill via a real light move or AutoSave.save().
    await page.evaluate(() => {
      window.AutoSave?.save?.({ autoRestore: true });
      window.dispatchEvent(new CustomEvent("entity:changed"));
    });
    await page.waitForTimeout(300);

    const overlaps = await page.evaluate(() => {
      const pill = document.getElementById("chrx-autosave-pill");
      const clash = document.getElementById("chrx-clash");
      const gen = document.querySelector(".chrx-topbar .chrx-slim-main");
      if (!pill || getComputedStyle(pill).display === "none" || getComputedStyle(pill).opacity === "0") {
        return { clash: false, gen: false };
      }
      const pr = pill.getBoundingClientRect();
      if (pr.width === 0 || pr.height === 0) return { clash: false, gen: false };
      const hit = r => r && r.width > 0 && pr.left < r.right && pr.right > r.left && pr.top < r.bottom && pr.bottom > r.top;
      return {
        clash: hit(clash?.getBoundingClientRect()),
        gen: hit(gen?.getBoundingClientRect()),
      };
    });
    expect(overlaps.clash, "Saved pill must not overlap clash pill").toBe(false);
    expect(overlaps.gen, "Saved pill must not overlap Generate button").toBe(false);
  });

  test("B1/B4/B7/B8: Week teacher names, indigo slim tray contrast, X B visibility, zero dead band", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    await page.waitForTimeout(300);

    const week = await page.evaluate(() => {
      const cards = [...document.querySelectorAll("#editor-root .chrx-vkarta:not([data-join])")];
      const withL2 = cards.filter(c => {
        const l2 = c.querySelector(".chrx-vk-line2");
        return l2 && l2.textContent.trim().length > 0 && getComputedStyle(l2).display !== "none";
      });
      const rowLblBg = getComputedStyle(document.querySelector("#editor-root .chrx-rowlabel")).backgroundColor;
      return { total: cards.length, withL2: withL2.length, pct: (withL2.length / Math.max(1, cards.length)) * 100, rowLblBg };
    });
    expect(week.pct, "Majority of Week cards should display teacher name on line 2").toBeGreaterThanOrEqual(70);
    expect(week.rowLblBg).toBe("rgb(244, 245, 251)");

    // Pick a card -> verify picked-card slim tray contrast, X B clear of curtain, zero dead band
    await page.locator("#editor-root .chrx-vkarta").first().click();
    await page.waitForTimeout(300);
    const picked = await page.evaluate(() => {
      const curtain = document.getElementById("chrx-curtain");
      const cr = curtain.getBoundingClientRect();
      const scroll = document.querySelector("#editor-root .chrx-grid-scroll").getBoundingClientRect();
      const say = document.getElementById("chrx-carry-say");
      const toggle = document.getElementById("chrx-curtain-toggle");
      const rows = [...document.querySelectorAll("#editor-root .chrx-row[data-row]")];
      const xb = rows.find(r => r.querySelector(".chrx-rowlabel")?.textContent.trim() === "X B");
      return {
        curtainBg: getComputedStyle(curtain).backgroundColor,
        sayColor: say ? getComputedStyle(say).color : null,
        toggleBg: getComputedStyle(toggle).backgroundColor,
        toggleColor: getComputedStyle(toggle).color,
        gap: Math.round(cr.top - scroll.bottom),
        xbClear: xb ? xb.getBoundingClientRect().bottom <= cr.top + 2 : true,
      };
    });
    expect(picked.curtainBg).toBe("rgb(32, 32, 107)");
    expect(picked.sayColor).toBe("rgb(255, 255, 255)");
    expect(picked.toggleColor).toBe("rgb(255, 255, 255)");
    expect(picked.toggleBg).not.toBe("rgb(255, 255, 255)");
    expect(Math.abs(picked.gap)).toBeLessThanOrEqual(4);
    expect(picked.xbClear, "Row X B must remain visible above the slim tray").toBe(true);
  });

  test("B3/B5: Thread line stays outside card text boxes and thread cards show class on line 2", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    await page.locator("#editor-root .chrx-vkarta").first().click();
    await page.locator('#woven-dock [data-dock-act="thread"]').click();
    await page.waitForTimeout(350);

    const res = await page.evaluate(() => {
      const svg = document.querySelector(".woven-thread-svg");
      const path = svg?.querySelector("path");
      const cards = [...document.querySelectorAll("#editor-root .chrx-vkarta.woven-thread-card")];
      const svgRect = svg?.getBoundingClientRect();
      let hits = 0;
      if (path && svgRect) {
        const len = path.getTotalLength();
        const allCards = [...document.querySelectorAll("#editor-root .chrx-vkarta")];
        const textRects = allCards.flatMap(c => [...c.querySelectorAll(".chrx-vk-line1, .chrx-vk-line2")].filter(el => el.offsetParent && el.textContent.trim()).map(el => el.getBoundingClientRect()));
        for (let d = 0; d <= len; d += 3) {
          const pt = path.getPointAtLength(d);
          const vx = svgRect.x + pt.x, vy = svgRect.y + pt.y;
          for (const r of textRects) {
            if (vx > r.left + 1 && vx < r.right - 1 && vy > r.top + 1 && vy < r.bottom - 1) { hits++; break; }
          }
        }
      }
      const l2Count = cards.filter(c => {
        const l2 = c.querySelector(".chrx-vk-line2");
        return l2 && l2.textContent.trim().length > 0 && getComputedStyle(l2).display !== "none";
      }).length;
      return { cardCount: cards.length, hits, l2Count };
    });
    expect(res.cardCount).toBeGreaterThan(0);
    expect(res.hits, "Thread path must not pass through card text boxes").toBe(0);
    expect(res.l2Count).toBe(res.cardCount);
  });
});

async function loadSynthetic34RowSchool(page) {
  await loadDemoSchool(page, { view: null });
  await page.evaluate(() => {
    const daysPerWeek = 6;
    const periodsPerDay = 8;
    const subjects = [
      { id: "s_eng", name: "English", abbr: "English", color: "#4f46e5" },
      { id: "s_mat", name: "Maths", abbr: "Maths", color: "#2563eb" },
      { id: "s_sci", name: "Science", abbr: "Science", color: "#059669" },
      { id: "s_hin", name: "Hindi", abbr: "Hindi", color: "#e11d48" },
      { id: "s_san", name: "Sanskrit", abbr: "Sans", color: "#db2777" },
      { id: "s_urd", name: "Urdu", abbr: "Urdu", color: "#7c3aed" },
      { id: "s_che", name: "CHEMISTRY", abbr: "CHEMISTRY", color: "#0d9488" },
      { id: "s_flr", name: "Floor Duty", abbr: "Duty", color: "#475569" },
    ];
    const classes = [];
    for (let i = 1; i <= 32; i++) {
      classes.push({ id: `c_${i}`, name: `C${Math.ceil(i / 3)} ${["A", "B", "C"][(i - 1) % 3]}` });
    }
    classes.push({ id: "c_33", name: "2nd Floor" });
    classes.push({ id: "c_34", name: "3rd Floor" });

    const teachers = [];
    for (let i = 1; i <= 40; i++) {
      teachers.push({ id: `t_${i}`, name: `Mr. Teacher ${i}`, abbr: `T${i}` });
    }
    teachers.push({ id: "t_floor", name: "Ms. Sunita", abbr: "Sunita" });

    const classrooms = [{ id: "r_1", name: "Room 1" }];
    const lessons = [];
    const cards = [];
    let lid = 1;

    // Regular classes (32 rows x 6 days x 8 periods, with split Hindi/Sanskrit & Hindi/Urdu in period 4)
    for (let ci = 0; ci < 32; ci++) {
      const cid = classes[ci].id;
      for (let d = 0; d < daysPerWeek; d++) {
        for (let p = 1; p <= periodsPerDay; p++) {
          if (p === 4 && ci < 6 && d < 2) {
            const l1 = `l_${lid++}`;
            const l2 = `l_${lid++}`;
            lessons.push({ id: l1, subjectId: "s_hin", classIds: [cid], teacherIds: [`t_${(ci % 10) + 1}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
            lessons.push({ id: l2, subjectId: d === 0 ? "s_san" : "s_urd", classIds: [cid], teacherIds: [`t_${(ci % 10) + 11}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
            cards.push({ lessonId: l1, day: d, period: p, classroomId: "r_1" });
            cards.push({ lessonId: l2, day: d, period: p, classroomId: "r_1" });
          } else {
            const sid = subjects[(ci + d + p) % 4].id;
            const l = `l_${lid++}`;
            lessons.push({ id: l, subjectId: sid, classIds: [cid], teacherIds: [`t_${((ci * 3 + d + p) % 38) + 1}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
            cards.push({ lessonId: l, day: d, period: p, classroomId: "r_1" });
          }
        }
      }
    }

    // Bottom 2 rows: floor duty teacher Ms. Sunita (all lessons in rows 33 & 34)
    for (let d = 0; d < daysPerWeek; d++) {
      const l33 = `l_${lid++}`;
      const l34 = `l_${lid++}`;
      lessons.push({ id: l33, subjectId: "s_flr", classIds: ["c_33"], teacherIds: ["t_floor"], preferredRoomId: "r_1", periodsPerWeek: 1 });
      lessons.push({ id: l34, subjectId: "s_flr", classIds: ["c_34"], teacherIds: ["t_floor"], preferredRoomId: "r_1", periodsPerWeek: 1 });
      cards.push({ lessonId: l33, day: d, period: 2, classroomId: "r_1" });
      cards.push({ lessonId: l34, day: d, period: 5, classroomId: "r_1" });
    }

    // Unplaced chemistry lesson so tray has a real group
    lessons.push({ id: "l_unplaced_che", subjectId: "s_che", classIds: ["c_1"], teacherIds: ["t_40"], preferredRoomId: "r_1", periodsPerWeek: 1 });

    const school = {
      id: "synthetic-34-row",
      schoolName: "Saint Xavier Synthetic Academy",
      daysPerWeek,
      periodsPerDay,
      bell: { periods: Array.from({ length: periodsPerDay }, (_, i) => ({ index: i + 1, label: "P" + (i + 1), isTeaching: true })) },
      subjects,
      classes,
      teachers,
      classrooms,
      lessons,
      cards,
      _idx: {
        subjectById: Object.fromEntries(subjects.map(x => [x.id, x])),
        classById: Object.fromEntries(classes.map(x => [x.id, x])),
        teacherById: Object.fromEntries(teachers.map(x => [x.id, x])),
        classroomById: Object.fromEntries(classrooms.map(x => [x.id, x])),
        lessonById: Object.fromEntries(lessons.map(x => [x.id, x])),
      },
    };
    window.APP.school = school;
    window.APP.editor.perspective = "class";
    window.APP.editor.viewMode = "overview";
    window.Editor.render(document.getElementById("editor-root"));
    window.PendingStrip?.render?.();
  });
  await page.waitForTimeout(300);
}

test.describe("Woven Stage 1 — FINAL_2 fixes (items 1–8)", () => {
  test("F2-1: open tray in light theme has >= 4.5:1 contrast on group headings and availability notes in every group mode", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
    await page.locator("#chrx-curtain-toggle").click();
    await page.waitForTimeout(250);

    const checkContrast = async () => page.evaluate(() => {
      const parseRgb = (str) => {
        const m = String(str || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (!m) return null;
        return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
      };
      const lum = ({ r, g, b }) => {
        const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (c1, c2) => {
        const l1 = lum(c1), l2 = lum(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const effectiveBg = (el) => {
        for (let cur = el; cur; cur = cur.parentElement) {
          const bg = parseRgb(getComputedStyle(cur).backgroundColor);
          if (bg && bg.a >= 0.85) return bg;
        }
        return { r: 255, g: 255, b: 255, a: 1 };
      };
      const curtain = document.getElementById("chrx-curtain");
      const targets = curtain.querySelectorAll(".chrx-pending-grouplabel, .chrx-pending-count, .chrx-pending-availability, .chrx-pending-why-text");
      const results = [];
      for (const el of targets) {
        if (!el.offsetParent || !el.textContent.trim()) continue;
        const fg = parseRgb(getComputedStyle(el).color);
        const bg = effectiveBg(el);
        if (fg && bg) results.push({ text: el.textContent.trim().slice(0, 30), ratio: +ratio(fg, bg).toFixed(2) });
      }
      return results;
    });

    const tabs = page.locator("#chrx-curtain .chrx-pending-groupby button, #chrx-curtain .chrx-pending-tab");
    const tabCount = await tabs.count();
    if (tabCount > 0) {
      for (let i = 0; i < tabCount; i++) {
        if (await tabs.nth(i).isVisible()) {
          await tabs.nth(i).click();
          await page.waitForTimeout(120);
          const rows = await checkContrast();
          for (const r of rows) {
            expect(r.ratio, `low contrast (${r.ratio}) on "${r.text}"`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    } else {
      const rows = await checkContrast();
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) {
        expect(r.ratio, `low contrast (${r.ratio}) on "${r.text}"`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("F2-2: slim tray hides lesson details when dock or thread is open and clips no bar text", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    await page.locator("#editor-root .chrx-vkarta").first().click();
    await expect(page.locator("#woven-dock")).toBeVisible();

    const checkBar = async () => page.evaluate(() => {
      const preview = document.getElementById("chrx-compact-preview");
      const previewVisible = Boolean(preview && preview.offsetParent && preview.getBoundingClientRect().height > 0);
      const bar = document.querySelector("#chrx-curtain .chrx-curtain__head");
      const br = bar.getBoundingClientRect();
      const clipped = [];
      for (const el of bar.querySelectorAll("button, span, strong")) {
        if (!el.offsetParent || !el.textContent.trim()) continue;
        const r = el.getBoundingClientRect();
        if (r.height === 0 || r.width === 0) continue;
        if (r.top < br.top - 2 || r.bottom > br.bottom + 2) {
          clipped.push({ text: el.textContent.trim(), top: r.top, bottom: r.bottom, barTop: br.top, barBottom: br.bottom });
        }
      }
      return { previewVisible, clipped };
    });

    const withDock = await checkBar();
    expect(withDock.previewVisible, "#chrx-compact-preview must be hidden while dock is open").toBe(false);
    expect(withDock.clipped, "no slim tray bar text may clip vertically").toEqual([]);

    await page.locator('#woven-dock [data-dock-act="thread"]').click();
    await page.waitForTimeout(200);
    const withThread = await checkBar();
    expect(withThread.previewVisible, "#chrx-compact-preview must be hidden while thread is open").toBe(false);
    expect(withThread.clipped).toEqual([]);
  });

  test("F2-3: 34-row, 8-period school shows last row ('3rd Floor') whole at 1440x900 and 2000x1000", async ({ page }) => {
    for (const vp of [{ width: 1440, height: 900 }, { width: 2000, height: 1000 }]) {
      await page.setViewportSize(vp);
      await loadSynthetic34RowSchool(page);
      const res = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#editor-root .chrx-row[data-row]:not(.chrx-row-head)")];
        const last = rows[rows.length - 1];
        const scroll = document.querySelector("#editor-root .chrx-grid-scroll");
        const curtain = document.getElementById("chrx-curtain");
        const lr = last.getBoundingClientRect();
        const sr = scroll.getBoundingClientRect();
        const cr = curtain.getBoundingClientRect();
        return {
          count: rows.length,
          label: last.querySelector(".chrx-rowlabel")?.textContent.trim(),
          lastBottom: Math.round(lr.bottom),
          lastHeight: Math.round(lr.height),
          scrollBottom: Math.round(sr.bottom),
          curtainTop: Math.round(cr.top),
        };
      });
      expect(res.count).toBe(34);
      expect(res.label).toBe("3rd Floor");
      expect(res.lastHeight, `34th row height at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(16);
      expect(res.lastBottom, `34th row must not be cut by scroll container at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(res.scrollBottom + 2);
      expect(res.lastBottom, `34th row must sit above slim tray at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(res.curtainTop + 2);
    }
  });

  test("F2-4: 34-row split cards (Hindi/Sans, Hindi/Urdu) render single readable line without vertical clipping", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    const splitInfo = await page.evaluate(() => {
      const slots = [...document.querySelectorAll("#editor-root .chrx-slot--split2")];
      const checks = [];
      for (const slot of slots.slice(0, 6)) {
        const cards = [...slot.querySelectorAll(".chrx-vkarta")];
        for (const c of cards) {
          const l1 = c.querySelector(".chrx-vk-line1");
          const cr = c.getBoundingClientRect();
          const lr = l1.getBoundingClientRect();
          checks.push({
            text: l1.textContent.trim(),
            fontSize: parseFloat(getComputedStyle(l1).fontSize),
            cardH: Math.round(cr.height),
            lineFits: lr.top >= cr.top - 2 && lr.bottom <= cr.bottom + 2,
          });
        }
      }
      return { slotCount: slots.length, checks };
    });
    expect(splitInfo.slotCount).toBeGreaterThan(0);
    for (const c of splitInfo.checks) {
      expect(c.cardH).toBeGreaterThanOrEqual(14);
      expect(c.fontSize).toBeGreaterThanOrEqual(8);
      expect(c.lineFits, `split card "${c.text}" line1 clipped vertically`).toBe(true);
    }
  });

  test("F2-5: Show thread for bottom-row floor-duty teacher scrolls lessons into view above the dock", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    const res = await page.evaluate(() => {
      const scroll = document.querySelector("#editor-root .chrx-grid-scroll");
      scroll.scrollTop = 1e6;
      const floorCard = document.querySelector('#editor-root .chrx-row[data-row="c_34"] .chrx-vkarta');
      return Boolean(floorCard);
    });
    expect(res).toBe(true);

    await page.locator('#editor-root .chrx-row[data-row="c_34"] .chrx-vkarta').first().click();
    await expect(page.locator("#woven-dock")).toBeVisible();
    // Scroll back to top before clicking Show thread to verify auto-scroll brings bottom rows into view.
    await page.evaluate(() => { document.querySelector("#editor-root .chrx-grid-scroll").scrollTop = 0; });
    await page.locator('#woven-dock [data-dock-act="thread"]').click();
    await page.waitForTimeout(300);

    const vis = await page.evaluate(() => {
      const dock = document.getElementById("woven-dock").getBoundingClientRect();
      const scroll = document.querySelector("#editor-root .chrx-grid-scroll");
      const sr = scroll.getBoundingClientRect();
      const cards = [...document.querySelectorAll("#editor-root .woven-thread-card")];
      const anyVisible = cards.some(c => {
        const r = c.getBoundingClientRect();
        return r.top >= sr.top - 2 && r.bottom <= dock.top + 2;
      });
      // Also verify last row is reachable above dock when scrolled to bottom
      scroll.scrollTop = 1e6;
      const last = document.querySelector('#editor-root .chrx-row[data-row="c_34"]');
      const lastBottom = last.getBoundingClientRect().bottom;
      return { count: cards.length, anyVisible, lastClear: lastBottom <= dock.top + 2, dockTop: Math.round(dock.top), lastBottom: Math.round(lastBottom) };
    });
    expect(vis.count).toBeGreaterThan(0);
    expect(vis.anyVisible, "bottom-row thread cards must auto-scroll into view above dock").toBe(true);
    expect(vis.lastClear, `row 34 (${vis.lastBottom}) must clear dock (${vis.dockTop})`).toBe(true);
  });

  test("F2-6: Phone 390px keeps Undo/Redo, shrinks clash pill to icon+number, and gives school name room", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loadDemoSchool(page, { view: null });
    await page.waitForTimeout(250);

    const phone = await page.evaluate(() => {
      const undo = document.getElementById("editor-undo");
      const redo = document.getElementById("editor-redo");
      const name = document.querySelector(".woven-school-name");
      const word = document.querySelector("#chrx-clash .woven-clash-word");
      const num = document.querySelector("#chrx-clash .woven-clash-num");
      return {
        undoVis: Boolean(undo && undo.offsetParent && undo.getBoundingClientRect().width > 0),
        redoVis: Boolean(redo && redo.offsetParent && redo.getBoundingClientRect().width > 0),
        nameWidth: name ? Math.round(name.getBoundingClientRect().width) : 0,
        wordHidden: !word || getComputedStyle(word).display === "none",
        numVis: Boolean(num && num.offsetParent),
      };
    });
    expect(phone.undoVis, "Undo button must remain visible on 390px").toBe(true);
    expect(phone.redoVis, "Redo button must remain visible on 390px").toBe(true);
    expect(phone.wordHidden, "clash pill word must hide on 390px so icon+number fits").toBe(true);
    expect(phone.nameWidth, "school name must have room on 390px (not squished to 'Sa...')").toBeGreaterThanOrEqual(75);
  });

  test("F2-7: Timetable assistant panel uses Woven colours and keeps Saturday visible or scrollable", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    await page.evaluate(() => window.AICopilot?.open?.());
    await expect(page.locator(".chrx-copilot-drawer")).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(200);

    const check = await page.evaluate(() => {
      const drawer = document.querySelector(".chrx-copilot-drawer");
      const send = drawer.querySelector(".chrx-copilot-send");
      const scroll = document.querySelector("#editor-root .chrx-grid-scroll");
      scroll.scrollLeft = scroll.scrollWidth;
      const sat = document.querySelector('#editor-root .chrx-h-day[data-day="5"]');
      const sr = scroll.getBoundingClientRect();
      const satR = sat?.getBoundingClientRect();
      const dr = drawer.getBoundingClientRect();
      return {
        drawerBg: getComputedStyle(drawer).backgroundColor,
        sendBg: send ? getComputedStyle(send).backgroundColor : "",
        satVisible: Boolean(satR && satR.right <= Math.min(sr.right, dr.left) + 4),
      };
    });
    expect(check.drawerBg).toBe("rgb(244, 245, 251)");
    expect(check.sendBg).toBe("rgb(32, 32, 107)");
    expect(check.satVisible, "Saturday must be visible or horizontally scrollable beside assistant").toBe(true);
  });

  test("F2-8: Top bar Saved time is never truncated to a trailing colon like '5:11:'", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    await page.evaluate(() => {
      window.AutoSave?.save?.({ autoRestore: true });
      window.dispatchEvent(new CustomEvent("entity:changed"));
    });
    await page.waitForTimeout(250);

    const saved = await page.evaluate(() => {
      const el = document.querySelector(".woven-saved");
      if (!el) return null;
      return {
        text: el.textContent.trim(),
        clipped: el.scrollWidth > el.clientWidth + 2,
      };
    });
    expect(saved).not.toBeNull();
    expect(saved.text).not.toMatch(/:$/);
    expect(saved.clipped, `"${saved.text}" must not be clipped`).toBe(false);
  });
});
