// Block M(3): In-app Help — "How to build your first timetable"
// Reachable from sidebar "Help & guide", ribbon Help menu, or `?` shortcut.
(function () {
  "use strict";

  const STEPS = [
    {
      num: "1",
      title: "Start from a template, blank school, or existing file",
      body: "On the home screen, choose “New timetable” to use a template or start blank. Choose “Open timetable” to import an existing aSc XML timetable.",
    },
    {
      num: "2",
      title: "Add your subjects, teachers, classes, and rooms",
      body: "In the sidebar, use “Bells” and “Days” to set up the school week. Enter your data under “Subjects”, “Teachers”, “Classes”, and “Rooms”. Mark time off in “Teachers” or “Classes”.",
    },
    {
      num: "3",
      title: "Define your weekly lessons",
      body: "Choose “Lessons” for the detailed list, or the “Lesson grid” side tab for the class × subject matrix. Set how many periods per week each class takes with each teacher.",
    },
    {
      num: "4",
      title: "Click Generate to build the timetable",
      body: "Choose “Test” to check the timetable without moving anything. Choose “Generate”, then “Build timetable”, to build on this device. “Generate in cloud” uses the online solver instead. Chronexa previews the result before changing your grid. You can undo with Ctrl+Z / Cmd+Z.",
    },
    {
      num: "5",
      title: "Fine-tune directly on the grid",
      body: "Drag or click-to-place cards to move or swap lessons. Valid slots highlight in green; conflicts highlight in red with a plain-English explanation. Right-click any card to lock, remove, or edit it.",
    },
    {
      num: "6",
      title: "Print, export, publish, or handle daily substitutions",
      body: "Use “Reports” to preview and print, “Export…” to download a file, “Publish timetable…” to share a read-only viewer, or “Substitutions” to cover absent teachers.",
    },
  ];

  function openHelpGuide() {
    if (document.getElementById("chrx-help-guide-scrim")) return;

    const scrim = document.createElement("div");
    scrim.id = "chrx-help-guide-scrim";
    scrim.className = "chrx-dlg-scrim is-open";

    const dlg = document.createElement("div");
    dlg.className = "chrx-dlg chrx-help-guide";
    dlg.setAttribute("role", "dialog");
    dlg.setAttribute("aria-modal", "true");
    dlg.setAttribute("aria-labelledby", "chrx-help-guide-title");

    const stepsHtml = STEPS.map((s) => `
      <li style="display:flex;gap:12px;align-items:flex-start;padding:10px 12px;border-radius:10px;border:1px solid var(--chrx-line,rgba(148,163,184,.28));background:var(--chrx-bg-soft,rgba(13,79,84,.04));">
        <span style="flex:0 0 26px;height:26px;border-radius:999px;background:#0d4f54;color:#fff;font-weight:700;font-size:13px;display:inline-flex;align-items:center;justify-content:center;">${s.num}</span>
        <div style="min-width:0;">
          <div style="font-weight:600;font-size:14px;margin-bottom:2px;color:var(--chrx-fg,inherit);">${s.title}</div>
          <div style="font-size:13px;line-height:1.45;color:var(--chrx-fg-secondary,#475569);">${s.body}</div>
        </div>
      </li>`).join("");

    dlg.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:6px;">
        <h2 id="chrx-help-guide-title" tabindex="-1" style="margin:0;font-size:19px;font-weight:700;letter-spacing:-0.01em;">How to build your first timetable</h2>
        <button type="button" class="chrx-tb-btn" id="chrx-help-guide-x" aria-label="Close" style="min-width:32px;padding:4px 8px;">×</button>
      </div>
      <p style="margin:0 0 14px;font-size:13.5px;color:var(--chrx-fg-secondary,#475569);">
        Open Guided setup to review this timetable or resume a stage. Follow these six steps to go from scratch to a ready-to-print timetable:
      </p>
      <ol style="list-style:none;margin:0 0 16px;padding:0;display:grid;gap:8px;">
        ${stepsHtml}
      </ol>
      <div class="chrx-dlg__actions" style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;">
          <button type="button" class="chrx-tb-btn" id="chrx-help-guide-shortcuts">Keyboard shortcuts</button>
          <button type="button" class="chrx-tb-btn" id="chrx-help-guide-topics">Browse all help topics</button>
          <button type="button" class="chrx-tb-btn" id="chrx-help-guide-demo">Try sample school</button>
        </div>
        <button type="button" class="chrx-tb-btn chrx-tb-btn--primary" id="chrx-help-guide-close" style="background:#0d4f54;border-color:#0d4f54;color:#fff;">Got it</button>
      </div>
    `;

    scrim.appendChild(dlg);
    document.body.appendChild(scrim);

    const topbar = document.querySelector(".chrx-shell > .chrx-topbar");
    const clearTopbar = () => {
      const bottom = Math.max(0, topbar.getBoundingClientRect().bottom);
      scrim.style.setProperty("--chrx-help-guide-top", `${bottom}px`);
    };
    const topbarObserver = topbar ? new ResizeObserver(clearTopbar) : null;
    if (topbarObserver) {
      clearTopbar();
      topbarObserver.observe(topbar, { box: "border-box" });
    }

    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    const close = () => {
      document.removeEventListener("keydown", onKey, true);
      topbarObserver?.disconnect();
      scrim.remove();
    };
    document.addEventListener("keydown", onKey, true);
    scrim.addEventListener("click", (e) => { if (e.target === scrim) close(); });
    dlg.querySelector("#chrx-help-guide-x").onclick = close;
    dlg.querySelector("#chrx-help-guide-close").onclick = close;
    dlg.querySelector("#chrx-help-guide-shortcuts").onclick = () => {
      close();
      window.dispatchEvent(new CustomEvent("app:open-shortcuts"));
    };
    dlg.querySelector("#chrx-help-guide-topics").onclick = () => {
      close();
      window.dispatchEvent(new CustomEvent("app:help-center"));
    };
    dlg.querySelector("#chrx-help-guide-demo").onclick = () => {
      close();
      window.dispatchEvent(new CustomEvent("app:open-demo"));
    };
    if(window.APP?.school) {
      const begin=document.createElement("button");
      begin.className="chrx-btn chrx-btn--primary";
      begin.textContent="Guided setup";
      begin.onclick=()=>{ close(); window.WizardWalkthrough.start(); };
      dlg.querySelector("ol").before(begin);
    }
    dlg.scrollTop = 0;
    dlg.querySelector("#chrx-help-guide-title").focus({ preventScroll: true });
  }

  window.addEventListener("app:open-help-guide", openHelpGuide);
  window.addEventListener("keydown", (e) => {
    if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
    e.preventDefault();
    openHelpGuide();
  });

  if (window.APP) window.APP.openHelpGuide = openHelpGuide;
  window.ChrxHelpGuide = { open: openHelpGuide };
})();
