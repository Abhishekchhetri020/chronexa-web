// Illustrative school, independent of the visitor's file. A lesson keeps its
// identity across all five frames, including the move from Wed P2 to Thu P3.
// Also plays the one-shot hero loom weave animation once on load.
const STAGES = ["lessons", "solve", "conflict", "reassign", "ready"];
const captions = [
  "Placing fixed lessons", "Filling available periods", "Clash · Wed, period 2",
  "Maths moved to Thu, period 3", "Week complete · No clashes",
];
const subjects = [
  ["Maths", "101", "ma"], ["Science", "Lab", "sc"],
  ["English", "204", "en"], ["History", "108", "ss"], ["Art", "Studio", "ar"],
];
const fixed = new Set([0, 2, 4, 6, 7, 9, 10, 12, 15, 18, 20, 21, 24]);
const source = 7, target = 13;
const active = new WeakMap();
const wovenPlayed = new WeakSet();

function makeCard(index) {
  const [name, room, fam] = subjects[(index % 5 + Math.floor(index / 5)) % 5];
  const card = document.createElement("span");
  card.className = "chrx-landing-demo__card";
  card.dataset.fam = fam;
  card.innerHTML = `<b>${name}</b><small>${room}</small>`;
  return card;
}

function playHeroWeave() {
  const loom = document.getElementById("wv-loom");
  if (!loom || wovenPlayed.has(loom)) return;
  wovenPlayed.add(loom);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const status = loom.querySelector("[data-loom-status]");
  const mover = loom.querySelector("[data-loom-mover]");
  const clashCell = loom.querySelector("[data-loom-clash]");
  const cells = [...loom.querySelectorAll(".wv-cell")];
  const threads = loom.querySelector(".wv-loom-threads");
  if (reduced || !mover || !clashCell || !cells.length) {
    loom.classList.add("is-settled");
    if (status) status.textContent = "42 of 42 periods placed · No clashes";
    return;
  }

  loom.classList.add("is-weaving");
  if (status) status.textContent = "Weaving 42 periods…";

  // Draw warp/weft & accent threads in once.
  const paths = threads ? [...threads.querySelectorAll("path")] : [];
  for (const p of paths) {
    const len = typeof p.getTotalLength === "function" ? p.getTotalLength() : 400;
    p.style.strokeDasharray = `${len}`;
    p.style.strokeDashoffset = `${len}`;
    p.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], {
      duration: 950,
      easing: "cubic-bezier(.22,.8,.2,1)",
      fill: "forwards",
    });
  }

  // Weave all cells row by row (mover arrives at the clash cell first).
  cells.forEach((cell, i) => {
    const row = Math.floor(i / 6);
    const col = i % 6;
    const delay = row * 70 + col * 24;
    if (cell === mover) return;
    cell.animate([
      { opacity: 0, transform: "translateY(8px) scale(.92)" },
      { opacity: 1, transform: "none" },
    ], { duration: 280, delay, easing: "cubic-bezier(.22,.8,.2,1)", fill: "backwards" });
  });

  // Measure the move delta between clash spot (Wed P3) and final spot (Thu P5).
  const toRect = mover.getBoundingClientRect();
  const fromRect = clashCell.getBoundingClientRect();
  const dx = fromRect.left - toRect.left;
  const dy = fromRect.top - toRect.top;

  mover.style.opacity = "0";
  const t1 = setTimeout(() => {
    if (!loom.isConnected) return;
    mover.style.opacity = "1";
    mover.style.zIndex = "8";
    mover.style.transform = `translate(${dx}px, ${dy}px) translate(-4px, -4px)`;
    mover.classList.add("is-clash");
    clashCell.classList.add("is-clash");
    loom.classList.add("is-clashing");
    if (status) {
      status.textContent = "Clash · Wed, period 3";
      status.dataset.tone = "clash";
    }
  }, 1050);

  const t2 = setTimeout(() => {
    if (!loom.isConnected) return;
    mover.classList.remove("is-clash");
    clashCell.classList.remove("is-clash");
    loom.classList.remove("is-clashing");
    mover.classList.add("is-moving");
    if (status) {
      status.textContent = "Moving Maths to Thu, period 5";
      status.dataset.tone = "move";
    }
    mover.animate([
      { transform: `translate(${dx}px, ${dy}px) translate(-4px, -4px) scale(1.04)` },
      { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 16}px) scale(1.06)` },
      { transform: "translate(0, 0) scale(1)" },
    ], { duration: 640, easing: "cubic-bezier(.22,.8,.2,1)", fill: "forwards" });
    mover.style.transform = "";
  }, 1780);

  const t3 = setTimeout(() => {
    if (!loom.isConnected) return;
    mover.classList.remove("is-moving");
    mover.style.zIndex = "";
    mover.style.opacity = "";
    mover.getAnimations().forEach(a => a.cancel());
    loom.classList.remove("is-weaving");
    loom.classList.add("is-settled");
    if (status) {
      status.textContent = "42 of 42 periods placed · No clashes";
      status.dataset.tone = "done";
    }
    for (const p of paths) {
      p.style.strokeDasharray = "";
      p.style.strokeDashoffset = "";
    }
  }, 2500);

  document.addEventListener("step:changed", e => {
    if (e.detail?.step !== 1) {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    }
  }, { once: true });
}

function render(container, state, step) {
  const { cells, cards, status, progress } = state;
  const clash = step === 2;
  const move = step === 3 && state.step === 2 && !state.reduced;
  const origin = move && cells[source].getBoundingClientRect();
  state.step = step;
  cells[source].classList.toggle("is-conflict", clash);
  cells[target].classList.toggle("is-destination", clash);
  cells[target].classList.toggle("is-moved", step === 3);
  let count = 0, entering = 0;
  cards.forEach((card, i) => {
    const visible = i === target ? step >= 2 : step > 0 || fixed.has(i);
    if (!visible) { card.remove(); return; }
    count++;
    const cell = cells[clash && i === target ? source : i];
    if (card.parentNode === cell) return;
    const fresh = !card.isConnected;
    cell.appendChild(card);
    if (fresh && !state.reduced && !state.frozen && i !== target) {
      card.animate([
        { opacity:0, transform:"translateY(-10px) scale(.94)" },
        { opacity:1, transform:"none" },
      ], { duration:360, delay:entering++ * 38, easing:"cubic-bezier(.22,.8,.2,1)", fill:"backwards" });
    }
  });
  if (move) {
    const end = cells[target].getBoundingClientRect();
    cards[target].animate([
      { transform: `translate(${origin.left-end.left}px,${origin.top-end.top}px) scale(.87)` },
      { transform: "translate(0,0) scale(1)" },
    ], { duration: 640, easing: "cubic-bezier(.22,.8,.2,1)" });
  }
  status.textContent = captions[step];
  status.dataset.tone = clash ? "conflict" : step >= 3 ? "done" : "";
  progress.textContent = `${count} / 25 lessons`;
  container.dispatchEvent(new CustomEvent("landing-demo:stage", {
    bubbles: true, detail: { stage: STAGES[step] },
  }));
}

function play(container, state, step = 0) {
  clearTimeout(state.timer);
  if (state.frozen || state.hidden || state.reduced || !container.isConnected) return;
  render(container, state, step);
  state.timer = setTimeout(() => play(container, state, (step + 1) % STAGES.length),
    [2500, 2300, 2900, 2400, 4000][step]);
}

function mount(container) {
  playHeroWeave();
  if (!container || active.has(container)) return;
  container.innerHTML = `
    <div class="chrx-landing-demo__days" aria-hidden="true">
      ${["Mon","Tue","Wed","Thu","Fri"].map(day => `<span>${day}</span>`).join("")}
    </div>
    <div class="chrx-landing-demo__grid" role="img" aria-label="Five-day timetable. Maths moves from Wednesday period 2 to Thursday period 3 to avoid History.">
      ${Array.from({length:25}, () => '<div class="chrx-landing-demo__cell"></div>').join("")}
    </div>`;
  const status = container.closest(".chrx-landing-demo").querySelector("[data-landing-demo-status]");
  const progress = document.createElement("span");
  progress.dataset.landingDemoProgress = "";
  status.after(progress);
  const state = {
    status, progress, cells: [...container.querySelectorAll(".chrx-landing-demo__cell")],
    cards: Array.from({ length:25 }, (_,i) => makeCard(i)),
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };
  active.set(container, state);
  if (state.reduced) return render(container, state, 4);
  if (!window.IntersectionObserver) return play(container, state);
  state.hidden = true;
  state.observer = new IntersectionObserver(([entry]) => {
    state.hidden = !entry.isIntersecting;
    if (state.hidden) clearTimeout(state.timer);
    else play(container, state, state.step ?? 0);
  }, { threshold: .12 });
  state.observer.observe(container);
}

function destroy(container) {
  const state = active.get(container);
  if (!state) return;
  clearTimeout(state.timer);
  state.observer?.disconnect();
  state.progress.remove();
  container.replaceChildren();
  active.delete(container);
}

function setStage(container, stage) {
  const state = active.get(container);
  if (!state || !STAGES.includes(stage)) return;
  clearTimeout(state.timer);
  for (const animation of container.getAnimations({subtree:true})) animation.finish();
  state.frozen = true;
  render(container, state, STAGES.indexOf(stage));
}

function resume(container) {
  const state = active.get(container);
  if (!state) return;
  state.frozen = false;
  play(container, state, state.step ?? 0);
}

export const LandingDemo = { mount, destroy, setStage, resume, isFrozen: c => !!active.get(c)?.frozen, STAGES, playHeroWeave };
window.LandingDemo = LandingDemo;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", playHeroWeave, { once: true });
} else {
  requestAnimationFrame(playHeroWeave);
}
