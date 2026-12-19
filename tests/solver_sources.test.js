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
  expect(events.at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("exceeded 64s") });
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
