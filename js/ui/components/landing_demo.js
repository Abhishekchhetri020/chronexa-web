// Illustrative school, independent of the visitor's file. A lesson keeps its
// identity across all five frames, including the move from Wed P2 to Thu P3.
const STAGES = ["lessons", "solve", "conflict", "reassign", "ready"];
const captions = [
  "Placing fixed lessons", "Filling available periods", "Clash, Wed period 2",
  "Maths moved to Thu period 3", "Week complete, no clashes",
];
const subjects = [
  ["Maths", "101", "ma"], ["Science", "Lab", "sc"],
  ["English", "204", "en"], ["History", "108", "ss"], ["Art", "Studio", "ar"],
];
const fixed = new Set([0, 2, 4, 6, 7, 9, 10, 12, 15, 18, 20, 21, 24]);
const source = 7, target = 13;
const active = new WeakMap();

function makeCard(index) {
  const [name, room, fam] = subjects[(index % 5 + Math.floor(index / 5)) % 5];
  const card = document.createElement("span");
  card.className = "chrx-landing-demo__card";
  card.dataset.fam = fam;
  card.innerHTML = `<b>${name}</b><small>${room}</small>`;
  return card;
}

// Hero living HTML pictures animate directly with CSS keyframes on first paint.
function playHeroBoard() {}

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
