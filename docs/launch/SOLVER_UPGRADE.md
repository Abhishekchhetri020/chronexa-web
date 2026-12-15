# Solver upgrade results

15 December 2026 · Local branch `codex/solver-reliability` with p342 merged. See [the first round](SOLVER_RELIABILITY.md) for the original p340 comparison.

## Search and repair

- JavaScript workers can try earlier placement of lessons with few start times, long durations or busy teachers. For eligible unseeded runs the browser keeps up to 32 structural hashes and winning strategy names. A verified win influences which worker tries that strategy first.
- For simple cold starts of at least 500 occurrences, the solver tries assigning a recurring period to each class–teacher pair of a lesson. It checks each placement and falls back to ordinary search if this construction fails. Locked, grouped, room-dependent, multi-period and mixed-pattern timetables still need general search.
- When up to 12 occurrences remain, a repair can move up to eight blockers together. It rolls back if any displaced occurrence cannot be placed. The pass skips alternate-week models and avoids moving fixed or locked blockers.
- A bounded quality pass tries moves on complete JS drafts. Best runs of 45 seconds or more can polish a complete draft in browser CP-SAT. The comparison protects checked coverage, locked positions and required rules, then compares teacher gaps, long runs and variation in daily loads. This common metric covers only part of each engine's objective.
- For simple weeks the solver compares required teacher periods with distinct candidate periods. A proven shortage can end the search early with a partial draft. A timeout alone cannot prove impossibility. The result panel leaves review to the user.

## Reproduction

Run `node benchmarks/solver-upgrade.mjs` with the repository dependencies installed. To reproduce the baseline, copy the script to the same path in a checkout of `e41e840`. These are single in-process JS measurements with seed 7, a 15-second budget and fresh synthetic inputs. The timer excludes browser startup and the separate placement check. All four outputs on both revisions had zero hard violations in that check.

| Fixture | Placed in both runs | Before | After | JS score before | JS score after |
|---|---:|---:|---:|---:|---:|
| Recurring | 2,800/2,800 | 14.005 s | 0.615 s | −1,474,480 | −1,410,040 |
| Overloaded | 569/800 | 15.012 s | 2.547 s | −264,655 | −264,615 |
| Realistic | 684/684 | 6.760 s | 6.879 s | −318,750 | −259,200 |
| Medium | 300/300 | 4.507 s | 4.515 s | −147,000 | −109,120 |

Higher JS scores are better. The two smaller feasible inputs gained quality at similar or slightly higher runtime. The overloaded fixture requires 160 periods from a teacher who has at most 48 available. The 112-period shortage is a lower bound. The search left 231 cards open and did not prove that the partial result was optimal.

## Cloud and browser checks

The existing hosted Python service passed two synthetic weekday bell checks. With one teaching period per day the required double stayed unplaced. Opening a second period on one day yielded one placed session covering two rows. The service did not identify its source revision. No school records were uploaded.

The local Python adapter respects shorter caller budgets and caps workers at host capacity. Its health endpoint now fingerprints both Python source files. Model construction, startup and network time can still affect elapsed time. After release, rebuild the Space and compare the health build value with the local value from `cd backend && python -c 'import server; print(server.health())'` in the backend environment. The live smoke checks do not establish deployment of this revision.

## Verification record

- The production build and all 873 Vitest checks passed after merging p342. An earlier concurrent run timed out on a subgroup printing test.
- Python tests passed for time and worker limits, weekday bells, parallel subgroups, relations and parity. The parity case placed 175/175 periods with zero strict violations. The local Python build fingerprint was `81a35b13117ae71d`.
- Across the targeted Playwright runs, 40 distinct checks passed, including the added Best test that observes a real browser CP-SAT worker finish and checks 39/39 placements. The combined launch performance test failed on a separate editor drag measurement before generation. After merging p342 the profiled drag peaked at 323 ms against the unchanged 300 ms threshold. Quick generation placed 2,800/2,800 in 3.188 seconds in that run. Earlier runs also exceeded the drag threshold. An experimental preview styling change did not resolve it and was discarded.
