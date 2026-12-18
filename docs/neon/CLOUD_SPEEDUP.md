# Chronexa Cloud CP-SAT Solver Speedup (`perf/cloud-early-stop`)

Branch: `perf/cloud-early-stop` (branched from `origin/main` `a86bd07`)  
Environment: OR-Tools `9.15.6755`, Python venv `/Users/abhishekchhetri/chronexa-web/backend/.venv/bin/python`, `num_workers=2`, `time_limit_sec=60` (matching HF Space 2-vCPU deployment).

## Summary of Changes

### 1. Model Simplifications (`backend/solver_cpsat.py`)
- **Removed dead upper-bound-only teacher `gap` variables**: The previous `gap <= sum(before)`, `gap <= sum(after)`, `gap + sum(here) <= 1` block had no lower bound, so `gap` always evaluated to `0` under minimization while adding thousands of variables and constraints per solve.
- **Single-room `yroom` deduplication & forbidden-room pruning**: Pruned time-off-forbidden and fixed-room-mismatched room variables before creation, and aliased `avars[s]` directly to `yroom[(ci, s, r)]` when only 1 valid room exists (avoiding an extra boolean + equality constraint per slot). All downstream `yroom` lookups are `.get(...)`-guarded.
- **Lazy `slotidx_var` allocation**: Allocated `si_{ci}` integer slot-index variables only for cards participating in symmetry-breaking ordering or parallel-subgroup synchronization via `_slotidx(ci)`.

### 2. Warm-Start Hints (`backend/solver_cpsat.py`)
- **Complete `solverDraft` hinting**: Added `_add_hint` (var-ID deduplicated) and `_hint_card_assignment` to supply complete `0`/`1` hints across `placed`, `assign`, and `yroom` from `school.solverDraft`, stripping `#\d+$` lesson-ID suffixes so JS draft cards match backend lesson IDs.
- **Complete inter-phase `_hint_from(prev)`**: Extended Phase 1 → Phase 1b/2/3 hints to include `placed`, `assign`, `yroom`, `under_vars`, `over_vars`, and allocated `slotidx_var` variables.
- **Observability stats**: Added `draftHints`, `draftAccepted`, and `earlyStop` fields to `result["stats"]`.

### 3. Early Stop & Phase Skipping (`backend/solver_cpsat.py`)
- **Skip Phase 2 on zero quality penalty**: When Phase 1 already achieves `p1_quality == 0` (with all non-negative quality weights), Phase 2 is skipped immediately (`p2:skipped_zero_penalty`) and `status` is promoted to `OPTIMAL` if all cards are placed.
- **Plateau early-stop watcher (`_solve_with_plateau`)**:
  - **Phase 1**: Stops immediately on `all_placed and all_locks and all_spread` (`p1:perfect`), or after a 12s objective plateau **only once `all_placed` is reached** (`require_all_placed=True`) so incomplete placement climbs are never cut short.
  - **Phase 1b**: No plateau early-stop (`plateau_sec=None`) because Phase 1b only runs when `pstar < total_cards`.
  - **Phase 2 & Phase 3**: Stops after an 8s objective plateau (`p2:plateau_8s`, `p3:plateau_8s`) or immediately on `cancel_check`.
- **Budget floor already removed on `origin/main`**: Verified commit `7748252` already removed `CHRONEXA_MIN_SECONDS=180` from `backend/server.py` and `backend/hf-space/Dockerfile`; `_run_job` honors `options.timeLimitSec`. (HF Space needs a Factory rebuild after merge to pick this up.)

### 4. Verified Gotchas (Avoided)
- **Do not stop Phase 1 on `all_placed` alone**: Stopping immediately upon `all_placed` regressed `medium` (`12.5s → 45.4s`) and `parity` (`softScore -14,750 → -48,050`) because Phase 1 optimizes spread ~4× faster than Phase 2's hard-locked `sum(placed) >= pstar`.
- **Do not enable `repair_hint = True` with `num_search_workers >= 2`**: Triggers an OR-Tools 9.15 C++ `CHECK(heuristics.fixed_search != nullptr)` crash in `MinimizeL1DistanceWithHint`.

## 3-Seed Benchmark Results (`num_workers=2`, `time_limit=60s`)

| School | Cards | Baseline Median | After Median | Speedup | Placement & Quality (After) |
|---|---:|---:|---:|---:|---|
| `medium_school.json` | 300 | 11.91s | **6.30s** | **1.89× (-47.1%)** | 300/300, soft=0, OPTIMAL ×3 (`p1:perfect`, `p2:skipped_zero_penalty`) |
| `large_school_realistic.json` | 684 | 36.98s | **23.97s** | **1.54× (-35.2%)** | 684/684, soft=0, OPTIMAL ×3 (`p1:perfect`, `p2:skipped_zero_penalty`) |
| `real_school.json` | 951 | 1.39s | **1.67s** | ~1.0× (cp 1.03s → 1.06s) | 951/951, soft=0, OPTIMAL ×3 |
| `demo_draft` (946 + JS `solverDraft`) | 946 | 36.32s | **17.62s** | **2.06× (-51.5%)** | 946/946, soft=0, **OPTIMAL ×3** (seed 1 improved from -15,000 FEASIBLE) |
| `parity-school.json` (31 relations) | 165 | 39.77s | **32.39s*** | **1.23× (-18.6%)** | 165/165, soft=-14,750, strict=0 (`p1:perfect`, `p2:plateau_8s`) |
| `demo_cold` (`cards=[]`, no draft) | 946 | 50.79s | *pending quiet CPU* | — | Pending clean 3-seed rerun (see note below) |

\*`parity-school.json` achieved **32.39s** (`165/165`, `soft=-14,750`, `strict=0`) in a clean run (`test_parity.py`). Subsequent 3-seed `parity` and `demo_cold` runs overlapped with a concurrent Playwright `chrome-headless-shell` audit on the 8-core host (load avg 23–73, throttling CP-SAT to ~30% CPU), so clean 3-seed reruns for `demo_cold` and `parity` should be captured once the host is idle.

## Verification & Tests
- **New unit tests (`backend/test_solver_budget.py`)**:
  - `test_ignores_min_seconds_env`: verifies `CHRONEXA_MIN_SECONDS=180` in env does not inflate `timeLimitSec=4`.
  - `test_early_stop_skips_phase2_on_zero_penalty`: verifies `p2:skipped_zero_penalty`, `OPTIMAL`, `softScore=0`, `wallSec < 5s`.
  - `test_solver_draft_hints_applied`: verifies `solverDraft` `#\d+` suffix stripping, `draftHints == 6`, `draftAccepted is True`, `OPTIMAL`.
- **Backend test suite**: `test_audit_regression.py`, `test_cp_sat_relations.py`, `test_daily_caps.py`, `test_parallel_subgroups.py`, `test_parity.py` (175/175 periods, strict=0), `test_solver_budget.py`, and `test_weekday_bells.py` all verified passing.
- **Frontend tests**: No JS files modified; `npx vitest run` should be re-run on an idle host (the 12:54 run timed out on worker forks during the load-73 Playwright spike).

## Next Steps Before Shipping
1. Run clean 3-seed `demo_cold` and `parity` benchmarks and `npx vitest run` once the Playwright audit finishes.
2. Rebase `perf/cloud-early-stop` onto `origin/main` and open a PR for review.
3. After merge, trigger a **Factory rebuild** on the Hugging Face Space so the updated solver and removed `CHRONEXA_MIN_SECONDS` floor deploy.
