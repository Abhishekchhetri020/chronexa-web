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

  test("A3: bottom bar and tray never slide under the upright view tabs", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });

    const railBox = await page.locator("#woven-week-bar").boundingBox();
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
    expect(week.rowLblBg).toBe("rgb(255, 250, 247)");

    await wholeSchoolOnOneScreen(page);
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
    expect(picked.curtainBg).toBe("rgb(91, 18, 48)");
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

async function wholeSchoolOnOneScreen(page) {
  await page.evaluate(() => { if (window.APP.editor.zoom !== "far") document.querySelector(".chrx-fit-all").click(); });
  await page.waitForFunction(() => window.APP.editor.zoom === "far");
  await page.waitForTimeout(300);
}

async function loadSynthetic34RowSchool(page) {
  // These checks are about the whole school on one screen.
  await page.addInitScript(() => { localStorage.setItem("chronexa.editor.fullCards", "1"); localStorage.setItem("chronexa.editor.zoom", "far"); });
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
      { id: "s_mlab", name: "Maths Lab", abbr: "Maths Lab", color: "#0284c7" },
      { id: "s_slab", name: "Sci Lab", abbr: "Sci Lab", color: "#15803d" },
      { id: "s_feng", name: "Fn. English", abbr: "Fn. English", color: "#6366f1" },
      { id: "s_fhin", name: "Fn. Hindi", abbr: "Fn. Hindi", color: "#f43f5e" },
      { id: "s_che", name: "CHEMISTRY", abbr: "CHEMISTRY", color: "#0d9488" },
      { id: "s_flr", name: "Floor Duty", abbr: "Duty", color: "#475569" },
    ];
    // 30 classes in 12 grade groups + 4 floor rows = 34 rows total
    const classNames = [
      "Nur A", "Nur B",
      "KG A", "KG B",
      "I A", "I B", "I C",
      "II A", "II B", "II C",
      "III A", "III B", "III C",
      "IV A", "IV B", "IV C",
      "V A", "V B", "V C",
      "VI A", "VI B", "VI C",
      "VII A", "VII B", "VII C",
      "VIII A", "VIII B", "VIII C",
      "IX A", "X A",
      "1st Floor", "2nd Floor", "3rd Floor", "4th Floor",
    ];
    const classes = classNames.map((name, i) => ({ id: `c_${i + 1}`, name }));

    const teachers = [];
    for (let i = 1; i <= 40; i++) {
      teachers.push({ id: `t_${i}`, name: `Mr. Teacher ${i}`, abbr: `T${i}` });
    }
    teachers.push({ id: "t_floor", name: "Ms. Sunita", abbr: "Sunita" });

    const classrooms = [{ id: "r_1", name: "Room 1" }];
    const lessons = [];
    const cards = [];
    let lid = 1;

    const regularSubjects = ["s_eng", "s_mat", "s_sci", "s_hin", "s_mlab", "s_slab", "s_feng", "s_fhin"];

    // 30 regular classes x 6 days x 8 periods
    for (let ci = 0; ci < 30; ci++) {
      const cid = classes[ci].id;
      for (let d = 0; d < daysPerWeek; d++) {
        for (let p = 1; p <= periodsPerDay; p++) {
          if (ci === 20 && p === 3 && d === 1) {
            // 3-way split (Urdu / Hindi / Sanskrit) in VI B
            for (const [si, sid] of [["1", "s_urd"], ["2", "s_hin"], ["3", "s_san"]]) {
              const l = `l_${lid++}`;
              lessons.push({ id: l, subjectId: sid, classIds: [cid], teacherIds: [`t_${10 + Number(si)}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
              cards.push({ lessonId: l, day: d, period: p, classroomId: "r_1" });
            }
          } else if (p === 4 && ci < 6 && d < 2) {
            // 2-way split (Hindi / Sans or Hindi / Urdu)
            const l1 = `l_${lid++}`;
            const l2 = `l_${lid++}`;
            lessons.push({ id: l1, subjectId: "s_hin", classIds: [cid], teacherIds: [`t_${(ci % 10) + 1}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
            lessons.push({ id: l2, subjectId: d === 0 ? "s_san" : "s_urd", classIds: [cid], teacherIds: [`t_${(ci % 10) + 11}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
            cards.push({ lessonId: l1, day: d, period: p, classroomId: "r_1" });
            cards.push({ lessonId: l2, day: d, period: p, classroomId: "r_1" });
          } else {
            const sid = regularSubjects[(ci + d + p) % regularSubjects.length];
            const l = `l_${lid++}`;
            lessons.push({ id: l, subjectId: sid, classIds: [cid], teacherIds: [`t_${((ci * 3 + d + p) % 38) + 1}`], preferredRoomId: "r_1", periodsPerWeek: 1 });
            cards.push({ lessonId: l, day: d, period: p, classroomId: "r_1" });
          }
        }
      }
    }

    // Bottom 4 rows: floor duty rows (1st..4th Floor), Ms. Sunita teaches on 3rd & 4th Floor
    for (let fi = 30; fi < 34; fi++) {
      const cid = classes[fi].id;
      for (let d = 0; d < daysPerWeek; d++) {
        const l = `l_${lid++}`;
        const tid = fi >= 32 ? "t_floor" : `t_${30 + (fi - 30)}`;
        lessons.push({ id: l, subjectId: "s_flr", classIds: [cid], teacherIds: [tid], preferredRoomId: "r_1", periodsPerWeek: 1 });
        cards.push({ lessonId: l, day: d, period: (fi - 30) + 2, classroomId: "r_1" });
      }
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

  test("F2-2: slim tray keeps the lesson under the mouse in view when dock or thread is open and clips no bar text", async ({ page }) => {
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
    expect(withDock.previewVisible, "the lesson box stays in view while dock is open").toBe(true);
    expect(withDock.clipped, "no slim tray bar text may clip vertically").toEqual([]);

    await page.locator('#woven-dock [data-dock-act="thread"]').click();
    await page.waitForTimeout(200);
    const withThread = await checkBar();
    expect(withThread.previewVisible, "the lesson box stays in view while thread is open").toBe(true);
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
      expect(res.label).toBe("4th Floor");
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
    expect(check.drawerBg).toBe("rgb(255, 250, 247)");
    expect(check.sendBg).toBe("rgb(91, 18, 48)");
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

test.describe("Woven Stage 1 — FINAL_3 fixes (items 1–4)", () => {
  test("F3-1: no visible .chrx-vk-line1 overflows, has ellipsis, or shares text across subjects at 1280/1440/1920/2000 (assistant closed & open)", async ({ page }) => {
    const checkAllLabels = async (tag) => {
      const res = await page.evaluate(() => {
        const S = window.APP.school;
        const overflow = [];
        const ellipses = [];
        const textToSubject = new Map();
        const dupes = [];
        const lines = document.querySelectorAll("#editor-root .chrx-vkarta:not([data-join]) .chrx-vk-line1");
        for (const el of lines) {
          if (!el.offsetParent) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const txt = el.textContent.trim();
          if (!txt) continue;
          if (el.scrollWidth > el.clientWidth + 1) {
            overflow.push({ txt, sw: el.scrollWidth, cw: el.clientWidth });
          }
          if (txt.includes("...") || txt.includes("\u2026")) {
            ellipses.push(txt);
          }
          const card = el.closest(".chrx-vkarta");
          const slot = card?.parentElement;
          const isSplit2 = slot?.classList?.contains("chrx-slot--split2");
          const lesson = S?._idx?.lessonById?.[card?.dataset?.lessonId];
          if (!isSplit2 && lesson?.subjectId) {
            const key = txt.toLowerCase();
            if (textToSubject.has(key) && textToSubject.get(key) !== lesson.subjectId) {
              dupes.push({ txt, s1: textToSubject.get(key), s2: lesson.subjectId });
            } else {
              textToSubject.set(key, lesson.subjectId);
            }
          }
        }
        return { count: lines.length, overflow: overflow.slice(0, 8), ellipses: ellipses.slice(0, 8), dupes: dupes.slice(0, 8) };
      });
      expect(res.count, `${tag}: expected rendered cards`).toBeGreaterThan(20);
      expect(res.ellipses, `${tag}: ellipsis forbidden`).toEqual([]);
      expect(res.overflow, `${tag}: scrollWidth > clientWidth`).toEqual([]);
      expect(res.dupes, `${tag}: duplicate label across subjects`).toEqual([]);
    };

    const widths = [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1000 },
      { width: 2000, height: 1000 },
    ];

    // 1. Sample school
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    for (const vp of widths) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(250);
      await checkAllLabels(`sample@${vp.width} closed`);
      if (vp.width === 1440) {
        await page.screenshot({ path: "/tmp/woven-f3-sample-1440.png" });
      }
      await page.evaluate(() => window.AICopilot?.open?.());
      await page.waitForTimeout(250);
      await checkAllLabels(`sample@${vp.width} assistant-open`);
      await page.evaluate(() => window.AICopilot?.close?.());
      await page.waitForTimeout(150);
    }

    // 2. 34-row school
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    for (const vp of widths) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(250);
      await checkAllLabels(`34row@${vp.width} closed`);
      if (vp.width === 1440) {
        await page.screenshot({ path: "/tmp/woven-f3-34row-1440.png" });
      }
      await page.evaluate(() => window.AICopilot?.open?.());
      await page.waitForTimeout(250);
      await checkAllLabels(`34row@${vp.width} assistant-open`);
      await page.evaluate(() => window.AICopilot?.close?.());
      await page.waitForTimeout(150);
    }
  });

  test("F3-2: header row stays sticky at top of grid above all cards after floor-duty thread scrolls the week", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    await page.evaluate(() => {
      const sc = document.querySelector("#editor-root .chrx-grid-scroll");
      sc.scrollTop = 1e6;
    });
    await page.locator('#editor-root .chrx-row[data-row="c_34"] .chrx-vkarta').first().click();
    await expect(page.locator("#woven-dock")).toBeVisible();
    await page.locator('#woven-dock [data-dock-act="thread"]').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: "/tmp/woven-f3-thread-scroll.png" });

    const hdr = await page.evaluate(() => {
      const sc = document.querySelector("#editor-root .chrx-grid-scroll");
      const head = document.querySelector("#editor-root .chrx-row.chrx-row-head");
      const sr = sc.getBoundingClientRect();
      const hr = head.getBoundingClientRect();
      // Sample 5 points across the sticky header bar to ensure header is topmost (no card overlapping it).
      const topHits = [];
      for (const frac of [0.15, 0.35, 0.55, 0.75, 0.9]) {
        const x = hr.left + hr.width * frac;
        const y = hr.top + hr.height * 0.5;
        const topEl = document.elementFromPoint(x, y);
        topHits.push(Boolean(topEl && head.contains(topEl)));
      }
      return {
        scrollTop: Math.round(sc.scrollTop),
        topDelta: Math.round(Math.abs(hr.top - sr.top)),
        headH: Math.round(hr.height),
        allHeaderOnTop: topHits.every(Boolean),
      };
    });
    expect(hdr.headH).toBeGreaterThanOrEqual(32);
    expect(hdr.topDelta, "sticky header must stay pinned to top of scroll container").toBeLessThanOrEqual(2);
    expect(hdr.allHeaderOnTop, "no card may overlap the sticky header after scrolling").toBe(true);
  });

  test("F3-3: 34-row school (30 grade-grouped classes + 3-way split + 4 floor rows) shows ALL 34 rows whole at 1440x900 and 2000x1000", async ({ page }) => {
    for (const vp of [{ width: 1440, height: 900 }, { width: 2000, height: 1000 }]) {
      await page.setViewportSize(vp);
      await loadSynthetic34RowSchool(page);
      if (vp.width === 2000) await page.screenshot({ path: "/tmp/woven-f3-34row-2000.png" });
      const res = await page.evaluate(() => {
        const rows = [...document.querySelectorAll("#editor-root .chrx-row[data-row]:not(.chrx-row-head)")];
        const r33 = rows[32];
        const r34 = rows[33];
        const sc = document.querySelector("#editor-root .chrx-grid-scroll");
        const curtain = document.getElementById("chrx-curtain");
        const sr = sc.getBoundingClientRect();
        const cr = curtain.getBoundingClientRect();
        const lr = r34.getBoundingClientRect();
        return {
          count: rows.length,
          r33Label: r33?.querySelector(".chrx-rowlabel")?.textContent.trim(),
          r34Label: r34?.querySelector(".chrx-rowlabel")?.textContent.trim(),
          r34Height: Math.round(lr.height),
          r34Bottom: Math.round(lr.bottom),
          scrollBottom: Math.round(sr.bottom),
          curtainTop: Math.round(cr.top),
          overflowY: sc.scrollHeight - sc.clientHeight,
        };
      });
      expect(res.count).toBe(34);
      expect(res.r33Label).toBe("3rd Floor");
      expect(res.r34Label).toBe("4th Floor");
      expect(res.r34Height, `4th Floor height at ${vp.width}x${vp.height}`).toBeGreaterThanOrEqual(15);
      expect(res.r34Bottom, `4th Floor must sit above scroll bottom at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(res.scrollBottom + 1);
      expect(res.r34Bottom, `4th Floor must sit above bottom bar at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(res.curtainTop + 1);
    }
  });

  test("F3-4: 3-way split (Urdu / Hindi / Sanskrit) stacks as 3 clean lines in taller row with zero cut letters", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);

    const split3 = await page.evaluate(() => {
      const slot = document.querySelector("#editor-root .chrx-slot--split");
      if (!slot) return null;
      const row = slot.closest(".chrx-row");
      const cards = [...slot.querySelectorAll(".chrx-vkarta")];
      return {
        rowTall: row?.hasAttribute("data-tall"),
        flexDir: getComputedStyle(slot).flexDirection,
        cards: cards.map(c => {
          const l1 = c.querySelector(".chrx-vk-line1");
          const cr = c.getBoundingClientRect();
          return {
            text: l1.textContent.trim(),
            top: Math.round(cr.top),
            height: Math.round(cr.height),
            overflow: l1.scrollWidth > l1.clientWidth + 1,
          };
        }),
      };
    });
    expect(split3).not.toBeNull();
    expect(split3.rowTall).toBe(true);
    expect(split3.flexDir).toBe("column");
    expect(split3.cards.length).toBe(3);
    // Stacked vertically: each card sits below the previous one
    expect(split3.cards[1].top).toBeGreaterThan(split3.cards[0].top);
    expect(split3.cards[2].top).toBeGreaterThan(split3.cards[1].top);
    for (const c of split3.cards) {
      expect(c.overflow, `3-way split card "${c.text}" must not clip horizontally`).toBe(false);
      expect(c.text.length, `3-way split card "${c.text}" must not be cut to 2 chars`).toBeGreaterThanOrEqual(3);
    }
  });
});


test.describe("Woven Stage 1 — FINAL_4 fixes (points 1–2)", () => {
  test("F4-1: ancestors end at top of bottom bar and elementFromPoint hits last row at 1280x800, 1440x900, 2000x1000 across closed/raised/dock/thread states", async ({ page }) => {
    const checkLastRowVisible = async (label, expectScrollToBottom = false) => {
      const res = await page.evaluate((scrollBottom) => {
        const scroller = document.querySelector("#editor-root .chrx-grid-scroll");
        if (scrollBottom && scroller) scroller.scrollTop = scroller.scrollHeight;
        const rows = document.querySelectorAll("#editor-root .chrx-row[data-row]:not(.chrx-row-head)");
        const last = rows[rows.length - 1];
        const r = last.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + Math.min(120, r.width / 2), r.bottom - 3);
        const curtain = document.getElementById("chrx-curtain");
        const dock = document.getElementById("woven-dock");
        const bottomBarTop = (dock && getComputedStyle(dock).display !== "none" && document.body.classList.contains("woven-dock-open"))
          ? Math.min(curtain.getBoundingClientRect().top, dock.getBoundingClientRect().top)
          : curtain.getBoundingClientRect().top;
        const mainBottom = document.querySelector("#chrx-main > main").getBoundingClientRect().bottom;
        const stepBottom = document.querySelector("#step-6").getBoundingClientRect().bottom;
        const rootBottom = document.querySelector("#editor-root").getBoundingClientRect().bottom;
        const bodyBottom = document.querySelector(".chrx-overview-body").getBoundingClientRect().bottom;
        const scrollRect = scroller.getBoundingClientRect();
        return {
          rowCount: rows.length,
          rowBottom: Math.round(r.bottom),
          bottomBarTop: Math.round(bottomBarTop),
          mainBottom: Math.round(mainBottom),
          stepBottom: Math.round(stepBottom),
          rootBottom: Math.round(rootBottom),
          bodyBottom: Math.round(bodyBottom),
          scrollBottom: Math.round(scrollRect.bottom),
          hitInLastRow: Boolean(hit && last.contains(hit)),
          hitDesc: hit ? (hit.tagName + "." + (hit.className || "").toString().slice(0, 40)) : "null",
        };
      }, expectScrollToBottom);
      expect(res.hitInLastRow, label + ": elementFromPoint(x, rowBottom - 3) hit " + res.hitDesc + " (rowBottom=" + res.rowBottom + ", mainBottom=" + res.mainBottom + ", barTop=" + res.bottomBarTop + ")").toBe(true);
      expect(res.scrollBottom, label + ": scroller must not be clipped by main").toBeLessThanOrEqual(res.mainBottom + 1);
      expect(res.rowBottom, label + ": last row must sit above bottom bar").toBeLessThanOrEqual(res.bottomBarTop + 1);
    };

    const viewports = [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
      { width: 2000, height: 1000 },
    ];

    // 1. 34-row school: closed, raised (peek & expanded), dock open, thread open
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(250);
      await checkLastRowVisible(`34row@${vp.width}x${vp.height} closed`, true);
    }

    // Back to 1440x900 for raised tray, dock, and thread states
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(200);
    await page.evaluate(() => window.Curtain?.setState?.("peek", { user: true }));
    await page.waitForTimeout(300);
    await checkLastRowVisible("34row@1440x900 tray-peek", true);

    await page.evaluate(() => window.Curtain?.setState?.("expanded", { user: true }));
    await page.waitForTimeout(300);
    await checkLastRowVisible("34row@1440x900 tray-expanded", true);

    await page.evaluate(() => window.Curtain?.setState?.("collapsed", { user: true }));
    await page.waitForTimeout(300);

    // Dock open (pick a card)
    await page.evaluate(() => { document.querySelector("#editor-root .chrx-grid-scroll").scrollTop = 0; });
    await page.locator("#editor-root .chrx-vkarta").first().click();
    await expect(page.locator("#woven-dock")).toBeVisible();
    await page.waitForTimeout(250);
    await checkLastRowVisible("34row@1440x900 dock-open", true);

    // Thread open
    const threadBtn = page.locator("#woven-dock button", { hasText: /Show thread/i });
    if (await threadBtn.count()) {
      await threadBtn.first().click();
      await page.waitForTimeout(250);
      await checkLastRowVisible("34row@1440x900 thread-open", true);
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);

    // 2. Sample school at all three viewports
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page, { view: null });
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(250);
      await checkLastRowVisible(`sample@${vp.width}x${vp.height} closed`, true);
    }
  });

  test("F4-2: at 1440 and 2000 wide in both schools, every single non-split non-joint card >= 19px high with a teacher shows a teacher name", async ({ page }) => {
    const checkTeachers = async (tag) => {
      const res = await page.evaluate(() => {
        const S = window.APP.school;
        const cards = [...document.querySelectorAll("#editor-root .chrx-vkarta")];
        const missing = [];
        const wrappedWithTeacher = [];
        let checked = 0;
        for (const c of cards) {
          const slot = c.parentElement;
          if (!slot || slot.classList.contains("chrx-slot--split") || slot.classList.contains("chrx-slot--split2")) continue;
          if (c.hasAttribute("data-join")) continue;
          const h = c.getBoundingClientRect().height;
          if (h < 19) continue;
          const lesson = S?._idx?.lessonById?.[c.dataset.lessonId];
          if (!lesson || !(lesson.teacherIds && lesson.teacherIds.length)) continue;
          checked++;
          const l1 = c.querySelector(".chrx-vk-line1");
          const l2 = c.querySelector(".chrx-vk-line2");
          const t1 = l1?.textContent?.trim() || "";
          const t2 = l2?.textContent?.trim() || "";
          if (!t2) missing.push({ t1, h: Math.round(h), w: Math.round(c.getBoundingClientRect().width), fit: l1?.dataset?.fit || "" });
          if (l1?.dataset?.fit === "wrap") wrappedWithTeacher.push({ t1, t2 });
        }
        return { checked, missing: missing.slice(0, 10), wrappedWithTeacher: wrappedWithTeacher.slice(0, 10) };
      });
      expect(res.checked, tag + ": expected >= 20 single cards >= 19px with teachers").toBeGreaterThanOrEqual(20);
      expect(res.missing, tag + ": cards >= 19px with teacher missing teacher name").toEqual([]);
      expect(res.wrappedWithTeacher, tag + ": subject wrapped onto 2 lines instead of showing teacher").toEqual([]);
    };

    // 1. Sample school at 1440 and 2000
    for (const vp of [{ width: 1440, height: 900 }, { width: 2000, height: 1000 }]) {
      await page.setViewportSize(vp);
      await loadDemoSchool(page, { view: null });
      await page.waitForTimeout(250);
      await checkTeachers(`sample@${vp.width}`);
    }

    // 2. 34-row school (with multi-word subjects: Maths Lab, Fn. Hindi, Sleeping Time, Circle Time, Hindi Gram, Kaushal Bodh)
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadSynthetic34RowSchool(page);
    await page.evaluate(() => {
      const S = window.APP.school;
      const extraSubs = [
        { id: "s_mlab", name: "Maths Lab", abbr: "Maths Lab", color: "#2563eb" },
        { id: "s_fhin", name: "Fn. Hindi", abbr: "Fn. Hindi", color: "#059669" },
        { id: "s_slp", name: "Sleeping Time", abbr: "Sleeping Time", color: "#7c3aed" },
        { id: "s_cir", name: "Circle Time", abbr: "Circle Time", color: "#d97706" },
        { id: "s_hgr", name: "Hindi Gram", abbr: "Hindi Gram", color: "#0d9488" },
        { id: "s_kbd", name: "Kaushal Bodh", abbr: "Kaushal Bodh", color: "#db2777" },
      ];
      for (const s of extraSubs) {
        S.subjects.push(s);
        S._idx.subjectById[s.id] = s;
      }
      // Assign these multi-word subjects to the first 6 single lessons so they render in the grid
      let idx = 0;
      for (const l of S.lessons) {
        if (l.classIds?.length === 1 && l.teacherIds?.length >= 1 && idx < extraSubs.length) {
          l.subjectId = extraSubs[idx++].id;
        }
      }
      window.Editor.render(document.getElementById("editor-root"));
    });
    await page.waitForTimeout(250);
    for (const vp of [{ width: 1440, height: 900 }, { width: 2000, height: 1000 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(250);
      await checkTeachers(`34row@${vp.width}`);
    }
  });
});
