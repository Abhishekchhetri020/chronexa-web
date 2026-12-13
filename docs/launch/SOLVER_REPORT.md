# Solver and editor launch checks

Measured on 13 December 2026 on macOS with local Chrome. All 14 feasible fixtures reached full placement and zero reported hard conflicts in each mode. The two demo XMLs each contain 946 cards. In an earlier loaded run, Quick timed out at 932/946 on both demos. These are observed results, not a guarantee for every machine or seed.

## Solver results

Each cell gives **placed/total · hard conflicts · soft score · elapsed ms**. Times include worker startup and message transfer for Best. Scores and hard counts come from each backend. Best reported that it does not enforce relation `a_64` on parity. A zero in that column does not certify that rule.

| Fixture | JS Quick | JS Balanced | WASM Best |
| --- | ---: | ---: | ---: |
| demo | 946/946 · 0 · -521630 · 14024 | 946/946 · 0 · -521630 · 43584 | 946/946 · 0 · -498400 · 264359 |
| docsDemo | 946/946 · 0 · -521630 · 13637 | 946/946 · 0 · -521630 · 42954 | 946/946 · 0 · -497200 · 255071 |
| parity | 165/165 · 0 · -4235 · 10381 | 165/165 · 0 · -4235 · 28796 | 165/165 · 0 · -58220 · 194219 |
| parallel | 57/57 · 0 · -22700 · 6532 | 57/57 · 0 · -22700 · 6611 | 57/57 · 0 · -13400 · 15197 |
| elective | 40/40 · 0 · -1500 · 2627 | 40/40 · 0 · -1500 · 1787 | 40/40 · 0 · -9400 · 2956 |
| small_school | 39/39 · 0 · -300 · 114 | 39/39 · 0 · -300 · 1103 | 39/39 · 0 · -10200 · 3086 |
| medium_school | 300/300 · 0 · -7560 · 3209 | 300/300 · 0 · -7560 · 11897 | 300/300 · 0 · -92160 · 136768 |
| large_school | 569/800 · 231 · -12635 · 30051 | 569/800 · 231 · -12575 · 90007 | 572/800 · 0 · -202040 · 212108 |
| large_school_realistic | 684/684 · 0 · -304510 · 13594 | 684/684 · 0 · -304500 · 40510 | 684/684 · 0 · -232560 · 219737 |
| relations_micro | 35/35 · 0 · -12470 · 9287 | 35/35 · 0 · -12470 · 5618 | 35/35 · 0 · -7780 · 2824 |
| fixed | 3/3 · 0 · -1200 · 111 | 3/3 · 0 · -1200 · 87 | 3/3 · 0 · -1200 · 670 |
| oneDouble | 4/4 · 0 · -1600 · 791 | 4/4 · 0 · -1600 · 2107 | 4/4 · 0 · -1300 · 765 |
| twoDoubles | 3/3 · 0 · -1200 · 2016 | 3/3 · 0 · -1200 · 1002 | 3/3 · 0 · -1200 · 579 |
| parallelPattern | 6/6 · 0 · -2400 · 2 | 6/6 · 0 · -2400 · 244 | 6/6 · 0 · -2400 · 497 |
| alternate | 3/3 · 0 · -1200 · 834 | 3/3 · 0 · -1200 · 820 | 3/3 · 0 · -1200 · 650 |
| overlap | 3/4 · 1 · -1430 · 202 | 3/4 · 1 · -1430 · 222 | 3/4 · 0 · -1900 · 473 |
| overrun | 3/4 · 1 · -950 · 255 | 3/4 · 1 · -950 · 167 | 3/4 · 0 · -1900 · 480 |
| publisher | 0/3 · 0 · 0 · 0 | 0/3 · 0 · 0 · 80 | Rejected (492 ms) |

### Controls and coverage

- One teacher in `large_school` needs 160 periods across 48 slots. The two lock controls overlap or run past the bell. JS counts missing cards as hard conflicts. WASM reports conflicts for the placed subset, so check the placement fraction too.
- `publisher` is the deliberately malformed miniature in `tests/fixtures/school.js`. Lesson l3 references a missing class. JS returned ERROR with placeholder counts and WASM rejected the input before scoring. Published viewer snapshots lack solver inputs.
- The allowlist in `benchmarks/launch.mjs` covers both demo files, parity, parallel subgroups, electives, five synthetic JSON benchmarks and seven card-pattern cases. Private benchmarks are excluded. The separate UI stress school is generated entirely in memory.
- The existing demo tests covered warm starts and the standard generation flow. The new checks cover cold generation, class-specific teaching periods, legacy bell IDs, missing indices, breaks and period counts.

## Large editor

The generated fixture has 60 classes, 120 teachers and six eight-period days. Vitest checks that the 2,800 reference cards have no class or teacher collisions. Playwright loads the demo shell, replaces its school with the synthetic XML and measures at 1440 × 900. View timings cover the action through two animation frames, excluding import. The test checks the resulting DOM and observes browser long tasks during six scroll jumps and a pointer drag cancelled with Escape.

| Measurement | Local run | Local gate | CI gate |
| --- | ---: | ---: | ---: |
| Overview | 714 ms | <2 s | <6 s |
| Lesson grid | 201 ms | <2 s | <6 s |
| Verification | 216 ms | <2 s | <6 s |
| Longest scroll task | 108 ms | <300 ms | <1,200 ms |
| Longest drag task | 279 ms | <300 ms | <1,200 ms |
| Generate Quick | 2,800/2,800 in 29,685 ms | Result within 100 s | Result within 100 s |

Chrome profiling showed repeated style calculations, a geometry read after shading the grid and another whole-school verification pass on pickup. Reuse the original card dimensions, hit-test before writing the ghost transform and skip verification on retained pickups until the model changes. The editor also caches repeated text widths per render and reads inline hue before computed style.

The earlier drag maximum was 592 ms. After the changes one run still reached 409 ms before the passing run above. Machine load varied across runs. The long-task limits catch regressions, and the remaining pauses can still be noticeable.

## Reproduction

Build with `npx vite build` and serve dist with COOP/COEP enabled. Set E2E_PORT to that port and CHROME_CHANNEL to chrome for local Chrome. Run each mode separately. The benchmark uses seed 7, a 30/90/300 second budget, JS iterative repair for Quick and Balanced, and the CP-SAT worker directly for Best. Set LAUNCH_PROFILE=1 for a CPU sample table in the browser test.

```sh
node benchmarks/launch.mjs Quick
node benchmarks/launch.mjs Balanced
node benchmarks/launch.mjs Best
npx vitest run tests/launch-solver.test.js
npx playwright test e2e/launch-performance.spec.js
```
