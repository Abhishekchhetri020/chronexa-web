import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// "More" in the side panel once opened under the list beside it: on the screen, but cut off.
const hidden = () => {
  const out = [];
  for (const b of document.querySelectorAll(".pg-more[open] > .pg-more-list button")) {
    const list = b.parentElement;
    if (list.scrollHeight > list.clientHeight + 1) b.scrollIntoView({ block: "nearest" });
    const r = b.getBoundingClientRect();
    for (const x of [r.left + 3, r.left + r.width / 2, r.right - 3])
      if (!b.contains(document.elementFromPoint(x, r.top + r.height / 2))) { out.push(b.textContent.trim()); break; }
  }
  return out;
};

for (const size of [{ width: 1440, height: 800 }, { width: 1366, height: 768 }, { width: 1152, height: 640 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }])
  test(`every More menu can be read and clicked, ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size);
    await loadDemoSchool(page);
    page.setDefaultTimeout(8000);
    let seen = 0;
    for (const kind of ["teachers", "classes", "subjects", "rooms", "lessons", "students", "bells", "rules"]) {
      await page.evaluate(k => window.ChrxPages.open(k), kind);
      await page.waitForTimeout(150);
      const rows = page.locator(".pg-main [data-go=\"pick\"]:visible");
      if (await rows.count()) { await rows.last().click(); await page.waitForTimeout(100); }
      const all = page.locator("#chrx-page .pg-more > summary:visible");
      for (let i = 0; i < await all.count(); i++) for (const block of ["start", "center", "end"]) {
        await all.nth(i).evaluate((n, b) => n.scrollIntoView({ block: b }), block);
        await all.nth(i).click();
        await page.waitForTimeout(250);
        expect(await page.evaluate(hidden), `${kind}, More ${i + 1}, scrolled to ${block}`).toEqual([]);
        await all.nth(i).click();
        seen++;
      }
      await page.evaluate(() => window.ChrxPages.close());
    }
    expect(seen).toBeGreaterThan(5);
  });
