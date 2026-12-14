// Bell times editor — window.BellTimes.open({ onApplied }).
//
// One timeline of the school day: periods and breaks in time order, the way
// aSc's "Bell times" and EduPage's period setup show it. Breaks are the
// existing `school.breaks` entities (name + start/end, the same records the
// print engine already draws between period columns), so nothing new is
// invented in the data model.
//
// Editing behaves like EduPage: changing a period's or break's length moves
// everything after it, "+ Add break" opens a gap and pushes the rest of the
// day later, and "Re-time the day" lays every period out from one start time
// and one period length, keeping each break's length.
//
// Opens as a sub-sheet so it sits ON TOP of School settings. The previous
// link opened the Bell schedules list, which mounted under the settings
// sheet (z-index 80 vs 5000) and, because the dialog shell has one sheet
// slot, any edit sheet opened from it silently closed School settings.
import "../state.js";
import "./dialog_shell.js";

(function (global) {
  "use strict";
  const D = window.EntityDialog;
  if (!D) return;
  const el = D.el;

  const toMin = (t) => {
    const m = String(t == null ? "" : t).match(/^(\d{1,2}):(\d{2})$/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
  };
  const toHHMM = (m) => {
    if (m == null || !isFinite(m)) return "";
    const v = ((Math.round(m) % 1440) + 1440) % 1440;
    return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
  };
  const len = (it) => (it.start != null && it.end != null ? it.end - it.start : null);

  function open(opts) {
    opts = opts || {};
    const school = window.APP && window.APP.school;
    if (!school) return;

    // ── Working copy ─────────────────────────────────────────────────────
    const srcPeriods = ((school.bell && school.bell.periods) || []).slice()
      .sort((a, b) => (a.index || 0) - (b.index || 0));
    const periods = srcPeriods.map((p, i) => ({
      kind: "p", src: p,
      label: p.label != null ? String(p.label) : String(p.index != null ? p.index : i + 1),
      start: p.startMin != null ? p.startMin : null,
      end: p.endMin != null ? p.endMin : null,
    }));
    const breaks = (school.breaks || []).map((b) => ({
      kind: "b", src: b,
      name: b.name || "Break",
      start: toMin(b.starttime), end: toMin(b.endtime),
    }));

    // Breaks are slotted into the gap after the last period that ends at or
    // before the break starts (5-minute tolerance, as the print engine uses).
    function timeline() {
      const out = [];
      const placed = new Set();
      const gapOf = (b) => {
        if (b.start == null) return periods.length;
        let g = 0;
        periods.forEach((p, i) => { if (p.end != null && p.end <= b.start + 5) g = i + 1; });
        return g;
      };
      const byGap = new Map();
      for (const b of breaks) {
        const g = gapOf(b);
        if (!byGap.has(g)) byGap.set(g, []);
        byGap.get(g).push(b);
      }
      for (const list of byGap.values()) list.sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9));
      const pushGap = (g) => (byGap.get(g) || []).forEach((b) => { out.push(b); placed.add(b); });
      pushGap(0);
      periods.forEach((p, i) => { out.push(p); pushGap(i + 1); });
      breaks.forEach((b) => { if (!placed.has(b)) out.push(b); });
      return out;
    }

    // Move every item after `item` in the day by `delta` minutes.
    function shiftAfter(item, delta) {
      if (!delta) return;
      const tl = timeline();
      const k = tl.indexOf(item);
      for (let i = k + 1; i < tl.length; i++) {
        if (tl[i].start != null) tl[i].start += delta;
        if (tl[i].end != null) tl[i].end += delta;
      }
    }

    // ── UI ───────────────────────────────────────────────────────────────
    const firstStart = periods.find((p) => p.start != null);
    const firstLen = periods.map(len).find((v) => v != null && v > 0);
    const fStart = el("input", { type: "time", value: toHHMM(firstStart ? firstStart.start : 8 * 60),
      "aria-label": "First period starts at" });
    const fLen = el("input", { type: "number", min: "5", max: "180", step: "5", value: String(firstLen || 40),
      style: "width:64px", "aria-label": "Period length in minutes" });
    const retime = el("button", { type: "button", class: "chrx-btn",
      title: "Lay out every period from this start time and length; breaks keep their length",
      onclick: () => {
        let t = toMin(fStart.value);
        const L = parseInt(fLen.value, 10);
        if (t == null || !(L > 0)) return;
        for (const it of timeline()) {
          const d = it.kind === "p" ? L : (len(it) > 0 ? len(it) : 15);
          it.start = t; it.end = t + d; t += d;
        }
        render();
      } }, "Re-time the day");

    const quick = el("div", { class: "chrx-bt-quick" },
      el("label", null, "First period starts ", fStart),
      el("label", null, "Period length ", fLen, " min"),
      retime);

    const tbl = el("table", { class: "chrx-ent-subtable chrx-bt-table" });
    const summary = el("div", { class: "chrx-bt-summary", "aria-live": "polite" });

    function timeInput(item, key) {
      return el("input", { type: "time", value: toHHMM(item[key]),
        "aria-label": (item.kind === "p" ? "Period " + item.label : item.name) + (key === "start" ? " start" : " end"),
        onchange: (e) => {
          const v = toMin(e.target.value);
          if (key === "end" && item.end != null && v != null) {
            // Moving an end moves the rest of the day with it.
            const delta = v - item.end;
            item.end = v;
            shiftAfter(item, delta);
          } else if (key === "start" && item.start != null && v != null && item.end != null) {
            // Moving a start keeps the length: the slot slides.
            const delta = v - item.start;
            item.start = v; item.end += delta;
            shiftAfter(item, delta);
          } else {
            item[key] = v;
          }
          render();
        } });
    }
    function minutesInput(item) {
      return el("input", { type: "number", min: "1", max: "240", value: len(item) != null ? String(len(item)) : "",
        style: "width:58px", "aria-label": "Length in minutes",
        onchange: (e) => {
          const v = parseInt(e.target.value, 10);
          if (!(v > 0) || item.start == null) return;
          const old = len(item) || 0;
          item.end = item.start + v;
          shiftAfter(item, v - old);
          render();
        } });
    }
    function addBreakAfter(p) {
      const tl = timeline();
      const next = tl[tl.indexOf(p) + 1];
      const start = p.end != null ? p.end : null;
      const gap = next && next.start != null && start != null ? next.start - start : 0;
      const d = gap > 0 ? gap : 15;
      const b = { kind: "b", src: null, name: "Break", start, end: start != null ? start + d : null };
      breaks.push(b);
      // No free gap: open one by pushing the rest of the day later.
      if (gap <= 0) shiftAfter(b, d);
      render();
    }

    function render() {
      tbl.innerHTML = "";
      tbl.appendChild(el("thead", null, el("tr", null,
        el("th", null, ""), el("th", null, "Name"), el("th", null, "Start"),
        el("th", null, "End"), el("th", null, "Min"), el("th", null, ""))));
      const tb = el("tbody");
      const tl = timeline();
      if (!tl.length) {
        tb.appendChild(el("tr", null, el("td", { colspan: "6", class: "chrx-ent-empty" },
          "No periods yet. Use ‘+ Add period’ below.")));
      }
      tl.forEach((it, k) => {
        if (it.kind === "p") {
          const pi = periods.indexOf(it);
          tb.appendChild(el("tr", { class: "chrx-bt-period" },
            el("td", { class: "chrx-bt-num" }, String(pi + 1)),
            el("td", null, el("input", { type: "text", value: it.label, maxlength: "12", style: "width:72px",
              "aria-label": "Period name", oninput: (e) => { it.label = e.target.value; } })),
            el("td", null, timeInput(it, "start")),
            el("td", null, timeInput(it, "end")),
            el("td", null, minutesInput(it)),
            el("td", null, "")));
          const next = tl[k + 1];
          if (!next || next.kind === "p") {
            const gap = next && it.end != null && next.start != null ? next.start - it.end : 0;
            tb.appendChild(el("tr", { class: "chrx-bt-gap" },
              el("td", null, ""),
              el("td", { colspan: "5" },
                el("button", { type: "button", class: "chrx-bt-addbreak",
                  onclick: () => addBreakAfter(it) },
                  "+ Add break after period " + (pi + 1)),
                gap > 0 ? el("span", { class: "chrx-bt-gapnote" }, ` ${gap} min free gap`) : null)));
          }
        } else {
          tb.appendChild(el("tr", { class: "chrx-bt-break" },
            el("td", { class: "chrx-bt-num" }, "☕"),
            el("td", null, el("input", { type: "text", value: it.name, maxlength: "30", style: "width:120px",
              "aria-label": "Break name", oninput: (e) => { it.name = e.target.value; } })),
            el("td", null, timeInput(it, "start")),
            el("td", null, timeInput(it, "end")),
            el("td", null, minutesInput(it)),
            el("td", null, el("button", { type: "button", class: "chrx-btn chrx-btn--danger",
              title: "Remove this break and pull the rest of the day earlier",
              onclick: () => {
                const d = len(it) || 0;
                shiftAfter(it, -d);
                breaks.splice(breaks.indexOf(it), 1);
                render();
              } }, "Remove"))));
        }
      });
      tbl.appendChild(tb);
      const last = tl.filter((x) => x.end != null).pop();
      const first = tl.find((x) => x.start != null);
      summary.textContent = `${periods.length} periods · ${breaks.length} break${breaks.length === 1 ? "" : "s"}`
        + (first && last ? ` · day ${toHHMM(first.start)}–${toHHMM(last.end)}` : "");
    }

    const addPeriod = el("button", { type: "button", class: "chrx-btn", onclick: () => {
      const tl = timeline();
      const lastT = tl.filter((x) => x.end != null).pop();
      const L = parseInt(fLen.value, 10) || 40;
      const start = lastT ? lastT.end : toMin(fStart.value);
      periods.push({ kind: "p", src: null, label: String(periods.length + 1),
        start, end: start != null ? start + L : null });
      render();
    } }, "+ Add period");
    const removePeriod = el("button", { type: "button", class: "chrx-btn", onclick: () => {
      if (periods.length <= 1) return;
      periods.pop();
      render();
    } }, "− Remove last period");

    const done = el("button", { type: "button", class: "chrx-btn chrx-btn--primary", onclick: save }, "Save bell times");
    const cancel = el("button", { type: "button", class: "chrx-btn", onclick: () => D.closeSubSheet() }, "Cancel");

    function save() {
      for (const b of breaks) {
        if (b.start == null || b.end == null || b.end <= b.start) {
          summary.textContent = `“${b.name || "Break"}” needs a start and an end time.`;
          return;
        }
      }
      window.APP.mutate("Edit bell times", (s) => {
        const newPeriods = periods.map((p, i) => {
          const base = p.src ? { ...p.src } : { isTeaching: true };
          return { ...base,
            index: p.src && p.src.index != null ? p.src.index : (i + (srcPeriods[0] && srcPeriods[0].index === 0 ? 0 : 1)),
            label: p.label || String(i + 1),
            startMin: p.start, endMin: p.end };
        });
        s.bell = s.bell || {};
        s.bell.periods = newPeriods;
        s.periodsPerDay = newPeriods.length;
        if (s.settings) s.settings.periodsPerDay = newPeriods.length;
        // Keep the first named bell schedule (the one bells.js treats as the
        // default) in step, otherwise reopening Bell schedules shows old times.
        // Skip it when it is a weekday profile (e.g. a short Saturday): that
        // bell deliberately differs from the usual day.
        const asWeekday = s.bells && s.bells[0] &&
          Object.values(s.weekdayBellIds || {}).includes(s.bells[0].id);
        if (Array.isArray(s.bells) && s.bells[0] && !asWeekday) {
          s.bells[0].periods = newPeriods.map((p) => ({ index: p.index, label: p.label,
            starttime: toHHMM(p.startMin), endtime: toHHMM(p.endMin), isTeaching: p.isTeaching !== false }));
        }
        s.breaks = breaks.slice().sort((a, b) => a.start - b.start).map((b) => {
          const base = b.src ? { ...b.src } : { id: D.uid("break"), short: "BRK",
            daydata: [true, true, true, true, true, true],
            printinsummary: true, printinclasses: true, printinteachers: true, printinclassrooms: true };
          return { ...base, name: b.name || "Break", starttime: toHHMM(b.start), endtime: toHHMM(b.end) };
        });
      });
      if (typeof opts.onApplied === "function") {
        try { opts.onApplied({ periodsPerDay: periods.length }); } catch (_) {}
      }
      document.dispatchEvent(new CustomEvent("entity:changed", { detail: { source: "bell-times" } }));
      D.closeSubSheet();
    }

    render();
    D.openSubSheet(el("div", { class: "chrx-bt" },
      el("p", { class: "chrx-bt-help" },
        "Periods and breaks in the order the day runs. Change a length and everything after it moves. "
        + "Breaks print between period columns and never take lessons."),
      quick, tbl,
      el("div", { class: "chrx-ent-row chrx-bt-rowbtns" }, addPeriod, removePeriod, summary),
      el("div", { class: "chrx-ent-form__foot" }, cancel, done)),
    { title: "Bell times" });
  }

  global.BellTimes = { open };
})(window);

export const BellTimes = window.BellTimes;
