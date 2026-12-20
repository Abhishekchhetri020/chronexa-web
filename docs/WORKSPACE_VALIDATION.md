# Chronexa workspace changes and validation

Base revision `8342775` on `origin/main`. Work is local on `codex/workspace-flow`. The checks used isolated Chromium contexts with the repository sample school, small synthetic fixtures and existing solver tests. No edits were saved to the user's timetable. No school was sent to a live cloud service.

The [request audit](REQUEST_AUDIT.md) tracks the original comparison by line. Later work is recorded below.

## First pass

| Area | Behaviour and evidence |
| --- | --- |
| Grid and tray | Added two-tone toolbar glyphs, enlarged the drag target, limited selection during interactions, batched resize updates and kept room to scroll behind the tray. The sample test drags in both directions and checks the last row. The existing pickup, animation, drop and collision workflows remain in use. |
| Cards | Restored teacher stripes previously obscured by the studio styles. Hover updates a compact preview and headers. Find uses entity IDs. Time off and Quick changes expose related targets. Existing classroom, lock, edit and movement actions remain. |
| Lesson grid | Added selected-cell controls, status previews and contextual actions around the existing streams. The clear, increment, restore and save test compares serialized lessons and cards before and after. Reductions that would discard placements prompt for confirmation or require the detailed editor. Lessons uses the detailed table and a return path. It temporarily leaves the matrix. |
| Entity editors | Reused the detailed Lessons list for classes, teachers, subjects and rooms. Added assignment summaries, search and ordering in selectors, including the staged More teachers chooser. Teacher counts are lesson records. Bulk actions give more scope and value information. Student setup has empty-state guidance. |
| Divisions | In the imported sample, group IDs and division tags were stored in school.groups while the class UI was reading embedded divisions. The merged view retains the IDs. Entire class is excluded from the split count. Existing flat group removal is guarded. Tests cover preview, duplicate names, preserving memberships and a serialized edit. |
| Constraints | Class-teacher headers toggle the whole day, period or grid. A mixed selection becomes fully selected on the next activation. Time off remains a separate three-state control with added symbols. |
| Windows and print | Drag the title, resize at the corner or focus the grip. Arrows move, Shift with arrows resizes and activating the grip resets. Shared entity sheets and several print dialogs use this behaviour. Print settings now open in front and restore focus. Card samples use the clicked data. Added filter ordering, page navigation, direct zoom and separate color sources and geometry in the pivot renderer. |
| Contract overview | Its custom renderer previously bypassed the fit and cell choices. The default teacher-by-subject layout now tiles, with separate width and height fit options. Class labels, lesson record counts and placed card counts have separate meanings. Very dense forced fits still require inspection. |
| Checks and statistics | Coverage findings without a card can reveal a class. Verification can toggle closed. The extended test describes its limited search. Advisor and Statistics now count expected card occurrences per lesson. A joint double counts once and extra occurrences cannot cover a different lesson's deficit. The exact 946 versus 951 observation was not replicated on the user's file. |
| Generation | Sprint runs locally. Weave can refine a local draft. Best retains the existing combined path. Explicit cloud generation uses the online route and stops on failure. A simulated network failure started no local worker. Presets retain a manually selected review policy. Strict blocks Apply on reported hard conflicts or unavailable verification. Coverage remains a separate check. Draft and Allow relaxation are not independently verified search strategies. |
| Rooms and files | The top room action used to assign defaults immediately. Both entries now preview a fixed-time plan on copied cards, check candidate placements, skip locks and per-card plans, and apply as one mutation. The planner is greedy. Clipboard denial offers manual input, compressed baseline comparison can use native decompression, and Files flyouts have delayed switching and keyboard entry. |

## Measurements

The production Chromium benchmark measures synchronous tab switching through forced layout at 1450 × 659. The sample had 381 lessons and 951 card records. Profiling implicated repeated label width reads in autoFitRowLabels, which forced layout of offscreen rows. Batching the reads alone retained that cost. The revised path reuses canvas measurements.

| Operation | Baseline in ms | Revised in ms |
| --- | ---: | ---: |
| First Teachers | 492.35 | 210.25 |
| First Classrooms | 79.52 | 57.01 |
| First Subjects | 347.50 | 167.27 |
| Repeat Teachers | 50.21 | 51.13 |
| Repeat Classrooms | 26.63 | 25.75 |
| Repeat Classes, second return | 118.68 | 117.51 |
| Full render | 389.19 | 395.50 |

These are individual runs. A second revised run also improved cold switches but full render varied. No general full-render or frame-rate improvement is established.

## Checks

- Production build passed. The unit run passed 996 tests with 7 skipped. Across successive builds 107 distinct Chromium checks passed. This was a targeted selection. The whole end-to-end suite was not run together.
- New tests are in `e2e/workspace-flow.spec.js` and `js/solver/__tests__/workspace_rules.test.js`. The existing cardless Verification test now expects class navigation and no automatic fix.
- The two-day local solver fixture put each of two assigned teachers at first period on both days when mandatory, then returned a partial result for a teacher with no eligible lessons. Preferred added a penalty for the wrong teacher. Disabled had no such penalty. A separate production solver test covered twelve paired groups and required mornings. The browser refinement engine was exercised on card patterns and locks.
- Existing browser checks covered moving cards both ways, undo and redo, collision removal, cancellation and force placement, locked patterns, generation modes, weekday closures, saved drafts, scoped lists, related schedules, the lesson matrix, print regression cases and version comparisons.
- The sample print session selected I B then I A. Chromium produced two PDF pages. Text extraction confirmed the same page order. This checks ordering, not print fidelity. The print suite also exercised a 66-teacher, 34-class, 42-subject report.

## Open work at the end of the first pass

- **Scheduling correctness** remains the highest-risk follow-up. Different bell profiles still need interval-based teacher and room conflict checks across manual placement, verification and both local engines. Shortened weekdays were tested separately. Class-teacher preferences, infeasibility, grouped relations, room capacity and teacher question-marked limits need broader parity tests across engines and imported data.
- **Editing and inspection** still need a fully embedded lesson list, a complete advanced editor and division layout pass, guided relation filters and examples, arbitrary timetable comparison, expanded saved views, setup guidance, scoped swaps and shifts, and more complete assistant and constraint-inventory navigation. No new time-moving room optimiser was introduced.
- **Data and reporting** need a full student import and seminar run, all filter and term combinations, custom minutes, name, time and gap rules, file round trips, and a full audit of per-card classroom and parallel-group links after edits. The offline gzip test used a synthetic saved baseline. Readability of very dense shared teacher names and printed color fidelity remain unverified.
- **Interaction coverage** is incomplete for Safari, touch devices, all nested windows at small sizes, every destructive menu action, zoom levels, every verification finding, and all bulk operations. The shared styles improve specific screens. The new icons cover the main toolbar. The remaining design-system overhaul is outstanding. The live cloud service and physical printers were not tested.

## Second pass

The following updates supersede the corresponding first-pass limits. Tests ran against a production build with isolated browser storage and in-memory fixtures.

- **Bell schedules**. With staggered class schedules, split the teaching day at all bell boundaries. A teacher or room overlaps when two lessons occupy a common interval. Touching endpoints are allowed. A weekday override supplies times before the class profile, which otherwise falls back to the school schedule. This precedence is an implementation choice. The assignment screen shows the timeline. A browser test created a schedule, changed its first period, assigned it, checked the class print preview and undid the assignment.
- **Solver checks**. The placement checker and the local engines were exercised with equal-number periods that only touch and different-number periods that overlap. Additional checks cover a double, a changed weekday schedule and a missing teaching period. Unknown clock times retain period-based safeguards. Legacy repairs, shared-room capacity across calendars, soft travel costs and online solving have not been certified against all staggered schedules.
- **Conditions**. Daily and weekly teacher limits refer to question-marked lesson occurrences. They are soft costs and do not change the separate conditional availability state. The older weekly scope remains the default. The draft penalty check distinguishes the two scopes. Running the browser worker with a daily limit exercises model construction without proving how it resolves every tradeoff.
- **Relations**. Ordered and either-order follow rules show examples and candidate records. The divided-only switch uses group IDs, excluding explicit whole-class markers. The local worker and manual follow checks now use the same basic teacher, class and room narrowing as draft search. This can change results for existing narrowed follow relations. A reverse-order fixture exercises both engines. Matching by group IDs still depends on import quality. No claim of parity for raw filters or separate side B narrowing.
- **Scoped operations**. Tools can preview a shift by one period from a selected start on one day, a day swap or two equal ranges. A locked card, split block or omitted joint class blocks the operation. The old whole-school commands retain their scope. A test caught an unrelated color default added on undo. Cards are now excluded from that handler. Tests check exact reversal, rejection of a cross-bell conflict, lock and joint scope, bounds and an intact double.
- **Views**. Comparison tiles are inspection-only. Saved views can include searched row subsets, three text choices and two color choices for placed cards. Empty subsets mean all rows. Text uses available fields, with automatic layout when none resolve. Missing colors fall back to the available source or normal styling. Applying a saved view does not change lesson or print data. View can reset these overrides. Search navigation may clear a subset to reveal the requested row.
- **Editing**. The matrix remains mounted behind the existing class-wide lesson list. It asks before saving dirty edits. On return it reloads the school and restores search, scroll and cell context. The tray opens the full new-lesson form directly. The assistant can reveal a named teacher gap and stage changes. Constraint inventory includes rule counts and returns from lesson cancellation to the selected search and rule. Solver parameter inputs and reset stay staged until Save.
- **Guide**. Help links the existing walkthrough to school and entity managers and readiness review. The current stage is remembered for the same school object during the session. No generation starts on entry.
- **Remaining limits**. Some preview computations are synchronous and may pause large schedules. Cold-switch timings above were measured on the first pass. The complete browser suite, real Safari and touch, live cloud, full student workflows and physical printing remain unverified. The audit lists open work in each area.

### Follow-up checks and decisions

- A browser worker fixture required the assigned teacher in first period on two days, changed the assigned teacher, then assigned a teacher with no matching lessons. The first two runs matched both mornings. The last mandatory case reported the class and missing requirement. Preferred and disabled allowed all four occurrences. This does not prove global optimality or equal preference scores.
- A CSV test passed three imported student IDs through the enrollment list and section allocation, then inspected the student print pages. The third student had no place in either full section and no phantom lesson on the print page. The 60-student elective solve, option blocks, student view and search tests passed separately.
- The weekly minutes calculator is an explicit planning conversion in the lesson editor. It cannot guarantee contact minutes after placement. Mixed 40- and 45-minute bells require a reference length. A 180-minute input rejected a fractional 4.5 periods at 40 minutes, applied four periods to the draft at 45 and canceled without changing lessons.
- School defaults use the existing globals.constraints fields. An individual numeric teacher value wins. For daily gaps and consecutive periods the top-level teacher value takes precedence over the nested constraint. Weekly gaps use the nested teacher value. The legacy star and i values inherit. Verification checks configured targets as soft findings. Gaps here mean empty numbered periods strictly between the first and last lesson. A leading empty period does not count. The class and advanced edge-gap rules are distinct.
- The browser extended soft model now charges for excess daily and weekly gaps. A fixture forced a teacher into periods 2 and 4. The weekly target of zero incurred more cost than an individual allowance of one. Search budgets and the soft options still determine whether an engine refines the result. This is separate from the school default UI and from general gap weights. Week-specific schedules and nonteaching breaks need further checks.

### Second-pass test record

The production build and whitespace check passed. The full unit rerun passed 1,007 tests with seven skipped. A concurrent run had reported seven consecutive periods against a five-period target on a time-limited workload benchmark, and loaded an older constraint registry during an update. The full rerun with two workers and no competing browser tests passed with the original workload assertion. The timed result can vary under load.

Across successive production builds, 35 distinct tests passed in workspace-flow, workspace-next and staggered-bells, plus eleven student, seminar, Advisor and Statistics cases. Additional targeted saved-view, week-filter, inventory and relation checks also passed. These counts overlap the first pass. No single final-build run of the entire browser suite was performed.

## Third pass

- Grid labels no longer break inside a word. The first fit ran before the editor's final label size applied, and doubles were used as the sample for narrower single cards.
- The full set of 63 untimed browser specs ran serially on one snapshot: 222 passed and 5 failed. Four failures were a moving tray handle introduced in this pass and one was a changed preview label. All were fixed and their specs pass on the later build.
- Relation pictures are data in `relation_examples.js`. `relation_examples.test.js` runs every allowed and forbidden picture through the rule engine.
- The complete suite, including timed and solver specs, is gated by the pull request check.

### Speed against the live version (p367)

Three alternating runs of each production build on the sample school at 1440 by 900, with nothing else running. Times in milliseconds.

| Operation | Live p367 | This build |
| --- | ---: | ---: |
| Show teachers | 594 to 611 | 340 to 445 |
| Show subjects | 412 to 560 | 243 to 246 |
| Show rooms | 83 to 94 | 75 to 76 |
| Show classes | 395 to 542 | 417 to 421 |
| Tray drag, 95th percentile frame | 17 to 18 | 17 |
| Tray drag, worst frame | 18 to 150 | 18 to 33 |

An earlier state of this branch recalculated the grid's scroll room on every drag frame (95th percentile 67 ms). That is now done on release, as in p367.
