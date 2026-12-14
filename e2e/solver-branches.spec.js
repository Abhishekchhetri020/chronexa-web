import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

test("parallel JS workers explore different timetables and select a complete result", async ({ page }) => {
  const school = JSON.parse(readFileSync(new URL("../benchmarks/small_school.json", import.meta.url)));
  await page.goto("/");
  await page.waitForFunction(() => window.SolverUI?.runMultiBranch);
  const report = await page.evaluate(async school => {
    const NativeWorker = window.Worker;
    const assignments = [];
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          if (data.type === "done") assignments.push(JSON.stringify(data.result.assignment));
        });
      }
    };
    try {
      const source = window.SolverUI.runMultiBranch(school, { seed: 42, timeLimitSec: 2, maxNodes: 20000 }, 3);
      const result = await new Promise((resolve, reject) => source.subscribe(ev => {
        if (ev.type === "done") resolve(ev.result);
        if (ev.type === "error") reject(new Error(ev.message));
      }));
      return { branches: assignments.length, distinct: new Set(assignments).size, stats: result.stats };
    } finally {
      window.Worker = NativeWorker;
    }
  }, school);
  expect(report.branches).toBe(3);
  expect(report.distinct).toBeGreaterThan(1);
  expect(report.stats).toMatchObject({ placed: 39, unplaced: 0, hardConflicts: 0 });
});

test("long Best runs finish a browser CP-SAT pass and preserve complete coverage", async ({ page }) => {
  test.setTimeout(90_000);
  const school = JSON.parse(readFileSync(new URL("../benchmarks/small_school.json", import.meta.url)));
  await page.goto("/");
  await page.waitForFunction(() => window.SolverUI?.run);
  const report = await page.evaluate(async school => {
    const NativeWorker = window.Worker;
    let polished = false;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("cp_sat_worker.js")) {
          this.addEventListener("message", ({ data }) => {
            if (data.type === "done") polished = true;
          });
        }
      }
    };
    try {
      const source = window.SolverUI.run({ school, algorithm: "auto",
        options: { mode: "best", generatorMode: "rebuild", timeLimitSec: 45, seed: 7 } });
      const result = await new Promise((resolve, reject) => source.subscribe(ev => {
        if (ev.type === "done") resolve(ev.result);
        if (ev.type === "error") reject(new Error(ev.message));
      }));
      return { polished, stats: result.stats };
    } finally {
      window.Worker = NativeWorker;
    }
  }, school);
  expect(report.polished).toBe(true);
  expect(report.stats).toMatchObject({ placed: 39, unplaced: 0, hardConflicts: 0 });
});
