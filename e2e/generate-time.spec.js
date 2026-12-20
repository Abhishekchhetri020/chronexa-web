import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

test("the result says how long the whole run took, not just its last stage", async ({ page }) => {
  await loadDemoSchool(page, { view: null });
  // A stand-in solver: three seconds of work whose last stage reports 0.1 s.
  await page.evaluate(() => SolverUI.Progress.open({
    source: {
      mode: "browser",
      subscribe(send) {
        const timer = setTimeout(() => send({ type: "done", result: { status: "FEASIBLE", assignment: [], violations: [], stats: { placed: 5, unplaced: 0, durationMs: 100 } } }), 3000);
        return () => clearTimeout(timer);
      },
      cancel() {}, pause() {}, resume() {},
    },
    timeLimitSec: 60, totalLessons: 5, mode: "generate",
    onDone: (result, ctx) => SolverUI.Result.open({ result, school: APP.school, mode: ctx.mode }),
  }));
  await expect(page.locator(".csu-result")).toContainText(/Finished in [34]s/, { timeout: 15_000 });
});
