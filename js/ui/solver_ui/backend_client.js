import { classesNoGapsOn } from "../../solver/constraints.js";
import { schedulingView } from "../../solver/weekday_bells.js";
import { cloudSessionResult, preferDraft, verifiedComplete, scheduleCost, workloadMetrics, startingPoint } from "./result_checks.js";
/* Chronexa Solver — Backend client + browser-worker adapter.
 *
 * Public API:
 *   SolverUI.run({ school, options, algorithm, onFallback }) -> Source
 *     algorithm:  "browser" | "cloud"
 *     options:    SolveRequest.options (timeLimitSec, seed, verbose, ...)
 *     onFallback: optional callback fired iff a cloud run had to fall back
 *
 *   Source = {
 *     subscribe(handler) -> unsubscribe
 *     cancel()
 *     pause(), resume()                  // visual freeze only — see SOLVER_UI.md
 *     mode: "browser" | "cloud"
 *   }
 *
 *   Handler events:
 *     { type: "progress", iter, softScore, hardConflicts, backtracks?, durationMs }
 *     { type: "done",     result: SolveResponse }
 *     { type: "error",    message }
 *
 * Cloud path (wave-3):
 *   1. POST `${CHRONEXA_BACKEND_URL}/solve/start` → { jobId }
 *   2. setInterval(1000) → GET `/solve/status/:jobId` → { state, progress, result?, error? }
 *      state ∈ "queued" | "running" | "done" | "cancelled" | "error"
 *   3. cancel() → POST `/solve/cancel/:jobId`
 *
 * Backward compat:
 *   If `/solve/start` returns 404 (older backend, sync-only), we fall back to
 *   the legacy `POST /solve` + 750ms synthesized heartbeat path. The Source
 *   contract is identical either way.
 */
import { applyRunConditions } from "../../solver/run_conditions.js";

import { betterPatternResult, expectedCardCount, generatorCardModes, blockSchool } from "../../solver/card_patterns.js";

(function (global) {
  "use strict";

  const HEARTBEAT_MS = 750;
  const POLL_MS = 1000;
  const POLL_FAILURE_LIMIT = 5;
  const DEFAULT_TIMEOUT_MS = 90_000;

  // Worker path is hardcoded relative to the page root (not the script/bundle).
  // This works because the app is always served from the repo root via GitHub
  // Pages or a static server. If the deploy path changes, update the URL in
  // runBrowserSingle() below.

  function makeSubscribable() {
    const listeners = new Set();
    return {
      subscribe(h) { listeners.add(h); return () => listeners.delete(h); },
      emit(ev) { for (const h of listeners) { try { h(ev); } catch (e) { console.error(e); } } },
    };
  }

  // -------- browser worker source -----------------------------------------
  function runBrowserSingle(school, options) {
    const sub = makeSubscribable();
    let paused = false;
    let buf = [];
    let cancelled = false;
    let lastResult = null;
    let lastSnapshot = null; // best mid-run placement (Accept-partial)

    // new URL(..., import.meta.url) lets Vite bundle the worker graph as its
    // own hashed chunk (cache-busting via the hash, no ?v= needed).
    const worker = new Worker(new URL("../../solver/worker.js", import.meta.url), { type: "module" });

    worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (cancelled) return;
      if (paused && m.type === "progress") { buf.push(m); return; }
      if (m.type === "done") {
        lastResult = m.result;
        sub.emit({ type: "done", result: m.result });
        worker.terminate();
      } else if (m.type === "error") {
        sub.emit({ type: "error", message: m.message || "worker error" });
        worker.terminate();
      } else if (m.type === "progress") {
        if (m.snapshot && m.snapshot.assignment &&
            (!lastSnapshot || (m.snapshot.placed || 0) > lastSnapshot.placed)) {
          lastSnapshot = m.snapshot;
        }
        sub.emit(m);
      }
    };
    worker.onerror = (e) => {
      if (cancelled) return;
      sub.emit({ type: "error", message: (e && e.message) || "worker error" });
    };

    worker.postMessage({ type: "solve", school, options, seed: options.seed });

    return {
      mode: "browser",
      subscribe: sub.subscribe,
      getPartial() {
        if (lastResult) return lastResult;
        if (!lastSnapshot) return null;
        return {
          status: "PARTIAL",
          partial: true,
          assignment: lastSnapshot.assignment,
          stats: {
            placed: lastSnapshot.placed,
            unplaced: lastSnapshot.unplaced,
            hardConflicts: lastSnapshot.unplaced,
            unplacedInHardConflicts: lastSnapshot.unplaced,
            softScore: 0,
            durationMs: 0,
          },
          violations: [],
        };
      },
      cancel() {
        cancelled = true;
        try { worker.terminate(); } catch {}
        sub.emit({ type: "cancelled" });
      },
      pause()  { paused = true; },
      resume() {
        paused = false;
        const tail = buf; buf = [];
        if (tail.length) sub.emit(tail[tail.length - 1]);
      },
    };
  }

  function runBrowser(school, options) {
    // Use multi-branch parallel solving when available (loaded from
    // multi_branch.js). Falls back to single worker for environments
    // without multi-branch support (e.g. missing script, single-core).
    if (global.SolverUI && global.SolverUI.runMultiBranch) {
      const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
      // Leave room for the editor. Starting eight identical-sized worker
      // models costs more than the search itself on small timetables.
      const count = expectedCardCount(school);
      const limit = count <= 64 ? 2 : count <= 400 ? 4 : 8;
      const branches = Math.max(1, Math.min(cores - 1, limit));
      if (branches === 1 || options.deterministic) return runBrowserSingle(school, options);
      console.debug(`[solver] Using multi-branch parallel solving: ${branches} branches`);
      return global.SolverUI.runMultiBranch(school, options, branches);
    }
    return runBrowserSingle(school, options);
  }

  // -------- in-browser WASM CP-SAT source ---------------------------------
  // Runs the full OR-Tools CP-SAT portfolio in a Web Worker via the committed
  // static WASM build (js/solver/wasm/cp_sat_worker.js). Requires the page to
  // be cross-origin isolated (COOP/COEP — provided by sw.js).
  function runWasm(school, options) {
    // The bundled pthread runtime transfers shared memory even with one worker.
    if (!global.crossOriginIsolated || typeof SharedArrayBuffer === "undefined" || typeof WebAssembly.promising !== "function") {
      return runBrowser(school, options);
    }
    const sub = makeSubscribable();
    let cancelled = false;
    let finished = false;
    // Deliberately a plain path string, NOT new URL(import.meta.url): the
    // Emscripten pthread runtime under wasm/dist must stay un-bundled, so
    // the whole wasm/ subtree is copied verbatim into the build output.
    const url = "js/solver/wasm/cp_sat_worker.js?v=" + (window.APP_VER || "");
    const timeLimitSec = Math.max(1, Number(options && options.timeLimitSec) || 90);
    const watchdogMs = Math.ceil(timeLimitSec * 1300);
    let worker;
    try {
      worker = new Worker(url, { type: "module" });
    } catch (e) {
      // Worker construction failed — surface as an error source.
      return {
        mode: "wasm",
        subscribe: sub.subscribe,
        cancel() {}, pause() {}, resume() {},
        _err: setTimeout(() => sub.emit({ type: "error", message: "WASM worker failed to start: " + ((e && e.message) || e) }), 0),
      };
    }

    function finish(ev) {
      if (finished || cancelled) return;
      finished = true;
      clearTimeout(watchdog);
      sub.emit(ev);
      try { worker.terminate(); } catch {}
    }

    // This watchdog must live in the parent page, not inside cp_sat_worker.js.
    // If OR-Tools/JSPI wedges inside solver.solve(), the worker event loop is
    // blocked and its own setTimeout cannot fire. The parent can still kill
    // the stuck worker and let Best mode fall back to the JS draft.
    const watchdog = setTimeout(() => {
      finish({
        type: "error",
        message: "WASM solver watchdog timed out (> " + (timeLimitSec * 1.3).toFixed(1) + "s). Falling back to the draft timetable.",
      });
    }, watchdogMs);

    worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (cancelled || finished) return;
      if (m.type === "done") {
        finish({ type: "done", result: m.result });
      } else if (m.type === "error") {
        finish({ type: "error", message: m.message || "wasm worker error" });
      } else if (m.type === "progress") {
        sub.emit(m);
      } else if (m.type === "log") {
        try { console.debug("[wasm-cp-sat]", m.line); } catch {}
      }
    };
    worker.onerror = (e) => finish({ type: "error", message: (e && e.message) || "wasm worker error" });
    worker.postMessage({ type: "solve", school, options });

    return {
      mode: "wasm",
      subscribe: sub.subscribe,
      cancel() {
        if (finished || cancelled) return;
        cancelled = true;
        clearTimeout(watchdog);
        try { worker.terminate(); } catch {}
        sub.emit({ type: "cancelled" });
      },
      pause()  {},
      resume() {},
    };
  }

  // -------- occurrence drafts for large CP-SAT searches -----------------
  function usePlacementDraft(school, options, threshold = 1000) {
    const { addUnplaced, improveOnly } = generatorCardModes(options);
    if (options.warmStart || options.improve || improveOnly || addUnplaced || options.preservePlaced ||
        options.mode === "improve" || options.deterministic ||
        (options.timeLimitSec || 60) < 30) return false;
    const explicitRebuild = options.mode === "generate" || options.generatorMode === "rebuild";
    if (!explicitRebuild && (school.cards || []).some(c => c?.day != null && c?.period != null)) return false;
    return expectedCardCount(school) > threshold;
  }

  function lockedCardInput(school) {
    return { ...school, cards: (blockSchool(school).cards || []).filter(card => card && card.locked) };
  }

  // A short browser draft for CP-SAT to start from. One unlucky seed can leave
  // a lesson out, and CP-SAT may then search for minutes to place it. So race
  // a few seeds side by side: the first complete draft wins and stops the
  // rest, otherwise the fullest one is used. A seed the caller chose runs alone.
  const DRAFT_SEEDS = [7, 1, 2, 3];
  const RETRY_SEEDS = [11, 4, 5, 6];
  function startPlacementDraft(school, options, draftSeeds = DRAFT_SEEDS,
    timeLimitSec = Math.min(8, (options.timeLimitSec || 60) * 0.12)) {
    const input = lockedCardInput(school);
    const cores = (typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 4;
    const seeds = options.seed != null ? [options.seed] : draftSeeds.slice(0, Math.max(1, cores - 1));
    const sub = makeSubscribable();
    const placedIn = (result) => result?.stats?.placed || 0;
    const runs = seeds.map(seed => runBrowserSingle(
      input, { ...options, seed, timeLimitSec, useIterativeRepair: true, optimizeQuality: true }));
    let waiting = runs.length;
    let best = null;       // fullest finished draft, as its "done" event
    let shown = 0;         // highest count reported, so the number never drops
    let finished = false;

    function finish(ev) {
      finished = true;
      for (const run of runs) run.cancel();
      sub.emit(ev);
    }
    for (const run of runs) run.subscribe(ev => {
      if (finished) return;
      if (ev.type === "progress") {
        const placed = ev.snapshot?.placed ?? ev.placed ?? 0;
        if (runs.length > 1 && placed < shown) return;
        shown = placed;
        sub.emit(ev);
        return;
      }
      waiting--;
      if (ev.type === "done") {
        if (ev.result?.stats?.unplaced === 0 || ev.result?.capacityIssues?.length) { finish(ev); return; }
        if (!best || placedIn(ev.result) > placedIn(best.result)) best = ev;
      }
      if (!waiting) finish(best || ev);
    });

    return {
      mode: "browser",
      subscribe: sub.subscribe,
      getPartial() {
        return runs.map(run => run.getPartial()).filter(Boolean)
          .reduce((top, partial) => (placedIn(partial) > placedIn(top) ? partial : top), null);
      },
      cancel() { if (!finished) finish({ type: "cancelled" }); },
      pause() { for (const run of runs) run.pause(); },
      resume() { for (const run of runs) run.resume(); },
    };
  }

  // -------- two-stage "Best" source (JS draft -> WASM-CP-SAT) -------------
  //
  // Phase markers (consumed by SolverUI.Progress.setPhase in progress_modal.js):
  //   { type: "phase", phase: "validating" }   -- emitted before stage 1 starts
  //   { type: "phase", phase: "drafting"   }   -- emitted when stage 1 begins
  //   { type: "phase", phase: "polishing"  }   -- emitted when stage 2 begins
  //   { type: "phase", phase: "applying"   }   -- emitted right before "done"
  function runTwoStage(school, options) {
    const sub = makeSubscribable();
    let cancelled = false;
    let stage2 = null;
    const budget = Math.max(15, options.timeLimitSec || 60);
    // Quick on a large school hands over the first complete draft. CP-SAT often
    // needs longer than Quick's whole budget there, so it is the last resort.
    const raceFirst = usePlacementDraft(school, options);
    const quickLarge = options.preset === "fast" && usePlacementDraft(school, options, 500);
    const useDraft = quickLarge || raceFirst;
    // A busy computer can cut a short draft off. Try other searches for longer.
    const retries = quickLarge ? [() => startPlacementDraft(school, options, RETRY_SEEDS, budget * (raceFirst ? 0.6 : 0.4))] : [];
    if (quickLarge && !raceFirst) retries.unshift(() => startPlacementDraft(school, options));
    const started = performance.now();
    const isColdGenerate = options.mode === "generate" && !options.warmStart && !options.improve && options.generatorMode !== "add_unplaced";
    const hasWarmCards = !isColdGenerate && Array.isArray(school.cards) && school.cards.some((c) => c && c.day != null && c.period != null);
    // Adaptive draft budget: the JS solver reaches a good draft in seconds,
    // so give it clamp(totalCards/500, 1, 5)s and leave the rest to the
    // CP-SAT polish (which does the real quality work).
    const totalCards = expectedCardCount(school) || (school.lessons || []).length || 1;
    // A one-second draft can finish placement without any time for
    // exchanges. Charge the extra search to the shared run budget.
    const compact = totalCards <= 500 && classesNoGapsOn(school);
    const t1 = hasWarmCards
      ? Math.min(15, budget)
      : compact ? (options.preset !== "fast" && budget >= 15 ? Math.min(4, budget / 4) : Math.min(8, budget / 2)) : Math.min(5, Math.max(1, Math.round(totalCards / 500)));
    let draft = null;

    // Brief validating tick so the UI shows the breadcrumb moving. The actual
    // validation is the school-shape check inside runBrowser/runWasm; this
    // marker just gives the user feedback that the pipeline acknowledged.
    queueMicrotask(() => {
      if (!cancelled) sub.emit({ type: "phase", phase: "validating" });
      // Move into drafting on the next frame so the validating chip is
      // visible for at least one paint cycle (otherwise it flashes by).
      setTimeout(() => {
        if (!cancelled) sub.emit({ type: "phase", phase: "drafting" });
      }, 80);
    });

    let stage1 = raceFirst ? startPlacementDraft(school, options) : runBrowser(school, {
      ...options,
      timeLimitSec: t1,
      optimizeQuality: options.optimizeQuality ?? (compact || undefined),
      warmStart: hasWarmCards || options.warmStart,
      useIterativeRepair: true,
    });
    const placedIn = (result) => result?.stats?.placed || 0;
    stage1.subscribe(function onDraft(ev) {
      if (cancelled) return;
      if (ev.type === "progress") { sub.emit({ ...ev, stage: 1 }); return; }
      if (ev.type === "error" && !useDraft) { sub.emit({ type: "error", message: "draft failed: " + ev.message }); return; }
      if (ev.type !== "done" && ev.type !== "error") return;
      if (!draft || placedIn(ev.result) >= placedIn(draft)) draft = ev.result;
      const draftComplete = verifiedComplete(school, draft, global.VerificationPro || global.VerificationPanelPro);
      // Quick returns its complete draft. Longer Best runs give CP-SAT the
      // remaining budget, and so do small schools whose teacher workload still
      // has room to improve.
      const dm = draftComplete && Array.isArray(draft?.assignment) ? workloadMetrics(school, draft.assignment) : null;
      const needsWorkloadPolish = !!(dm && totalCards <= 500 && budget >= 15 &&
        (dm.overLimitDays > 0 || dm.teachersWithMultiGaps > 0 || dm.teacherIdle > 4));
      const polish = (options.mode === "best" && budget >= 45) ||
        (options.preset !== "fast" && needsWorkloadPolish);
      if (!draftComplete && retries.length && !draft?.capacityIssues?.length) {
        stage1 = retries.shift()();
        stage1.subscribe(onDraft);
        return;
      }
      if (draft?.capacityIssues?.length || (draftComplete && !polish && (quickLarge || !useDraft || draft.stats.strategy === "recurring"))) {
        sub.emit({ type: "phase", phase: "applying" });
        sub.emit({ type: "done", result: draft });
        return;
      }
      // Machine drafts are occurrence starts and are only hints. Keep actual
      // user locks separate and let CP-SAT validate even a full JS draft.
      let seeded = { ...lockedCardInput(school), solverDraft: startingPoint(school, draft) };
      if (!useDraft) {
        const origLocked = new Set(seeded.cards.map(c => `${String(c.lessonId).replace(/#\d+$/, "")}|${c.day}|${c.period}`));
        const { addUnplaced: isAddUnplaced } = generatorCardModes(options);
        const cards = draft?.assignment
          ? draft.assignment.map(a => {
              const baseId = String(a.lessonId).replace(/#\d+$/, "");
              const locked = isAddUnplaced || !!a.locked || origLocked.has(`${baseId}|${a.day}|${a.period}`) || origLocked.has(`${a.lessonId}|${a.day}|${a.period}`);
              return { lessonId: a.lessonId, day: a.day, period: a.period, classroomId: a.classroomId, ...(a.span ? { span: a.span } : {}), locked };
            })
          : (options.mode === "generate" ? seeded.cards : school.cards || []);
        seeded = { ...school, cards };
      }
      // Stage 1 finished → transition to "polishing" before kicking off stage 2.
      sub.emit({ type: "phase", phase: "polishing" });
      // Charge actual worker startup and draft time to the same budget.
      const remaining = Math.max(1, budget - (performance.now() - started) / 1000 - (totalCards <= 500 ? 1.5 : 3));
      stage2 = runWasm(seeded, { ...options, ...(!useDraft ? { improve: true } : {}), timeLimitSec: remaining });
      stage2.subscribe((ev2) => {
        if (cancelled) return;
        if (ev2.type === "progress") { sub.emit({ ...ev2, stage: 2 }); }
        else if (ev2.type === "done") {
          sub.emit({ type: "phase", phase: "applying" });
          const polished = cloudSessionResult(school, ev2.result) || ev2.result;
          if (draftComplete) {
            const chosen = preferDraft(school, draft, polished, global.VerificationPro || global.VerificationPanelPro)
              ? draft : polished;
            sub.emit({ type: "done", result: chosen });
            return;
          }
          if (useDraft) {
            const fuller = quickLarge && placedIn(draft) > placedIn(polished);
            sub.emit({ type: "done", result: fuller ? draft : polished });
            return;
          }
          // The legacy Improve pipeline protects the user's placement count.
          const dp = (draft && draft.stats && draft.stats.placed) || 0;
          const pp = (polished && polished.stats && polished.stats.placed) || 0;
          const { improveOnly: isImproveOnly } = generatorCardModes(options);
          if (isImproveOnly) {
            // Native soft scores have different scales. Compare the same
            // daily-load and gap objective on both assignments.
            const safe = pp >= dp && !polished?.stats?.unenforcedRelations?.length &&
              Array.isArray(polished?.assignment) && scheduleCost(school, polished.assignment) <=
                scheduleCost(school, draft?.assignment || []);
            sub.emit({ type: "done", result: safe ? polished : draft });
          } else {
            const hasPatterns = school.lessons.some(lesson => lesson.cardPatterns?.length);
            const preferPolished = hasPatterns ? betterPatternResult(polished, draft, school) : pp >= dp;
            sub.emit({ type: "done", result: preferPolished ? polished : draft });
          }
        }
        else if (ev2.type === "error") {
          // An unverified machine draft cannot be returned as a CP-SAT result.
          // Quick promises a draft, so it shows the fullest one with its gaps.
          if (useDraft && !draftComplete && !(quickLarge && placedIn(draft))) { sub.emit(ev2); return; }
          sub.emit({ type: "phase", phase: "applying" });
          sub.emit({ type: "done", result: draft });
        }
      });
    });

    return {
      mode: "auto",
      subscribe: sub.subscribe,
      // The refiner sends no drafts of its own, so the draft it started from stands.
      getPartial() { return stage2?.getPartial?.() || draft || stage1.getPartial?.() || null; },
      cancel() { cancelled = true; try { stage1.cancel(); } catch {} try { stage2 && stage2.cancel(); } catch {} sub.emit({ type: "cancelled" }); },
      pause()  {}, resume() {},
    };
  }

  // -------- cloud (HTTP) source -------------------------------------------

  /**
   * Legacy sync /solve + 750ms synthesized heartbeat path. Used when the
   * backend doesn't yet expose /solve/start (we get a 404 on first attempt).
   */
  function runCloudSyncFallback(baseUrl, school, options, sub, t0) {
    const ctl = new AbortController();
    let cancelled = false;
    let paused = false;
    let pausedSnap = null;
    let lastIter = 0;
    const timeLimitMs = Math.max(1000, (options && options.timeLimitSec ? options.timeLimitSec : 60) * 1000);

    const heartbeat = setInterval(() => {
      if (cancelled) return;
      const dt = performance.now() - t0;
      lastIter += Math.max(1, Math.round(timeLimitMs / 200));
      const ev = {
        type: "progress",
        iter: lastIter,
        softScore: 0,
        hardConflicts: 0,
        durationMs: Math.round(dt),
      };
      if (paused) { pausedSnap = ev; return; }
      sub.emit(ev);
    }, HEARTBEAT_MS);

    const timeout = setTimeout(() => {
      if (cancelled) return;
      try { ctl.abort(); } catch {}
    }, DEFAULT_TIMEOUT_MS + timeLimitMs);

    const finished = fetch(baseUrl + "/solve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ school: blockSchool(schedulingView(school)), options }),
      signal: ctl.signal,
    })
      .then(r => r.ok ? r.json() : r.json().then(b => Promise.reject(new Error(b.error || ("HTTP " + r.status)))))
      .then(result => {
        if (cancelled) return;
        sub.emit({ type: "done", result });
      })
      .catch(err => {
        if (cancelled) return;
        const msg = (err && err.name === "AbortError") ? "timeout" : ((err && err.message) || String(err));
        sub.emit({ type: "error", message: msg });
      })
      .finally(() => {
        clearInterval(heartbeat);
        clearTimeout(timeout);
      });

    return {
      cancel() {
        cancelled = true;
        try { ctl.abort(); } catch {}
        clearInterval(heartbeat);
        clearTimeout(timeout);
        sub.emit({ type: "cancelled" });
      },
      pause()  { paused = true; },
      resume() { paused = false; if (pausedSnap) { sub.emit(pausedSnap); pausedSnap = null; } },
      _done: finished,
    };
  }

  /** Async /solve/start + /solve/status polling. */
  function runCloudAsync(baseUrl, school, options, sub, t0, onPollFailure) {
    let stopped = false;
    let paused = false;
    let pausedSnap = null;
    let jobId = null;
    let pollTimer = null;
    let cancelInFlight = false;
    let pollRequest = null;
    let pollFailures = 0;
    // Job-level watchdog: a saturated backend can accept the job and then
    // crawl. If neither done nor error arrives well past the solve budget,
    // stop polling, retire the cloud job and surface the timeout.
    const jobBudgetMs = Math.max(60_000, ((options && options.timeLimitSec) || 60) * 4000 + 60_000);

    function stopPolling() {
      stopped = true;
      clearInterval(pollTimer);
      pollRequest?.abort();
    }

    function cancelJob() {
      if (!jobId || cancelInFlight) return;
      cancelInFlight = true;
      fetch(`${baseUrl}/solve/cancel/${encodeURIComponent(jobId)}`, { method: "POST" })
        .catch(() => {});
    }

    function poll() {
      if (stopped) return;
      // Never stack requests: a slow backend answering in >1s otherwise
      // accumulates hung fetches until the per-origin connection pool is
      // exhausted and NO poll ever resolves again (observed on HF Spaces
      // under concurrent solves — progress froze with no error).
      if (pollRequest) return;
      if (performance.now() - t0 > jobBudgetMs) {
        stopPolling();
        cancelJob();
        sub.emit({ type: "error", message: "The online search took too long and stopped.", cloudError: true });
        return;
      }
      const ctl = pollRequest = new AbortController();
      const timeout = setTimeout(() => ctl.abort(), 8000);
      fetch(`${baseUrl}/solve/status/${encodeURIComponent(jobId)}`, {
        method: "GET",
        signal: ctl.signal,
      })
        .then(r => {
          if (r.status === 404) throw new Error("status-404");
          if (!r.ok) return r.text().then(t => Promise.reject(new Error(t || ("HTTP " + r.status))));
          return r.json();
        })
        .then(snap => {
          if (stopped) return;
          const p = snap.progress || {};
          pollFailures = 0;
          // The time allowed for the job counts from its turn, not the queue.
          if (snap.queued) t0 = performance.now();
          const ev = {
            type: "progress",
            queued: snap.queued === true,
            iter: p.iter | 0,
            placed: p.placed,
            totalCards: p.totalCards,
            softScore: p.softScore | 0,
            hardConflicts: p.hardConflicts | 0,
            backtracks: (p.backtracks | 0) || undefined,
            durationMs: p.durationMs | 0,
          };
          if (paused) { pausedSnap = ev; }
          else { sub.emit(ev); }
          if (stopped) return;
          if (snap.state === "done") {
            stopPolling();
            sub.emit({ type: "done", result: snap.result });
          } else if (snap.state === "error") {
            stopPolling();
            sub.emit({ type: "error", message: snap.error || "backend error" });
          } else if (snap.state === "cancelled") {
            stopPolling();
            sub.emit({ type: "error", message: "job was cancelled on the backend" });
          }
        })
        .catch(err => {
          if (stopped) return;
          // A successful poll resets the retry budget. A missing job cannot recover.
          pollFailures++;
          if (pollFailures < POLL_FAILURE_LIMIT && err?.message !== "status-404") return;
          stopPolling();
          cancelJob();
          onPollFailure(err);
        })
        .finally(() => {
          clearTimeout(timeout);
          pollRequest = null;
        });
    }

    return {
      _started: fetch(baseUrl + "/solve/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ school: blockSchool(schedulingView(school)), options }),
        // Without a timeout a sleeping/overloaded backend hangs the start
        // forever with zero UI feedback; on abort the caller falls back to
        // the in-browser solver via onFallback. A school is about 2 MB, which
        // alone took 22 s on an ordinary home connection.
        signal: (typeof AbortSignal !== "undefined" && AbortSignal.timeout) ? AbortSignal.timeout(90_000) : undefined,
      })
        .then(r => {
          if (r.status === 404) {
            const err = new Error("start-404");
            err.fallback = true;
            throw err;
          }
          if (!r.ok) return r.text().then(t => Promise.reject(new Error(t || ("HTTP " + r.status))));
          return r.json();
        })
        .then(j => {
          jobId = j && j.jobId;
          if (!jobId) throw new Error("missing jobId in /solve/start response");
          if (stopped) {
            // Cancelled while /solve/start was still returning the job ID.
            cancelJob();
            return;
          }
          pollTimer = setInterval(poll, POLL_MS);
          // Kick off an immediate poll so first progress arrives fast.
          poll();
        }),
      cancel() {
        stopPolling();
        cancelJob();
      },
      pause()  { paused = true; },
      resume() { paused = false; if (pausedSnap) { sub.emit(pausedSnap); pausedSnap = null; } },
    };
  }

  function runCloud(school, options, onFallback) {
    const sub = makeSubscribable();
    const baseUrl = (global.CHRONEXA_BACKEND_URL || "").replace(/\/+$/, "");
    if (!baseUrl && options.cloudOnly) {
      queueMicrotask(()=>sub.emit({type:"error",message:"Cloud solver is not configured."}));
      return {mode:"cloud", subscribe:sub.subscribe, cancel(){}};
    }
    if (!baseUrl) {
      if (onFallback) try { onFallback("CHRONEXA_BACKEND_URL not set"); } catch {}
      return runBrowser(school, options);
    }

    const t0 = performance.now();
    let active;
    let paused = false;
    let finished = false;

    function emit(ev) {
      if (finished) return;
      if (ev.type === "done" || ev.type === "error" || ev.type === "cancelled") finished = true;
      sub.emit(ev);
    }
    const events = { emit(ev) {
      if (ev.type === "done" && school.lessons?.some(lesson => lesson.cardPatterns?.length)
          && ev.result?.stats?.cardPatternVersion !== 1) {
        fallbackToBrowser(new Error("mixed-card-patterns-unsupported"));
      } else if (ev.type === "done") {
        const result = cloudSessionResult(school, ev.result);
        if (result) {
          const keep = cloudDraft && preferDraft(school, cloudDraft, result, global.VerificationPro || global.VerificationPanelPro);
          emit({ ...ev, result: keep ? cloudDraft : result });
        }
        else fallbackToBrowser(new Error("inconsistent-cloud-assignment"));
      } else emit(ev);
    } };

    function fallbackToBrowser(err) {
      if (finished) return;
      const rawMsg = (err && err.message) || String(err);
      if (options.cloudOnly) {
        const plainCloudErr = !baseUrl
          ? "Online search is not set up right now."
          : rawMsg === "inconsistent-cloud-assignment"
            ? "The online search returned an incomplete result."
            : rawMsg === "mixed-card-patterns-unsupported"
              ? "The online search cannot handle mixed lesson lengths yet."
              : "The online search is unavailable right now.";
        try { console.debug("[solver] cloud error:", rawMsg); } catch {}
        emit({ type: "error", message: plainCloudErr, cloudError: true });
        return;
      }
      const isServiceDown = /503|502|504|Service Unavailable|Failed to fetch|NetworkError|Timeout|Abort/i.test(rawMsg);
      const plainMsg = rawMsg === "inconsistent-cloud-assignment"
        ? "Online placements did not match the lesson lengths. Running on this computer instead."
        : rawMsg === "mixed-card-patterns-unsupported"
        ? "The online search does not support mixed lesson lengths. Running on this computer instead."
        : isServiceDown
          ? "The online search is unavailable right now. Running on this computer instead."
          : "Could not reach the online search. Running on this computer instead.";
      try {
        active = runBrowser(school, options);
      } catch (workerErr) {
        emit({ type: "error", message: workerErr.message || String(workerErr) });
        return;
      }
      active.subscribe(emit);
      if (paused) active.pause();
      try { console.debug("[solver] cloud fallback:", rawMsg); } catch {}
      if (onFallback) try { onFallback(plainMsg); } catch {}
      if (finished) return;
      if (typeof global._chrxNotify === "function") {
        try { global._chrxNotify(plainMsg, "info"); } catch {}
      }
      emit({ type: "fallback", message: plainMsg });
    }

    function launch(payload, solveOptions) {
      // Prefer the async /solve/start path; on 404 → legacy /solve fallback.
      active = runCloudAsync(baseUrl, payload, solveOptions, events, t0, fallbackToBrowser);
      if (paused) active.pause();
      active._started.catch(err => {
        if (finished) return;
        if (!err?.fallback) {
          fallbackToBrowser(err);
          return;
        }
        if (!options.cloudOnly && onFallback) try { onFallback("backend has no /solve/start, using sync /solve"); } catch {}
        if (finished) return;
        active = runCloudSyncFallback(baseUrl, payload, solveOptions, events, t0);
        if (paused) active.pause();
      });
    }

    let cloudDraft = null;
    let drafting = !options.cloudOnly && usePlacementDraft(school, options, 100);
    if (drafting) {
      active = startPlacementDraft(school, options);
      active.subscribe(ev => {
        if (finished || (ev.type !== "done" && ev.type !== "error")) return;
        drafting = false;
        cloudDraft = ev.result;
        if (cloudDraft?.capacityIssues?.length) { emit(ev); return; }
        const payload = {
          ...lockedCardInput(school),
          solverDraft: startingPoint(school, ev.result),
        };
        const remaining = (options.timeLimitSec || 60) - (performance.now() - t0) / 1000 - 3;
        launch(payload, { ...options, timeLimitSec: Math.max(1, remaining) });
      });
    } else {
      // No draft was made here, so the timetable on screen is the starting hint.
      launch({ ...school, solverDraft: startingPoint(school, null) }, options);
    }

    return {
      get mode() { return drafting ? "cloud" : active.mode || "cloud"; },
      get branches() { return active.branches; },
      subscribe: sub.subscribe,
      getPartial() { return drafting ? null : active.getPartial?.() || null; },
      cancel() {
        if (finished) return;
        finished = true;
        active.cancel();
        sub.emit({ type: "cancelled" });
      },
      pause() { paused = true; active.pause(); },
      resume() { paused = false; active.resume(); },
    };
  }

  function prepareSchoolForMode(school, options) {
    if (!school || !Array.isArray(school.cards)) return school;
    if (generatorCardModes(options).addUnplaced) {
      const lockedCards = school.cards
        .filter((c) => c && c.day != null && c.period != null)
        .map((c) => ({
          ...c,
          locked: true,
          _mppLockRoom: true,
          _mppHardLock: true,
        }));
      return { ...school, cards: lockedCards };
    }
    return school;
  }

  function run(spec) {
    // Families switched Off in "Conditions for this run" leave the solver's copy only.
    let school = applyRunConditions(spec.school);
    const options = { ...(spec.options || {}) };
    if (spec.generatorMode && !options.generatorMode) options.generatorMode = spec.generatorMode;
    const { addUnplaced, improveOnly } = generatorCardModes(options);
    if (addUnplaced) {
      school = prepareSchoolForMode(school, options);
      options.warmStart = true;
    } else if (improveOnly) {
      options.improve = true;
      options.improveOnly = true;
      options.warmStart = true;
      options.useLNS = true;
    }

    const algo = spec.algorithm || "browser";
    if (algo === "cloud") return runCloud(school, options, spec.onFallback);
    if (algo === "auto" || spec.mode === "best") return runTwoStage(school, options);

    // A cold, direct CP-SAT solve is still too slow/flaky in the browser. For
    // "Generate timetable + CP-SAT in browser", build a JS draft first and let
    // CP-SAT polish it; if WASM wedges, the two-stage path returns the draft.
    if (algo === "wasm" && options.mode === "generate") return runTwoStage(school, options);
    if (algo === "wasm")  return runWasm(school, options);
    return runBrowser(school, options);
  }

  global.SolverUI = global.SolverUI || {};
  global.SolverUI.run = run;
  global.SolverUI._runBrowser = runBrowser;   // exported for tests
  global.SolverUI._runCloud   = runCloud;
})(typeof window !== "undefined" ? window : globalThis);

// [vite-esm] exports auto-generated by the 2026-07 Vite migration.
export const SolverUI = window.SolverUI;
