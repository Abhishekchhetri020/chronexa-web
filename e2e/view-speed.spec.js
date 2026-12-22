import { test, expect } from "@playwright/test";

const open = async page => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.SolverConstraints && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
  await page.waitForTimeout(800);
};
const show = (page, view) => page.locator(`.chrx-slim-tabs [data-view=${view}]`).click();
const clashes = page => page.locator('#editor-root .chrx-vkarta[data-halo="red"]').count();

test("changing text does not restyle the whole page", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "counts styled elements through Chrome's own trace");
  await open(page);
  const cdp = await page.context().newCDPSession(page), events = [];
  cdp.on("Tracing.dataCollected", e => events.push(...e.value));
  await cdp.send("Tracing.start", { categories: "devtools.timeline", transferMode: "ReportEvents" });
  await page.evaluate(() => { document.getElementById("editor-unplaced-count").textContent = "Test"; return document.body.offsetHeight; });
  const done = new Promise(r => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end"); await done;
  const most = Math.max(0, ...events.filter(e => e.name === "UpdateLayoutTree").map(e => e.args.elementCount || 0));
  const all = await page.locator("#editor-root *").count();
  expect(all).toBeGreaterThan(3000);
  // A rule such as ".a:has(.b) .c" on the page frame makes this every element.
  expect(most).toBeLessThan(all / 4);
});

test("switching views does not check every card for clashes again", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const real = window.SolverConstraints.checkPlacement; window.checks = 0;
    window.SolverConstraints.checkPlacement = (...a) => { window.checks++; return real(...a); };
  });
  await show(page, "teacher"); await show(page, "class");
  await page.waitForTimeout(600);
  const first = await page.evaluate(() => window.checks);
  await show(page, "teacher"); await show(page, "subject"); await show(page, "class");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.checks)).toBe(first);
});

test("a change made anywhere still updates the clashes in every view", async ({ page }) => {
  await open(page);
  await show(page, "teacher"); await show(page, "class");
  const start = await clashes(page); // the sample school has a few of its own
  const chip = await page.locator("#chrx-clash").textContent();
  // Close a teacher's whole week directly in the data, with no notice to the editor.
  const taught = await page.evaluate(() => {
    const S = window.APP.school, t = S._idx.lessonById[S.cards[0].lessonId].teacherIds[0];
    window.before = S._idx.teacherById[t].timeOff;
    S._idx.teacherById[t].timeOff = Array.from({ length: 7 }, () => Array(12).fill(2)); window.tid = t;
    return S.cards.filter(c => S._idx.lessonById[c.lessonId].teacherIds.includes(t)).length;
  });
  expect(taught).toBeGreaterThan(0);
  await show(page, "teacher");
  expect(await clashes(page)).toBeGreaterThan(start);
  await show(page, "class");
  expect(await clashes(page)).toBeGreaterThan(start);
  await expect(page.locator("#chrx-clash")).not.toHaveText(chip);
  await page.evaluate(() => { window.APP.school._idx.teacherById[window.tid].timeOff = window.before; });
  await show(page, "teacher"); await show(page, "class");
  expect(await clashes(page)).toBe(start);
  await expect(page.locator("#chrx-clash")).toHaveText(chip);
});

test("clash marks stay when the window changes size", async ({ page }) => {
  await open(page);
  await show(page, "teacher"); await show(page, "class");
  const start = await clashes(page);
  expect(start).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1200, height: 760 }); await page.waitForTimeout(400);
  expect(await clashes(page)).toBe(start);
});

test("names and rows fit the same on a first visit and a later one", async ({ page }) => {
  await open(page);
  await page.mouse.move(0, 0);
  const look = () => page.evaluate(() => [...document.querySelectorAll("#editor-root .chrx-vkarta")].map(e => {
    const l = e.querySelector(".chrx-vk-line1"), r = e.getBoundingClientRect();
    return [e.dataset.lessonId, l.textContent, getComputedStyle(l).fontSize, r.x, r.y, r.width, r.height].join("|");
  }));
  for (const size of [{ width: 1440, height: 900 }, { width: 1180, height: 720 }]) {
    await page.setViewportSize(size); await page.waitForTimeout(400);
    const seen = {};
    for (const round of [1, 2]) for (const view of ["teacher", "subject", "class"]) {
      await show(page, view); await page.waitForTimeout(250);
      const now = await look();
      if (round === 1) seen[view] = now; else expect(now).toEqual(seen[view]);
    }
  }
});
