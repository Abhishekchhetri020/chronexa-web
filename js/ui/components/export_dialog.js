// [vite-esm] imports
import "../state.js";
import "../io/export_excel.js";
import "../io/export_csv.js";
import "../io/export_ics.js";
import "../io/export_html.js";
import "../io/export_timetable_xml.js";
import "../io/export_png.js";

/**
 * Export Dialog — Lane W3-4
 * One Export dialog replacing the flat list of ~13 format rows.
 * Choose FORMAT (Excel, CSV, ICS, HTML, aSc XML, PNG, PDF)
 * and SCOPE (whole school, one class, one teacher, one room).
 */
(function (global) {
  "use strict";
  const APP = (global.APP = global.APP || {});
  const notify = global._chrxNotify || console.log;

  // Name, extension and one-line note. The row shows the name in bold and the
  // file type on the right in muted text.
  const FORMATS = [
    { id: "excel", label: "Excel workbook", ext: ".xlsx", icon: "chart", desc: "Multi-sheet workbook with class, teacher and room schedules." },
    { id: "available-teachers", label: "Available teachers", ext: ".xlsx", icon: "chart", desc: "Daily cover sheet: teachers free in each period (not teaching, not on duty, not off)." },
    { id: "csv",   label: "CSV spreadsheet", ext: ".csv", icon: "table", desc: "Structured timetable grid and detailed lesson records." },
    { id: "ics",   label: "iCalendar", ext: ".ics",        icon: "calendar", desc: "Subscribable calendar feed recurring weekly for an academic year." },
    { id: "html",  label: "Standalone web page", ext: ".html", icon: "globe", desc: "Standalone web page you can open offline or share with staff." },
    { id: "xml",   label: "Classic XML", ext: ".xml",      icon: "file", desc: "Timetable file you can re-open in Chronexa or classic timetable apps." },
    { id: "png",   label: "PNG image", ext: ".png",         icon: "image", desc: "High-resolution timetable image ready to share." },
    { id: "pdf",   label: "PDF / print", ext: ".pdf",      icon: "print", desc: "Opens your browser print dialog ready for A4 landscape." },
  ];

  const SCOPES = [
    { id: "all",     label: "Whole school" },
    { id: "class",   label: "One class" },
    { id: "teacher", label: "One teacher" },
    { id: "room",    label: "One room" },
  ];

  let state = {
    format: "excel",
    scope: "all",
    entityId: "",
    busy: false,
  };

  let scrim = null;

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null) continue;
        if (k === "class") n.className = v;
        else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v);
      }
    }
    for (const c of kids) {
      if (c == null || c === false) continue;
      n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return n;
  }

  function getEntitiesForScope(school, scope) {
    if (!school) return [];
    if (scope === "class")   return school.classes || [];
    if (scope === "teacher") return school.teachers || [];
    if (scope === "room")    return school.classrooms || [];
    return [];
  }

  function renderContent(dialogBox) {
    dialogBox.textContent = "";
    const school = APP.school;
    if (!school) return;

    // Header
    const header = el("div", { class: "chrx-dlg__head" },
      el("div", null,
        el("h3", { class: "chrx-dlg__title" }, "Excel, PDF or picture"),
        el("div", { class: "chrx-dlg__sub" },
          school.schoolName || "Chronexa Timetable")),
      el("button", {
        type: "button",
        "data-testid": "chrx-export-close",
        class: "chrx-dlg__x",
        "aria-label": "Close",
        onclick: close,
      }, "×"));
    dialogBox.appendChild(header);

    // Body
    const body = el("div", { class: "chrx-dlg__body" });

    // ── 1. Format Selection: one calm row per file type ───────────────
    const formatSection = el("div", { class: "chrx-dlg__sec" },
      el("label", { class: "chrx-dlg__q" }, "Which file"));

    const formatList = el("div", { class: "chrx-dlg__rows" });

    for (const fmt of FORMATS) {
      const isSelected = state.format === fmt.id;
      const card = el("label", {
        "data-testid": `chrx-export-format-${fmt.id}`,
        class: "chrx-opt-row" + (isSelected ? " is-selected" : ""),
        onclick: (e) => {
          if (state.format !== fmt.id) {
            state.format = fmt.id;
            renderContent(dialogBox);
          }
        },
      },
        el("input", {
          type: "radio",
          name: "chrx-export-format",
          value: fmt.id,
          checked: isSelected ? "checked" : null,
          onchange: () => {
            state.format = fmt.id;
            renderContent(dialogBox);
          },
        }),
        el("span", { class: "chrx-opt-row__text" },
          el("span", { class: "chrx-opt-row__name" },
            window.ChrxIcons ? window.ChrxIcons.node(fmt.icon, 15) : null, fmt.label),
          el("span", { class: "chrx-opt-row__note" }, fmt.desc)),
        el("span", { class: "chrx-opt-row__ext" }, fmt.ext));
      formatList.appendChild(card);
    }
    formatSection.appendChild(formatList);
    body.appendChild(formatSection);

    // ── 2. Scope Selection ─────────────────────────────────────────────
    const scopeAllowed = state.format !== "xml";
    const scopeSection = el("div", { class: "chrx-dlg__sec" },
      el("label", { class: "chrx-dlg__q" }, "Whose timetable"));

    const scopeRow = el("div", { class: "chrx-dlg__pills" });
    for (const sc of SCOPES) {
      const isSelected = state.scope === sc.id;
      const isScopeDisabled = !scopeAllowed && sc.id !== "all";
      const scopeLabel = el("label", {
        "data-testid": `chrx-export-scope-${sc.id}`,
        class: "chrx-pill-opt" + (isSelected ? " is-selected" : "") + (isScopeDisabled ? " is-off" : ""),
        onclick: (e) => {
          if (!isScopeDisabled && state.scope !== sc.id) {
            state.scope = sc.id;
            const entities = getEntitiesForScope(school, sc.id);
            state.entityId = entities[0]?.id || "";
            renderContent(dialogBox);
          }
        },
      },
        el("input", {
          type: "radio",
          name: "chrx-export-scope",
          value: sc.id,
          disabled: isScopeDisabled ? "disabled" : null,
          checked: isSelected ? "checked" : null,
          onchange: () => {
            state.scope = sc.id;
            const entities = getEntitiesForScope(school, sc.id);
            state.entityId = entities[0]?.id || "";
            renderContent(dialogBox);
          },
        }),
        sc.label);
      scopeRow.appendChild(scopeLabel);
    }
    scopeSection.appendChild(scopeRow);

    // Entity Picker Dropdown (when single class / teacher / room is selected)
    if (state.scope !== "all" && scopeAllowed) {
      const entities = getEntitiesForScope(school, state.scope);
      if (!state.entityId && entities.length) {
        state.entityId = entities[0].id;
      }
      const pickerRow = el("div", { class: "chrx-dlg__picker" },
        el("span", { class: "chrx-dlg__picklbl" }, `Choose ${state.scope}:`),
        el("select", {
          "data-testid": "chrx-export-entity-select",
          class: "chrx-dlg__select",
          onchange: (e) => {
            state.entityId = e.target.value;
          },
        },
          ...entities.map(ent => el("option", {
            value: ent.id,
            selected: state.entityId === ent.id ? "true" : null,
          }, ent.name || ent.short || ent.id))));
      scopeSection.appendChild(pickerRow);
    }
    body.appendChild(scopeSection);

    // ── Summary message ───────────────────────────────────────────────
    let summaryText = "";
    if (state.format === "pdf") {
      summaryText = state.scope === "all"
        ? `Opens your browser print dialog in A4 landscape with all ${(school.classes || []).length} classes (one per page).`
        : `Opens your browser print dialog in A4 landscape with 1 timetable page.`;
    } else if (state.format === "png") {
      summaryText = `Creates a crisp timetable image ready to share.`;
    } else if (state.format === "xml") {
      summaryText = `Saves a full timetable XML file you can import back later.`;
    } else {
      summaryText = state.scope === "all"
        ? `Exporting whole school data.`
        : `Exporting filtered data for ${state.scope}.`;
    }

    const infoBox = el("div", { class: "chrx-dlg__note" }, summaryText);
    body.appendChild(infoBox);

    dialogBox.appendChild(body);

    // Footer actions
    const footer = el("div", { class: "chrx-dlg__foot" },
      el("button", {
        type: "button",
        "data-testid": "chrx-export-cancel",
        class: "chrx-btn",
        onclick: close,
      }, "Cancel"),
      el("button", {
        type: "button",
        "data-testid": "chrx-export-submit",
        class: "chrx-btn chrx-btn--primary",
        disabled: state.busy ? "disabled" : null,
        onclick: async () => {
          await runExport();
        },
      }, state.busy ? "Exporting…" : (state.format === "pdf" ? "Print / Save as PDF" : "Export")));

    dialogBox.appendChild(footer);
  }

  async function runExport() {
    const liveApp = (typeof window !== "undefined" ? window.APP : null) || APP;
    const school = liveApp.school;
    if (!school) { notify("Open a timetable first.", "error"); return; }
    state.busy = true;
    const scopeObj = { type: state.scope, id: state.entityId };

    try {
      switch (state.format) {
        case "excel":
          if (liveApp.ensureXlsx) await liveApp.ensureXlsx().catch(() => {});
          if (liveApp.io?.exportTimetable) liveApp.io.exportTimetable(scopeObj);
          break;
        case "available-teachers":
          if (liveApp.ensureXlsx) await liveApp.ensureXlsx().catch(() => {});
          if (liveApp.io?.exportAvailable) liveApp.io.exportAvailable({});
          else window.dispatchEvent(new CustomEvent("app:export-excel", { detail: { kind: "available" } }));
          break;
        case "csv":
          if (liveApp.io?.exportCsv) liveApp.io.exportCsv(scopeObj);
          break;
        case "ics":
          if (liveApp.io?.exportIcs) liveApp.io.exportIcs(state.scope, state.entityId);
          break;
        case "html":
          if (liveApp.io?.exportHTML) liveApp.io.exportHTML(scopeObj);
          break;
        case "xml":
          if (liveApp.io?.exportTimetableXml) liveApp.io.exportTimetableXml();
          break;
        case "png":
          if (liveApp.ensurePrintPreview) await liveApp.ensurePrintPreview();
          if (liveApp.io?.exportPng) {
            await liveApp.io.exportPng(scopeObj);
          } else {
            window.dispatchEvent(new CustomEvent("app:export-png", { detail: { scope: scopeObj } }));
          }
          break;
        case "pdf":
          if (liveApp.ensurePrintPreview) await liveApp.ensurePrintPreview();
          if (liveApp.printPreview?.printScope) {
            liveApp.printPreview.printScope(scopeObj);
          } else {
            window.dispatchEvent(new CustomEvent("app:print-scope", { detail: { scope: scopeObj } }));
          }
          break;
        default:
          notify("Unknown format: " + state.format, "error");
      }
      close();
    } catch (err) {
      console.error("[ExportDialog] export error:", err);
      notify("Export failed: " + err.message, "error");
    } finally {
      state.busy = false;
    }
  }

  function open() {
    const school = APP.school;
    if (!school) {
      notify("Open a timetable first.", "error");
      return;
    }
    if (scrim) scrim.remove();

    scrim = el("div", {
      class: "chrx-export-modal-scrim",
      onclick: (e) => {
        if (e.target === scrim) close();
      },
    });

    const dialogBox = el("div", {
      "data-testid": "chrx-export-dialog",
      class: "chrx-export-dialog",
    });

    scrim.appendChild(dialogBox);
    document.body.appendChild(scrim);
    renderContent(dialogBox);

    document.addEventListener("keydown", onKey);
  }

  function close() {
    if (scrim) {
      scrim.remove();
      scrim = null;
    }
    document.removeEventListener("keydown", onKey);
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  global.ExportDialog = {
    open,
    close,
    state: () => state,
  };
  APP.exportDialog = global.ExportDialog;

  window.addEventListener("app:export-dialog", open);
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === "e" || e.key === "E") && APP.school) {
      e.preventDefault();
      open();
    }
  });
})(typeof window !== "undefined" ? window : globalThis);

export const ExportDialog = typeof window !== "undefined" ? window.ExportDialog : null;
