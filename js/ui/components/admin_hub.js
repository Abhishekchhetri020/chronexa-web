import { cardPeriodReader } from "../../solver/card_patterns.js";
import "../state.js";
import "../multi_doc_tabs.js";
import "./verification_panel_pro.js";
import "./version_history.js";
import { askYesNo } from "../core/ask.js";

/* Visual Multi-Timetable Admin Hub (Phase 3 — EduPage parity).
 *
 * Opens via `app:open-admin-hub` or `window.AdminHub.open()`.
 * Shows:
 *   1. Active timetable with a live miniature color-coded SVG preview,
 *      placement/conflict/penalty KPIs, and 1-click actions.
 *   2. Saved multi-document timetable tabs (from MultiDocTabs / localStorage)
 *      with per-timetable miniature color previews, Switch, and Delete.
 *   3. Recent version history & snapshot timeline (VersionHistory.list()
 *      + `chronexa.snapshots.v1`) with 1-click access to Version History / Compare.
 */
(function (global) {
  "use strict";

  const PALETTE = [
    "#2563eb", "#0d9488", "#d97706", "#7c3aed",
    "#dc2626", "#059669", "#db2777", "#4f46e5",
    "#0284c7", "#65a30d", "#ea580c", "#9333ea",
  ];

  let activeOverlay = null;

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === "class") n.className = v;
        else if (k === "html") n.innerHTML = v;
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

  function hashColor(id) {
    let h = 0;
    const s = String(id || "");
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return PALETTE[Math.abs(h) % PALETTE.length];
  }

  // Colours come from opened files and end up in markup: allow only colours.
  function safeColor(value) {
    const color = String(value || "").trim();
    return /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|hsl)a?\([\d\s.,%/]+\))$/i.test(color) ? color : null;
  }

  function fmtTime(ts) {
    if (!ts) return "Just now";
    try {
      const d = new Date(ts);
      return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (_) {
      return "";
    }
  }

  function schoolStats(school) {
    if (!school) return { classes: 0, teachers: 0, placed: 0, total: 0, hard: 0, soft: 0, penalty: 0 };
    const classes = (school.classes || []).length;
    const teachers = (school.teachers || []).length;
    const placed = (school.cards || []).filter(c => c.day != null && c.period != null).length;
    let total = 0;
    for (const l of (school.lessons || [])) {
      total += Math.max(1, Number(l.periodsPerWeek || l.count || 1));
    }
    if (total < placed) total = placed;
    let hard = 0, soft = 0, penalty = 0;
    if (global.VerificationPro && typeof global.VerificationPro.collectViolations === "function") {
      try {
        const vs = global.VerificationPro.collectViolations(school);
        for (const v of vs) {
          if (v.severity === "hard") hard++;
          else soft++;
        }
        penalty = typeof global.VerificationPro.computePenalty === "function"
          ? global.VerificationPro.computePenalty(vs)
          : (hard * 100 + soft * 10);
      } catch (_) {}
    }
    return { classes, teachers, placed, total, hard, soft, penalty };
  }

  /**
   * Build a crisp miniature color-coded SVG preview of a school's timetable.
   * Rows = up to 14 classes; columns = days × periods.
   */
  function renderMiniTimetableSvg(school, width = 220, height = 84) {
    if (!school || !(school.classes || []).length) {
      return `<svg class="chrx-ahub-mini" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">` +
        `<rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="var(--chrx-bg-tile,#f3f4f6)"/>` +
        `<text x="${width / 2}" y="${height / 2 + 4}" text-anchor="middle" font-size="11" fill="var(--chrx-fg-tertiary,#6b7280)">Empty timetable</text></svg>`;
    }

    const days = Math.min(7, Math.max(1, school.daysPerWeek || 5));
    const periodsList = (school.bell?.periods || []).filter(p => p.isTeaching !== false && p.index > 0);
    const periods = Math.min(12, Math.max(1, periodsList.length || 8));
    const classes = (school.classes || []).slice(0, 14);
    const classIndex = new Map(classes.map((c, idx) => [c.id, idx]));

    const lessonById = (school._idx && school._idx.lessonById) ||
      Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
    const subjectById = (school._idx && school._idx.subjectById) ||
      Object.fromEntries((school.subjects || []).map(s => [s.id, s]));

    const padX = 6, padY = 6;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;
    const totalCols = days * periods;
    const colW = innerW / totalCols;
    const rowH = innerH / Math.max(1, classes.length);

    const parts = [
      `<svg class="chrx-ahub-mini" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">`,
      `<rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="var(--chrx-bg-canvas,#ffffff)" stroke="var(--chrx-line,#e5e7eb)" stroke-width="1"/>`,
    ];

    // Subtle day separators
    for (let d = 1; d < days; d++) {
      const x = (padX + d * periods * colW).toFixed(1);
      parts.push(`<line x1="${x}" y1="${padY}" x2="${x}" y2="${height - padY}" stroke="var(--chrx-line-soft,#e5e7eb)" stroke-width="0.7"/>`);
    }

    // Placed cards
    const drawn = new Set(), periodsOf = cardPeriodReader(school.cards);
    for (const c of (school.cards || [])) {
      if (c.day == null || c.period == null) continue;
      const d = c.day | 0;
      const pIdx = Math.max(0, (c.period | 0) - 1);
      if (d < 0 || d >= days || pIdx >= periods) continue;
      const baseId = String(c.lessonId || "").replace(/#\d+$/, "");
      const lesson = lessonById[c.lessonId] || lessonById[baseId];
      if (!lesson) continue;
      const subj = subjectById[lesson.subjectId];
      const color = safeColor(subj && subj.color) || hashColor(lesson.subjectId || lesson.id);
      const span = Math.max(1, Math.min(periods - pIdx, periodsOf(lesson, c).length));

      for (const cid of (lesson.classIds || [])) {
        const r = classIndex.get(cid);
        if (r == null) continue;
        const key = `${r}:${d}:${pIdx}`;
        if (drawn.has(key)) continue;
        drawn.add(key);
        const x = (padX + (d * periods + pIdx) * colW + 0.4).toFixed(1);
        const y = (padY + r * rowH + 0.5).toFixed(1);
        const w = Math.max(1.5, span * colW - 0.8).toFixed(1);
        const h = Math.max(1.8, rowH - 1).toFixed(1);
        parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="${color}" opacity="0.88"/>`);
      }
    }

    parts.push("</svg>");
    return parts.join("");
  }

  // Version History owns its database. Opening it from here could create it
  // empty, and every later backup would then fail.
  async function loadBackupMeta() {
    try { return (await global.VersionHistory.list()).slice(0, 8); }
    catch (_) { return []; }
  }

  function loadLocalSnapshots() {
    try {
      const raw = JSON.parse(localStorage.getItem("chronexa.snapshots.v1") || "[]");
      return Array.isArray(raw) ? raw.slice(0, 6) : [];
    } catch (_) { return []; }
  }

  function loadSavedTabs() {
    if (!global.MultiDocTabs || typeof global.MultiDocTabs.list !== "function") return [];
    const list = global.MultiDocTabs.list() || [];
    return list.map(t => {
      let school = null;
      try { school = JSON.parse(localStorage.getItem("chronexa.tab." + t.id) || "null"); } catch (_) {}
      return { ...t, school };
    });
  }

  function fire(name, detail) {
    global.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
  }

  function ensureStyles() {
    if (document.getElementById("chrx-ahub-styles")) return;
    const s = document.createElement("style");
    s.id = "chrx-ahub-styles";
    s.textContent = `
.chrx-ahub-scrim{position:fixed;inset:0;z-index:10050;background:rgba(15,23,42,.48);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:20px}
.chrx-ahub-dlg{background:var(--chrx-bg-elev,#fff);color:var(--chrx-fg,#111827);border:1px solid var(--chrx-line,#e5e7eb);border-radius:14px;width:min(960px,96vw);max-height:88vh;display:flex;flex-direction:column;box-shadow:0 24px 64px rgba(15,23,42,.28);font-family:var(--chrx-font-sans,system-ui,sans-serif);overflow:hidden}
.chrx-ahub-hdr{display:flex;align-items:center;justify-content:space-between;padding:14px 20px;border-bottom:1px solid var(--chrx-line,#e5e7eb);background:var(--chrx-bg-tile,#f8fafc)}
.chrx-ahub-hdr h2{margin:0;font-size:17px;font-weight:700;display:flex;align-items:center;gap:8px}
.chrx-ahub-badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--chrx-accent-bg,rgba(13,79,84,.12));color:var(--chrx-accent,#0d4f54)}
.chrx-ahub-close{background:none;border:0;font-size:22px;line-height:1;padding:4px 8px;border-radius:6px;cursor:pointer;color:var(--chrx-fg-tertiary,#6b7280)}
.chrx-ahub-close:hover{background:var(--chrx-line-soft,#e5e7eb);color:var(--chrx-fg,#111)}
.chrx-ahub-body{padding:18px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:20px}
.chrx-ahub-sec-title{margin:0 0 10px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--chrx-fg-secondary,#4b5563);display:flex;align-items:center;justify-content:space-between}
.chrx-ahub-active{display:grid;grid-template-columns:236px 1fr;gap:18px;padding:14px;border-radius:12px;border:1px solid var(--chrx-line,#e5e7eb);background:var(--chrx-bg-canvas,#fff)}
@media (max-width:680px){.chrx-ahub-active{grid-template-columns:1fr}}
.chrx-ahub-mini{display:block;width:100%;height:auto;border-radius:6px}
.chrx-ahub-title{margin:0 0 6px;font-size:16px;font-weight:700}
.chrx-ahub-kpis{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}
.chrx-ahub-kpi{font-size:12px;padding:3px 9px;border-radius:6px;background:var(--chrx-bg-tile,#f3f4f6);color:var(--chrx-fg-secondary,#374151);font-weight:500}
.chrx-ahub-kpi--ok{background:#dcfce7;color:#14532d}
.chrx-ahub-kpi--warn{background:#fee2e2;color:#7f1d1d}
.chrx-ahub-actions{display:flex;flex-wrap:wrap;gap:8px}
.chrx-ahub-btn{font-size:12.5px;font-weight:600;padding:6px 12px;border-radius:7px;border:1px solid var(--chrx-line,#d1d5db);background:var(--chrx-bg-input,#fff);color:var(--chrx-fg,#111827);cursor:pointer}
.chrx-ahub-btn:hover{background:var(--chrx-bg-tile,#f3f4f6)}
.chrx-ahub-btn--primary{background:var(--chrx-accent,#0d4f54);color:var(--chrx-accent-on,#fff);border-color:transparent}
.chrx-ahub-btn--primary:hover{filter:brightness(1.08)}
.chrx-ahub-btn--danger{color:#b91c1c;border-color:rgba(185,28,28,.25)}
.chrx-ahub-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.chrx-ahub-card{border:1px solid var(--chrx-line,#e5e7eb);border-radius:10px;padding:10px;background:var(--chrx-bg-canvas,#fff);display:flex;flex-direction:column;gap:8px}
.chrx-ahub-card-head{display:flex;justify-content:space-between;align-items:baseline;gap:6px}
.chrx-ahub-card-name{font-size:13.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chrx-ahub-card-meta{font-size:11px;color:var(--chrx-fg-tertiary,#6b7280)}
.chrx-ahub-empty{font-size:13px;color:var(--chrx-fg-tertiary,#6b7280);padding:14px;border:1px dashed var(--chrx-line,#d1d5db);border-radius:10px;text-align:center}
.chrx-ahub-vlist{display:flex;flex-direction:column;gap:6px}
.chrx-ahub-vrow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 12px;border:1px solid var(--chrx-line-soft,#e5e7eb);border-radius:8px;font-size:12.5px;background:var(--chrx-bg-canvas,#fff)}
.chrx-ahub-vlabel{font-weight:600;color:var(--chrx-fg,#111827)}
.chrx-ahub-vtime{font-size:11.5px;color:var(--chrx-fg-tertiary,#6b7280)}
    `;
    document.head.appendChild(s);
  }

  function close() {
    if (activeOverlay) {
      activeOverlay.remove();
      activeOverlay = null;
    }
    document.removeEventListener("keydown", onKey, true);
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  function open() {
    close();
    ensureStyles();
    const school = global.APP && global.APP.school;
    const stats = schoolStats(school);

    const scrim = el("div", { class: "chrx-ahub-scrim", onclick: (e) => { if (e.target === scrim) close(); } });
    const dlg = el("div", {
      class: "chrx-ahub-dlg",
      role: "dialog",
      "aria-modal": "true",
      "aria-labelledby": "chrx-ahub-title",
      tabindex: "-1",
    });

    dlg.appendChild(el("div", { class: "chrx-ahub-hdr" },
      el("h2", { id: "chrx-ahub-title" },
        "Timetable Admin Hub",
        el("span", { class: "chrx-ahub-badge" }, "Multi-Timetable & History")
      ),
      el("button", { type: "button", class: "chrx-ahub-close", "aria-label": "Close Admin Hub", onclick: close }, "×")
    ));

    const body = el("div", { class: "chrx-ahub-body" });

    // 1. Active Timetable section
    const activeSec = el("section", null,
      el("div", { class: "chrx-ahub-sec-title" }, "Active Timetable")
    );
    const activeCard = el("div", { class: "chrx-ahub-active" },
      el("div", { html: renderMiniTimetableSvg(school, 236, 96) }),
      el("div", null,
        el("h3", { class: "chrx-ahub-title" }, (school && school.schoolName) || "Untitled Timetable"),
        el("div", { class: "chrx-ahub-kpis" },
          el("span", { class: "chrx-ahub-kpi" }, `${stats.classes} classes`),
          el("span", { class: "chrx-ahub-kpi" }, `${stats.teachers} teachers`),
          el("span", { class: "chrx-ahub-kpi" }, `${stats.placed}/${stats.total} placed`),
          el("span", { class: "chrx-ahub-kpi " + (stats.hard > 0 ? "chrx-ahub-kpi--warn" : "chrx-ahub-kpi--ok") },
            stats.hard > 0 ? `${stats.hard} hard conflicts` : "0 hard conflicts"),
          el("span", { class: "chrx-ahub-kpi" }, `Penalty: ${stats.penalty}`)
        ),
        el("div", { class: "chrx-ahub-actions" },
          el("button", {
            type: "button",
            class: "chrx-ahub-btn chrx-ahub-btn--primary",
            onclick: () => {
              if (global.MultiDocTabs && typeof global.MultiDocTabs.openCurrent === "function") {
                const name = (school?.schoolName || "Timetable") + " (" + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + ")";
                if (!global.MultiDocTabs.openCurrent(name)) return; // it says why
                (global._chrxNotify || console.log)("Saved current timetable to Admin Hub.");
                open();
              }
            }
          }, "Pin to Hub"),
          el("button", {
            type: "button",
            class: "chrx-ahub-btn",
            onclick: () => { close(); fire("app:save-as", { snapshotOnly: true }); }
          }, "Save Snapshot"),
          el("button", {
            type: "button",
            class: "chrx-ahub-btn",
            onclick: () => { close(); fire("app:open-version-history"); }
          }, "Version History"),
          el("button", {
            type: "button",
            class: "chrx-ahub-btn",
            onclick: () => { close(); fire("app:compare-last"); }
          }, "Compare Last"),
          el("button", {
            type: "button",
            class: "chrx-ahub-btn",
            onclick: () => { close(); fire("app:print-preview"); }
          }, "Print Preview")
        )
      )
    );
    activeSec.appendChild(activeCard);
    body.appendChild(activeSec);

    // 2. Saved Timetables (Multi-Doc Tabs) Gallery
    const tabs = loadSavedTabs();
    const tabsSec = el("section", null,
      el("div", { class: "chrx-ahub-sec-title" },
        el("span", null, `Saved Timetables (${tabs.length})`)
      )
    );
    if (!tabs.length) {
      tabsSec.appendChild(el("div", { class: "chrx-ahub-empty" },
        "No pinned timetables yet. Click “Pin to Hub” above to park a visual copy here and switch between versions instantly."));
    } else {
      const grid = el("div", { class: "chrx-ahub-grid" });
      for (const tab of tabs) {
        const st = schoolStats(tab.school);
        grid.appendChild(el("div", { class: "chrx-ahub-card" },
          el("div", { html: renderMiniTimetableSvg(tab.school, 220, 76) }),
          el("div", { class: "chrx-ahub-card-head" },
            el("span", { class: "chrx-ahub-card-name", title: tab.name }, tab.name),
            el("span", { class: "chrx-ahub-card-meta" }, fmtTime(tab.updatedAt))
          ),
          el("div", { class: "chrx-ahub-card-meta" }, `${st.classes} classes · ${st.placed}/${st.total} placed`),
          el("div", { class: "chrx-ahub-actions" },
            el("button", {
              type: "button",
              class: "chrx-ahub-btn chrx-ahub-btn--primary",
              onclick: async () => {
                if (global.MultiDocTabs && typeof global.MultiDocTabs.switchTo === "function") {
                  const current = global.APP && global.APP.school;
                  if (current && !global.MultiDocTabs.isCurrentSaved()) {
                    const ok = await askYesNo({
                      title: "Open another timetable",
                      text: `Open "${tab.name}"? "${current.schoolName || "The open timetable"}" is not pinned, so changes you have not saved may be lost.`,
                      yes: "Open timetable",
                      no: "Keep current",
                      danger: true,
                    });
                    if (!ok) return;
                  }
                  if (global.MultiDocTabs.switchTo(tab.id)) close();
                }
              }
            }, "Open"),
            el("button", {
              type: "button",
              class: "chrx-ahub-btn chrx-ahub-btn--danger",
              onclick: async () => {
                if (global.MultiDocTabs && typeof global.MultiDocTabs.close === "function") {
                  const ok = await askYesNo({
                    title: "Remove saved copy",
                    text: `Delete the saved copy "${tab.name}"? This cannot be undone.`,
                    yes: "Delete copy",
                    no: "Keep copy",
                    danger: true,
                  });
                  if (!ok) return;
                  global.MultiDocTabs.close(tab.id, { keepSchool: true });
                  open();
                }
              }
            }, "Remove")
          )
        ));
      }
      tabsSec.appendChild(grid);
    }
    body.appendChild(tabsSec);

    // 3. Recent Version History Strip
    const histSec = el("section", null,
      el("div", { class: "chrx-ahub-sec-title" },
        el("span", null, "Recent Version History"),
        el("button", {
          type: "button",
          class: "chrx-ahub-btn",
          onclick: () => { close(); fire("app:open-version-history"); }
        }, "Open Full History…")
      )
    );
    const vlist = el("div", { class: "chrx-ahub-vlist" },
      el("div", { class: "chrx-ahub-empty" }, "Loading recent backups…")
    );
    histSec.appendChild(vlist);
    body.appendChild(histSec);

    dlg.appendChild(body);
    scrim.appendChild(dlg);
    document.body.appendChild(scrim);
    activeOverlay = scrim;
    document.addEventListener("keydown", onKey, true);
    dlg.focus();

    // Populate version history asynchronously
    loadBackupMeta().then((rows) => {
      if (!vlist.isConnected) return;
      vlist.innerHTML = "";
      const localSnaps = loadLocalSnapshots();
      const combined = [
        ...rows.map(r => ({ label: r.label || r.reason || "Auto-backup", ts: r.ts || r.savedAt || 0, source: "Auto" })),
        ...localSnaps.map(s => ({ label: s.name || s.label || "Snapshot", ts: s.ts || s.savedAt || 0, source: "Snapshot" })),
      ].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 6);

      if (!combined.length) {
        vlist.appendChild(el("div", { class: "chrx-ahub-empty" },
          "Automatic backups appear here as you edit or save snapshots."));
        return;
      }
      for (const item of combined) {
        vlist.appendChild(el("div", { class: "chrx-ahub-vrow" },
          el("span", { class: "chrx-ahub-vlabel" }, `${item.source}: ${item.label}`),
          el("span", { class: "chrx-ahub-vtime" }, fmtTime(item.ts))
        ));
      }
    });

    return scrim;
  }

  global.addEventListener("app:open-admin-hub", () => open());
  global.addEventListener("app:close", () => close());
  global.AdminHub = { open, close, renderMiniTimetableSvg, schoolStats };
})(window);

export const AdminHub = window.AdminHub;
