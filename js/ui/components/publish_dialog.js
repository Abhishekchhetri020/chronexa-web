// [vite-esm] imports
import "../state.js";
import "../entities/dialog_shell.js";
import { realClassCount } from "../../util/class_rows.js";
import {
  EDITIONS, EDITION_RULES, buildSnapshot, snapshotCounts,
  publish, safeFilenameBase,
} from "../io/publish.js";

/* Publish dialog — window.PublishDialog.open().
 *
 * Menu: Files → Export → "Publish timetable…" (fires app:publish-timetable).
 *
 * The dialog is the only place the edition is chosen; all content rules live
 * in js/ui/io/publish.js (C2 writer). Buttons:
 *   "Download web page (.html)"  — single self-contained offline viewer
 *   "Download data (.json)"     — the C2 snapshot on its own (for
 *                                     index.html?view=published)
 * Draft-only by nature: nothing leaves the machine unless the user saves it.
 */
(function (global) {
  "use strict";
  const D = global.EntityDialog;
  if (!D) return;
  const { el } = D;

  const EDITION_HELP = {
    staff:    "Everything: classes, teachers, rooms and dated changes. For internal use.",
    students: "Class timetables for students and parents.",
    public:   "Class timetables only. No teacher names anywhere in the file.",
  };

  let state = null;
  let body = null;

  function notify(msg, level) { (global._chrxNotify || console.log)(msg, level); }

  function currentSnapshot() {
    const school = global.APP && global.APP.school;
    return buildSnapshot(school, state.edition, { teacherNames: state.teacherNames });
  }

  function countsLine(snap) {
    const c = snapshotCounts(snap);
    c.classes = realClassCount(snap);
    const teacherPart = snap.teachers ? `${c.teachers} teachers` : "no teacher names";
    return `${c.classes} classes · ${teacherPart} · ${c.lessons} lessons · ${c.days} days × ${c.periods} periods`;
  }

  function editionRow(key) {
    const rules = EDITION_RULES[key];
    const input = el("input", {
      type: "radio", name: "chrx-pub-edition", value: key,
      "data-testid": `chrx-pub-edition-${key}`,
      checked: state.edition === key ? "checked" : null,
      onchange: () => {
        state.edition = key;
        state.teacherNames = rules.teacherNames;
        render();
      },
    });
    const selected = state.edition === key;
    return el("label", {
      class: "chrx-opt-row chrx-pub-edition" + (selected ? " is-selected" : ""),
    },
      input,
      el("span", { class: "chrx-opt-row__text" },
        el("span", { class: "chrx-opt-row__name" }, rules.label),
        el("span", { class: "chrx-opt-row__note" }, EDITION_HELP[key])),
      el("span", { class: "chrx-opt-row__ext" }, `-${key}-timetable.html`));
  }

  function render() {
    if (!body) return;
    body.textContent = "";
    const snap = currentSnapshot();
    const rules = EDITION_RULES[state.edition];

    body.appendChild(el("p", { class: "chrx-pub__lead" },
      "Create a read-only copy of this timetable to share by WhatsApp, email or the school website. "
      + "Only what the chosen copy may show is written into the file."));

    const editions = el("div", { class: "chrx-pub__editions" });
    for (const key of EDITIONS) editions.appendChild(editionRow(key));
    body.appendChild(editions);

    body.appendChild(el("label", {
      class: "chrx-pub__check" + (rules.canHideTeachers ? "" : " is-off"),
    },
      el("input", {
        type: "checkbox", "data-testid": "chrx-pub-teacher-names",
        checked: state.teacherNames ? "checked" : null,
        disabled: rules.canHideTeachers ? null : "disabled",
        onchange: (e) => { state.teacherNames = !!e.target.checked; render(); },
      }),
      el("span", null, "Include teacher names",
        el("span", { class: "chrx-pub__checkNote" },
          rules.canHideTeachers ? " (students & parents)" : (state.edition === "staff" ? ", always in the staff copy" : ", never in the public copy")))));

    body.appendChild(el("div", {
      class: "chrx-pub-counts chrx-dlg__note", "data-testid": "chrx-pub-counts",
    },
      el("div", { class: "chrx-dlg__noteTitle" }, "This file will contain"),
      el("div", null, countsLine(snap))));

    const btn = (label, testid, primary, onclick) => el("button", {
      class: "chrx-btn" + (primary ? " chrx-btn--primary" : ""),
      "data-testid": testid, type: "button",
      disabled: state.busy ? "disabled" : null,
      onclick,
    }, label);

    body.appendChild(el("div", { class: "chrx-dlg__foot" },
      btn("Close", "chrx-pub-close", false, () => D.closeSheet()),
      btn("Download data (.json)", "chrx-pub-download-json", false, async () => {
        try {
          const school = global.APP.school;
          await publish(school, state.edition, { teacherNames: state.teacherNames, as: "json" });
          notify("Published " + safeFilenameBase(school) + "-" + state.edition + ".json");
        } catch (e) { notify("Publish failed: " + e.message, "error"); console.error(e); }
      }),
      btn(state.busy ? "Building…" : "Download web page (.html)", "chrx-pub-download-html", true, async () => {
        if (state.busy) return;
        state.busy = true;
        render();
        try {
          const school = global.APP.school;
          const name = safeFilenameBase(school) + "-" + state.edition + "-timetable.html";
          await publish(school, state.edition, { teacherNames: state.teacherNames });
          notify("Published " + name);
        } catch (e) { notify("Publish failed: " + e.message, "error"); console.error(e); }
        state.busy = false;
        render();
      })));
  }

  function open() {
    const school = global.APP && global.APP.school;
    if (!school) { notify("Open a timetable first.", "error"); return; }
    state = { edition: "staff", teacherNames: true, busy: false };
    body = el("div", { class: "chrx-pub", "data-testid": "chrx-pub-dialog" });
    D.openSheet(body, { title: "Publish timetable" });
    render();
  }

  global.PublishDialog = { open, close: () => D.closeSheet(), _state: () => state };
})(window);

// [vite-esm] exports
export const PublishDialog = window.PublishDialog;
