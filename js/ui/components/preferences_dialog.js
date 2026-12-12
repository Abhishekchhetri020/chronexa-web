// aSc Options > "Customize the software": the app's appearance and editor
// preferences in one place. Each control drives the same switch the editor
// toolbar uses, so both always agree.
import "../state.js";

(function () {
  "use strict";
  const fire = (n, d) => window.dispatchEvent(new CustomEvent(n, { detail: d || {} }));
  const get = (k, dflt) => { try { return localStorage.getItem(k) ?? dflt; } catch { return dflt; } };

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "selected") n[k] = !!v;
      else n.setAttribute(k, v);
    }
    for (const c of kids) if (c != null) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    return n;
  }
  function select(label, value, options, onChange) {
    const s = el("select", { "aria-label": label, onchange: e => onChange(e.target.value) });
    for (const [v, t] of options) s.appendChild(el("option", { value: v, selected: v === value }, t));
    return el("label", { class: "chrx-prefs-row" }, el("span", null, label), s);
  }
  function toggle(label, on, onChange, hint) {
    const box = el("input", { type: "checkbox", checked: on, onchange: e => onChange(e.target.checked) });
    return el("label", { class: "chrx-prefs-row" }, el("span", null, label, hint ? el("small", null, hint) : null), box);
  }
  const html = () => document.documentElement;
  const clickIf = (id, want, isOn) => { const b = document.getElementById(id); if (b && isOn() !== want) b.click(); };

  function open() {
    const theme = get("chronexa.theme", "system");
    const body = el("div", { class: "chrx-prefs" },
      el("h4", null, "Appearance"),
      select("Theme", theme === "dark" || theme === "light" ? theme : "system",
        [["system", "Follow the system"], ["light", "Light"], ["dark", "Dark"]],
        v => fire("app:appearance", { mode: v })),
      toggle("Classic aSc colours", html().getAttribute("data-skin") === "classic",
        on => clickIf("editor-toggle-skin", on, () => html().getAttribute("data-skin") === "classic"),
        "Solid card colours and crisp grid lines"),
      toggle("Classic menus", html().getAttribute("data-classic-menus") === "on",
        on => clickIf("editor-toggle-menus", on, () => html().getAttribute("data-classic-menus") === "on"),
        "Main, Files, Specification, View, Timetable, Options, Help above the timetable"),
      el("h4", null, "Timetable editor"),
      select("Colour cards by", get("chronexa.editor.colorBy", "subject"),
        [["subject", "Subject"], ["teacher", "Teacher"], ["class", "Class"], ["room", "Classroom"], ["building", "Building"]],
        v => fire("app:color-by", { axis: v })),
      select("Grid density", get("chronexa.editor.zoom", "far"),
        [["far", "Compact (whole school)"], ["mid", "Standard"], ["near", "Detail (teacher and room)"]],
        v => fire("app:editor-zoom", { zoom: v })),
      select("Open the editor on", get("chronexa.editor.viewMode", "overview") === "focus" ? "focus" : "overview",
        [["overview", "All classes"], ["focus", "Focus board"]],
        v => { try { localStorage.setItem("chronexa.editor.viewMode", v); } catch {} }));
    ensureStyles();
    if (window.EntityDialog && window.EntityDialog.openSheet) window.EntityDialog.openSheet(body, { title: "Customize" });
  }

  function ensureStyles() {
    if (document.getElementById("chrx-prefs-styles")) return;
    const s = document.createElement("style");
    s.id = "chrx-prefs-styles";
    s.textContent = `.chrx-prefs{padding:4px 16px 16px;min-width:min(440px,90vw);font-size:13px}.chrx-prefs h4{margin:14px 0 6px;font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--chrx-fg-secondary,#64748b)}.chrx-prefs-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:7px 0;border-bottom:1px solid var(--chrx-line-soft,#eef0f3)}.chrx-prefs-row span{display:flex;flex-direction:column;gap:2px}.chrx-prefs-row small{font-size:11px;color:var(--chrx-fg-tertiary,#94a3b8)}.chrx-prefs-row select{min-width:190px;font:inherit;padding:4px 6px}`;
    document.head.appendChild(s);
  }

  window.addEventListener("app:preferences", open);
  window.ChronexaPreferences = { open };
})();

export const ChronexaPreferences = window.ChronexaPreferences;
