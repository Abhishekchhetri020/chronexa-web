# Round 4 Bug Fixes — Neon (`neon/round4-fixes`)

- **Worktree:** `/Users/abhishekchhetri/chronexa-web-neon`
- **Branch:** `neon/round4-fixes` (branched from `origin/main` `a86bd07`)
- **Isolation:** Zero edits in `~/chronexa-web` or `~/chronexa-web-rust`. Avoided all Claude-owned files (`curtain.js`, `editor-v3.css`, `pivot_engine.js`, `pivot_cell_renderer.js`, `print_preview.js`). B9 skipped per Claude's verification.
- **Verification Status:** Targeted single-file unit tests (`npx vitest run <one file>`) verified FAIL before fix and PASS after fix for every bug below. Full `npx vitest run` suite, `vite build`, and Playwright e2e checks (other than B1, which ran prior to the CPU hold) are **NOT YET RUN** pending machine availability.

---

## Summary Table

| Bug | Commit | Files Changed | Regression Test | Unit Test Evidence | E2E Status |
|---|---|---|---|---|---|
| **B1** | `b0f86be` | `js/ui/editor/card_in_hand.js`, `js/ui/ribbon/undo_redo.js` | `e2e/round4-b1-undo-clears-hand.spec.js` | Full suite ran at B1: 100/100 files green (`870 passed, 7 skipped`) | **PASS** (pre-fix FAIL → post-fix `1 passed (12.2s)`) |
| **B2** | `d271a70` | `js/ui/io/import_timetable_xml.js` | `tests/round4_b2_open_demo_editor.test.js`, `e2e/round4-b2-open-demo-editor.spec.js` | Pre-fix **FAIL** (5.32s) → Post-fix **PASS** (4.40s) | **NOT YET RUN** |
| **B5** | `991c6ec` | `js/ui/editor/grid_canvas.js` | `tests/round4_b5_subject_no_midword_split.test.js` | Pre-fix **FAIL** (`expected 'wrap' not to be 'wrap'`) → Post-fix **PASS** (`1 passed`) | **NOT YET RUN** |
| **B4** | `8767ef8` | `js/ui/editor/availability_shading.js`, `css/editor.css` | `js/ui/editor/__tests__/availability_shading.test.js` | Pre-fix **FAIL** (`expected 'ok' to be 'soft-conflict'`) → Post-fix **PASS** (`6 passed`) | **NOT YET RUN** |
| **B6** | `1fe0aa8` | `js/ui/editor/grid_canvas.js`, `css/editor.css` | `tests/round4_b6_hover_tip_viewport.test.js` | Pre-fix **FAIL** (`expected 1009 <= 892`) → Post-fix **PASS** (`1 passed`, 2.45s) | **NOT YET RUN** |
| **B7** | `97215d4` | `js/ui/print_preview/print_presets.js`, `js/ui/print_preview/templates/_helpers.js` | `tests/round4_b7_student_print_empty.test.js` | Pre-fix **FAIL** (`expected 0 to be 1`) → Post-fix **PASS** (`1 passed`, 1.11s) | **NOT YET RUN** |
| **B3** | `796363c` | `js/ui/editor/grid_canvas.js` | `tests/round4_b3_placed_count_sync.test.js` | Pre-fix **FAIL** (`expected '...2placed0unplaced' to contain '1placed'`) → Post-fix **PASS** (`1 passed`, 1.03s) | **NOT YET RUN** |

---

## Per-Bug Details

### 1. B1 — Undo/redo must clear the card in hand (`CARRYING`, shading, held tile)
- **Commit:** `b0f86be`
- **Root Cause:** `undo_redo.js` (`audit.undo` / `audit.redo`) restored the school state and re-rendered without cancelling the active `CardInHand` session, and `card_in_hand.js` `cleanup()` did not clear `window.APP.editor.cardInHand`. After a swap, undoing left `body.chrx-card-in-hand`, availability shading, and the held tile active.
- **Files Changed:**
  - `js/ui/editor/card_in_hand.js` — `cleanup()` sets `window.APP.editor.cardInHand = null`.
  - `js/ui/ribbon/undo_redo.js` — `clearCardInHand()` invoked in `audit.undo` and `audit.redo`.
  - `e2e/round4-b1-undo-clears-hand.spec.js` — Playwright regression test.
- **Evidence:** Pre-fix e2e FAIL (`1218-095544-b1-pre2`) → Post-fix e2e PASS (`1218-095620-b1-post`, `1 passed (12.2s)`).

### 2. B2 — `Show demo file` / `app:open-demo` must open the Editor (step 6)
- **Commit:** `d271a70`
- **Root Cause:** `openDemoFile()` in `import_timetable_xml.js` passed through `applySchool()` without calling `window.showStep(6)`, `CreateNew.ensureColors()`, or dispatching `app:school-loaded` on `document`, leaving the user on step 2 while the breadcrumb said Editor.
- **Files Changed:**
  - `js/ui/io/import_timetable_xml.js` — `openDemoFile()` tags `{ source: "demo-xml" }`; `applySchool()` ensures colors, dispatches `app:school-loaded`, updates counts, and switches to step 6 for `demo-xml`.
  - `tests/round4_b2_open_demo_editor.test.js` — unit regression test (Pre-fix FAIL → Post-fix PASS).
  - `e2e/round4-b2-open-demo-editor.spec.js` — Playwright e2e test (**NOT YET RUN**).

### 3. B5 — Subject names split mid-word in Classes grid cards (`Engli/sh`)
- **Commit:** `991c6ec`
- **Root Cause:** `wrapSize()` inside `autoFitSubjectCodes()` in `js/ui/editor/grid_canvas.js` contained a single-word fallback branch (`if (words.length === 1 && wOf(w, WRAP_MIN_PX) > avail && ...)`) that allowed breaking a single unspaced word across two lines instead of falling through to the short-code / shrink ladder.
- **Files Changed:**
  - `js/ui/editor/grid_canvas.js` — removed the single-word mid-word split branch in `wrapSize()` while preserving clean multi-word space wrapping (`"Hindi Gram"`).
  - `tests/round4_b5_subject_no_midword_split.test.js` — unit regression test (Pre-fix FAIL → Post-fix PASS).
- **E2E Status:** **NOT YET RUN**.

### 4. B4 — Amber soft-conflict period headers while carrying
- **Commit:** `8767ef8`
- **Root Cause:** `paintHeaders()` in `js/ui/editor/availability_shading.js` collapsed all non-`"red"` validity highlights into `"ok"`, never writing `data-availability="soft-conflict"` onto `.chrx-h-period` or `.chrx-focus-period`, and no CSS rule styled `[data-availability="soft-conflict"]` period headers.
- **Files Changed:**
  - `js/ui/editor/availability_shading.js` — tracked `ok` (`"green"`) and `soft` (`"amber"`) sets separately in `paintHeaders()` (with fallback to slot `data-availability` when called standalone) using precedence `ok` > `soft-conflict` > `hard-conflict`.
  - `css/editor.css` — added `#editor-root :is(.chrx-h-period, .chrx-focus-period)[data-availability="soft-conflict"]` amber styling (without touching `css/editor-v3.css`).
  - `js/ui/editor/__tests__/availability_shading.test.js` — added B4 test (Pre-fix FAIL: `expected 'ok' to be 'soft-conflict'` → Post-fix PASS: `6/6 passed`).
- **E2E Status:** **NOT YET RUN**.

### 5. B6 — Hover tip off-screen while carrying
- **Commit:** `1fe0aa8`
- **Root Cause:** `showHoverTip()` in `js/ui/editor/grid_canvas.js` unconditionally appended `#chrx-hover-tip` inside `#editor-inspector-root`. When the bottom curtain/inspector sat near or past the bottom of the viewport, `#chrx-hover-tip` rendered below `window.innerHeight` (e.g., `bottom: 1009px` on `1440×900`).
- **Files Changed:**
  - `js/ui/editor/grid_canvas.js` — `onMouseOver()` passes `anchorRect: vk.getBoundingClientRect()`; `showHoverTip()` checks whether the docked tip/host overflows the viewport and, when it does, floats `#chrx-hover-tip` on `document.body` (`position: fixed`, `z-index: 9000`, `pointer-events: none`) clamped strictly within `[8, vw - tipW - 8]` and `[8, vh - tipH - 8]` near the hovered card.
  - `css/editor.css` — added `.chrx-hover-tip.chrx-hover-tip--floating` card elevation/border styling.
  - `tests/round4_b6_hover_tip_viewport.test.js` — unit regression test (Pre-fix FAIL: `expected 1009 <= 892` → Post-fix PASS: `1 passed` in 2.45s).
- **E2E Status:** **NOT YET RUN**.

### 6. B7 — Blank student print templates
- **Commit:** `97215d4`
- **Root Cause:** `print_presets.js` dispatched `timetable_for_student`, `timetable_for_each_student`, and `summary_of_students` directly to `APP.PrintPivot.renderPreset()`, which returned zero pages / blank output when `school.students` was empty. `templates/_helpers.js` `emptyPage()` also omitted explicit paper dimensions and body guidance.
- **Files Changed:**
  - `js/ui/print_preview/print_presets.js` — added `isStudentPreset()` + `renderEmptyStudentsPage()` guard in `registerAll()` so all 3 student presets render a styled A4 empty-state page (`"No students in this timetable yet. Add students in School / Students..."`) when `school.students` is empty.
  - `js/ui/print_preview/templates/_helpers.js` — updated `emptyPage()` to use landscape A4 dimensions, explicit message block, and footer.
  - `tests/round4_b7_student_print_empty.test.js` — unit regression test (Pre-fix FAIL: `expected 0 to be 1` → Post-fix PASS: `1 passed` in 1.11s).
- **E2E Status:** **NOT YET RUN**.

### 7. B3 — Placed/unplaced counts out of sync while carrying / after swap displacement
- **Commit:** `796363c`
- **Root Cause:** `fillOverviewStats()` updated `#chrx-ob-stats` and `#chrx-tray-stats` (the `placed` count) only during full `Editor.render()`. Incremental drag/swap commits run `Editor.patchCells()`, which called `syncUnplacedCount(S)` and `updateClassPanel(S)` but never called `fillOverviewStats()`, leaving the tray's `placed` count stale (e.g., `951 placed` alongside `1 unplaced`). Additionally, `fillOverviewStats()` returned early when `#chrx-ob-stats` was absent in focus mode even if `#chrx-tray-stats` existed.
- **Files Changed:**
  - `js/ui/editor/grid_canvas.js` — updated `fillOverviewStats()` to run when either `#chrx-ob-stats` or `#chrx-tray-stats` exists, and called `fillOverviewStats(rootEl, S, allRows, perspective)` inside both focus and overview branches of `patchCells()`.
  - `tests/round4_b3_placed_count_sync.test.js` — unit regression test (Pre-fix FAIL: `expected '...2placed0unplaced' to contain '1placed'` → Post-fix PASS: `1 passed` in 1.03s).
- **E2E Status:** **NOT YET RUN**.

---

## Pending Verification Queue (Run When Machine Is Free)
1. Full unit test suite: `npx vitest run` — **NOT YET RUN**
2. Related Playwright e2e specs with `E2E_PORT=5270` (or `5271+`):
   - `e2e/round4-b1-undo-clears-hand.spec.js` — PASS (re-run on final commit)
   - `e2e/round4-b2-open-demo-editor.spec.js` — **NOT YET RUN**
   - `e2e/drag-card.spec.js` — **NOT YET RUN**
   - `e2e/curtain.spec.js` — **NOT YET RUN**
   - `e2e/print-smoke.spec.js` — **NOT YET RUN**
