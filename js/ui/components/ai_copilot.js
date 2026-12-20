import { revealEntity } from "../editor/reveal_entity.js";
import { placementSummary } from "../editor/unplaced_counts.js";
import "../state.js";
import "./verification_panel_pro.js";
import "../../solver/improve_mode.js";
import { cardPeriodReader } from "../../solver/card_patterns.js";
import { computeFreeTeachers } from "../io/free_teachers.js";

/* Docked timetable assistant.
 *
 * Opens via `app:open-copilot`, Ctrl/Cmd+Shift+A, or "Assistant" in the menubar.
 * It answers a fixed set of questions from the open timetable by matching
 * words in the request. No AI model is involved and nothing leaves the page.
 */
(function (global) {
  "use strict";

  const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const DAY_ALIASES = {
    mon: 0, monday: 0,
    tue: 1, tues: 1, tuesday: 1,
    wed: 2, wednesday: 2,
    thu: 3, thur: 3, thurs: 3, thursday: 3,
    fri: 4, friday: 4,
    sat: 5, saturday: 5,
    sun: 6, sunday: 6,
  };

  let drawerEl = null;
  let feedEl = null;

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === "class") n.className = v;
        else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of kids) {
      if (c != null && c !== false) {
        n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      }
    }
    return n;
  }

  /**
   * Compute idle windows (gaps between first and last teaching period per day)
   * for every teacher in `school`.
   */
  function analyzeTeacherGaps(school) {
    if (!school || !Array.isArray(school.cards)) return { totalGaps: 0, teachers: [] };
    const lessonById = (school._idx && school._idx.lessonById) ||
      Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
    const teacherById = (school._idx && school._idx.teacherById) ||
      Object.fromEntries((school.teachers || []).map(t => [t.id, t]));

    const periodsOf = cardPeriodReader(school.cards);
    // teacherId -> day -> Set<period>
    const busy = new Map();
    for (const c of school.cards) {
      if (c.day == null || c.period == null) continue;
      const baseId = String(c.lessonId || "").replace(/#\d+$/, "");
      const lesson = lessonById[c.lessonId] || lessonById[baseId];
      if (!lesson) continue;
      for (const tid of (lesson.teacherIds || [])) {
        let dayMap = busy.get(tid);
        if (!dayMap) { dayMap = new Map(); busy.set(tid, dayMap); }
        let pset = dayMap.get(c.day);
        if (!pset) { pset = new Set(); dayMap.set(c.day, pset); }
        for (const p of periodsOf(lesson, c)) pset.add(p);
      }
    }

    const teachers = [];
    let totalGaps = 0;
    for (const [tid, dayMap] of busy.entries()) {
      let gaps = 0;
      const worstDays = [], slots = [];
      for (const [d, pset] of dayMap.entries()) {
        if (pset.size < 2) continue;
        let minP = Infinity, maxP = -Infinity;
        for (const p of pset) {
          if (p < minP) minP = p;
          if (p > maxP) maxP = p;
        }
        const dayGaps = (maxP - minP + 1) - pset.size;
        if (dayGaps > 0) {
          gaps += dayGaps;
          for (let period=minP+1;period<maxP;period++) if(!pset.has(period)) slots.push({day:d,period});
          worstDays.push(`${DAY_SHORT[d] || ("D" + (d + 1))}: ${dayGaps}`);
        }
      }
      if (gaps > 0) {
        totalGaps += gaps;
        const t = teacherById[tid];
        teachers.push({
          id: tid,
          name: (t && (t.name || t.short)) || tid,
          gaps,
          worstDays, slots,
        });
      }
    }
    teachers.sort((a, b) => b.gaps - a.gaps || a.name.localeCompare(b.name));
    return { totalGaps, teachers };
  }

  /** Parse natural-language day + period like "Mon P3" or "Tuesday period 4". */
  function parseDayPeriod(query) {
    const q = String(query || "").toLowerCase();
    let day = null;
    for (const [word, idx] of Object.entries(DAY_ALIASES)) {
      if (new RegExp("\\b" + word + "\\b").test(q)) { day = idx; break; }
    }
    const pm = q.match(/(?:\bp(?:eriod)?\s*#?\s*|\b)(\d{1,2})\b/);
    const period = pm ? parseInt(pm[1], 10) : null;
    if (day == null || !period || period < 1 || period > 15) return null;
    return { day, period };
  }

  /** Teachers not teaching, on duty or marked off then; null if no such period. */
  function findFreeTeachers(school, day, period) {
    if (!school || !Array.isArray(school.teachers)) return null;
    const slot = computeFreeTeachers(school).slots.find(s => s.day === day && s.period === period);
    return slot ? slot.free : null;
  }

  function appendMsg(role, content, actions) {
    if (!feedEl) return;
    const msg = el("div", { class: "chrx-copilot-msg" + (role === "user" ? " chrx-copilot-msg--user" : "") });
    if (typeof content === "string") msg.textContent = content;
    else msg.appendChild(content);

    if (Array.isArray(actions) && actions.length) {
      const row = el("div", { class: "chrx-copilot-action-row" });
      for (const act of actions) {
        row.appendChild(el("button", { type: "button", class: "chrx-copilot-act", onclick: act.onClick }, act.label));
      }
      msg.appendChild(row);
    }
    feedEl.appendChild(msg);
    feedEl.scrollTop = feedEl.scrollHeight;
  }

  function runGapsReport() {
    const school = global.APP && global.APP.school;
    if (!school) { appendMsg("assistant", "Open a timetable first to inspect teacher gaps."); return; }
    const res = analyzeTeacherGaps(school);
    const snapshot=fingerprint(school);
    function inspect(t,slot) {
      if(global.APP.school!==school || snapshot!==fingerprint(school)) return runGapsReport();
      const editor=global.APP.editor;
      const original={perspective:editor.perspective,viewMode:editor.viewMode,
        focusRowByPerspective:{...editor.focusRowByPerspective}};
      const scroll=document.querySelector("#editor-root .chrx-grid-scroll");
      const x=scroll?.scrollLeft||0, y=scroll?.scrollTop||0;
      const trigger=document.activeElement;
      editor.viewMode="overview";
      revealEntity("teacher",t.id);
      const cell=document.querySelector('.chrx-row[data-row="'+CSS.escape(t.id)+'"] .chrx-slot[data-day="'+slot.day+'"][data-period="'+slot.period+'"]');
      if(cell) {
        cell.scrollIntoView({block:"center",inline:"center"});
        cell.tabIndex=-1;
        cell.focus({preventScroll:true});
        cell.classList.add("cx-gap-target");
      }
      const back=el("button",{class:"chrx-copilot-act",onclick:()=>{
        if(global.APP.school!==school) return;
        Object.assign(editor,original);
        global.Editor.render(document.getElementById("editor-root"));
        document.querySelector("#editor-root .chrx-grid-scroll")?.scrollTo(x,y);
        global.dispatchEvent(new CustomEvent("app:editor-perspective",{detail:{perspective:original.perspective}}));
        back.remove();
        trigger?.focus();
      }},"Return to previous grid");
      drawerEl.querySelector(".cx-return-grid")?.remove();
      back.classList.add("cx-return-grid");
      feedEl.before(back);
    }
    if (!res.totalGaps) {
      appendMsg("assistant", "Zero teacher idle windows in placed lessons. Empty time before the first and after the last lesson is excluded.");
      return;
    }
    const wrap = el("div", null,
      el("div", null, `Found ${res.totalGaps} idle periods in teacher idle windows across ${res.teachers.length} teachers. Counts use empty numbered periods between the first and last placed lessons each day, across all weeks. Select a gap to inspect it.`),
      el("ul", { class: "chrx-copilot-msg-list" },
        ...res.teachers.slice(0, 6).map(t =>
          el("li", null, el("button",{class:"chrx-copilot-act",onclick:()=>inspect(t,t.slots[0])},t.name+" · "+t.gaps),
            ...t.slots.map(slot=>el("button",{class:"chrx-copilot-act",onclick:()=>inspect(t,slot)},DAY_SHORT[slot.day]+" P"+slot.period)))
        )
      )
    );
    appendMsg("assistant", wrap, [
      { label: "Improve gaps now", onClick: () => runImprovePass() },
      { label: "View Teachers grid", onClick: () => global.dispatchEvent(new CustomEvent("app:perspective", { detail: { kind: "teacher" } })) },
    ]);
  }

  function runConstraintAudit() {
    const school = global.APP && global.APP.school;
    if (!school) { appendMsg("assistant", "Open a timetable first to check constraints."); return; }
    if(!global.VerificationPro?.collectViolations) return appendMsg("assistant","Verification is unavailable. No checks ran.");
    const vs = global.VerificationPro.collectViolations(school);
    const totals=placementSummary(school);
    const hard = vs.filter(v => v.severity === "hard").length;
    const soft = vs.filter(v => v.severity === "soft").length;
    const penalty = global.VerificationPro?.computePenalty
      ? global.VerificationPro.computePenalty(vs)
      : (hard * 100 + soft * 10);
    const wrap = el("div", null,
      el("div",null,"Verification snapshot · "+new Date().toLocaleTimeString()+" · "+totals.placed+"/"+totals.expected+" expected cards covered. Checks placed cards, coverage and supported rules. Run again after edits."),
      el("div", null, vs.length
        ? `Live audit: ${hard} hard, ${soft} soft violation(s) · Penalty ${penalty}.`
        : "Zero hard or soft violations found in these checks."),
      vs.length ? el("ul", { class: "chrx-copilot-msg-list" },
        ...vs.slice(0, 5).map(v => el("li", null, `[${v.severity}] ${v.entity}: ${v.message}`))
      ) : null
    );
    appendMsg("assistant", wrap, [
      { label: "Open Verification Dock", onClick: () => global.dispatchEvent(new CustomEvent("app:verify")) },
      vs.length ? { label: "Suggest safe fix", onClick: () => runSuggestFixes() } : null,
    ].filter(Boolean));
  }

  let activeImproveAbort = null;

  function resolveLesson(school, card) {
    if (!school || !card) return null;
    const byId = school._idx?.lessonById;
    const baseId = String(card.lessonId || "").replace(/#\d+$/, "");
    if (byId) return byId[card.lessonId] || byId[baseId] || null;
    return (school.lessons || []).find(l => l.id === card.lessonId || l.id === baseId) || null;
  }

  function formatSlot(day, period) {
    if (day == null || period == null) return "Unplaced";
    return `${DAY_SHORT[day] || ("D" + (day + 1))} P${period}`;
  }

  function describeCard(school, card) {
    const l = resolveLesson(school, card);
    if (!l) return String(card?.lessonId || "Card");
    const subjById = school._idx?.subjectById || Object.fromEntries((school.subjects || []).map(s => [s.id, s]));
    const classById = school._idx?.classById || Object.fromEntries((school.classes || []).map(c => [c.id, c]));
    const teacherById = school._idx?.teacherById || Object.fromEntries((school.teachers || []).map(t => [t.id, t]));
    return [
      subjById[l.subjectId]?.name || l.subjectId,
      ...(l.classIds || []).map(id => classById[id]?.name || id),
      ...(l.teacherIds || []).map(id => teacherById[id]?.name || id),
    ].filter(Boolean).join(" · ");
  }

  function runSuggestFixes() {
    const school = global.APP && global.APP.school;
    if (!school) { appendMsg("assistant", "Open a timetable first."); return; }
    try {
      const vs = global.VerificationPro?.collectViolations ? global.VerificationPro.collectViolations(school) : [];
      const actionable = [];
      const seen = new Set();
      for (const v of vs) {
        if (!v.card || seen.has(v.card)) continue;
        seen.add(v.card);
        const fix = global.VerificationPro?.suggestFix ? global.VerificationPro.suggestFix(school, v) : null;
        if (fix) actionable.push({ v, fix });
        if (actionable.length >= 3) break;
      }
      if (!actionable.length) {
        appendMsg("assistant", vs.length
          ? "No single-step zero-conflict move found for current violations. Try running Improve to explore 2-card swaps."
          : "No violations need fixing — try Improve to reduce teacher gaps and spread subjects.",
        [{ label: "Run Quality Improve", onClick: () => runImprovePass() }]);
        return;
      }
      for (const { v, fix } of actionable) {
        const targetLabel = formatSlot(fix.d, fix.p);
        const cards = school.cards.map(c => c === v.card ? { ...c, day: fix.d, period: fix.p } : { ...c });
        reviewMoves(school, cards, "Proposed move to " + targetLabel + " · " + v.message);
      }
    } catch (err) {
      appendMsg("assistant", "Suggest fixes failed: " + (err?.message || String(err)) + ". Timetable unchanged.");
    }
  }

  function fingerprint(school) {
    return JSON.stringify(school,(k,v)=>k==="_idx"?undefined:v);
  }

  function diffViolations(source, next) {
    const signature = v => JSON.stringify([v.type, v.entity, v.message, v.severity, v.card?.lessonId]);
    const sourceBag = new Map();
    for (const v of source) sourceBag.set(signature(v), (sourceBag.get(signature(v)) || 0) + 1);
    const added = [];
    for (const v of next) {
      const k = signature(v);
      if (sourceBag.get(k)) sourceBag.set(k, sourceBag.get(k) - 1);
      else added.push(v);
    }
    const nextBag = new Map();
    for (const v of next) nextBag.set(signature(v), (nextBag.get(signature(v)) || 0) + 1);
    const resolved = [];
    for (const v of source) {
      const k = signature(v);
      if (nextBag.get(k)) nextBag.set(k, nextBag.get(k) - 1);
      else resolved.push(v);
    }
    return { added, resolved };
  }

  function reviewMoves(school, cards, title, meta) {
    if (!global.VerificationPro?.collectViolations) {
      appendMsg("assistant", "Verification is unavailable — cannot safely preview proposal. Timetable unchanged.");
      return;
    }
    const stamp = fingerprint(school);
    const scan = global.VerificationPro.collectViolations;
    let source, next;
    try {
      source = scan(school);
      next = scan({ ...school, cards });
    } catch (err) {
      appendMsg("assistant", "Proposal verification failed: " + (err?.message || String(err)) + ". Timetable unchanged.");
      return;
    }
    const count = (rows, type) => rows.filter(v => v.severity === type).length;
    const { added, resolved } = diffViolations(source, next);
    const container = el("div", { "data-copilot-proposal": "1" }, el("strong", null, title));

    const movedRows = [];
    cards.forEach((card, i) => {
      const c = school.cards[i];
      if (!c || (c.day === card.day && c.period === card.period && c.classroomId === card.classroomId)) return;
      movedRows.push(`${describeCard(school, c)} · ${formatSlot(c.day, c.period)} → ${formatSlot(card.day, card.period)}`);
    });

    const MAX_SHOWN_MOVES = 60;
    const changes = el("ol");
    for (const line of movedRows.slice(0, MAX_SHOWN_MOVES)) changes.append(el("li", null, line));
    if (movedRows.length > MAX_SHOWN_MOVES) {
      changes.append(el("li", null, `+${movedRows.length - MAX_SHOWN_MOVES} more moved cards`));
    }
    const details = el("details", null, el("summary", null, `Review ${movedRows.length} change${movedRows.length === 1 ? "" : "s"}`), changes);

    const summaryLine = `Verification · hard ${count(source, "hard")} → ${count(next, "hard")} · soft ${count(source, "soft")} → ${count(next, "soft")}`;
    container.append(el("p", { "data-proposal-verification": "1" }, summaryLine));

    // Tradeoffs & impact summary (gaps, stacking, resolved vs newly added soft issues)
    const tradeoffParts = [];
    if (meta && typeof meta.gapsBefore === "number" && typeof meta.gapsAfter === "number") {
      tradeoffParts.push(`Teacher gaps ${meta.gapsBefore} → ${meta.gapsAfter}`);
    }
    if (meta && typeof meta.stackBefore === "number" && typeof meta.stackAfter === "number") {
      tradeoffParts.push(`Same-day repeats ${meta.stackBefore} → ${meta.stackAfter}`);
    }
    const addedSoft = added.filter(v => v.severity !== "hard");
    tradeoffParts.push(`Resolved ${resolved.length} issue${resolved.length === 1 ? "" : "s"}`);
    tradeoffParts.push(addedSoft.length
      ? `Tradeoffs: ${addedSoft.length} new soft issue${addedSoft.length === 1 ? "" : "s"}`
      : "Zero new soft tradeoffs");
    container.append(el("p", { "data-proposal-tradeoffs": "1" }, tradeoffParts.join(" · ")));

    if (resolved.length) {
      const resList = el("ul", { class: "chrx-copilot-msg-list" },
        ...resolved.slice(0, 6).map(v => el("li", null, `Fixed [${v.severity}] ${v.entity}: ${v.message}`)),
        resolved.length > 6 ? el("li", null, `+${resolved.length - 6} more resolved`) : null
      );
      details.append(el("p", null, "Resolved issues:"), resList);
    }
    if (added.length) {
      const addList = el("ul", { class: "chrx-copilot-msg-list" },
        ...added.slice(0, 6).map(v => el("li", null, `Tradeoff [${v.severity}] ${v.entity}: ${v.message}`)),
        added.length > 6 ? el("li", null, `+${added.length - 6} more tradeoffs`) : null
      );
      details.append(el("p", null, "Tradeoffs / new issues:"), addList);
    }
    container.append(details);

    if (added.some(v => v.severity === "hard")) {
      container.append(el("p", { "data-proposal-blocked": "1" }, "New hard conflicts block this proposal. Timetable unchanged."));
      appendMsg("assistant", container);
      return;
    }

    const finish = (text, extraNode) => {
      const wrap = el("div", { "data-proposal-status": "1" }, el("p", null, text), extraNode || null);
      controls.replaceWith(wrap);
    };
    const controls = el("div", { class: "chrx-copilot-action-row" },
      el("button", {
        type: "button",
        class: "chrx-copilot-act",
        "data-proposal-cancel": "1",
        onclick: () => finish("Cancelled. Timetable unchanged."),
      }, "Cancel"),
      el("button", {
        type: "button",
        class: "chrx-copilot-act",
        "data-proposal-apply": "1",
        onclick: () => {
          if (global.APP.school !== school || fingerprint(school) !== stamp) {
            return finish("This proposal is out of date. Run the check again.");
          }
          const cloned = cards.map(c => ({ ...c }));
          global.APP.mutate("Assistant move", s => { s.cards = cloned; });
          const appliedStamp = fingerprint(school);
          global.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards" } }));
          document.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards" } }));
          const undoRow = typeof global.APP?.undo === "function"
            ? el("div", { class: "chrx-copilot-action-row" },
                el("button", {
                  type: "button",
                  class: "chrx-copilot-act",
                  "data-proposal-undo": "1",
                  onclick: (ev) => {
                    if (global.APP.school !== school || fingerprint(school) !== appliedStamp) {
                      ev.currentTarget.replaceWith(el("span", null, "Newer edits were made; use Edit → Undo."));
                      return;
                    }
                    global.APP.undo();
                    global.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards" } }));
                    document.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards" } }));
                    ev.currentTarget.closest(".chrx-copilot-action-row")?.replaceWith(
                      el("p", { "data-proposal-undone": "1" }, "Undone. Timetable restored.")
                    );
                  },
                }, "Undo applied proposal"))
            : null;
          finish("Applied as one change. Use Undo to restore.", undoRow);
        },
      }, "Apply proposal"));
    container.append(controls);
    appendMsg("assistant", container);
  }

  async function runImprovePass(opts) {
    const school = global.APP && global.APP.school;
    if (!school) { appendMsg("assistant", "Open a timetable first."); return null; }
    if (!global.ImproveMode || (typeof global.ImproveMode.runAsync !== "function" && typeof global.ImproveMode.run !== "function")) {
      appendMsg("assistant", "Improve engine is not loaded.");
      return null;
    }
    if (activeImproveAbort) {
      try { activeImproveAbort.abort(); } catch {}
      activeImproveAbort = null;
    }
    const controller = typeof AbortController !== "undefined" ? new AbortController() : { aborted: false, signal: { aborted: false }, abort() { this.aborted = true; this.signal.aborted = true; } };
    activeImproveAbort = controller;

    const statusText = el("span", null, "Searching for timetable improvements…");
    const cancelBtn = el("button", {
      type: "button",
      class: "chrx-copilot-act",
      "data-copilot-cancel-run": "1",
      onclick: () => {
        controller.abort();
        statusText.textContent = "Cancelling search…";
        cancelBtn.disabled = true;
      },
    }, "Cancel search");
    const progressWrap = el("div", { "data-copilot-progress": "1" }, statusText, el("div", { class: "chrx-copilot-action-row" }, cancelBtn));
    appendMsg("assistant", progressWrap);

    const stamp = fingerprint(school);
    const cards = school.cards.map(c => ({ ...c }));
    const runOpts = Object.assign({ preview: true, timeLimitSec: 4, maxSwapsTried: 3000, signal: controller.signal }, opts || {});
    try {
      const r = typeof global.ImproveMode.runAsync === "function"
        ? await global.ImproveMode.runAsync({ ...school, cards }, runOpts)
        : global.ImproveMode.run({ ...school, cards }, runOpts);
      if (activeImproveAbort === controller) activeImproveAbort = null;
      cancelBtn.remove();
      if (!r || r.status === "ERROR") {
        const msg = r?.error || "Unknown improvement error";
        statusText.textContent = `Improvement failed: ${msg}. Timetable unchanged.`;
        return r || { status: "ERROR", error: msg };
      }
      if (r.status === "CANCELLED" || controller.signal.aborted) {
        statusText.textContent = "Improvement search cancelled. Timetable unchanged.";
        return r;
      }
      if (global.APP.school !== school || fingerprint(school) !== stamp) {
        // The search worked on a copy: applying it would undo the newer edits.
        statusText.textContent = "The timetable changed during the search, so this result was dropped. Run Improve again.";
        return { status: "STALE" };
      }
      if (r.status === "IMPROVED") {
        statusText.textContent = `Preview ready (${r.swaps} swaps, ${r.relocations} relocations in ${r.durationMs || 0} ms).`;
        reviewMoves(
          school,
          cards,
          `Quality improved in preview · penalty ${r.before} → ${r.after} · gaps ${r.gapsBefore} → ${r.gapsAfter}`,
          { gapsBefore: r.gapsBefore, gapsAfter: r.gapsAfter, stackBefore: r.stackBefore, stackAfter: r.stackAfter }
        );
        return r;
      }
      statusText.textContent = "No better arrangement found within this search budget. Timetable unchanged.";
      return r;
    } catch (err) {
      if (activeImproveAbort === controller) activeImproveAbort = null;
      cancelBtn.remove();
      statusText.textContent = `Improvement failed: ${err?.message || String(err)}. Timetable unchanged.`;
      return { status: "ERROR", error: err?.message || String(err) };
    }
  }

  function handleQuery(raw) {
    const q = String(raw || "").trim();
    if (!q) return;
    appendMsg("user", q);
    const low = q.toLowerCase();
    const school = global.APP && global.APP.school;

    if (/\bfree\b|\bavailab|\bsubstit/.test(low)) {
      const dp = parseDayPeriod(low);
      if (dp && school) {
        const free = findFreeTeachers(school, dp.day, dp.period);
        const label = `${DAY_SHORT[dp.day]} P${dp.period}`;
        if (!free) { appendMsg("assistant", `This timetable has no ${label}.`); return; }
        const names = free.slice(0, 12).map(t => t.name).join(", ");
        appendMsg("assistant", free.length
          ? `${free.length} teacher(s) free on ${label}: ${names}${free.length > 12 ? ` (+${free.length - 12} more)` : ""}.`
          : `No free teachers found on ${label}.`);
        return;
      }
      appendMsg("assistant", 'Specify a day and period, e.g. "free teachers Mon P3" or "who is free Wed 5".');
      return;
    }
    if (/\bgap|\bwindow|\bidle/.test(low)) { runGapsReport(); return; }
    if (/\bimprove|\boptimi|\bquality/.test(low)) { runImprovePass(); return; }
    if (/\bfix|\bswap|\bmove|\bsuggest/.test(low)) { runSuggestFixes(); return; }
    if (/\bcheck|\bverif|\bconflict|\bpenalt|\bviolat/.test(low)) { runConstraintAudit(); return; }

    // Default helpful summary
    runConstraintAudit();
  }

  function close() {
    if (activeImproveAbort) {
      try { activeImproveAbort.abort(); } catch {}
      activeImproveAbort = null;
    }
    if (drawerEl) {
      drawerEl.remove();
      drawerEl = null;
      feedEl = null;
    }
    document.body.classList.remove("chrx-copilot-open");
    document.removeEventListener("keydown", onKey, true);
  }

  function onKey(e) {
    if (e.key === "Escape") {
      // An open dialog on top gets Escape first.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      e.preventDefault();
      close();
    }
  }

  function open() {
    if (drawerEl && drawerEl.isConnected) {
      drawerEl.querySelector(".chrx-copilot-input")?.focus();
      return drawerEl;
    }
    const drawer = el("aside", {
      class: "chrx-copilot-drawer",
      role: "complementary",
      "aria-label": "Timetable assistant",
    });

    drawer.appendChild(el("div", { class: "chrx-copilot-hdr" },
      el("h2", null, "Timetable assistant"),
      el("button", { type: "button", class: "chrx-copilot-close", "aria-label": "Close timetable assistant", onclick: close }, "×")
    ));

    drawer.appendChild(el("div", { class: "chrx-copilot-chips" },
      el("button", { type: "button", class: "chrx-copilot-chip", "data-copilot-cmd": "gaps", onclick: runGapsReport }, "Explain gaps"),
      el("button", { type: "button", class: "chrx-copilot-chip", "data-copilot-cmd": "check", onclick: runConstraintAudit }, "Check constraints"),
      el("button", { type: "button", class: "chrx-copilot-chip", "data-copilot-cmd": "fix", onclick: runSuggestFixes }, "Suggest fixes"),
      el("button", { type: "button", class: "chrx-copilot-chip", "data-copilot-cmd": "improve", onclick: runImprovePass }, "Improve quality")
    ));

    feedEl = el("div", { class: "chrx-copilot-feed" });
    drawer.appendChild(feedEl);

    const input = el("input", {
      type: "text",
      class: "chrx-copilot-input",
      placeholder: 'Ask e.g. "free teachers Mon P3" or "gaps"…',
      "aria-label": "Ask the timetable assistant",
    });
    const form = el("form", {
      class: "chrx-copilot-form",
      onsubmit: (e) => {
        e.preventDefault();
        const val = input.value;
        input.value = "";
        handleQuery(val);
      },
    }, input, el("button", { type: "submit", class: "chrx-copilot-send" }, "Ask"));
    drawer.appendChild(form);

    document.body.appendChild(drawer);
    document.body.classList.add("chrx-copilot-open");
    drawerEl = drawer;
    document.addEventListener("keydown", onKey, true);

    appendMsg("assistant", "Ask about teacher gaps, free teachers for any slot, constraint violations, or 1-click quality improvements.");
    input.focus();
    return drawer;
  }

  function toggle() {
    if (drawerEl && drawerEl.isConnected) close();
    else open();
  }

  // Mount the "Assistant" trigger button inside .chrx-menubar without editing topbar.js
  function ensureMenubarButton() {
    if (typeof document === "undefined") return;
    const mb = document.querySelector(".chrx-menubar");
    if (!mb || mb.querySelector("[data-copilot-trigger]")) return;
    const btn = el("button", {
      type: "button",
      role: "menuitem",
      class: "chrx-copilot-trigger",
      "data-copilot-trigger": "1",
      title: "Timetable assistant (⌘⇧A)",
      onclick: (e) => { e.stopPropagation(); toggle(); },
    }, "Assistant");
    mb.appendChild(btn);
  }

  if (typeof document !== "undefined") {
    global.addEventListener("app:open-copilot", () => open());
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === "A" || e.key === "a")) {
        e.preventDefault();
        toggle();
      }
    });
    const boot = () => {
      ensureMenubarButton();
      const host = document.getElementById("chrx-ribbon") || document.body;
      if (host && typeof MutationObserver !== "undefined") {
        new MutationObserver(() => ensureMenubarButton()).observe(host, { childList: true, subtree: true });
      }
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }

  global.AICopilot = { open, close, toggle, analyzeTeacherGaps, findFreeTeachers, parseDayPeriod, runImprovePass, runSuggestFixes, reviewMoves };
})(window);

export const AICopilot = window.AICopilot;
