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
      const worstDays = [];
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
          worstDays,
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
    if (!res.totalGaps) {
      appendMsg("assistant", "Zero teacher idle windows across the entire week — every teacher's schedule is compact.");
      return;
    }
    const wrap = el("div", null,
      el("div", null, `Found ${res.totalGaps} teacher idle window(s) across ${res.teachers.length} teacher(s). Top teachers:`),
      el("ul", { class: "chrx-copilot-msg-list" },
        ...res.teachers.slice(0, 6).map(t =>
          el("li", null, `${t.name}: ${t.gaps} gap${t.gaps === 1 ? "" : "s"} (${t.worstDays.slice(0, 3).join(", ")})`)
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
    const vs = global.VerificationPro?.collectViolations ? global.VerificationPro.collectViolations(school) : [];
    const hard = vs.filter(v => v.severity === "hard").length;
    const soft = vs.filter(v => v.severity === "soft").length;
    const penalty = global.VerificationPro?.computePenalty
      ? global.VerificationPro.computePenalty(vs)
      : (hard * 100 + soft * 10);
    const wrap = el("div", null,
      el("div", null, vs.length
        ? `Live audit: ${hard} hard, ${soft} soft violation(s) · Penalty ${penalty}.`
        : "Zero hard or soft violations — timetable is clean!"),
      vs.length ? el("ul", { class: "chrx-copilot-msg-list" },
        ...vs.slice(0, 5).map(v => el("li", null, `[${v.severity}] ${v.entity}: ${v.message}`))
      ) : null
    );
    appendMsg("assistant", wrap, [
      { label: "Open Verification Dock", onClick: () => global.dispatchEvent(new CustomEvent("app:verify")) },
      vs.length ? { label: "Suggest safe fix", onClick: () => runSuggestFixes() } : null,
    ].filter(Boolean));
  }

  function runSuggestFixes() {
    const school = global.APP && global.APP.school;
    if (!school) { appendMsg("assistant", "Open a timetable first."); return; }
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
      const targetLabel = `${DAY_SHORT[fix.d] || ("D" + (fix.d + 1))} P${fix.p}`;
      appendMsg("assistant",
        `Safe move for ${v.entity}: relocate to ${targetLabel} (clears "${v.message}").`,
        [{
          label: `Apply move → ${targetLabel}`,
          onClick: () => {
            const doMove = () => { v.card.day = fix.d; v.card.period = fix.p; };
            if (typeof global.APP?.mutate === "function") global.APP.mutate("Assistant move", doMove);
            else doMove();
            global.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards" } }));
            appendMsg("assistant", `Applied: moved ${v.entity} to ${targetLabel}.`);
          },
        }]
      );
    }
  }

  function runImprovePass() {
    const school = global.APP && global.APP.school;
    if (!school) { appendMsg("assistant", "Open a timetable first."); return; }
    if (!global.ImproveMode || typeof global.ImproveMode.run !== "function") {
      appendMsg("assistant", "Improve engine is not loaded.");
      return;
    }
    const r = global.ImproveMode.run(school, { timeLimitSec: 4, maxSwapsTried: 3000 });
    global.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "cards", source: "copilot-improve" } }));
    const gapDelta = (r.gapsBefore != null && r.gapsAfter != null)
      ? ` · Teacher gaps: ${r.gapsBefore} → ${r.gapsAfter}`
      : "";
    appendMsg("assistant", r.status === "IMPROVED"
      ? `Quality improved: penalty ${r.before} → ${r.after} (−${r.improved}) via ${r.swaps || 0} swap(s) & ${r.relocations || 0} relocation(s) in ${r.durationMs} ms${gapDelta}.`
      : `No better arrangement found (penalty ${r.after}${gapDelta}).`);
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

  global.AICopilot = { open, close, toggle, analyzeTeacherGaps, findFreeTeachers, parseDayPeriod };
})(window);

export const AICopilot = window.AICopilot;
