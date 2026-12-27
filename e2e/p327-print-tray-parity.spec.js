import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test.describe("p327 print preview & 390px tray parity (items 1, 3, 5, 8)", () => {
  test("dark mode print preview preserves crisp dark ink on light paper at 1440px and 390px", async ({ page }) => {
    await page.addInitScript(() => {
      try { localStorage.setItem("chronexa.theme", "dark"); } catch {}
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);
    await page.evaluate(() => {
      document.documentElement.setAttribute("data-theme", "dark");
      window.dispatchEvent(new CustomEvent("app:print-preview"));
    });
    await page.locator(".chrx-preview-overlay.is-open .chrx-pivot-datacell").first().waitFor({ timeout: 10_000 });

    const desktopCheck = await page.evaluate(() => {
      function parseRgb(str) {
        const m = String(str || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [255, 255, 255];
      }
      function relLum([r, g, b]) {
        const c = [r, g, b].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      }
      function contrast(fg, bg) {
        const l1 = relLum(parseRgb(fg));
        const l2 = relLum(parseRgb(bg));
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return (hi + 0.05) / (lo + 0.05);
      }

      const pageEl = document.querySelector(".chrx-preview-page");
      const pageBg = getComputedStyle(pageEl).backgroundColor;
      const subjEl = document.querySelector('.chrx-pivot-datacell [data-chrx-el="subject"]');
      const teachEl = document.querySelector('.chrx-pivot-datacell [data-chrx-el="teacher"]');
      const tdEl = subjEl ? subjEl.closest("td.chrx-pivot-datacell") : null;
      const cellBg = tdEl ? getComputedStyle(tdEl).backgroundColor : pageBg;
      const effectiveBg = cellBg && !cellBg.includes("0, 0, 0, 0") && cellBg !== "transparent" ? cellBg : pageBg;

      return {
        theme: document.documentElement.getAttribute("data-theme"),
        pageBg,
        effectiveBg,
        subjColor: subjEl ? getComputedStyle(subjEl).color : null,
        teachColor: teachEl ? getComputedStyle(teachEl).color : null,
        subjContrast: subjEl ? contrast(getComputedStyle(subjEl).color, effectiveBg) : 0,
        teachContrast: teachEl ? contrast(getComputedStyle(teachEl).color, effectiveBg) : 0,
      };
    });

    expect(desktopCheck.theme).toBe("dark");
    expect(desktopCheck.subjContrast).toBeGreaterThanOrEqual(7);
    expect(desktopCheck.teachContrast).toBeGreaterThanOrEqual(7);

    // Check 390px dark print preview too: headers must not overlap, toolbar stays compact, and sheet keeps legible width
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);

    const mobilePrint = await page.evaluate(() => {
      const bar = document.querySelector(".chrx-preview-controls");
      const barRect = bar.getBoundingClientRect();
      const doc = document.querySelector(".chrx-preview-doc");
      const pageEl = document.querySelector(".chrx-preview-page");
      const ths = [...document.querySelectorAll(".chrx-preview-page thead th")].map((th) => {
        const r = th.getBoundingClientRect();
        return { text: th.textContent.trim(), x: r.x, y: r.y, w: r.width, right: r.x + r.width, sw: th.scrollWidth, cw: th.clientWidth };
      });
      const overlaps = [];
      for (let i = 1; i < ths.length; i++) {
        if (Math.abs(ths[i - 1].y - ths[i].y) < 20 && ths[i - 1].right > ths[i].x + 1.5) {
          overlaps.push([ths[i - 1].text, ths[i].text, ths[i - 1].right, ths[i].x]);
        }
      }
      return {
        barHeight: barRect.height,
        pageWidth: pageEl.getBoundingClientRect().width,
        docScrollWidth: doc.scrollWidth,
        docClientWidth: doc.clientWidth,
        overlaps,
      };
    });

    expect(mobilePrint.barHeight).toBeLessThanOrEqual(150);
    expect(mobilePrint.pageWidth).toBeGreaterThanOrEqual(700);
    expect(mobilePrint.overlaps).toEqual([]);
  });

  test("class print cell centres bold subject, shows full bottom-right teacher, and has no focus outline", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loadDemoSchool(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
    await page.getByRole("combobox", { name: "Report template" }).selectOption("class");
    await page.locator(".chrx-preview-overlay.is-open .chrx-pivot-datacell").first().waitFor({ timeout: 10_000 });

    const layoutCheck = await page.evaluate(() => {
      const cells = [...document.querySelectorAll(".chrx-pivot-datacell")];
      const monP1 = cells.find((td) => td.textContent.includes("Maths") && td.textContent.includes("Barkha"));
      const anyOutline = cells.filter((td) => {
        const cs = getComputedStyle(td);
        return cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
      }).length;

      let subjInfo = null;
      let teachInfo = null;
      if (monP1) {
        const cb = monP1.getBoundingClientRect();
        const subj = monP1.querySelector('[data-chrx-el="subject"]');
        const teach = monP1.querySelector('[data-chrx-el="teacher"]');
        const sb = subj.getBoundingClientRect();
        const tb = teach.getBoundingClientRect();
        subjInfo = {
          text: subj.textContent.trim(),
          weight: Number(getComputedStyle(subj).fontWeight),
          centerOffset: Math.abs((sb.x + sb.width / 2) - (cb.x + cb.width / 2)),
          sbRight: sb.right,
          tbLeft: tb.left,
          overlapWithTeacher: !(sb.right <= tb.left || sb.bottom <= tb.top || tb.bottom <= sb.top),
        };
        teachInfo = {
          text: teach.textContent.trim(),
          sw: teach.scrollWidth,
          cw: teach.clientWidth,
          rightGap: Math.abs(cb.right - tb.right),
          centerOffsetRight: (tb.x + tb.width / 2) - (cb.x + cb.width / 2),
          belowSubject: tb.top >= sb.bottom - 1,
        };
      }
      return { anyOutline, foundMonP1: !!monP1, subjInfo, teachInfo };
    });

    expect(layoutCheck.anyOutline).toBe(0);
    expect(layoutCheck.foundMonP1).toBe(true);
    expect(layoutCheck.subjInfo.weight).toBeGreaterThanOrEqual(600);
    expect(layoutCheck.subjInfo.centerOffset).toBeLessThanOrEqual(6);
    expect(layoutCheck.subjInfo.overlapWithTeacher).toBe(false);
    expect(layoutCheck.teachInfo.text).toBe("Ms. Barkha");
    expect(layoutCheck.teachInfo.sw).toBeLessThanOrEqual(layoutCheck.teachInfo.cw + 1);
    expect(layoutCheck.teachInfo.centerOffsetRight).toBeGreaterThan(0);
    expect(layoutCheck.teachInfo.belowSubject).toBe(true);
  });

  test("390px bottom bar and peek unplaced tray avoid truncation and clipping", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loadDemoSchool(page);

    // 1) Collapsed bottom bar with 0 unplaced shows full heading & count with 44px + and toggle (duplicate entity mini-icons removed on phone)
    const collapsed = await page.evaluate(() => {
      const h3 = document.querySelector("#chrx-curtain-handle h3");
      const count = document.getElementById("pending-count");
      const ents = document.getElementById("chrx-bottom-entities");
      const add = document.querySelector("#chrx-curtain .cx-add-lesson");
      const toggle = document.getElementById("chrx-curtain-toggle");
      const hr = h3.getBoundingClientRect();
      const cr = count.getBoundingClientRect();
      const ar = add.getBoundingClientRect();
      const tr = toggle.getBoundingClientRect();
      return {
        text: h3.textContent.replace(/\s+/g, " ").trim(),
        entsHidden: getComputedStyle(ents).display === "none",
        h3ScrollW: h3.scrollWidth,
        h3ClientW: h3.clientWidth,
        countScrollW: count.scrollWidth,
        countClientW: count.clientWidth,
        countRight: cr.right,
        toggleLeft: tr.left,
        toggleRight: tr.right,
        headOverlap: hr.right > ar.left + 1 || ar.right > tr.left + 1,
      };
    });
    expect(collapsed.entsHidden).toBe(true);

    expect(collapsed.h3ScrollW).toBeLessThanOrEqual(collapsed.h3ClientW + 1);
    expect(collapsed.countScrollW).toBeLessThanOrEqual(collapsed.countClientW + 1);
    expect(collapsed.headOverlap).toBe(false);
    expect(collapsed.toggleRight).toBeLessThanOrEqual(390);

    // 2) Unplace cards so the curtain opens to peek: verify cards & all 5 tabs including Classroom fit cleanly
    await page.evaluate(() => {
      const S = window.APP.school;
      const cards = S.cards || [];
      for (let i = 0; i < 3 && cards.length; i++) cards.pop();
      document.dispatchEvent(new CustomEvent("editor:place"));
      if (window.Editor && window.Editor.render) window.Editor.render(document.querySelector(".chrx-editor"));
      const pend = document.getElementById("pending-strip-root");
      if (window.PendingStrip?.render) window.PendingStrip.render(pend);
      if (window.Curtain?.setState) window.Curtain.setState("peek");
      if (window.Curtain?.refresh) window.Curtain.refresh();
    });
    await page.waitForTimeout(300);

    const peek = await page.evaluate(() => {
      const curtain = document.getElementById("chrx-curtain");
      const toolbar = document.querySelector(".chrx-pending-toolbar");
      const scroll = document.querySelector(".chrx-pending-scroll");
      const count = document.getElementById("pending-count");
      const ents = document.getElementById("chrx-bottom-entities");
      const h3 = document.querySelector("#chrx-curtain-handle h3");
      const tabs = [...document.querySelectorAll(".chrx-pending-tab")].map((b) => {
        const r = b.getBoundingClientRect();
        return { text: b.textContent.trim(), x: r.x, right: r.right, sw: b.scrollWidth, cw: b.clientWidth };
      });
      const cards = [...document.querySelectorAll(".chrx-vk-pending")].map((c) => {
        const r = c.getBoundingClientRect();
        return { width: r.width, height: r.height, top: r.top, bottom: r.bottom };
      });
      const tbRect = toolbar.getBoundingClientRect();
      const scRect = scroll.getBoundingClientRect();
      const crRect = curtain.getBoundingClientRect();
      return {
        state: curtain.getAttribute("data-state"),
        countNonzero: curtain.getAttribute("data-count-nonzero"),
        curtainH: crRect.height,
        scrollHeight: scRect.height,
        h3ScrollW: h3.scrollWidth,
        h3ClientW: h3.clientWidth,
        countScrollW: count.scrollWidth,
        countClientW: count.clientWidth,
        headOverlap: h3.getBoundingClientRect().right > document.querySelector("#chrx-curtain .cx-add-lesson").getBoundingClientRect().left + 1,
        tbRight: tbRect.right,
        tabs,
        cardCount: cards.length,
        firstCardVisibleH: cards[0] ? Math.min(cards[0].bottom, scRect.bottom) - Math.max(cards[0].top, scRect.top) : 0,
      };
    });

    expect(peek.state).toBe("peek");
    expect(peek.countNonzero).toBe("1");
    expect(peek.h3ScrollW).toBeLessThanOrEqual(peek.h3ClientW + 1);
    expect(peek.countScrollW).toBeLessThanOrEqual(peek.countClientW + 1);
    expect(peek.headOverlap).toBe(false);
    expect(peek.scrollHeight).toBeGreaterThanOrEqual(55);
    expect(peek.cardCount).toBeGreaterThan(0);
    expect(peek.firstCardVisibleH).toBeGreaterThanOrEqual(28);
    const classroomTab = peek.tabs.find((t) => t.text === "Classroom");
    expect(classroomTab).toBeTruthy();
    expect(classroomTab.sw).toBeLessThanOrEqual(classroomTab.cw + 1);
    expect(classroomTab.right).toBeLessThanOrEqual(peek.tbRight + 1);
  });
});
