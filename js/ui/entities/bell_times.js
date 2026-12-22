// Bell times — the one place to set when the school day runs.
//
// window.BellTimes.open() shows every schedule (the usual day, a short
// Saturday, separate primary times…), its periods, the breaks between them and
// which weekday follows which schedule. Menu > School data, School settings,
// the search box and help all open this same editor.
//
// Nothing is written until "Save bell times", and then as one undo step.
import "../state.js";
import "./dialog_shell.js";
import { gridSizeError } from "./school_grid.js";
import { newBreak, periodsBefore, problemIn, readSchedules, toClock, toMin, usedBy, writeSchedules } from "./bell_schedules.js";

const D = window.EntityDialog;
const { el, uid } = D;
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const LABEL = "Edit bell times";
const lengthOf = it => it.start != null && it.end != null ? it.end - it.start : null;
const count = (n, word, many = word + "s") => n + " " + (n === 1 ? word : many);

function open(opts = {}) {
  const school = window.APP?.school;
  if (!school) return;
  const drafts = readSchedules(school, uid);
  const { schedules, breaks, weekdays } = drafts;
  let current = schedules.find(s => s.id === opts.scheduleId) || schedules[0];
  const openBreaks = new Set(); // breaks whose options are showing

  const root = el("div", { class: "chrx-bt" }), body = el("div");
  const status = el("p", { class: "chrx-bt-status", role: "status" });
  // The sheet asks before it throws unsaved work away.
  const changed = () => {
    status.textContent = "";
    const sheet = root.closest(".chrx-ent-sheet-scrim");
    if (sheet) sheet.dataset.unsaved = "true";
  };
  root.addEventListener("input", changed);
  const button = (label, onclick, attrs) => el("button", { type: "button", class: "chrx-btn", onclick, ...attrs }, label);

  // ── One day as a line of periods and breaks ──────────────────────────────
  // Breaks belong to the usual day.
  function timeline() {
    if (!current.isDefault) return [...current.periods];
    const after = b => periodsBefore(current.periods, b.start);
    const sorted = [...breaks].sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9));
    return [-1, ...current.periods.keys()].flatMap(i =>
      [...(i < 0 ? [] : [current.periods[i]]), ...sorted.filter(b => after(b) === i + 1)]);
  }
  function shiftAfter(item, delta) {
    if (!delta) return;
    const day = timeline();
    for (const it of day.slice(day.indexOf(item) + 1)) {
      if (it.start != null) it.start += delta;
      if (it.end != null) it.end += delta;
    }
  }
  // A field reports its change as the pointer goes down on the next control.
  // Redraw after that click, or the control would vanish from under it.
  let pressed = false, stale = false;
  root.addEventListener("pointerdown", () => {
    pressed = true;
    addEventListener("pointerup", () => setTimeout(() => { pressed = false; if (stale && root.isConnected) render(); }), { once: true });
  });
  const edit = run => e => {
    run(e);
    changed();
    if (pressed && e.type === "change") stale = true; else render();
  };

  function timeInput(it, key) {
    const what = it.kind === "p" ? "Period " + it.label : it.name;
    return el("input", { type: "time", value: toClock(it[key]), "aria-label": what + (key === "start" ? " start" : " end"),
      onchange: edit(e => {
        const v = toMin(e.target.value);
        const delta = v != null && it[key] != null ? v - it[key] : 0;
        // Moving a start slides the slot; moving an end moves the rest of the day.
        if (key === "start" && delta && it.end != null) it.end += delta;
        shiftAfter(it, delta);
        it[key] = v;
      }) });
  }
  function minutesInput(it) {
    return el("input", { type: "number", min: "1", max: "240", value: String(lengthOf(it) ?? ""), "aria-label": "Length in minutes",
      onchange: edit(e => {
        const v = parseInt(e.target.value, 10);
        if (!(v > 0) || it.start == null) return;
        const delta = v - (lengthOf(it) || 0);
        shiftAfter(it, delta);
        it.end = it.start + v;
      }) });
  }
  const check = (label, on, set) => el("label", { class: "chrx-bt-check" },
    el("input", { type: "checkbox", checked: on ? "checked" : null, onchange: edit(e => set(e.target.checked)) }), label);

  function addBreakAfter(p) {
    const day = timeline(), next = day[day.indexOf(p) + 1];
    const gap = next?.start != null && p.end != null ? next.start - p.end : 0;
    const minutes = gap > 0 ? gap : 15;
    const b = newBreak(p.end, p.end == null ? null : p.end + minutes);
    if (gap <= 0) shiftAfter(p, minutes); // no free gap: the rest of the day moves later
    breaks.push(b);
  }

  // ── Schedules ────────────────────────────────────────────────────────────
  function scheduleTabs() {
    const tabs = el("div", { class: "chrx-bt-tabs", role: "group", "aria-label": "Schedules" });
    for (const s of schedules) tabs.append(el("button", { type: "button", "aria-pressed": String(s === current),
      onclick: () => { current = s; render(); } }, s.name || "Unnamed"));
    tabs.append(el("button", { type: "button", class: "chrx-bt-new", onclick: edit(() => {
      let n = 2, name = "New schedule";
      while (schedules.some(s => s.name === name)) name = "New schedule " + n++;
      current = { src: null, id: uid("bell"), isDefault: false, name, short: "",
        periods: current.periods.map(p => ({ ...p, src: { ...p.src } })) };
      schedules.push(current);
      queueMicrotask(() => root.querySelector("[data-schedule-name]")?.select());
    }) }, "+ New schedule"));
    return tabs;
  }
  function scheduleHead() {
    const use = usedBy(school, current, weekdays);
    const busy = use.classes.length || use.days.length || use.others;
    const name = el("input", { type: "text", maxlength: "40", value: current.name, "data-schedule-name": "", "aria-label": "Schedule name",
      oninput: e => { current.name = e.target.value; root.querySelector('.chrx-bt-tabs [aria-pressed="true"]').textContent = current.name || "Unnamed"; } });
    const who = [current.isDefault ? "The usual day" : "", use.classes.length ? count(use.classes.length, "class", "classes") : "",
      use.days.length ? use.days.map(d => DAYS[d]).join(", ") : ""].filter(Boolean).join(" · ");
    return el("div", { class: "chrx-bt-head" }, name,
      el("span", { class: "chrx-bt-who" }, who || "Not used yet. Pick it for a weekday below, or for a class in Classes."),
      current.isDefault ? null : button("Delete schedule", edit(() => {
        schedules.splice(schedules.indexOf(current), 1);
        current = schedules[0];
      }), { class: "chrx-btn chrx-btn--danger", disabled: busy ? "disabled" : null,
        title: busy ? "Give its classes, rooms and weekdays another schedule first" : null }));
  }

  // Both apply at once: there is no value here that Save could miss.
  function quickRetime() {
    const first = timeline().find(it => it.start != null);
    const lengths = new Set(current.periods.map(lengthOf));
    const start = el("input", { type: "time", value: toClock(first?.start ?? 480), "aria-label": "Day starts at", onchange: edit(e => {
      const v = toMin(e.target.value);
      if (v == null) return;
      if (first) { const delta = v - first.start; shiftAfter(first, delta); first.start += delta; if (first.end != null) first.end += delta; }
      else layOut(v, 40);
    }) });
    const minutes = el("input", { type: "number", min: "1", max: "240", "aria-label": "Minutes for every period",
      value: lengths.size === 1 ? String([...lengths][0] ?? "") : "", placeholder: "mixed", onchange: edit(e => {
        const each = parseInt(e.target.value, 10);
        if (each > 0) layOut(first?.start ?? 480, each);
      }) });
    return el("div", { class: "chrx-bt-quick" }, el("label", null, "Day starts at ", start), el("label", null, "Every period ", minutes, " min"),
      el("span", { class: "chrx-bt-gapnote" }, "Moves the whole day. Breaks keep their length."));
  }
  /** Give every period one length; breaks and free gaps stay as long as they are. */
  function layOut(from, each) {
    const day = timeline();
    const gaps = day.map((it, i) => i && it.start != null && day[i - 1].end != null ? Math.max(0, it.start - day[i - 1].end) : 0);
    let t = from;
    day.forEach((it, i) => {
      const length = it.kind === "p" ? each : lengthOf(it) || 15;
      it.start = t + gaps[i]; it.end = t = it.start + length;
    });
  }

  function periodRow(p, next) {
    const gap = next && p.end != null && next.start != null ? next.start - p.end : 0;
    const rows = [el("tr", { class: "chrx-bt-period" + (p.teaching ? "" : " is-off") },
      el("td", { class: "chrx-bt-num" }, String(p.index)),
      el("td", null, el("input", { type: "text", value: p.label, maxlength: "12", "aria-label": "Period name", oninput: e => { p.label = e.target.value; } })),
      el("td", null, timeInput(p, "start")), el("td", null, timeInput(p, "end")), el("td", null, minutesInput(p)),
      el("td", { class: "chrx-bt-flags" }, check("Lessons", p.teaching, v => { p.teaching = v; if (v) p.transfer = false; }),
        p.teaching ? null : check("Time to change building", p.transfer, v => { p.transfer = v; })))];
    if (!next || next.kind === "p") rows.push(el("tr", { class: "chrx-bt-gap" }, el("td"), el("td", { colspan: "5" },
      current.isDefault ? el("button", { type: "button", class: "chrx-bt-addbreak", onclick: edit(() => addBreakAfter(p)) }, "+ Add break after period " + p.index) : null,
      gap > 0 ? el("span", { class: "chrx-bt-gapnote" }, ` ${gap} min without lessons`) : null)));
    return rows;
  }
  function breakRow(b) {
    const showing = openBreaks.has(b);
    const rows = [el("tr", { class: "chrx-bt-break" },
      el("td", { class: "chrx-bt-num", "aria-hidden": "true" }, "–"),
      el("td", null, el("input", { type: "text", value: b.name, maxlength: "30", "aria-label": "Break name", oninput: e => { b.name = e.target.value; } })),
      el("td", null, timeInput(b, "start")), el("td", null, timeInput(b, "end")), el("td", null, minutesInput(b)),
      el("td", { class: "chrx-bt-flags" },
        button("Options", () => { showing ? openBreaks.delete(b) : openBreaks.add(b); render(); }, { "aria-expanded": String(showing) }),
        button("Remove", edit(() => { shiftAfter(b, -(lengthOf(b) || 0)); breaks.splice(breaks.indexOf(b), 1); }),
          { class: "chrx-btn chrx-btn--danger", title: "Remove this break and start the rest of the day earlier" })))];
    if (showing) rows.push(el("tr", { class: "chrx-bt-break" }, el("td"), el("td", { colspan: "5" }, el("div", { class: "chrx-bt-options" },
      check("Long enough to change building", b.transfer, v => { b.transfer = v; }),
      el("label", null, "Printed text ", el("input", { type: "text", value: b.printtext, placeholder: b.name, oninput: e => { b.printtext = e.target.value; } }))))));
    return rows;
  }

  function weekdayChoices() {
    const days = school.daysPerWeek || school.settings?.daysPerWeek || 6;
    return el("fieldset", { class: "chrx-bt-week" }, el("legend", null, "Days with different times"),
      el("p", null, "On such a day every class follows that schedule. A period it leaves out takes no lessons."),
      el("div", null, ...DAYS.slice(0, days).map((day, i) => {
        const pick = el("select", { "aria-label": day, onchange: edit(e => {
          if (e.target.value) weekdays[i] = e.target.value; else delete weekdays[i];
        }) }, el("option", { value: "" }, "As usual"), ...schedules.map(s => el("option", { value: s.id }, s.name || "Unnamed")));
        pick.value = weekdays[i] || "";
        return el("label", null, day, pick);
      })));
  }

  function render() {
    stale = false;
    const day = timeline();
    const last = day.findLast(it => it.end != null), first = day.find(it => it.start != null);
    const focus = document.activeElement?.closest(".chrx-bt") === root && document.activeElement.getAttribute("aria-label");
    body.replaceChildren(scheduleTabs(), scheduleHead(), quickRetime(),
      el("table", { class: "chrx-ent-subtable chrx-bt-table" },
        el("thead", null, el("tr", null, ...["", "Name", "Start", "End", "Min", ""].map(h => el("th", null, h)))),
        el("tbody", null, ...day.flatMap((it, i) => it.kind === "p" ? periodRow(it, day[i + 1]) : breakRow(it)))),
      el("div", { class: "chrx-bt-rowbtns" },
        button("+ Add period", edit(() => {
          const minutes = current.periods.map(lengthOf).findLast(v => v > 0) || 40;
          const index = Math.max(0, ...current.periods.map(p => p.index)) + 1;
          const start = last ? last.end : 480;
          current.periods.push({ kind: "p", src: null, index, label: String(index), start, end: start + minutes, teaching: true, transfer: false });
        })),
        button("− Remove last period", edit(() => { if (current.periods.length > 1) current.periods.pop(); })),
        el("span", { class: "chrx-bt-summary" }, count(current.periods.length, "period")
          + (current.isDefault ? " · " + count(breaks.length, "break") : "") + (first && last ? ` · ${toClock(first.start)}–${toClock(last.end)}` : ""))),
      weekdayChoices());
    if (focus) [...root.querySelectorAll("[aria-label]")].find(n => n.getAttribute("aria-label") === focus)?.focus();
  }

  function save() {
    const wrong = problemIn(drafts);
    if (wrong) {
      if (current !== wrong.schedule) { current = wrong.schedule; render(); }
      status.textContent = wrong.text;
      return;
    }
    const usual = schedules.find(s => s.isDefault).periods;
    const blocked = gridSizeError(school, school.daysPerWeek || school.settings?.daysPerWeek || 6, usual.length);
    if (blocked) { status.textContent = blocked; return; }
    window.APP.mutate(LABEL, s => writeSchedules(s, drafts, uid));
    window.APP.audit?.append?.({ entity: "bells", op: "edit", schedules: schedules.map(s => s.name) });
    opts.onApplied?.({ periodsPerDay: usual.length });
    opts.onTop ? D.closeSubSheet() : D.closeSheet();
  }

  root.append(body, status, el("div", { class: "chrx-ent-form__foot" },
    button("Cancel", () => opts.onTop ? D.closeSubSheet() : D.dismissSheet()),
    button("Save bell times", save, { class: "chrx-btn chrx-btn--primary" })));
  render();
  (opts.onTop ? D.openSubSheet : D.openSheet)(root, { title: "Bell times" });
}

// The grid redraws on entity:changed; undo and redo only say the school changed.
document.addEventListener("app:school-changed", ({ detail }) => {
  if (detail?.label === LABEL) document.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity: "bells", source: "bell-times" } }));
});

export const BellTimes = window.BellTimes = { open };
