/* The timetable while it is being built: one row for each class, one square for
 * each period. Every square is a real placement from the solver's best draft so
 * far; nothing here is made up to look busy. The moving light only says that the
 * search is still running. */
import { subjectTone } from "../editor/card_tone.js";

const POP_MS = 260;      // one square settling in
const SPREAD_MS = 1300;  // drafts arrive about every 2 s, so spread them out
const HEAD = 18, LABEL = 58, DAY_GAP = 8;

export function createLiveWeek() {
  const canvas = document.createElement("canvas");
  const light = document.createElement("i");
  const caption = document.createElement("p");
  caption.className = "csu-live__caption";
  const stage = document.createElement("div");
  stage.className = "csu-live__stage";
  stage.append(canvas, light);
  const node = document.createElement("figure");
  node.className = "csu-live";
  node.setAttribute("aria-hidden", "true");   // the counts below say it in words
  node.append(stage, caption);

  let plan = null, last = null, frame = 0;
  // The window is still opening at the first draw; redraw at its final width.
  const resized = window.ResizeObserver && new ResizeObserver(() => { if (plan && !frame) frame = requestAnimationFrame(draw); });

  function cellsOf(assignment) {
    const next = new Map();
    for (const a of assignment || []) {
      if (a?.day == null || a?.period == null) continue;
      const id = String(a.lessonId);
      const lesson = plan.lessons.get(id) || plan.lessons.get(id.replace(/#\d+$/, ""));
      if (!lesson) continue;
      const span = a.span || lesson.lessonLength || (lesson.isLabDouble ? 2 : 1);
      for (const classId of lesson.classIds || []) {
        const row = plan.rows.get(classId);
        if (row == null) continue;
        for (let i = 0; i < span; i++) {
          const col = plan.periodCol.get(a.period + i);
          if (col != null && a.day < plan.days) next.set(`${row}|${a.day}|${col}`, lesson.subjectId);
        }
      }
    }
    return next;
  }

  function start(school, cards, note) {
    cancelAnimationFrame(frame); frame = 0; last = null;
    const used = new Set((school?.lessons || []).flatMap(l => l.classIds || []));
    const classes = (school?.classes || []).filter(c => used.has(c.id));
    node.hidden = !classes.length;
    if (node.hidden) { plan = null; return; }
    const shown = window.Editor.displayPeriods(school);
    plan = {
      lessons: new Map(school.lessons.map(l => [String(l.id), l])),
      subjects: new Map((school.subjects || []).map(s => [s.id, s])),
      rows: new Map(classes.map((c, i) => [c.id, i])),
      names: classes.map(c => c.short || c.abbr || c.name || ""),
      days: school.daysPerWeek || 6,
      // The same periods as the grid behind it.
      periodCol: new Map(shown.map((p, i) => [p.index, i])),
      periods: shown.length,
      rowH: Math.max(4, Math.min(12, Math.floor(290 / classes.length))),
      cells: new Map(),   // key → { subject, at, gone }
    };
    caption.textContent = note;
    resized?.observe(stage);
    const at = -POP_MS;   // what stays is already in place
    for (const [key, subject] of cellsOf(cards)) plan.cells.set(key, { subject, at });
    draw(performance.now());
  }

  function show(assignment) {
    if (!plan || !assignment || assignment === last) return;
    last = assignment;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = performance.now(), next = cellsOf(assignment), fresh = [];
    for (const [key, cell] of plan.cells) {
      if (next.get(key) === cell.subject) cell.gone = undefined;
      else if (!next.has(key) && cell.gone == null) cell.gone = now;
    }
    for (const [key, subject] of next) if (plan.cells.get(key)?.subject !== subject) fresh.push([key, subject]);
    fresh.forEach(([key, subject], i) =>
      plan.cells.set(key, { subject, at: still ? now - POP_MS : now + SPREAD_MS * i / fresh.length }));
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function draw(now) {
    frame = 0;
    if (!plan || !canvas.isConnected) return;
    const { days, periods, rowH, names } = plan;
    const width = stage.clientWidth, height = HEAD + names.length * rowH, ratio = devicePixelRatio || 1;
    if (!width) { frame = requestAnimationFrame(draw); return; }
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      canvas.style.height = height + "px";
    }
    const g = canvas.getContext("2d"), css = getComputedStyle(node);
    const ink = css.color, dark = document.documentElement.dataset.theme === "dark";
    const left = rowH >= 9 ? LABEL : 0;
    const colW = (width - left - DAY_GAP * (days - 1)) / (days * periods);
    const x = (day, col) => left + day * (periods * colW + DAY_GAP) + col * colW;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    g.fillStyle = ink; g.textBaseline = "middle";
    g.font = `500 11px ${css.fontFamily}`;
    for (let d = 0; d < days; d++) g.fillText(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d % 7], x(d, 0), 7);
    if (left) {
      g.font = `500 ${Math.min(11, rowH)}px ${css.fontFamily}`;
      names.forEach((name, i) => g.fillText(name, 0, HEAD + (i + .5) * rowH, LABEL - 8));
    }
    g.globalAlpha = dark ? .16 : .08;
    for (let r = 0; r < names.length; r++) for (let d = 0; d < days; d++) for (let c = 0; c < periods; c++) {
      g.fillRect(x(d, c), HEAD + r * rowH, colW - 1, rowH - 1);
    }
    let moving = false;
    for (const [key, cell] of plan.cells) {
      const [r, d, c] = key.split("|").map(Number);
      let size = Math.min(1, Math.max(0, (now - cell.at) / POP_MS));
      size = 1 - (1 - size) ** 3;
      if (cell.gone != null) {
        size = Math.max(0, 1 - (now - cell.gone) / POP_MS);
        if (!size) { plan.cells.delete(key); continue; }
      }
      if (size < 1 || cell.gone != null) moving = true;
      const tone = subjectTone(plan.subjects.get(cell.subject));
      const w = (colW - 1) * size, h = (rowH - 1) * size;
      g.globalAlpha = size;
      g.fillStyle = `hsl(${tone.h} ${tone.s}% ${dark ? 52 : 66}%)`;
      g.fillRect(x(d, c) + (colW - 1 - w) / 2, HEAD + r * rowH + (rowH - 1 - h) / 2, w, h);
    }
    g.globalAlpha = 1;
    if (moving) frame = requestAnimationFrame(draw);
  }

  function stop() { resized?.disconnect(); cancelAnimationFrame(frame); frame = 0; plan = null; last = null; }
  return { node, start, show, stop, count: () => plan ? plan.cells.size : 0 };
}
