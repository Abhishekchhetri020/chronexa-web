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
