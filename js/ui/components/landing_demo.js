/**
 * Landing demo — a small timetable that places, detects, and resolves cards.
 *
 * Stage-machine edition (landing redesign 2026-08-02): the loop is a 12s,
 * five-stage progression (lessons → solve → conflict → reassign → ready)
 * with a pause between phases, and any stage can be frozen for manual
 * inspection via the landing page stepper tabs.
 *
 * Exports window.LandingDemo = { mount, destroy, setStage, resume, isFrozen, STAGES }.
 * Emits "landing-demo:stage" (bubbles; detail: {stage}) on the container
 * whenever the visible stage changes.
 */
(function (global) {
  "use strict";

  const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
  const SUBJECTS = [
    { abbr: "MTH", color: "#2f6fed" },
    { abbr: "SCI", color: "#1f8a70" },
    { abbr: "ENG", color: "#c47a18" },
    { abbr: "HIS", color: "#b24b4b" },
    { abbr: "ART", color: "#7556a8" },
  ];
  const SOLVED = [
    [0, 1, 2, 3, 4],
    [1, 2, 3, 4, 0],
    [2, 3, 4, 0, 1],
    [3, 4, 0, 1, 2],
    [4, 0, 1, 2, 3],
  ];

  const STAGES = ["lessons", "solve", "conflict", "reassign", "ready"];
  const STAGE_STATUS = {
    lessons:  ["Reading lessons…", "working"],
    solve:    ["Solver placing cards…", "working"],
    conflict: ["Conflict found — Wed P2 double-booked", "conflict"],
    reassign: ["Reassigning the clashing card…", "working"],
    ready:    ["Ready — the week is scheduled", "done"],
  };
  const LOOP_MS = 12000;

  // Which cards each phase adds to the 5×5 grid.
  const LESSON_CARDS = [[0, 0], [6, 2], [12, 4], [18, 1], [24, 3]];
  const SOLVE_CARDS  = [[4, 4], [8, 3], [16, 0], [20, 4]];
  const ALL_CARDS    = LESSON_CARDS.concat(SOLVE_CARDS);
  const CONFLICT_CELL = 7;

  const active = new Map();

  function mount(container) {
    if (!container) return;
    destroy(container);

    container.innerHTML = `
      <div class="chrx-landing-demo__days" aria-hidden="true">
        ${DAYS.map((day) => `<span>${day}</span>`).join("")}
      </div>
      <div class="chrx-landing-demo__grid" role="img"
           aria-label="Animated five-day timetable preview that places cards, detects a conflict, and resolves it.">
        ${Array.from({ length: 25 }, (_, i) => `<div class="chrx-landing-demo__cell" data-cell="${i}"></div>`).join("")}
      </div>
    `;

    const reduced = global.matchMedia && global.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      // Reduced motion: no loop, no registered state — render the final
      // frame; the stepper still swaps static frames via setStage().
      renderStage(container, "ready");
      emit(container, "ready");
      return;
    }

    const state = { timers: [], stopped: false, frozen: null };
    active.set(container, state);
    // The preview is several screens down. Do no timer or DOM work while
    // it is offscreen, and retain any stage the visitor selected manually.
    if (global.IntersectionObserver) {
      state.hidden = true;
      state.observer = new IntersectionObserver(([entry]) => {
        if (state.stopped || state.hidden === !entry.isIntersecting) return;
        state.hidden = !entry.isIntersecting;
        if (state.hidden) {
          state.timers.forEach((timer) => global.clearTimeout(timer));
          state.timers = [];
        } else play(container, state);
      }, { rootMargin: "180px" });
      state.observer.observe(container);
    } else play(container, state);
  }

  function play(container, state) {
    if (state.stopped || state.hidden || state.frozen || !container.isConnected) return;
    reset(container);
    gotoStage(container, "lessons");

    LESSON_CARDS.forEach(([cell, subject], index) => {
      later(state, 380 + index * 300, () => {
        place(container, cell, subject);
        setProgress(container, placedLabel(index + 1));
      });
    });

    later(state, 2300, () => gotoStage(container, "solve"));
    SOLVE_CARDS.forEach(([cell, subject], index) => {
      later(state, 2500 + index * 300, () => {
        place(container, cell, subject);
        setProgress(container, placedLabel(LESSON_CARDS.length + index + 1));
      });
    });

    // Pause so the placed grid reads, then surface the conflict.
    later(state, 4600, () => {
      gotoStage(container, "conflict");
      place(container, CONFLICT_CELL, 0);
      place(container, CONFLICT_CELL, 3, true);
      setProgress(container, placedLabel(ALL_CARDS.length + 2));
      container.querySelector(`[data-cell="${CONFLICT_CELL}"]`)?.classList.add("is-conflict");
    });

    // Hold the conflict on screen, then clear the clashing card.
    later(state, 6800, () => {
      gotoStage(container, "reassign");
      container.querySelector(".is-conflict-card")?.remove();
      place(container, 13, 3);
      container.querySelector(`[data-cell="${CONFLICT_CELL}"]`)?.classList.remove("is-conflict");
    });

    later(state, 8000, () => {
      gotoStage(container, "ready");
      renderSolved(container);
    });

    // Hold the solved frame, then loop.
    later(state, LOOP_MS, () => play(container, state));
  }

  function gotoStage(container, stage) {
    const [text, tone] = STAGE_STATUS[stage] || ["", ""];
    setStatus(container, text, tone);
    if (stage === "ready") setProgress(container, placedLabel(SOLVED.flat().length));
    emit(container, stage);
  }

  /**
   * Render a static, deterministic frame for one stage. Used for frozen
   * (stepper) inspection and for the reduced-motion path.
   */
  function renderStage(container, stage) {
    reset(container);
    if (stage === "lessons") {
      LESSON_CARDS.slice(0, 3).forEach(([cell, subject]) => place(container, cell, subject));
    } else if (stage === "solve") {
      ALL_CARDS.forEach(([cell, subject]) => place(container, cell, subject));
    } else if (stage === "conflict") {
      ALL_CARDS.forEach(([cell, subject]) => place(container, cell, subject));
      place(container, CONFLICT_CELL, 0);
      place(container, CONFLICT_CELL, 3, true);
      container.querySelector(`[data-cell="${CONFLICT_CELL}"]`)?.classList.add("is-conflict");
    } else if (stage === "reassign") {
      place(container, 13, 3);
      ALL_CARDS.forEach(([cell, subject]) => place(container, cell, subject));
      place(container, CONFLICT_CELL, 0);
      container.querySelector(`[data-cell="${CONFLICT_CELL}"]`)?.classList.add("is-solved");
    } else {
      renderSolved(container);
    }
    const [text, tone] = STAGE_STATUS[stage] || ["", ""];
    setStatus(container, text, tone);
    setProgress(container, placedLabel(container.querySelectorAll(".chrx-landing-demo__card").length));
  }

  function emit(container, stage) {
    container.dispatchEvent(new CustomEvent("landing-demo:stage", {
      bubbles: true,
      detail: { stage },
    }));
  }

  function later(state, delay, fn) {
    const id = global.setTimeout(() => {
      state.timers = state.timers.filter((timer) => timer !== id);
      if (!state.stopped) fn();
    }, delay);
    state.timers.push(id);
  }

  function place(container, cellIndex, subjectIndex, conflict) {
    const cell = container.querySelector(`[data-cell="${cellIndex}"]`);
    const subject = SUBJECTS[subjectIndex];
    if (!cell || !subject) return;
    const card = document.createElement("span");
    card.className = "chrx-landing-demo__card" + (conflict ? " is-conflict-card" : "");
    card.style.setProperty("--demo-card", subject.color);
    card.textContent = subject.abbr;
    cell.appendChild(card);
  }

  function renderSolved(container) {
    reset(container);
    SOLVED.flat().forEach((subjectIndex, cellIndex) => place(container, cellIndex, subjectIndex));
    container.querySelectorAll(".chrx-landing-demo__cell").forEach((cell) => cell.classList.add("is-solved"));
  }

  function reset(container) {
    container.querySelectorAll(".chrx-landing-demo__card").forEach((card) => card.remove());
    container.querySelectorAll(".chrx-landing-demo__cell").forEach((cell) => {
      cell.classList.remove("is-conflict", "is-solved");
    });
  }

  function placedLabel(count) {
    return `${count} of ${SOLVED.flat().length} lessons placed`;
  }

  function panelOf(container) {
    return container.closest(".chrx-landing-demo");
  }

  /**
   * Stage-level status: the ONLY writer of the aria-live region. It is called
   * once per stage transition (≤5 per 12s cycle) so a screen reader is told
   * the story, not every counter tick.
   */
  function setStatus(container, text, tone) {
    const panel = panelOf(container);
    const status = panel && panel.querySelector("[data-landing-demo-status]");
    if (!status || status.textContent === text) return;
    status.textContent = text;
    const nextTone = tone || "";
    if (status.dataset.tone !== nextTone) status.dataset.tone = nextTone;
  }

  /**
   * Per-item placement counter. Deliberately a sibling of the live region so
   * these writes are never announced — the copy keeps its detail, the
   * announcement stays stage-level. Reuses the status class (no new CSS).
   */
  function setProgress(container, text) {
    const panel = panelOf(container);
    const status = panel && panel.querySelector("[data-landing-demo-status]");
    if (!status || !status.parentNode) return;
    let progress = panel.querySelector("[data-landing-demo-progress]");
    if (!progress) {
      progress = document.createElement("span");
      progress.className = status.className;
      progress.dataset.landingDemoProgress = "";
      status.parentNode.insertBefore(progress, status.nextSibling);
      // Keep a word space between the two chips now that they are siblings.
      status.parentNode.insertBefore(document.createTextNode(" "), progress);
    }
    if (progress.textContent !== text) progress.textContent = text;
  }

  function destroy(container) {
    const state = active.get(container);
    if (state) {
      state.stopped = true;
      state.observer?.disconnect();
      state.timers.forEach((timer) => global.clearTimeout(timer));
      active.delete(container);
    }
    if (container) container.innerHTML = "";
  }

  /** Freeze the loop on a stage for manual inspection (stepper tabs). */
  function setStage(container, stage) {
    if (!container || !STAGES.includes(stage)) return;
    const state = active.get(container);
    if (state) {
      state.frozen = stage;
      state.timers.forEach((timer) => global.clearTimeout(timer));
      state.timers = [];
    }
    renderStage(container, stage);
    emit(container, stage);
  }

  /** Resume the automatic loop after a freeze. */
  function resume(container) {
    const state = active.get(container);
    if (!state || state.stopped) return;
    state.frozen = null;
    state.timers.forEach((timer) => global.clearTimeout(timer));
    state.timers = [];
    play(container, state);
  }

  function isFrozen(container) {
    const state = active.get(container);
    return !!(state && state.frozen);
  }

  global.LandingDemo = { mount, destroy, setStage, resume, isFrozen, STAGES };
})(window);

// [vite-esm] exports auto-generated by the 2026-07 Vite migration.
export const LandingDemo = window.LandingDemo;
