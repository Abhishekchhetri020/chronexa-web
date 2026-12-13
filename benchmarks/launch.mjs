// Run against the production build on a local COI server. Explicit allowlist
// only. Never discover files from the filesystem or read private school data.
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { runWasm } from "../tests/fixtures/launch-wasm.js";
import { solve } from "../js/solver/csp_solver.js";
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
      const result = mode !== "Best" ? solve(school, options) :
        await runWasm(page, school, options);
      const negative = ["large_school", "overlap", "overrun"].includes(name);
      if (name === "publisher") {
        // Publishing tests deliberately reference a missing class.
        if (result.status !== "ERROR" || result.stats.placed !== 0) failed = true;
      } else if (result.status === "ERROR" || (negative ? !result.stats.unplaced :
          result.stats.hardConflicts || result.stats.unplaced || !result.assignment?.length)) failed = true;
      console.log(JSON.stringify({ name, mode, ms: Math.round(performance.now() - start), status: result.status, ...result.stats }));
    } catch (error) {
      console.log(JSON.stringify({ name, mode, ms: Math.round(performance.now() - start), error: error.message.split("\n")[0] }));
      if (name !== "publisher" || !error.message.includes("Unknown classId in lesson l3: ghost")) failed = true;
    }
  }
} finally {
  await browser.close();
}
if (failed) process.exitCode = 1;
