/* Woven bottom dock + Teacher Thread overlay + "Where this lesson can go" lights.
 *
 * Modes:
 *   1. "card"   — a placed card is selected: shows 42 real checkPlacement lights
 *                 (green = move/swap, yellow = displaces, grey = blocked) + Show thread.
 *   2. "thread" — a teacher thread is active: runs the teacher's colour through
 *                 their cards in time order via gap-routed orthogonal SVG lines
 *                 (threadPath from design/woven/common.js) + spool dock.
 *   3. "idle"   — hidden, leaving the existing unplaced curtain untouched.
 */
import { subjectFamily, teacherDominantFamily, wovenIcon } from "./palette.js";
import { evaluateWhereCanGo, executeWhereCanGo } from "./where_can_go.js";
import { cardPeriodReader } from "../../solver/card_patterns.js";

const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

let dockEl = null;
let mode = "idle"; // "idle" | "thread" | "card"
let threadTeacherId = null;
let scrollThreadIntoView = false;
let selectedCardRef = null; // { lessonId, day, period, cardId }
let lastEval = null;
let rafId = 0;
let resizeObs = null;
let gridObserver = null;
let previewSlotEl = null;
const adoptedControls = [];

function restoreHeldControls() {
  while (adoptedControls.length) {
    const { node, parent, next, hadDockAct } = adoptedControls.pop();
    if (!hadDockAct) delete node.dataset.dockAct;
    if (!node.isConnected) continue;
    if (parent && parent.isConnected && !parent.contains(node)) {
      if (next && next.parentNode === parent) parent.insertBefore(node, next);
      else parent.appendChild(node);
    }
  }
}

function getSchool() {
  return window.APP?.school || null;
}

function findCard(school, ref) {
  if (!school || !ref) return null;
  return (school.cards || []).find(c =>
    c.lessonId === ref.lessonId &&
    Number(c.day) === Number(ref.day) &&
    Number(c.period) === Number(ref.period)
  ) || null;
}

function getLesson(school, lessonId) {
  return school?._idx?.lessonById?.[lessonId]
    || (school?.lessons || []).find(l => l.id === lessonId)
    || null;
}

function getTeacher(school, teacherId) {
  return school?._idx?.teacherById?.[teacherId]
    || (school?.teachers || []).find(t => t.id === teacherId)
    || null;
}

function getSubject(school, subjectId) {
  return school?._idx?.subjectById?.[subjectId]
    || (school?.subjects || []).find(s => s.id === subjectId)
    || null;
}

function getClass(school, classId) {
  return school?._idx?.classById?.[classId]
    || (school?.classes || []).find(c => c.id === classId)
    || null;
}

/** Strictly gap-routed orthogonal path: starts/ends at outer card edges, never crosses inside any card. */
export function threadPathFromElements(root, elements) {
  if (!root || !elements.length) return "";
  const o = root.getBoundingClientRect();
  const pt = elements.map(e => {
    const r = e.getBoundingClientRect();
    const rowEl = e.closest(".chrx-row");
    const slotEl = e.closest(".chrx-slot");
    const rr = rowEl ? rowEl.getBoundingClientRect() : r;
    const sr = slotEl ? slotEl.getBoundingClientRect() : r;
    return {
      l: r.x - o.x,
      r: r.right - o.x,
      y: r.y - o.y + r.height / 2,
      t: r.y - o.y,
      b: r.bottom - o.y,
      rowT: rr.y - o.y,
      rowB: rr.bottom - o.y,
      slotL: sr.x - o.x,
      slotR: sr.right - o.x,
    };
  });
  let d = "";
  for (let i = 1; i < pt.length; i++) {
    const a = pt[i - 1], b = pt[i];
    // Same-period stacked cards: route strictly in the vertical gutter left of both slots.
    if (Math.abs(a.l - b.l) < 4) {
      const gx = Math.max(0.5, Math.min(a.slotL, b.slotL) - 0.5);
      d += `M${a.l} ${a.y}H${gx}V${b.y}H${b.l}`;
      continue;
    }
    const gx1 = a.slotR + 0.5;
    const gx2 = b.slotL - 0.5;
    const far = b.slotL - a.slotR > 4;
    if (Math.abs(a.y - b.y) < 2) {
      if (!far) {
        d += `M${a.r} ${a.y}H${b.l}`;
      } else {
        // Horizontal run strictly in the inter-row gap (below the full .chrx-row, never across any card).
        const gy = a.rowB + 0.5;
        d += `M${a.r} ${a.y}H${gx1}V${gy}H${gx2}V${b.y}H${b.l}`;
      }
      continue;
    }
    const up = b.y < a.y;
    if (!far) {
      const midX = (a.slotR + b.slotL) / 2;
      d += `M${a.r} ${a.y}H${midX}V${b.y}H${b.l}`;
    } else {
      // Horizontal run strictly on the outer boundary of row a (between two .chrx-row elements).
      const gy = up ? (a.rowT - 0.5) : (a.rowB + 0.5);
      d += `M${a.r} ${a.y}H${gx1}V${gy}H${gx2}V${b.y}H${b.l}`;
    }
  }
  return d;
}

function clearThreadOverlay() {
  const body = document.querySelector("#editor-root .chrx-overview-body");
  if (!body) return;
  body.querySelectorAll(".woven-thread-svg").forEach(el => el.remove());
  body.querySelectorAll(".woven-thread-card").forEach(el => {
    el.classList.remove("woven-thread-card");
    el.style.removeProperty("--woven-thread-c");
    el.style.removeProperty("--woven-thread-t");
    delete el.dataset.threadX;
    if (el.dataset.wovenCreatedLine2 === "1") {
      el.querySelector(".chrx-vk-line2")?.remove();
      delete el.dataset.wovenCreatedLine2;
      el.removeAttribute("data-two");
    } else if ("wovenOrigLine2" in el.dataset) {
      const l2 = el.querySelector(".chrx-vk-line2");
      if (l2) {
        l2.textContent = el.dataset.wovenOrigLine2;
        l2.style.removeProperty("font-size");
      }
      delete el.dataset.wovenOrigLine2;
    }
  });
  body.querySelectorAll(".woven-day-count").forEach(el => el.remove());
  body.classList.remove("has-woven-thread");
}

function paintThreadOverlay() {
  clearThreadOverlay();
  if (!threadTeacherId) return;
  const school = getSchool();
  const body = document.querySelector("#editor-root .chrx-overview-body");
  if (!school || !body) return;

  const domFam = teacherDominantFamily(school, threadTeacherId);
  const allCards = Array.from(body.querySelectorAll(".chrx-vkarta"));
  const matched = [];
  const seenJointLessonSlot = new Set();

  // Collect all cards taught by this teacher, including shared-period lessons.
  // For multi-row merged joint blocks (data-join), connect the primary labeled cell
  // so the thread does not zig-zag down 15 identical merged cells in one period.
  allCards.forEach((el, domIdx) => {
    const lid = el.dataset.lessonId;
    const lesson = getLesson(school, lid);
    if (!lesson || !(lesson.teacherIds || []).includes(threadTeacherId)) return;
    const day = Number(el.dataset.day);
    const period = Number(el.dataset.period);
    if (!Number.isFinite(day) || !Number.isFinite(period)) return;

    const joinAttr = el.getAttribute("data-join");
    if (joinAttr) {
      const jointKey = `${lid}|${day}|${period}`;
      if (el.getAttribute("data-join-say") !== "name" && seenJointLessonSlot.has(jointKey)) {
        return;
      }
      if (el.getAttribute("data-join-say") !== "name") {
        // Check if another cell for this joint lesson has data-join-say="name"
        const hasNamed = allCards.some(other =>
          other.dataset.lessonId === lid &&
          Number(other.dataset.day) === day &&
          Number(other.dataset.period) === period &&
          other.getAttribute("data-join-say") === "name"
        );
        if (hasNamed) return;
      }
      seenJointLessonSlot.add(jointKey);
    }

    const subj = getSubject(school, lesson.subjectId);
    const fam = subjectFamily(subj);
    el.classList.add("woven-thread-card");
    el.style.setProperty("--woven-thread-c", fam.c);
    el.style.setProperty("--woven-thread-t", fam.t);
    let l2 = el.querySelector(".chrx-vk-line2");
    if (!l2) {
      l2 = document.createElement("div");
      l2.className = "chrx-vk-line2";
      el.appendChild(l2);
      el.dataset.wovenCreatedLine2 = "1";
    } else if (!("wovenOrigLine2" in el.dataset)) {
      el.dataset.wovenOrigLine2 = l2.textContent || "";
    }
    const cids = lesson.classIds || [];
    const rowCls = el.closest(".chrx-slot")?.dataset?.row;
    const clsObj = (rowCls && getClass(school, rowCls)) || (cids[0] && getClass(school, cids[0]));
    const totalClasses = (school.classes || []).length;
    const isWholeSchool = totalClasses > 2 && cids.length >= totalClasses;
    l2.textContent = isWholeSchool ? "All" : (clsObj?.name || clsObj?.abbr || l2.textContent);
    l2.style.fontSize = "7.5px";
    el.setAttribute("data-two", "");
    const order = day * 10000 + period * 100 + (domIdx % 99);
    el.dataset.threadX = String(order);
    matched.push({ el, order, day, period });
  });

  if (!matched.length) return;
  matched.sort((a, b) => a.order - b.order);

  // Add per-day period counts inside the day headers ("5 of 7").
  const nPeriods = (school.bell?.periods || []).filter(p => p.isTeaching !== false).length || 7;
  const dayPeriods = new Map();
  for (const m of matched) {
    if (!dayPeriods.has(m.day)) dayPeriods.set(m.day, new Set());
    dayPeriods.get(m.day).add(m.period);
  }
  body.querySelectorAll(".chrx-h-day[data-day]").forEach(hd => {
    const d = Number(hd.dataset.day);
    const cnt = dayPeriods.get(d)?.size || 0;
    const badge = document.createElement("i");
    badge.className = "woven-day-count";
    badge.textContent = `${cnt} of ${nPeriods}`;
    hd.appendChild(badge);
  });

  body.classList.add("has-woven-thread");

  // Compute SVG path relative to the scrollable grid container so scrolling keeps alignment.
  const gridContainer = body.querySelector(".chrx-grid") || body;
  const dPath = threadPathFromElements(gridContainer, matched.map(m => m.el));
  if (!dPath) return;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "woven-thread-svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    `<path d="${dPath}" fill="none" class="woven-thread-halo" stroke-width="6.5" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="${dPath}" fill="none" stroke="${domFam.c}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>` +
    `<path d="${dPath}" fill="none" stroke="color-mix(in srgb, ${domFam.c} 45%, #ffffff)" stroke-width="1.1" stroke-dasharray="3 4" stroke-linejoin="round" stroke-linecap="round"/>`;
  gridContainer.appendChild(svg);

  if (scrollThreadIntoView && matched.length) {
    scrollThreadIntoView = false;
    const scroller = body.querySelector(".chrx-grid-scroll");
    if (scroller && scroller.scrollHeight > scroller.clientHeight + 2) {
      const sRect = scroller.getBoundingClientRect();
      let minTop = Infinity, maxBot = -Infinity;
      for (const m of matched) {
        const r = m.el.getBoundingClientRect();
        if (r.top < minTop) minTop = r.top;
        if (r.bottom > maxBot) maxBot = r.bottom;
      }
      const visTop = sRect.top + 32;
      const visBot = sRect.bottom - 8;
      if (minTop >= visBot - 12 || maxBot > visBot) {
        const delta = (minTop - visTop) - Math.max(0, (scroller.clientHeight - 40 - (maxBot - minTop)) / 2);
        scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
      } else if (maxBot <= visTop + 12) {
        scroller.scrollTop = Math.max(0, scroller.scrollTop + (minTop - visTop));
      }
    }
  }
}

function scheduleThreadPaint() {
  if (!threadTeacherId) return;
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    paintThreadOverlay();
  });
}

function ensureDock() {
  if (dockEl && dockEl.isConnected) return dockEl;
  const host = document.getElementById("chrx-shell") || document.body;
  dockEl = document.createElement("section");
  dockEl.id = "woven-dock";
  dockEl.className = "woven-dock";
  dockEl.setAttribute("aria-label", "Timetable dock");
  dockEl.hidden = true;
  host.appendChild(dockEl);
  return dockEl;
}

function syncHeldTileIntoDock() {
  // #chrx-curtain stays visible as the slim 32px top row above the dock,
  // so #chrx-held-tile, #chrx-curtain-handle, and the drag tip remain in place.
}

function setDockVisible(visible) {
  const el = ensureDock();
  el.hidden = !visible;
  document.body.classList.toggle("woven-dock-open", visible);
  const main = document.getElementById("chrx-main");
  if (main) {
    if (visible) {
      main.dataset.wovenPrevTraySpace = main.style.getPropertyValue("--chrx-tray-space") || "";
      main.style.setProperty("--chrx-tray-space", "120px");
    } else if ("wovenPrevTraySpace" in main.dataset) {
      const prev = main.dataset.wovenPrevTraySpace;
      delete main.dataset.wovenPrevTraySpace;
      if (prev) main.style.setProperty("--chrx-tray-space", prev);
      else main.style.removeProperty("--chrx-tray-space");
    }
  }
  if (!visible) restoreHeldControls();
  syncHeldTileIntoDock(visible);
}

function clearSlotPreview() {
  if (previewSlotEl) {
    previewSlotEl.classList.remove("woven-slot-preview");
    previewSlotEl = null;
  }
}

function highlightSlotOnGrid(lesson, day, period) {
  clearSlotPreview();
  const classId = lesson?.classIds?.[0];
  if (!classId) return;
  const escSel = s => window.CSS?.escape ? window.CSS.escape(String(s)) : String(s).replace(/"/g, '\\"');
  const slot = document.querySelector(
    `#editor-root .chrx-slot[data-row="${escSel(classId)}"][data-day="${day}"][data-period="${period}"]`
  );
  if (slot) {
    slot.classList.add("woven-slot-preview");
    previewSlotEl = slot;
  }
}

function renderThreadDock() {
  const school = getSchool();
  const teacher = getTeacher(school, threadTeacherId);
  if (!school || !teacher) {
    hideThread();
    return;
  }
  const el = ensureDock();
  const domFam = teacherDominantFamily(school, teacher.id);
  const nDays = Math.max(1, Math.min(7, Number(school.daysPerWeek) || 6));
  const bellPeriods = (school.bell?.periods || [])
    .filter(p => p && p.isTeaching !== false && Number(p.index) > 0)
    .map(p => Number(p.index))
    .sort((a, b) => a - b);
  const periods = bellPeriods.length ? bellPeriods : [1, 2, 3, 4, 5, 6, 7];

  const periodsOf = cardPeriodReader(school.cards || []);
  const weekGrid = Array.from({ length: nDays }, () => new Map());
  const classesSet = new Set();
  const subjectCounts = new Map();
  let totalPeriods = 0;

  for (const card of school.cards || []) {
    const lesson = getLesson(school, card.lessonId);
    if (!lesson || !(lesson.teacherIds || []).includes(teacher.id)) continue;
    if (card.day == null || card.day < 0 || card.day >= nDays) continue;
    const subj = getSubject(school, lesson.subjectId);
    const fam = subjectFamily(subj);
    const ps = periodsOf(lesson, card);
    for (const p of ps) {
      if (!weekGrid[card.day].has(p)) {
        weekGrid[card.day].set(p, fam);
        totalPeriods++;
      }
    }
    for (const cid of lesson.classIds || []) classesSet.add(cid);
    const sName = subj?.name || subj?.abbr || "";
    if (sName) subjectCounts.set(sName, (subjectCounts.get(sName) || 0) + ps.length);
  }

  const topSubj = [...subjectCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "Teacher";
  const tidySubj = topSubj.length > 2 && !topSubj.includes(".") && topSubj === topSubj.toUpperCase()
    ? topSubj[0] + topSubj.slice(1).toLowerCase()
    : topSubj;

  const spoolSvg =
    `<svg class="woven-spool" viewBox="0 0 70 78" aria-hidden="true">` +
      `<rect x="8" y="4" width="54" height="11" rx="4" fill="#e9c48b"/>` +
      `<rect x="8" y="63" width="54" height="11" rx="4" fill="#e9c48b"/>` +
      `<rect x="14" y="15" width="42" height="48" fill="${domFam.c}"/>` +
      `<g stroke="color-mix(in srgb, ${domFam.c} 58%, #ffffff)" stroke-width="2.5">` +
        [19, 25, 31, 37, 43, 49, 55].map(y => `<path d="M14 ${y + 3}L56 ${y}"/>`).join("") +
      `</g></svg>`;

  const daysHtml = weekGrid.map((dayMap, d) => {
    const bars = periods.map(p => {
      const f = dayMap.get(p);
      return f
        ? `<i class="f" style="background:${f.c}" title="${DAY_FULL[d]} period ${p}"></i>`
        : `<i title="${DAY_FULL[d]} period ${p} (free)"></i>`;
    }).join("");
    return `<div class="woven-dock-day"><b><span>${DAY_SHORT[d]}</span><em>${dayMap.size}</em></b><span class="woven-dock-bars" style="--p:${periods.length}">${bars}</span></div>`;
  }).join("");

  restoreHeldControls();
  el.dataset.mode = "thread";
  el.innerHTML =
    `<div class="woven-dock-inner woven-dock-thread">` +
      spoolSvg +
      `<div class="woven-dock-meta">` +
        `<h2>${esc(teacher.name || teacher.abbr || "Teacher")}</h2>` +
        `<p>${esc(tidySubj)} thread. ${totalPeriods} period${totalPeriods === 1 ? "" : "s"}, ${classesSet.size} class${classesSet.size === 1 ? "" : "es"}.</p>` +
      `</div>` +
      `<div class="woven-dock-days">${daysHtml}</div>` +
      `<div class="woven-dock-actions">` +
        `<button type="button" class="woven-gh" data-dock-act="absent">Mark absent</button>` +
        `<button type="button" class="woven-gh" data-dock-act="hide">Hide thread</button>` +
      `</div>` +
    `</div>`;

  el.querySelector('[data-dock-act="absent"]').onclick = () => {
    window.dispatchEvent(new CustomEvent("app:substitutions", { detail: { teacherId: teacher.id } }));
  };
  el.querySelector('[data-dock-act="hide"]').onclick = () => hideThread();

  setDockVisible(true);
  paintThreadOverlay();
}

function isCurtainExpandedOrPeek() {
  const c = document.getElementById("chrx-curtain");
  const st = c?.dataset?.state;
  return st === "peek" || st === "expanded";
}

function renderCardDock() {
  if (isCurtainExpandedOrPeek()) {
    setDockVisible(false);
    return;
  }
  const school = getSchool();
  const card = findCard(school, selectedCardRef);
  if (!school || !card) {
    if (threadTeacherId) {
      mode = "thread";
      renderThreadDock();
    } else {
      closeDock();
    }
    return;
  }

  const lesson = getLesson(school, card.lessonId);
  if (!lesson) return closeDock();
  const subj = getSubject(school, lesson.subjectId);
  const clsNames = (lesson.classIds || []).map(id => getClass(school, id)?.name || id).slice(0, 3).join(", ");
  const tIds = lesson.teacherIds || [];
  const tNames = tIds.map(id => getTeacher(school, id)?.name || id).slice(0, 2).join(", ");
  const subjName = subj?.name || subj?.abbr || "Lesson";
  const tidySubj = subjName.length > 2 && !subjName.includes(".") && subjName === subjName.toUpperCase()
    ? subjName[0] + subjName.slice(1).toLowerCase()
    : subjName;

  lastEval = evaluateWhereCanGo(school, card);
  const { days, periods, slots } = lastEval;
  const primaryClassId = lesson.classIds?.[0];
  const syncSlotsFromDom = () => {
    if (!primaryClassId) return false;
    const escSel = v => window.CSS?.escape ? window.CSS.escape(String(v)) : String(v).replace(/"/g, '\\"');
    let rowSlots = document.querySelectorAll(`#editor-root .chrx-slot[data-row="${escSel(primaryClassId)}"][data-target]`);
    if (!rowSlots.length) rowSlots = document.querySelectorAll(`#editor-root .chrx-slot[data-target]`);
    if (!rowSlots.length) return false;
    const targetMap = new Map();
    for (const slEl of rowSlots) {
      targetMap.set(`${slEl.dataset.day}:${slEl.dataset.period}`, {
        target: slEl.dataset.target,
        validity: slEl.dataset.validityHighlight || "",
      });
    }
    let changed = false;
    for (const s of slots) {
      const hit = targetMap.get(`${s.day}:${s.period}`);
      let nk = s.kind, ns = s.status;
      if (!hit) {
        nk = "blocked"; ns = "grey";
      } else 
      if (hit.target === "home") { nk = "here"; ns = "here"; }
      else if (hit.target === "free") { nk = "free"; ns = "green"; }
      else if (hit.target === "swap") { nk = "swap"; ns = hit.validity === "yellow" ? "yellow" : "green"; }
      else if (hit.target === "tray") { nk = "displace"; ns = "yellow"; }
      else if (hit.target === "blocked") { nk = "blocked"; ns = "grey"; }
      if (nk !== s.kind || ns !== s.status) { s.kind = nk; s.status = ns; changed = true; }
    }
    return changed;
  };
  syncSlotsFromDom();

  const byDay = Array.from({ length: days }, () => []);
  for (const s of slots) byDay[s.day].push(s);

  const padsHtml = byDay.map((daySlots, d) => {
    const lights = daySlots.map(s => {
      const idx = slots.indexOf(s);
      const label = `${DAY_FULL[s.day]} period ${s.period}: ${s.reason}`;
      return `<button type="button" class="woven-light is-${s.status}" data-slot-idx="${idx}" ` +
        `title="${esc(label)}" aria-label="${esc(label)}"` +
        `${s.status === "here" ? ' aria-current="true"' : ""}></button>`;
    }).join("");
    return `<div class="woven-pad-day"><b>${DAY_SHORT[d]}</b><span style="--p:${periods.length}">${lights}</span></div>`;
  }).join("");

  const freeCount = slots.filter(s => s.kind === "free").length;
  const swapCount = slots.filter(s => s.kind === "swap").length;
  const greenCount = slots.filter(s => s.status === "green").length;
  const yellowCount = slots.filter(s => s.status === "yellow").length;

  const inHandNow = Boolean(document.body.classList.contains("chrx-card-in-hand") && window.innerWidth > 720);
  const el = ensureDock();
  restoreHeldControls();
  el.dataset.mode = "card";
  el.innerHTML =
    `<div class="woven-dock-inner woven-dock-card">` +
      `<div class="woven-dock-info">` +
        `<h2>${esc(tidySubj)}</h2>` +
        `<p>${esc([clsNames, tNames].filter(Boolean).join(", "))} · ${DAY_FULL[card.day] || ""} P${card.period}</p>` +
        `<div class="woven-dock-mini-acts">` +
          (tIds[0] ? `<button type="button" class="woven-gh is-sm" data-dock-act="thread">${wovenIcon("thread", 14)} Show thread</button>` : "") +
          `<button type="button" class="woven-gh is-sm" data-dock-act="unplace">Move to tray</button>` +
        `</div>` +
      `</div>` +
      `<div class="woven-where">` +
        `<div class="woven-where-head">` +
          `<h3>Where this lesson can go</h3>` +
          `<span class="woven-where-key" aria-hidden="true"><span><i></i>Fits</span><span><i class="is-tray"></i>Sends the other lesson to the tray</span></span>` +
          `<span class="woven-where-say" id="woven-where-say" role="status">${freeCount} free · ${swapCount} can swap · select a light to move</span>` +
        `</div>` +
        `<div class="woven-pads" style="--d:${days}">${padsHtml}</div>` +
      `</div>` +
      `<div class="woven-dock-actions">` +
        `<button type="button" class="woven-gh is-sm" data-dock-act="tray" title="Open the unplaced lessons tray">Tray</button>` +
        `<button type="button" class="woven-gh" data-dock-act="close" aria-label="Put back">Put back</button>` +
      `</div>` +
    `</div>`;

  // When a card is picked up on desktop, move the single tray-head controls into
  // the dock so there is only one "Move to tray" and one "Put back" on screen.
  const adoptHeldControls = () => {
    if (!el.isConnected || el.dataset.mode !== "card" || window.innerWidth <= 720) return;
    const headTile = document.querySelector("#chrx-curtain #chrx-held-tile");
    const miniActs = el.querySelector(".woven-dock-mini-acts");
    const unplaceFallback = el.querySelector('[data-dock-act="unplace"]');
    if (headTile && miniActs) {
      if (!adoptedControls.some(a => a.node === headTile)) {
        adoptedControls.push({ node: headTile, parent: headTile.parentNode, next: headTile.nextSibling, hadDockAct: "dockAct" in headTile.dataset });
      }
      if (unplaceFallback) unplaceFallback.replaceWith(headTile);
      else miniActs.append(headTile);
    }
    // Keep the dock's own [data-dock-act="close"] ("Put back") button in place
    // so it is never detached mid-click; CSS hides the duplicate #chrx-put-back
    // in the tray head while body.woven-dock-open is active.
  };
  if (inHandNow) adoptHeldControls();
  queueMicrotask(adoptHeldControls);

  const sayEl = el.querySelector("#woven-where-say");
  let defaultSay = sayEl.textContent;
  const applyDomSyncToDock = () => {
    if (!el.isConnected || el.dataset.mode !== "card") return;
    adoptHeldControls();
    if (!syncSlotsFromDom()) return;
    const fCnt = slots.filter(s => s.kind === "free").length;
    const sCnt = slots.filter(s => s.kind === "swap").length;
    defaultSay = `${fCnt} free · ${sCnt} can swap · select a light to move`;
    if (sayEl) sayEl.textContent = defaultSay;
    el.querySelectorAll(".woven-light[data-slot-idx]").forEach(btn => {
      const s = slots[Number(btn.dataset.slotIdx)];
      if (!s) return;
      btn.className = `woven-light is-${s.status}`;
      if (s.status === "here") btn.setAttribute("aria-current", "true");
      else btn.removeAttribute("aria-current");
    });
  };
  queueMicrotask(applyDomSyncToDock);
  requestAnimationFrame(applyDomSyncToDock);
  setTimeout(applyDomSyncToDock, 40);
  setTimeout(applyDomSyncToDock, 140);
  const carryNode = document.getElementById("chrx-carry-say");
  if (carryNode && window.MutationObserver) {
    const mo = new MutationObserver(() => {
      if (!el.isConnected || el.dataset.mode !== "card") { mo.disconnect(); return; }
      applyDomSyncToDock();
    });
    mo.observe(carryNode, { childList: true, subtree: true, characterData: true });
    setTimeout(() => mo.disconnect(), 4000);
  }

  el.querySelectorAll(".woven-light").forEach(btn => {
    const slot = slots[Number(btn.dataset.slotIdx)];
    if (!slot) return;
    btn.addEventListener("mouseenter", () => {
      sayEl.textContent = `${DAY_SHORT[slot.day]} P${slot.period}: ${slot.reason}`;
      highlightSlotOnGrid(lesson, slot.day, slot.period);
    });
    btn.addEventListener("focus", () => {
      sayEl.textContent = `${DAY_SHORT[slot.day]} P${slot.period}: ${slot.reason}`;
      highlightSlotOnGrid(lesson, slot.day, slot.period);
    });
    btn.addEventListener("mouseleave", () => {
      sayEl.textContent = defaultSay;
      clearSlotPreview();
    });
    btn.addEventListener("blur", () => {
      clearSlotPreview();
    });
    btn.addEventListener("click", () => {
      clearSlotPreview();
      if (slot.status === "grey" || slot.status === "here") {
        sayEl.textContent = `${DAY_SHORT[slot.day]} P${slot.period}: ${slot.reason}`;
        return;
      }
      window.CardInHand?.cancel?.();
      const moved = executeWhereCanGo(school, card, slot);
      if (moved) {
        selectedCardRef = {
          lessonId: card.lessonId,
          day: moved.day,
          period: moved.period,
          cardId: moved.cardId,
        };
        window._chrxNotify?.(
          slot.kind === "swap"
            ? `Swapped to ${DAY_SHORT[moved.day]} P${moved.period}. Press Undo to revert.`
            : slot.kind === "displace"
              ? `Moved to ${DAY_SHORT[moved.day]} P${moved.period} (previous lesson moved to tray).`
              : `Moved to ${DAY_SHORT[moved.day]} P${moved.period}.`,
          "info"
        );
        requestAnimationFrame(() => renderCardDock());
      }
    });
  });

  const threadBtn = el.querySelector('[data-dock-act="thread"]');
  if (threadBtn && tIds[0]) {
    threadBtn.onclick = (ev) => {
      ev.stopPropagation();
      window.CardInHand?.cancel?.();
      showThread(tIds[0]);
    };
  }
  const unplaceBtn = el.querySelector('[data-dock-act="unplace"]');
  if (unplaceBtn) {
    unplaceBtn.onclick = (ev) => {
      ev.stopPropagation();
      window.CardInHand?.cancel?.();
      window.APP.mutate("Unplace lesson", S => {
        S.cards = (S.cards || []).filter(c =>
          !(c.lessonId === card.lessonId && Number(c.day) === Number(card.day) && Number(c.period) === Number(card.period))
        );
      });
      window.AutoSave?.save?.({ autoRestore: true });
      document.dispatchEvent(new CustomEvent("editor:unplace", { detail: { lessonId: card.lessonId } }));
      const root = document.getElementById("editor-root");
      if (root && window.Editor?.render) window.Editor.render(root);
      closeDock();
    };
  }
  const trayBtn = el.querySelector('[data-dock-act="tray"]');
  if (trayBtn) {
    trayBtn.onclick = (ev) => {
      ev.stopPropagation();
      window.CardInHand?.cancel?.();
      threadTeacherId = null;
      clearThreadOverlay();
      selectedCardRef = null;
      mode = "idle";
      setDockVisible(false);
      window.Curtain?.open?.();
    };
  }
  const closeBtn = el.querySelector('[data-dock-act="close"]');
  if (closeBtn) closeBtn.onclick = (ev) => {
    ev.stopPropagation();
    window.CardInHand?.cancel?.();
    closeDock();
  };

  setDockVisible(true);
}

export function showThread(teacherId) {
  if (!teacherId) return;
  window.CardInHand?.cancel?.();
  const school = getSchool();
  if (!school) return;
  // Close any open page (e.g. Teachers page) and ensure Week view is active.
  if (window.ChrxPages?.isOpen?.()) window.ChrxPages.close();
  const clsTab = document.querySelector('.chrx-slim-tabs button[data-view="classes"]:not(.is-on)');
  if (clsTab) clsTab.click();
  if (window.APP?.editor?.perspective && window.APP.editor.perspective !== "class") {
    window.dispatchEvent(new CustomEvent("app:perspective", { detail: { kind: "class" } }));
  }
  threadTeacherId = teacherId;
  scrollThreadIntoView = true;
  selectedCardRef = null;
  mode = "thread";
  requestAnimationFrame(() => renderThreadDock());
}

export function hideThread() {
  threadTeacherId = null;
  clearThreadOverlay();
  if (mode === "thread") {
    mode = "idle";
    setDockVisible(false);
  }
}

export function closeDock() {
  selectedCardRef = null;
  clearSlotPreview();
  if (threadTeacherId) {
    mode = "thread";
    renderThreadDock();
  } else {
    mode = "idle";
    setDockVisible(false);
  }
}

export function activeTeacherId() {
  return threadTeacherId;
}

function wireEvents() {
  // Card selection on the grid opens "Where this lesson can go" in the dock.
  document.addEventListener("editor:selection", e => {
    const ids = window.APP?.editor?.selectedCardIds || [];
    const cardId = e.detail?.cardId || ids.at(-1);
    if (!cardId || ids.length !== 1) {
      if (mode === "card") closeDock();
      return;
    }
    const cardEl = document.querySelector(`#editor-root .chrx-vkarta[data-card-id="${window.CSS?.escape ? window.CSS.escape(cardId) : cardId}"]`);
    if (!cardEl) return;
    selectedCardRef = {
      lessonId: cardEl.dataset.lessonId,
      day: Number(cardEl.dataset.day),
      period: Number(cardEl.dataset.period),
      cardId,
    };
    mode = "card";
    renderCardDock();
  }, true);

  // Pointer/click selection on a placed card opens "Where this lesson can go" in the dock.
  // Uses window capture pointerdown because card_in_hand swallows document click.
  const openForCardEl = cardEl => {
    if (!cardEl || !cardEl.dataset.lessonId) return;
    const day = Number(cardEl.dataset.day);
    const period = Number(cardEl.dataset.period);
    if (!Number.isFinite(day) || !Number.isFinite(period)) return;
    selectedCardRef = {
      lessonId: cardEl.dataset.lessonId,
      day,
      period,
      cardId: cardEl.dataset.cardId || "",
    };
    mode = "card";
    requestAnimationFrame(() => renderCardDock());
  };
  let downInfo = null;
  let wasInHandAtDown = false;
  window.addEventListener("pointerdown", e => {
    wasInHandAtDown = document.body.classList.contains("chrx-card-in-hand");
    if (wasInHandAtDown) { downInfo = null; return; }
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const cardEl = e.target?.closest?.("#editor-root .chrx-vkarta");
    if (!cardEl) { downInfo = null; return; }
    downInfo = { x: e.clientX, y: e.clientY, el: cardEl };
  }, true);
  window.addEventListener("pointerup", e => {
    if (!downInfo || wasInHandAtDown) { downInfo = null; return; }
    const info = downInfo;
    downInfo = null;
    if (Math.hypot(e.clientX - info.x, e.clientY - info.y) > 5) return;
    if (window.innerWidth <= 720 && document.body.classList.contains("chrx-card-in-hand")) return;
    openForCardEl(info.el);
  }, true);
  document.addEventListener("click", e => {
    if (wasInHandAtDown) { wasInHandAtDown = false; return; }
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const cardEl = e.target?.closest?.("#editor-root .chrx-vkarta");
    if (!cardEl) return;
    if (window.innerWidth <= 720 && document.body.classList.contains("chrx-card-in-hand")) return;
    openForCardEl(cardEl);
  }, true);

  // Escape removes active thread or closes the card dock (when no higher overlay is open).
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    if (document.body.classList.contains("chrx-card-in-hand")) return;
    if (document.querySelector(".chrx-ent-dialog, .chrx-dlg-scrim.is-open, #chrx-palette, .chrx-preview-overlay.is-open, .chrx-menu-panel")) return;
    if (window.ChrxPages?.isOpen?.()) return;
    if (mode === "card") {
      e.preventDefault();
      closeDock();
    } else if (threadTeacherId) {
      e.preventDefault();
      hideThread();
    }
  });

  // Re-draw thread after grid re-renders, undo/redo, or resize.
  window.addEventListener("resize", scheduleThreadPaint);
  document.addEventListener("editor:place", () => {
    if (threadTeacherId) scheduleThreadPaint();
    if (mode === "card") requestAnimationFrame(() => renderCardDock());
  });
  window.addEventListener("entity:changed", () => {
    if (threadTeacherId) scheduleThreadPaint();
    if (mode === "card") requestAnimationFrame(() => renderCardDock());
  });
  window.addEventListener("page:changed", e => {
    if (e.detail?.kind) {
      // Hide dock while another full-screen page is open; restore on return to Week.
      if (dockEl) dockEl.hidden = true;
      document.body.classList.remove("woven-dock-open");
    } else if (mode === "thread" && threadTeacherId) {
      renderThreadDock();
    } else if (mode === "card" && selectedCardRef) {
      renderCardDock();
    }
  });
  document.addEventListener("step:changed", e => {
    if (e.detail?.step !== 6) {
      if (dockEl) dockEl.hidden = true;
      document.body.classList.remove("woven-dock-open");
    }
  });

  // Watch #editor-root childList so any full grid re-render re-paints the thread SVG.
  const attachGridObserver = () => {
    const root = document.getElementById("editor-root");
    if (!root || gridObserver) return;
    gridObserver = new MutationObserver(() => {
      if (threadTeacherId) scheduleThreadPaint();
    });
    gridObserver.observe(root, { childList: true });
    if (typeof ResizeObserver === "function") {
      resizeObs = new ResizeObserver(() => {
        if (threadTeacherId) scheduleThreadPaint();
      });
      resizeObs.observe(root);
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", attachGridObserver, { once: true });
  } else {
    attachGridObserver();
  }
}

wireEvents();

window.WovenDock = {
  showThread,
  hideThread,
  closeDock,
  activeTeacherId,
  evaluateWhereCanGo,
  executeWhereCanGo,
};

  const closeDockForCurtain = () => {
    if (mode !== "idle" || (dockEl && !dockEl.hidden)) {
      threadTeacherId = null;
      clearThreadOverlay();
      selectedCardRef = null;
      mode = "idle";
      setDockVisible(false);
    }
  };
  document.addEventListener("curtain:state", (ev) => {
    const st = ev.detail && ev.detail.state;
    if (st === "peek" || st === "expanded") closeDockForCurtain();
  });
  const watchCurtain = () => {
    const c = document.getElementById("chrx-curtain");
    if (!c) return;
    new MutationObserver(() => {
      if (isCurtainExpandedOrPeek()) closeDockForCurtain();
    }).observe(c, { attributes: true, attributeFilter: ["data-state"] });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchCurtain, { once: true });
  } else {
    watchCurtain();
  }
