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
