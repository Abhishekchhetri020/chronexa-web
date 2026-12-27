import { afterEach, expect, it, vi } from "vitest";
import { SolverUI } from "../js/ui/solver_ui/backend_client.js";
import "../js/ui/solver_ui/multi_branch.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["single worker", 1],
  ["multiple workers", 2],
])("emits only cancelled when a browser worker errors after cancellation (%s)", (_label, branches) => {
  const workers = [];
  vi.stubGlobal("Worker", class {
    constructor() { workers.push(this); }
    postMessage() {}
    terminate() {}
  });

  if (branches === 1) vi.stubGlobal("SolverUI", { ...SolverUI, runMultiBranch: undefined });
  const source = branches === 1
    ? SolverUI.run({ school: {} })
    : SolverUI.runMultiBranch({}, {}, branches);
  const events = [];
  source.subscribe(event => events.push(event));
  expect(workers).toHaveLength(branches);

  source.cancel();
  for (const worker of workers) worker.onerror({ message: "late worker error" });

  expect(events).toEqual([{ type: "cancelled" }]);
});

it("cancels the backend job when the cloud watchdog expires", async () => {
  vi.useFakeTimers();
  const cloudUrl = "https://mock-cloud-watchdog.example";
  vi.stubGlobal("CHRONEXA_BACKEND_URL", cloudUrl);
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const fetchMock = vi.fn(async url => ({
    ok: true,
    json: async () => url.endsWith("/solve/start") ? { jobId: "slow-job" } : { state: "running" },
  }));
  vi.stubGlobal("fetch", fetchMock);
  const events = [];
  SolverUI.run({ school: {}, algorithm: "cloud", options: { timeLimitSec: 1 } })
    .subscribe(event => events.push(event));
  await vi.advanceTimersByTimeAsync(0);
  expect(events).toEqual([expect.objectContaining({ type: "progress" })]);

  clock.mockReturnValue(65_000);
  await vi.advanceTimersByTimeAsync(1000);

  expect(fetchMock).toHaveBeenCalledWith(`${cloudUrl}/solve/cancel/slow-job`, { method: "POST" });
  expect(events.at(-1)).toMatchObject({ type: "error", message: "The online search took too long and stopped.", cloudError: true });
});

// The cloud and CP-SAT runs start from a quick browser draft. Several seeds
// race, so one that leaves a lesson out cannot cause a minutes-long search.
const draftSchool = { classes: [{ id: "c" }], lessons: [{ id: "L", classIds: ["c"], periodsPerWeek: 120 }], cards: [] };
const draftOf = (placed, total = 120) => ({
  assignment: Array.from({ length: placed }, (_, i) => ({ lessonId: "L", day: 0, period: i + 1 })),
  stats: { placed, unplaced: total - placed },
});
// answers: seed -> lessons placed, "error", or "never" (still searching).
async function sentDraft(answers, options = {}, cores = 8) {
  const workers = [];
  vi.stubGlobal("navigator", { hardwareConcurrency: cores });
  vi.stubGlobal("Worker", class {
    constructor() { workers.push(this); }
    postMessage({ options: o }) {
      this.seed = o.seed;
      const answer = answers[o.seed];
      if (answer === "never") return;
      queueMicrotask(() => this.onmessage({ data: answer === "error"
        ? { type: "error", message: "boom" } : { type: "done", result: draftOf(answer) } }));
    }
    terminate() { this.stopped = true; }
  });
  vi.stubGlobal("CHRONEXA_BACKEND_URL", "https://mock-cloud-draft.example");
  const sent = new Promise(resolve => vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (url.endsWith("/solve/start")) resolve(JSON.parse(init.body));
    return { ok: true, json: async () => url.endsWith("/solve/start") ? { jobId: "j" } : { state: "running" } };
  })));
  const source = SolverUI.run({ school: draftSchool, algorithm: "cloud", options: { mode: "generate", timeLimitSec: 60, ...options } });
  source.subscribe(() => {});
  const body = await sent;
  const running = workers.filter(w => !w.stopped).length;
  source.cancel();
  return { seeds: workers.map(w => w.seed), running, rows: body.school.solverDraft.length };
}

it.each([
  ["the first complete draft wins and stops the rest", { 7: 119, 1: "never", 2: 120, 3: "never" }, {}, 8, [7, 1, 2, 3], 120],
  ["the fullest draft is used when none is complete", { 7: 90, 1: 119, 2: 100, 3: "error" }, {}, 8, [7, 1, 2, 3], 119],
  ["a failed draft sends no hints", { 7: "error" }, {}, 2, [7], 0],
  ["a seed the caller chose runs alone", { 5: 119 }, { seed: 5 }, 8, [5], 119],
  ["one core is left for the page", { 7: 119, 1: 120 }, {}, 3, [7, 1], 120],
])("draft for CP-SAT: %s", async (_name, answers, options, cores, seeds, rows) => {
  expect(await sentDraft(answers, options, cores)).toEqual({ seeds, rows, running: 0 });
});

// Quick on a large school: attempts[n] holds the lessons placed by the n-th
// race of seeds; cpsat is the second stage's answer.
async function quickLarge(attempts, cpsat, total = 600) {
  const school = { classes: [{ id: "c" }], lessons: [{ id: "L", classIds: ["c"], periodsPerWeek: total }], cards: [] };
  const races = [];
  let cpsatRuns = 0;
  vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
  vi.stubGlobal("crossOriginIsolated", true);
  vi.stubGlobal("WebAssembly", { promising: () => {} });
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  vi.stubGlobal("Worker", class {
    constructor(url) { this.cpsat = String(url).includes("cp_sat_worker"); }
    postMessage({ options }) {
      let data;
      if (this.cpsat) { cpsatRuns++; data = cpsat; }
      else {
        let race = races.findIndex(limit => limit === options.timeLimitSec);
        if (race < 0) race = races.push(options.timeLimitSec) - 1;
        data = { type: "done", result: { status: "FEASIBLE", ...draftOf(attempts[race], total) } };
      }
      queueMicrotask(() => this.onmessage({ data }));
    }
    terminate() {}
  });
  const source = SolverUI.run({ school, algorithm: "auto",
    options: { preset: "fast", mode: "best", generatorMode: "rebuild", timeLimitSec: 30 } });
  const end = await new Promise(resolve => source.subscribe(ev => {
    if (ev.type === "done" || ev.type === "error") resolve(ev);
  }));
  return { type: end.type, placed: end.result?.stats.placed, races: races.length, cpsatRuns };
}

const failed = { type: "error", message: "CP-SAT found no solution" };
it.each([
  ["hands over the first complete draft", [1200], failed, { placed: 1200, races: 1, cpsatRuns: 0 }, 1200],
  ["searches again when the short draft is incomplete", [1190, 1200], failed, { placed: 1200, races: 2, cpsatRuns: 0 }, 1200],
  ["keeps the usual first search at 500 to 1000 lessons", [600], failed, { placed: 600, races: 1, cpsatRuns: 0 }],
  ["races seeds twice when that search is incomplete", [570, 590, 600], failed, { placed: 600, races: 3, cpsatRuns: 0 }],
  ["keeps the fullest draft when CP-SAT fails", [570, 590, 580], failed, { placed: 590, races: 3, cpsatRuns: 1 }],
  ["keeps the fullest draft when CP-SAT places fewer", [570, 590, 595], { type: "done", result: draftOf(500, 600) }, { placed: 595, races: 3, cpsatRuns: 1 }],
])("Quick on a large school %s", async (_name, attempts, cpsat, expected, total) => {
  expect(await quickLarge(attempts, cpsat, total)).toEqual({ type: "done", ...expected });
});

// "Generate in cloud" makes no draft of its own, so it must send the timetable on screen.
it("a cloud-only run sends the timetable on screen as its starting hint", async () => {
  const cloudUrl = "https://mock-cloud-start.example";
  vi.stubGlobal("CHRONEXA_BACKEND_URL", cloudUrl);
  let sent;
  const started = new Promise(resolve => vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (url.endsWith("/solve/start")) { sent = JSON.parse(init.body).school; resolve(); }
    return { ok: true, json: async () => url.endsWith("/solve/start") ? { jobId: "j" } : { state: "running" } };
  })));
  const school = {
    lessons: [{ id: "A", periodsPerWeek: 1 }, { id: "D", periodsPerWeek: 2, lessonLength: 2 }],
    cards: [{ lessonId: "A", day: 0, period: 1, locked: true }, { lessonId: "D", day: 1, period: 3 }, { lessonId: "D", day: 1, period: 4 }],
  };
  const source = SolverUI.run({ school, algorithm: "cloud", options: { cloudOnly: true, timeLimitSec: 60 } });
  source.subscribe(() => {});
  await started;
  source.cancel();
  expect(sent.solverDraft).toEqual([{ lessonId: "A", day: 0, period: 1 }, { lessonId: "D", day: 1, period: 3 }]);
  // Locks still travel with the cards, not with the hints.
  expect(sent.cards.map(c => [c.lessonId, c.period, !!c.locked])).toEqual([["A", 1, true], ["D", 3, false]]);
});
