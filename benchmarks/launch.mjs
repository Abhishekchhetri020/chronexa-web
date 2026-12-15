// Run against the production build on a local COI server. Explicit allowlist
// only. Never discover files from the filesystem or read private school data.
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { runWasm } from "../tests/fixtures/launch-wasm.js";
import { solve, resolveSolverBells, __test_internals } from "../js/solver/csp_solver.js";
import { fixtureSchool } from "../tests/fixtures/school.js";
import { electiveSchool } from "../tests/fixtures/elective_school.mjs";
import { patternSchool, parallelPatternSchool, alternatePatternWarmStart, infeasiblePatternLockSchool } from "../tests/fixtures/card-patterns.js";

const mode = process.argv[2];
const preset = {
  Quick: { timeLimitSec: 30, complexity: "normal", conditions: "draft" },
  Balanced: { timeLimitSec: 90, complexity: "large", conditions: "relax" },
  Best: { timeLimitSec: 300, complexity: "huge", conditions: "strict" },
}[mode];
if (!preset) throw new Error("Usage: node benchmarks/launch.mjs Quick|Balanced|Best [fixture ...]");
let failed = false;
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
try {
  const page = await browser.newPage({ serviceWorkers: "block" });
  await page.goto("http://localhost:" + (process.env.E2E_PORT || 4173));
  await page.waitForFunction(() => window.parseTimetableXml && crossOriginIsolated);
  const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const xml = file => page.evaluate(({ file, text }) => {
    const s = window.parseTimetableXml.parseText(text, file);
    delete s._idx;
    return s;
  }, { file, text: read(file) });
  const fixtures = {
    demo: () => xml("sample-school.xml"),
    docsDemo: () => xml("docs/demo_sample-school.xml"),
    parity: () => JSON.parse(read("tests/fixtures/parity-school.json")),
    parallel: () => xml("tests/fixtures/parallel-subgroups.xml"),
    elective: electiveSchool,
    publisher: fixtureSchool,
    ...Object.fromEntries(["small_school", "medium_school", "large_school", "large_school_realistic", "relations_micro"]
      .map(name => [name, () => JSON.parse(read("benchmarks/" + name + ".json"))])),
    fixed: () => patternSchool("fixed"),
    oneDouble: () => patternSchool("one-double"),
    twoDoubles: () => patternSchool("two-doubles"),
    parallelPattern: parallelPatternSchool,
    alternate: alternatePatternWarmStart,
    overlap: () => infeasiblePatternLockSchool("overlap"),
    overrun: () => infeasiblePatternLockSchool("overrun"),
  };
  for (const [name, load] of Object.entries(fixtures)) {
    if (process.argv.length > 3 && !process.argv.slice(3).includes(name)) continue;
    const school = await load();
    const options = { ...preset, seed: 7, soft: true, mode: "generate", useIterativeRepair: true };
    const start = performance.now();
    try {
      const result = process.env.LAUNCH_PIPELINE === "1" ? await runPipeline(page, school, mode, preset.timeLimitSec) :
        mode !== "Best" ? solve(school, options) :
        await runWasm(page, school, options);
      const ms = Math.round(performance.now() - start);
      if (process.env.LAUNCH_PIPELINE === "1" && result.assignment?.length) {
        // Replay both builds with the same scoring code, outside the timer.
        // A skipped occurrence would make the comparison misleading.
        if (!school.lessons.some(l => l.cardPatterns?.length)) {
          const input = resolveSolverBells({ ...school, cards: [] });
          const model = __test_internals.buildModel(input);
          const replay = __test_internals.scorePlacement(model, { cards: result.assignment });
          result.stats.replayPlaced = replay.placedCount;
          if (replay.placedCount === result.assignment.length) result.stats.replayScore = replay.score;
        }
        result.stats.verifiedHard = await page.evaluate(({ school, cards }) =>
          window.VerificationPro.collectViolations({ ...school, cards })
            .filter(issue => issue.severity === "hard").length, { school, cards: result.assignment });
      }
      const negative = ["large_school", "overlap", "overrun"].includes(name);
      if (name === "publisher") {
        // Publishing tests deliberately reference a missing class.
        if (result.status !== "ERROR" || result.stats.placed !== 0) failed = true;
      } else if (result.status === "ERROR" || (negative ? !result.stats.unplaced :
          result.stats.hardConflicts || result.stats.unplaced || !result.assignment?.length)) failed = true;
      console.log(JSON.stringify({ name, mode, ms, status: result.status, ...result.stats }));
    } catch (error) {
      console.log(JSON.stringify({ name, mode, ms: Math.round(performance.now() - start), error: error.message.split("\n")[0] }));
      if (name !== "publisher" || !error.message.includes("Unknown classId in lesson l3: ghost")) failed = true;
    }
  }
} finally {
  await browser.close();
}
if (failed) process.exitCode = 1;

// Exercise the same production dispatcher as Generate, including worker startup,
// multi-branch selection and the optional CP-SAT second stage. Local only.
async function runPipeline(page, school, mode, timeLimitSec) {
  return page.evaluate(({ school, mode, timeLimitSec }) => new Promise((resolve, reject) => {
    const best = mode === "Best";
    const source = window.SolverUI.run({
      school, algorithm: best ? "auto" : "browser",
      options: { mode: best ? "best" : "generate", generatorMode: "rebuild", timeLimitSec },
    });
    const phases = [];
    const timer = setTimeout(() => {
      source.cancel();
      reject(new Error("Pipeline exceeded benchmark deadline"));
    }, (timeLimitSec * 1.4 + 30) * 1000);
    source.subscribe(ev => {
      if (ev.type === "phase") phases.push(ev.phase);
      if (ev.type === "done") {
        clearTimeout(timer);
        resolve({ ...ev.result, stats: { ...ev.result.stats, pipeline: source.mode, phases, branches: source.branches } });
      } else if (ev.type === "error") {
        clearTimeout(timer);
        reject(new Error(ev.message));
      }
    });
  }), { school, mode, timeLimitSec });
}
