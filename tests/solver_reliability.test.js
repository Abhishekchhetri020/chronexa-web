import { afterEach, expect, it, vi } from "vitest";
import { cloudSessionResult, coversAllLessons } from "../js/ui/solver_ui/result_checks.js";
import { SolverUI } from "../js/ui/solver_ui/backend_client.js";
import "../js/ui/solver_ui/multi_branch.js";
import "../js/ui/solver_ui/result_panel.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const double = { id: "lab", periodsPerWeek: 2, periodsPerCard: 2 };
const mixed = { id: "math", periodsPerWeek: 3, cardPatterns: [[1, 2], [1, 1, 1]] };
const school = { lessons: [double, mixed], cards: [] };
const start = { lessonId: "lab", day: 1, period: 1, classroomId: "room" };
const tail = { ...start, period: 2 };
const single = { lessonId: "math", day: 0, period: 1, span: 1 };
const pair = { ...single, day: 2, span: 2 };
const cloud = { assignment: [start, tail, single, pair], stats: { placed: 3, unplaced: 0 } };

it("converts cloud period rows once, keeping explicit pattern rows and rooms", () => {
  const result = cloudSessionResult(school, cloud);
  expect(result.assignment).toEqual([start, single, pair]);
  expect(cloudSessionResult(school, result)).toBe(result);
  expect(cloud.assignment).toHaveLength(4);
  expect(coversAllLessons(school, result.assignment)).toBe(true);
});

it.each([{ period: 3 }, { day: 2 }, { classroomId: "other" }, { lessonId: "math" }])(
  "rejects ambiguous double tails %j", change => {
    expect(cloudSessionResult(school, { ...cloud, assignment: [start, { ...tail, ...change }, single, pair] })).toBeNull();
  });

it("checks lesson identities and spans even when total counts match", () => {
  expect(coversAllLessons(school, [start, start, pair])).toBe(false);
  expect(coversAllLessons(school, [start, single, single])).toBe(false);
  expect(coversAllLessons(school, [start, single, { ...single, day: 1 }, { ...single, day: 2 }])).toBe(true);
});

function fakeWorkers() {
  const workers = [];
  vi.stubGlobal("Worker", class {
    constructor() { workers.push(this); }
    postMessage(message) { this.options = message.options; }
    terminate() { this.stopped = true; }
    done(score) {
      this.onmessage({ data: { type: "done", result: { status: "FEASIBLE", assignment: [start],
        stats: { placed: 1, unplaced: 0, hardConflicts: 0, softScore: score } } } });
    }
  });
  return workers;
}

const quick = { mode: "generate", generatorMode: "rebuild", timeLimitSec: 30, seed: 0 };
it("keeps full searches available until a complete Quick candidate passes verification", () => {
  const workers = fakeWorkers();
  const events = [];
  const collectViolations = vi.fn().mockReturnValueOnce([{ severity: "hard" }]).mockReturnValue([]);
  vi.stubGlobal("VerificationPro", { collectViolations });
  SolverUI.runMultiBranch({ lessons: [double] }, quick, 3).subscribe(e => events.push(e));
  expect(workers.map(w => w.options.seed)).toEqual([0, 7919, 15838]);
  expect(workers.map(w => w.options.timeLimitSec)).toEqual([30, 7.5, 30]);
  workers[1].done(-30);
  expect(events).toHaveLength(0);
  workers[0].done(-40);
  workers[2].done(-20);
  expect(events).toHaveLength(1);
  expect(events[0].result.stats.softScore).toBe(-40);
  expect(workers.every(w => w.stopped)).toBe(true);
});

it("runs every branch for locked cards and gives the higher score priority in progress and results", () => {
  const workers = fakeWorkers();
  const events = [];
  SolverUI.runMultiBranch({ lessons: [double], cards: [{ ...start, locked: true }] }, quick, 2)
    .subscribe(e => events.push(e));
  expect(workers[1].options.timeLimitSec).toBe(30);
  for (const [i, w] of workers.entries()) {
    w.onmessage({ data: { type: "progress", placed: 1, softScore: -20 + i } });
  }
  expect(events.at(-1).softScore).toBe(-19);
  workers[1].done(-19);
  workers[0].done(-20);
  expect(events.at(-1).result.stats.softScore).toBe(-19);
});

it.each(["clash", "skipped", "duplicate"])("does not silently apply a full result with a %s", reason => {
  vi.stubGlobal("VerificationPro", { countHardConflicts: () => reason === "clash" ? 1 : 0 });
  const onApply = vi.fn();
  const result = { status: "FEASIBLE", assignment: [start, single, reason === "duplicate" ? single : pair],
    stats: { placed: 3, unplaced: 0, hardConflicts: 0, unenforcedRelations: reason === "skipped" ? ["a_64"] : [] } };
  SolverUI.Result.open({ school, result, onApply });
  expect(document.querySelector("#csu-result-title").textContent).toContain("Review timetable");
  if (reason === "skipped") expect(document.querySelector("#csu-result-status").textContent).toContain("a_64");
  document.querySelector("#csu-result-close").click();
  expect(onApply).not.toHaveBeenCalled();
});

it("keeps an unavailable verifier distinct from zero conflicts", () => {
  vi.stubGlobal("VerificationPro", { collectViolations() { throw new Error("offline"); } });
  const onApply = vi.fn();
  SolverUI.Result.open({ school, result: cloudSessionResult(school, cloud), onApply });
  expect(document.querySelector("#csu-result-status").textContent).toContain("Verification unavailable");
  document.querySelector("#csu-result-close").click();
  expect(onApply).not.toHaveBeenCalled();
});

it("shows missing cards separately from collisions in a JS partial result", () => {
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  SolverUI.Result.open({ school, result: {
    assignment: [start], status: "TIMEOUT",
    stats: { placed: 1, unplaced: 2, hardConflicts: 2, unplacedInHardConflicts: 2 },
  } });
  expect(document.querySelector("#csu-result-status").textContent).toContain("No conflicts");
  expect(document.querySelector("#csu-result-title").textContent).toContain("1 of 3 placed");
  document.querySelector("#csu-result-close").click();
});

it("normalizes doubles on the actual asynchronous cloud response path", async () => {
  vi.stubGlobal("CHRONEXA_BACKEND_URL", "https://mock-cloud.example");
  vi.stubGlobal("fetch", vi.fn(async url => ({
    ok: true, json: async () => url.endsWith("/solve/start") ? { jobId: "test" }
      : { state: "done", result: { ...cloud, stats: { ...cloud.stats, cardPatternVersion: 1 } } },
  })));
  const source = SolverUI.run({ school, algorithm: "cloud", options: { timeLimitSec: 1 } });
  const result = await new Promise((resolve, reject) => source.subscribe(event => {
    if (event.type === "done") resolve(event.result);
    if (event.type === "error") reject(new Error(event.message));
  }));
  expect(result.assignment).toEqual([start, single, pair]);
});

it("says when an online job is waiting for its turn", async () => {
  vi.stubGlobal("CHRONEXA_BACKEND_URL", "https://mock-cloud.example");
  vi.stubGlobal("fetch", vi.fn(async url => ({
    ok: true, json: async () => url.endsWith("/solve/start") ? { jobId: "test" } : { state: "running", queued: true, progress: {} },
  })));
  const source = SolverUI.run({ school, algorithm: "cloud", options: { timeLimitSec: 1 } });
  const event = await new Promise(resolve => source.subscribe(e => { if (e.type === "progress") resolve(e); }));
  expect(event.queued).toBe(true);
  source.cancel();
});

it("compares two fast drafts on larger devices before stopping full searches", () => {
  const workers = fakeWorkers();
  const events = [];
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  SolverUI.runMultiBranch({ lessons: [double] }, quick, 4).subscribe(e => events.push(e));
  expect(workers.map(w => w.options.timeLimitSec)).toEqual([30, 7.5, 7.5, 30]);
  workers[1].done(-1000);
  expect(events).toHaveLength(0);
  workers[2].done(-10);
  expect(events[0].result.stats.softScore).toBe(-10);
  expect(workers.every(w => w.stopped)).toBe(true);
});

const balanced = { ...quick, preset: "balanced", timeLimitSec: 90 };
it("stops Balanced on the first verified Good score, ignoring late workers", () => {
  const workers = fakeWorkers(), events = [];
  const collectViolations = vi.fn().mockReturnValueOnce([{ severity: "hard" }]).mockReturnValue([]);
  vi.stubGlobal("VerificationPro", { collectViolations });
  SolverUI.runMultiBranch({ lessons: [double] }, balanced, 8).subscribe(e => events.push(e));
  expect(workers.map(w => !!w.options.repairOnPlateau)).toEqual([false, false, true, true, true, true, true, true]);
  workers[2].done(-1);
  expect(events).toHaveLength(0);
  workers[4].done(-100);
  workers[7].done(-10);
  expect(events).toHaveLength(1);
  expect(events[0].result.stats.softScore).toBe(-100);
  expect(workers.every(w => w.stopped)).toBe(true);
});

it("compares Fair Balanced candidates before cancelling the long searches", () => {
  const workers = fakeWorkers(), events = [];
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  SolverUI.runMultiBranch({ lessons: [double] }, balanced, 5).subscribe(e => events.push(e));
  workers[3].done(-600);
  workers[2].done(-500);
  expect(events).toHaveLength(0);
  workers[4].done(-550);
  expect(events[0].result.stats.softScore).toBe(-500);
  expect(workers.every(w => w.stopped)).toBe(true);
});

it("keeps Balanced searching on poor, missing and unverified scores", () => {
  const workers = fakeWorkers(), events = [];
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  SolverUI.runMultiBranch({ lessons: [double] }, balanced, 5).subscribe(e => events.push(e));
  workers[2].done(-2000);
  workers[3].done(-3000);
  workers[4].done(NaN);
  expect(events).toHaveLength(0);
  workers[0].done(-50);
  expect(events[0].result.stats.softScore).toBe(-50);
});

it.each([{warmStart:true}, {deterministic:true}, {maxNodes:1000}, {mode:"improve"}, {useLNS:true}])(
  "leaves nonstandard Balanced searches unchanged for %o", overrides => {
    const workers = fakeWorkers();
    vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
    const source = SolverUI.runMultiBranch({ lessons: [double] }, {...balanced, ...overrides}, 4);
    workers[2].done(-1);
    expect(workers.every(w => !w.options.repairOnPlateau && !w.stopped)).toBe(true);
    source.cancel();
  }
);

it.each(["balanced", "best"])("waits for every %s branch if nobody places all lessons", preset => {
  const workers = fakeWorkers(), events = [];
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  SolverUI.runMultiBranch({ lessons: [double] }, { ...balanced, preset }, 8)
    .subscribe(e => events.push(e));
  for (const [i, worker] of workers.entries()) {
    expect(events).toHaveLength(0);
    expect(workers.every(w => !w.stopped)).toBe(true);
    worker.onmessage({ data: { type: "done", result: {
      status: "PARTIAL", assignment: [],
      stats: { placed: 0, unplaced: 1, hardConflicts: 1, softScore: -10 + i },
    } } });
  }
  expect(events).toHaveLength(1);
  expect(events[0].result.stats.softScore).toBe(-3);
  expect(workers.every(w => w.stopped)).toBe(true);
});

it.each([
  ["balanced", 25, 2],
  ["best", 300, 4],
  ["best", 75, 4],
])("uses the %s preset independently of a %i second time limit", (preset, timeLimitSec, full) => {
  const workers = fakeWorkers(), events = [];
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  SolverUI.runMultiBranch({ lessons: [double] }, { ...balanced, preset, timeLimitSec }, 8)
    .subscribe(e => events.push(e));
  expect(workers.filter(w => !w.options.repairOnPlateau)).toHaveLength(full);
  expect(workers.every(w => w.options.timeLimitSec === timeLimitSec)).toBe(true);
  workers[7].done(-10);
  expect(events).toHaveLength(1);
  expect(workers.every(w => w.stopped)).toBe(true);
});

it.each(["custom", undefined])("does not infer Balanced from a 90s budget with preset %s", preset => {
  const workers = fakeWorkers();
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  const source = SolverUI.runMultiBranch({ lessons: [double] }, { ...balanced, preset }, 4);
  workers[3].done(-10);
  expect(workers.every(w => !w.stopped && !w.options.repairOnPlateau)).toBe(true);
  source.cancel();
});
