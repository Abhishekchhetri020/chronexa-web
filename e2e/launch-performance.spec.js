import { runWasm } from "../tests/fixtures/launch-wasm.js";
import { test, expect } from "@playwright/test";
import { launchSchoolXml } from "../tests/fixtures/launch-school.js";
import { loadDemoSchool } from "./helpers.js";

test("2,800-card overview, scroll, drag, lesson grid, verification and Quick generation", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await loadDemoSchool(page, { view: "overview" });
  const metrics = {};
  const profiler = process.env.LAUNCH_PROFILE && await page.context().newCDPSession(page);
  if (profiler) {
    await profiler.send("Profiler.enable");
    await profiler.send("Profiler.start");
  }
  const time = async name => {
    metrics[name] = await page.evaluate(async action => {
      const start = performance.now();
      if (action === "overview") window.Editor.render(document.querySelector("#editor-root"));
      if (action === "verification") window.dispatchEvent(new CustomEvent("app:verify"));
      if (action === "lessonGrid") document.querySelector(".chrx-pers-tab--grid").click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Math.round(performance.now() - start);
    }, name);
  };
  await page.evaluate(xml => {
    window.APP.school = window.parseTimetableXml.parseText(xml, "launch.xml");
    Object.assign(window.APP.editor, { viewMode: "overview", perspective: "class", selectedClassId: "c0" });
    window.longTasks = [];
    window.taskObserver = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) window.longTasks.push(entry);
    });
    window.taskObserver.observe({ type: "longtask" });
  }, launchSchoolXml());
  await time("overview");
  await expect(page.locator("#editor-root .chrx-grid .chrx-vkarta")).toHaveCount(2800);
  const startTasks = () => page.evaluate(() => performance.now());
  const maxTask = start => page.evaluate(async start => {
    await new Promise(resolve => setTimeout(resolve, 100));
    return Math.round(Math.max(0, ...window.longTasks.filter(t => t.startTime >= start).map(t => t.duration)));
  }, start);
  const scroll = await startTasks();
  const reached = await page.locator(".chrx-grid-scroll").evaluate(async grid => {
    let max = 0;
    for (const pct of [0.25, 0.5, 0.75, 1, 0.5, 0]) {
      grid.scrollTop = (grid.scrollHeight - grid.clientHeight) * pct;
      await new Promise(requestAnimationFrame);
      max = Math.max(max, grid.scrollTop);
    }
    return max;
  });
  expect(reached).toBeGreaterThan(0);
  metrics.maxScrollTask = await maxTask(scroll);
  const box = await page.locator(".chrx-grid .chrx-vkarta").first().boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  const drag = await startTasks();
  await page.mouse.down();
  await page.mouse.move(x + 12, y + 1);
  await expect(page.locator(".chrx-card-ghost")).toBeVisible();
  await page.mouse.move(x + 240, y + 12, { steps: 12 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".chrx-card-ghost")).toHaveCount(0);
  metrics.maxDragTask = await maxTask(drag);
  await time("lessonGrid");
  await expect(page.locator(".chrx-matrix-root.is-inline")).toBeVisible();
  await page.locator(".chrx-matrix-close").click();
  await time("verification");
  await expect(page.locator(".chrx-vpro-panel")).toBeVisible();
  await page.locator(".chrx-vpro-close").click();
  console.log("Launch timings (ms)", metrics);
  if (profiler) {
    const { profile } = await profiler.send("Profiler.stop");
    console.table(profile.nodes.sort((a, b) => b.hitCount - a.hitCount).slice(0, 15)
      .map(({ callFrame, hitCount }) => [callFrame.functionName, callFrame.url.split("/").pop(), callFrame.lineNumber, callFrame.columnNumber, hitCount]));
  }
  const margin = process.env.CI ? 6000 : 2000;
  for (const key of ["overview", "lessonGrid", "verification"]) expect.soft(metrics[key], key).toBeLessThan(margin);
  for (const key of ["maxScrollTask", "maxDragTask"]) expect.soft(metrics[key], key).toBeLessThan(process.env.CI ? 1200 : 300);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:generate")));
  await page.locator("#csu-advanced > summary").click();
  await page.locator('.csu-modebtn[data-mode="generate"]').click();
  await page.locator('.chrx-preset-card[data-preset="fast"]').click();
  const start = Date.now();
  await page.locator("#csu-prelaunch-start").click();
  await expect(page.locator("#csu-result-apply")).toBeVisible({ timeout: 100_000 });
  const placed = await page.locator(".csu-result__tile--ok .csu-result__num").first().innerText();
  const counts = placed.replace(/[^0-9/]/g, "").split("/").map(Number);
  console.log("Quick (ms)", Date.now() - start, placed);
  expect(counts[1]).toBe(2800);
  expect(counts[0]).toBeGreaterThan(0);
});

test("WASM resolves legacy bells and uses only teaching periods", async ({ page }) => {
  await loadDemoSchool(page);
  const school = {
    daysPerWeek: 1, periodsPerDay: 3, classes: [{ id: "c" }], teachers: [{ id: "t" }],
    subjects: [{ id: "s" }, { id: "u" }], classrooms: [], cards: [], settings: {},
    lessons: ["s", "u"].map(id => ({ id, subjectId: id, teacherIds: ["t"], classIds: ["c"], periodsPerWeek: 1 })),
  };
  const options = { timeLimitSec: 10, soft: false };
  const fallback = await runWasm(page, school, options);
  expect(fallback.stats).toMatchObject({ placed: 2, hardConflicts: 0 });
  const bells = [{ id: "other", periods: [{ index: 1 }] },
    { id: "default", periods: [{ label: "1" }, { label: "BREAK" }, { label: "2" }] }];
  const named = await runWasm(page, { ...school, bells, bell: "default" }, options);
  expect(named.assignment.map(c => c.period).sort()).toEqual([1, 3]);
});
