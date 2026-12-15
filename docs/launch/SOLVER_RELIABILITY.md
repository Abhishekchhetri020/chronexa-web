# Solver reliability and Quick generation

14 December 2026 · Local comparison against p340 (`da94747`)

## What changed

- The JS worker reads the seed supplied by the parallel dispatcher. Branch zero retains the single-worker default seed, and explicit seeds including zero take precedence. The progress display and final selection both prefer higher JS soft scores at equal placement.
- Browser generation leaves one logical core available where possible, with up to two workers for 64 cards or fewer, four through 400, and eight above that. Deterministic requests use one worker.
- On a direct JS rebuild with a 10–30 second budget, one worker gets a quarter of the budget for an early repair attempt. With four or more workers, two run on shorter budgets. At least one full search stays available. The race can finish once the corresponding number of branches finish and at least one complete candidate passes lesson coverage and the editor verifier. This shortcut excludes warm starts, locked cards, mixed patterns and fixed node budgets. It prioritizes time to a valid draft over optimizing preferences.
- A JS branch now restores its selected placements after collision removal and recalculates preference penalties. Warm starts include the same period costs. Previously, these totals could reflect an earlier repair snapshot or omit period costs entirely.
- Browser CP-SAT now encodes weighted daily and weekly curriculum pacing by keeping the cumulative count on the expression side of each inequality. An expression used as a numeric bound caused a conversion error.
- The cloud adapter converts legacy multi-period rows to session starts before they reach the editor. It checks adjacent periods, rooms, lesson IDs and week and term masks. Ambiguous row counts or broken sequences trigger local fallback. Explicit pattern spans are preserved.
- The verifier and solver share legacy bell normalization. A missing period index is resolved by position, while explicit indices and breaks are retained. Result review separates missing JS cards from clashes. Skipped rules, failed verification and inconsistent complete results prevent implicit application on Close. Explicit Apply remains available.

## Measurement

The optional pipeline benchmark calls the production browser dispatcher with cold rebuild settings. Quick and Balanced select JS directly. Best selects the local two-stage route. The Generate dialog also lets users change mode independently of time budget. The numbers here do not describe every combination. Timing includes worker startup and result transfer, excludes page load and the separate verification pass, and uses three runs per fixture on one Mac. System load varied. Each run also replays the assignments through the same JS scorer outside the timer. A replay score is reported only if every assignment was accepted. Higher scores are better. Legacy scores from different code revisions cannot be compared directly.

Run the same benchmark script against each build using the appropriate preview port. Use a production preview with cross-origin isolation enabled.

```sh
npm run build
npm run preview -- --port 4381 --strictPort
# In another shell
LAUNCH_PIPELINE=1 E2E_PORT=4381 node benchmarks/launch.mjs Quick small_school medium_school demo
```

## Results

The production builds were p340 and local commit `3971882`. Each time and replay score below is a median of three runs. The percentage measures elapsed time saved.

| Cards | p340 | Updated | Time saved | p340 replay score | Updated replay score |
|---:|---:|---:|---:|---:|---:|
| 39 | 0.63 s | 0.23 s | 63% | -12,100 | -12,100 |
| 300 | 9.89 s | 2.47 s | 75% | -147,360 | -146,800 |
| 946 | 15.25 s | 14.44 s | 5% | -518,690 | -521,870 |

### Runs in milliseconds

| Cards | p340 | Updated |
|---:|---|---|
| 39 | 628, 741, 534 | 224, 230, 251 |
| 300 | 9888, 9943, 9866 | 2469, 2815, 2439 |
| 946 | 17213, 15218, 15253 | 14436, 13350, 14439 |

All 18 solves placed every card. The same JS scorer accepted all returned placements. All nine updated runs matched the replay score and passed the editor verification check. On p340, the old editor verifier incorrectly flagged every card on the two named-bell fixtures. The demo replay score shows the preference cost of stopping early on that fixture.

The final local test run passed 864 unit tests in 98 files, with the Python OR-Tools environment enabled. Eight production browser tests passed, including all three generation modes and undo, branch diversity, strict and weighted pacing, and the 165-card JS and browser CP-SAT comparison.

## Remaining work

The three fixtures are a smoke benchmark. Expand the set with dense locked schools, constrained rooms and multiple weeks before adjusting the worker thresholds. A common preference score across engines, targeted repair of small conflict sets and reliable proof of infeasibility remain separate work. The cloud compatibility test uses the local Python implementation. Hosted backend revision and latency remain unverified.
