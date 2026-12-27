/* The moving front page. Two small stories play in the doors: a clash is seen
 * and the lesson slides to a free place; a teacher is away and every lesson
 * gets someone. Below, each part arrives as you scroll. Transform and opacity
 * only, nothing runs off screen, and one button stops it all. */
const still = matchMedia("(prefers-reduced-motion: reduce)");
const wide = matchMedia("(min-width: 1021px)");
const EASE = "cubic-bezier(.22,.8,.2,1)", SPRING = "cubic-bezier(.34,1.4,.5,1)";
const KEY = "chronexa.motion";
const home = document.querySelector(".cx-home");
const wait = ms => new Promise(r => setTimeout(r, ms));
const visible = new Set();
let paused = still.matches;
try { paused ||= localStorage.getItem(KEY) === "off"; } catch { /* private window */ }

const playing = el => !paused && !document.hidden && visible.has(el) && document.body.classList.contains("chrx-landing-active");
async function turn(el) { while (!playing(el)) await wait(400); }

/* ── Door 1: a clash, and its fix ── */
const MOVES = [[7, 16], [20, 3], [11, 24], [14, 1], [28, 9]];
async function week(pic) {
  const cells = [...pic.querySelectorAll(".cx-wk")], say = pic.querySelector("[data-week-say]");
  if (cells.length < 30 || !say) return;
  const rest = say.textContent;
  await wait(1800);
  pic.classList.add("has-run");
  for (let n = 0; ; n++) {
    await turn(pic);
    const [a, b] = MOVES[n % MOVES.length].map(i => cells[i]).filter(c => c.offsetParent);
    if (!a || !b) { await wait(300); continue; }
    a.classList.add("is-clash"); say.textContent = "1 clash"; say.dataset.tone = "bad";
    await wait(1100);
    a.classList.replace("is-clash", "is-held");
    const from = a.getBoundingClientRect(), to = b.getBoundingClientRect(), x = to.left - from.left, y = to.top - from.top;
    const go = { duration: 760, easing: EASE };
    const there = a.animate([{ transform: "none" }, { transform: `translate(${x / 2}px,${y / 2 - 18}px) scale(1.14)` }, { transform: `translate(${x}px,${y}px)` }], go);
    b.animate([{ transform: "none" }, { transform: `translate(${-x}px,${-y}px)` }], go);
    await there.finished.catch(() => {});
    [a.textContent, b.textContent] = [b.textContent, a.textContent];
    [a.dataset.fam, b.dataset.fam] = [b.dataset.fam, a.dataset.fam];
    a.classList.remove("is-held");
    b.animate([{ transform: "scale(1.1)" }, { transform: "none" }], { duration: 320, easing: SPRING });
    say.textContent = "No clashes"; say.dataset.tone = "good";
    await wait(1700);
    say.textContent = rest; delete say.dataset.tone;
    await wait(1500);
  }
}

/* ── Door 2: a morning's cover ── */
const MORNINGS = [
  ["Tuesday morning", "Mr. Khan", ["P2", "ss", "9B · SST", "Ms. Sen"], ["P4", "ss", "7A · SST", "Mr. Paul"], ["P6", "gk", "6B · GK", "Ms. Iyer"]],
  ["Wednesday morning", "Ms. Bose", ["P1", "en", "10A · Eng", "Mr. Rao"], ["P2", "en", "8B · Eng", "Ms. Nair"], ["P5", "li", "5A · Library", "Mr. Das"]],
  ["Monday morning", "Ms. Verma", ["P1", "ma", "8A · Maths", "Mr. Das"], ["P3", "sc", "7B · Sci", "Ms. Nair"], ["P5", "en", "6A · Eng", "Mr. Rao"]],
];
async function morning(pic) {
  const day = pic.querySelector(".cx-morning-pic__bar strong"), badge = pic.querySelector(".cx-mp-badge");
  const strike = pic.querySelector(".cx-mp-strike"), who = strike?.querySelector("b"), rows = [...pic.querySelectorAll(".cx-mp-row")];
  if (!day || !badge || !who || rows.length !== 3) return;
  await wait(4600);
  strike.classList.add("has-run");
  for (let n = 0; ; n++) {
    await turn(pic);
    const [title, name, ...lessons] = MORNINGS[n % MORNINGS.length], parts = [day, badge, strike, ...rows];
    await Promise.all(parts.map((el, i) => el.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-6px)" }], { duration: 220, delay: i * 25, easing: "ease-in", fill: "both" }).finished.catch(() => {})));
    day.textContent = title; who.textContent = name; badge.textContent = "3 to cover"; badge.classList.add("is-open");
    strike.classList.add("is-here");
    lessons.forEach(([p, fam, cls, cover], i) => {
      const [a, b, c] = rows[i].children;
      a.textContent = p; b.textContent = cls; b.dataset.fam = fam; c.textContent = cover; c.style.opacity = 0;
    });
    parts.forEach((el, i) => { el.getAnimations().forEach(x => x.cancel()); el.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 340, delay: i * 45, easing: EASE, fill: "backwards" }); });
    await wait(1000);
    strike.classList.remove("is-here");
    await wait(620);
    for (const row of rows) {
      const c = row.children[2];
      c.style.opacity = "";
      c.animate([{ opacity: 0, transform: "translateX(26px) scale(.9)" }, { opacity: 1, transform: "none" }], { duration: 460, easing: SPRING });
      await wait(420);
    }
    badge.textContent = "Covered"; badge.classList.remove("is-open");
    badge.animate([{ transform: "scale(.7)" }, { transform: "none" }], { duration: 420, easing: SPRING });
    await wait(4200);
  }
}

/* ── The pictures lean a little towards the pointer ── */
function lean(door, pic) {
  if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  let frame = 0;
  door.addEventListener("pointermove", e => {
    if (paused || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const r = door.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
      pic.style.transform = `perspective(900px) rotateX(${(-y * 3.4).toFixed(2)}deg) rotateY(${(x * 4.4).toFixed(2)}deg) translateZ(8px)`;
    });
  });
  door.addEventListener("pointerleave", () => { cancelAnimationFrame(frame); frame = 0; pic.style.transform = ""; });
}

/* ── The steps play by themselves on a wide screen until someone chooses ── */
const HOLD = 7000;
function autoplay(list) {
  const band = list.closest(".cx-band"), tabs = [...list.querySelectorAll('[role="tab"]')];
  if (!band || tabs.length < 2) return;
  let mine = false, over = false, gone = 0, last = 0, done = false;
  const stop = () => { done = true; list.classList.remove("is-auto"); };
  list.addEventListener("click", () => { if (!mine) stop(); });
  list.addEventListener("keydown", stop);
  band.addEventListener("pointerenter", () => { over = true; });
  band.addEventListener("pointerleave", () => { over = false; });
  const tick = () => {
    if (done) return;
    const now = performance.now(), run = playing(band) && wide.matches && !over && !band.contains(document.activeElement);
    if (run) {
      gone += Math.min(now - last, 200);
      list.classList.add("is-auto");
      const i = tabs.findIndex(t => t.getAttribute("aria-selected") === "true");
      tabs[i].style.setProperty("--run", Math.min(gone / HOLD, 1).toFixed(3));
      if (gone >= HOLD) { gone = 0; tabs[i].style.setProperty("--run", 0); mine = true; tabs[(i + 1) % tabs.length].click(); mine = false; }
    }
    last = now;
    setTimeout(tick, 100);
  };
  tick();
}

/* ── One switch for all of it ── */
function wireSwitch(btn) {
  const show = () => {
    home.classList.toggle("is-still", paused);
    btn.setAttribute("aria-pressed", String(paused));
    btn.title = btn.ariaLabel = paused ? "Play the moving pictures" : "Pause the moving pictures";
  };
  btn.hidden = still.matches;
  btn.addEventListener("click", () => { paused = !paused; try { localStorage.setItem(KEY, paused ? "off" : "on"); } catch { /* private window */ } show(); });
  still.addEventListener("change", () => { paused = still.matches; btn.hidden = still.matches; show(); });
  show();
}

function start() {
  if (!home || home.dataset.motion) return;
  home.dataset.motion = "1";
  const btn = document.getElementById("cx-motion-toggle");
  if (btn) wireSwitch(btn);
  const seen = new IntersectionObserver(list => { for (const e of list) e.isIntersecting ? visible.add(e.target) : visible.delete(e.target); }, { threshold: .35 });
  const weekPic = home.querySelector(".cx-week-pic"), dayPic = home.querySelector(".cx-morning-pic");
  for (const el of [weekPic, dayPic, ...home.querySelectorAll(".cx-band")]) if (el) seen.observe(el);
  if (weekPic) { week(weekPic); lean(weekPic.closest(".cx-door"), weekPic); }
  if (dayPic) { morning(dayPic); lean(dayPic.closest(".cx-door"), dayPic); }
  // Each line, light and name comes in after the one before it.
  for (const [group, item] of [[".cx-ds-list", "li"], [".cx-sb-suggest", "li"], [".cx-dy-board", ".cx-dy-cov"], [".cx-nt-mini", ".cx-nt-line"], [".cx-rg-bars", ".cx-rg-track i"], [".cx-tray-days span", "i"]])
    for (const g of home.querySelectorAll(group)) g.querySelectorAll(item).forEach((el, i) => el.style.setProperty("--n", i));
  home.querySelectorAll(".cx-tray-days > div").forEach((el, i) => el.style.setProperty("--d", i));
  home.querySelectorAll("[data-showcase]").forEach(autoplay);
  // Parts below the fold arrive once. Without this script they are simply there.
  if (still.matches) return;
  const arrive = new IntersectionObserver(list => { for (const e of list) if (e.isIntersecting) { e.target.classList.add("is-in"); arrive.unobserve(e.target); } }, { rootMargin: "0px 0px -6% 0px" });
  for (const el of home.querySelectorAll("[data-arrive]")) {
    if (el.getBoundingClientRect().top < innerHeight) continue;
    el.classList.add("will-arrive"); arrive.observe(el);
  }
}
start();
