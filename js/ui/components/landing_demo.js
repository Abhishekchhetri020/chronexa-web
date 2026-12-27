// Illustrative school, independent of the visitor's file. A lesson keeps its
// identity across all five frames, including the move from Wed P2 to Thu P3.
// Also plays the one-shot Desk hero animation once on load: 6 lesson blocks
// rise from the plum tray into free slots, the last lands on a busy slot and
// turns crimson, then moves cleanly to a free slot and rests as a full week.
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
const boardPlayed = new WeakSet();

function makeCard(index) {
  const [name, room, fam] = subjects[(index % 5 + Math.floor(index / 5)) % 5];
  const card = document.createElement("span");
  card.className = "chrx-landing-demo__card";
  card.dataset.fam = fam;
  card.innerHTML = `<b>${name}</b><small>${room}</small>`;
  return card;
}

function playHeroBoard() {
  const board = document.getElementById("dk-hero-board");
  if (!board || boardPlayed.has(board)) return;
  boardPlayed.add(board);

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const status = board.querySelector("[data-board-status]");
  const trayCount = board.querySelector("[data-tray-count]");
  const tray = board.querySelector(".dk-tray");
  const mover = board.querySelector("[data-board-mover]");
  const clashCell = board.querySelector("[data-board-clash]");
  const risers = [...board.querySelectorAll("[data-rise]")]
    .sort((a, b) => Number(a.dataset.rise) - Number(b.dataset.rise));

  const settle = () => {
    board.classList.remove("is-playing", "is-clashing");
    board.classList.add("is-settled");
    if (status) {
      status.textContent = "42 of 42 placed · No clashes";
      status.dataset.tone = "done";
    }
    if (trayCount) trayCount.textContent = "All placed";
    for (const node of [...risers, mover, clashCell]) {
      if (!node) continue;
      node.classList.remove("is-clash", "is-moving", "is-from-tray");
      node.style.transform = "";
      node.style.opacity = "";
      node.style.zIndex = "";
      node.getAnimations().forEach(a => a.cancel());
    }
  };

  if (reduced || !tray || !mover || !clashCell || !risers.length) {
    settle();
    return;
  }

  const timers = [];
  const later = (fn, ms) => timers.push(setTimeout(() => { if (board.isConnected) fn(); }, ms));
  const queue = [...risers, mover];
  const trayRect = tray.getBoundingClientRect();
  const originCenterX = trayRect.left + trayRect.width * 0.5;
  const originCenterY = trayRect.top + trayRect.height * 0.5;

  const deltaFromTray = (el, slotIdx, total) => {
    const r = el.getBoundingClientRect();
    const spread = ((slotIdx - (total - 1) / 2) / Math.max(1, total - 1)) * Math.min(trayRect.width * 0.62, 260);
    return {
      dx: originCenterX + spread - (r.left + r.width / 2),
      dy: originCenterY - (r.top + r.height / 2),
    };
  };

  board.classList.remove("is-settled");
  board.classList.add("is-playing");
  if (status) {
    status.textContent = "Filling free slots";
    status.dataset.tone = "play";
  }
  if (trayCount) trayCount.textContent = `${queue.length} unplaced`;

  // Hold the 5 normal rising blocks and the final Maths block down in the plum tray first.
  risers.forEach((el, i) => {
    const { dx, dy } = deltaFromTray(el, i, queue.length);
    el.style.opacity = "0";
    el.style.transform = `translate(${dx}px, ${dy}px) scale(0.84)`;
    el.style.zIndex = "6";
    const startMs = 140 + i * 210;
    later(() => {
      el.classList.add("is-from-tray");
      el.animate([
        { opacity: 0.96, transform: `translate(${dx}px, ${dy}px) scale(0.86)` },
        { opacity: 1, transform: `translate(${dx * 0.25}px, ${dy * 0.2 - 10}px) scale(1.03)` },
        { opacity: 1, transform: "none" },
      ], { duration: 480, easing: "cubic-bezier(.22,.8,.2,1)", fill: "forwards" });
      el.style.opacity = "1";
      el.style.transform = "";
      const left = queue.length - (i + 1);
      if (trayCount) trayCount.textContent = `${left} unplaced`;
      later(() => {
        el.classList.remove("is-from-tray");
        el.style.zIndex = "";
      }, 490);
    }, startMs);
  });

  // Final block (Maths) rises from the tray into Wed P3 where SST already sits -> clash.
  const moverRect = mover.getBoundingClientRect();
  const clashRect = clashCell.getBoundingClientRect();
  const clashDx = clashRect.left - moverRect.left;
  const clashDy = clashRect.top - moverRect.top;
  const moverTray = deltaFromTray(mover, risers.length, queue.length);

  mover.style.opacity = "0";
  mover.style.zIndex = "9";
  mover.style.transform = `translate(${moverTray.dx}px, ${moverTray.dy}px) scale(0.84)`;

  later(() => {
    mover.style.opacity = "1";
    mover.classList.add("is-from-tray");
    mover.animate([
      { opacity: 0.96, transform: `translate(${moverTray.dx}px, ${moverTray.dy}px) scale(0.86)` },
      { opacity: 1, transform: `translate(${clashDx - 5}px, ${clashDy - 5}px) scale(1.02)` },
    ], { duration: 460, easing: "cubic-bezier(.22,.8,.2,1)", fill: "forwards" });
    mover.style.transform = `translate(${clashDx - 5}px, ${clashDy - 5}px)`;
    if (trayCount) trayCount.textContent = "1 clash";
  }, 1260);

  later(() => {
    mover.getAnimations().forEach(a => a.cancel());
    mover.classList.remove("is-from-tray");
    mover.classList.add("is-clash");
    clashCell.classList.add("is-clash");
    board.classList.add("is-clashing");
    mover.style.transform = `translate(${clashDx - 4}px, ${clashDy - 4}px)`;
    if (status) {
      status.textContent = "Clash · Wed, period 3";
      status.dataset.tone = "clash";
    }
  }, 1740);

  // Move Maths smoothly from Wed P3 to its free slot at Thu P5.
  later(() => {
    mover.classList.remove("is-clash");
    clashCell.classList.remove("is-clash");
    board.classList.remove("is-clashing");
    mover.classList.add("is-moving");
    if (status) {
      status.textContent = "Moving Maths to Thu, period 5";
      status.dataset.tone = "move";
    }
    if (trayCount) trayCount.textContent = "Resolving";
    mover.animate([
      { transform: `translate(${clashDx - 4}px, ${clashDy - 4}px) scale(1.04)` },
      { transform: `translate(${clashDx * 0.4}px, ${clashDy * 0.4 - 18}px) scale(1.06)` },
      { transform: "translate(0, 0) scale(1)" },
    ], { duration: 600, easing: "cubic-bezier(.22,.8,.2,1)", fill: "forwards" });
    mover.style.transform = "";
  }, 2480);

  later(settle, 3140);

  document.addEventListener("step:changed", e => {
    if (e.detail?.step !== 1) {
      timers.forEach(clearTimeout);
      settle();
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
        { opacity: 0, transform: "translateY(-10px) scale(.94)" },
        { opacity: 1, transform: "none" },
      ], { duration: 360, delay: entering++ * 38, easing: "cubic-bezier(.22,.8,.2,1)", fill: "backwards" });
    }
  });
  if (move) {
    const end = cells[target].getBoundingClientRect();
    cards[target].animate([
      { transform: `translate(${origin.left - end.left}px,${origin.top - end.top}px) scale(.87)` },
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
  playHeroBoard();
  if (!container || active.has(container)) return;
  container.innerHTML = `
    <div class="chrx-landing-demo__days" aria-hidden="true">
      ${["Mon", "Tue", "Wed", "Thu", "Fri"].map(day => `<span>${day}</span>`).join("")}
    </div>
    <div class="chrx-landing-demo__grid" role="img" aria-label="Five-day timetable. Maths moves from Wednesday period 2 to Thursday period 3 to avoid History.">
      ${Array.from({ length: 25 }, () => '<div class="chrx-landing-demo__cell"></div>').join("")}
    </div>`;
  const status = container.closest(".chrx-landing-demo").querySelector("[data-landing-demo-status]");
  const progress = document.createElement("span");
  progress.dataset.landingDemoProgress = "";
  status.after(progress);
  const state = {
    status, progress, cells: [...container.querySelectorAll(".chrx-landing-demo__cell")],
    cards: Array.from({ length: 25 }, (_, i) => makeCard(i)),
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
  for (const animation of container.getAnimations({ subtree: true })) animation.finish();
  state.frozen = true;
  render(container, state, STAGES.indexOf(stage));
}

function resume(container) {
  const state = active.get(container);
  if (!state) return;
  state.frozen = false;
  play(container, state, state.step ?? 0);
}

export const LandingDemo = { mount, destroy, setStage, resume, isFrozen: c => !!active.get(c)?.frozen, STAGES, playHeroBoard, playHeroWeave: playHeroBoard };
window.LandingDemo = LandingDemo;

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", playHeroBoard, { once: true });
} else {
  requestAnimationFrame(playHeroBoard);
}
