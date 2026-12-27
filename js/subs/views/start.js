/* Substitution start screen: bring a timetable, review what was found,
 * open a school used before, or try the sample. Zero old CSS, flat tokens. */
import { esc, plural, icon, DAYS } from "../core/kit.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function relativeDay(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) {
    const mins = Math.max(0, Math.floor((Date.now() - ms) / 60000));
    if (mins < 2) return "just now";
    if (mins < 60) return `${mins} min ago`;
    return `today, ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  }
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (sameDay(d, yest)) return "yesterday";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function statsOf(school) {
  const cards = (school.cards || []).filter(c => c.day != null && c.period);
  const daySet = new Set(cards.map(c => Number(c.day)));
  const sortedDays = [...daySet].filter(d => d >= 0 && d < DAYS.length).sort((a, b) => a - b);
  const maxCardPeriod = cards.reduce((m, c) => Math.max(m, Number(c.period) || 0), 0);
  const bellPeriods = school.bell?.periods?.length || Number(school.periodsPerDay) || 0;
  return {
    teachers: (school.teachers || []).length,
    classes: (school.classes || []).length,
    lessons: (school.lessons || []).length,
    days: sortedDays.length || Number(school.daysPerWeek) || 0,
    dayRange: sortedDays.length > 1 ? `${DAYS[sortedDays[0]]} to ${DAYS[sortedDays.at(-1)]}` : sortedDays.length === 1 ? DAYS[sortedDays[0]] : "",
    periods: Math.max(bellPeriods, maxCardPeriod),
    placed: cards.length,
  };
}

function defaultSchoolName(school, fileName) {
  const fromSchool = String(school.schoolName || "").trim();
  if (fromSchool && !/^(classic timetable|asc timetables|chronexa|untitled)$/i.test(fromSchool)) return fromSchool;
  const fromFile = String(fileName || "").replace(/\.(xml|chronexa|json)$/i, "").replace(/[_-]+/g, " ").trim();
  return fromFile ? fromFile[0].toUpperCase() + fromFile.slice(1) : "My school";
}

function plainError(err, fallback) {
  const msg = String(err?.message || "").trim();
  if (!msg) return fallback;
  return msg.replace(/[—–]/g, ", ");
}

function isFileDrag(e) {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return typeof types.includes === "function" ? types.includes("Files") : Array.prototype.includes.call(types, "Files");
}

const state = {
  root: null,
  ctx: null,
  schools: null,
  loadingSchools: false,
  pending: null,      // { school, fileName, stats, draftName }
  error: "",
  busy: "",
  confirmDeleteId: null,
  dragDepth: 0,
  renderedKey: "",
};

function hasRestore(ctx) {
  return typeof ctx?.store?.restoreBackup === "function";
}

function renderPickHtml(ctx) {
  const canRestore = hasRestore(ctx);
  const schools = state.schools || [];
  const schoolsHtml = state.loadingSchools && state.schools === null
    ? '<p class="sb-mute sb-st-empty">Checking this browser for saved schools.</p>'
    : schools.length
      ? `<ul class="sb-st-list">${schools.map(ws => {
          const latest = ws.timetables?.[ws.timetables.length - 1]?.school || {};
          const tc = (latest.teachers || []).length;
          const cc = (latest.classes || []).length;
          const confirming = state.confirmDeleteId === ws.id;
          if (confirming) {
            return `<li class="sb-st-row is-confirm">
              <p class="sb-st-confirm-text">Delete <strong>${esc(ws.name)}</strong> and all its substitution records from this browser?</p>
              <div class="sb-st-confirm-actions">
                <button type="button" class="sb-btn is-bad" data-act="delete-confirm" data-id="${esc(ws.id)}">Delete ${esc(ws.name)}</button>
                <button type="button" class="sb-btn" data-act="delete-cancel">Cancel</button>
              </div>
            </li>`;
          }
          return `<li class="sb-st-row">
            <button type="button" class="sb-st-open" data-act="open-ws" data-id="${esc(ws.id)}">
              <span class="sb-st-name">${esc(ws.name)}${ws.demo ? ' <span class="sb-st-tag">Sample</span>' : ""}</span>
              <span class="sb-mute sb-st-meta">${plural(tc, "teacher")}, ${plural(cc, "class", "classes")}${ws.updatedAt ? `, ${esc(relativeDay(ws.updatedAt))}` : ""}</span>
            </button>
            <button type="button" class="sb-st-del" data-act="delete-ask" data-id="${esc(ws.id)}" aria-label="Delete ${esc(ws.name)}">${icon("close", 18)}</button>
          </li>`;
        }).join("")}</ul>`
      : '<p class="sb-mute sb-st-empty">No schools saved in this browser yet. Once you open one, it stays here for tomorrow morning.</p>';

  return `<div class="sb-st-head">
      <h1 tabindex="-1">Start Substitution</h1>
      <p class="sb-mute sb-st-lead">Upload your timetable once. Cover absent teachers every morning, privately in this browser.</p>
    </div>
    <div class="sb-st-layout">
      <section class="sb-st-primary" aria-label="Upload a timetable">
        <div class="sb-st-drop" data-drop>
          <input type="file" id="sb-start-file" class="sb-st-file" accept=".xml,.chronexa,.json" aria-label="Choose a timetable file">
          ${canRestore ? '<input type="file" id="sb-restore-file" class="sb-st-file" accept=".json" aria-label="Choose a backup file">' : ""}
          <div class="sb-st-drop-ic" aria-hidden="true">${icon("upload", 28)}</div>
          <h2 class="sb-st-drop-title">${state.busy === "read" ? "Reading your timetable." : "Drop your timetable file here"}</h2>
          <p class="sb-st-drop-sub">Works with aSc Timetables, Untis XML, or a file saved from Chronexa. Nothing leaves your browser.</p>
          <div class="sb-st-drop-actions">
            <button type="button" class="sb-btn is-main" data-act="pick-file" ${state.busy ? "disabled" : ""}>${state.busy === "read" ? "Reading file" : "Choose a timetable file"}</button>
            <button type="button" class="sb-btn" data-act="demo" ${state.busy ? "disabled" : ""}>${state.busy === "demo" ? "Opening sample" : "Try the sample"}</button>
            ${canRestore ? `<button type="button" class="sb-btn" data-act="restore" ${state.busy ? "disabled" : ""}>${state.busy === "restore" ? "Restoring backup" : "Restore a saved copy"}</button>` : ""}
          </div>
          ${state.error ? `<p class="sb-st-error" role="alert">${esc(state.error)}</p>` : ""}
        </div>

        <div class="sb-st-guide">
          <h2>Where to get the file</h2>
          <dl class="sb-st-sources">
            <div><dt>aSc Timetables</dt><dd>File, Export, aSc Timetables XML</dd></div>
            <div><dt>Untis</dt><dd>Export your timetable as Untis XML</dd></div>
            <div><dt>Chronexa</dt><dd>A timetable file saved from Chronexa (.chronexa or .json)</dd></div>
          </dl>
        </div>
      </section>

      <aside class="sb-st-saved" aria-label="Schools used before">
        <h2>Schools used before</h2>
        ${schoolsHtml}
      </aside>
    </div>`;
}

function renderReviewHtml() {
  const { fileName, stats, draftName } = state.pending;
  const cells = [
    ["Teachers", stats.teachers],
    ["Classes", stats.classes],
    ["Lessons", stats.lessons],
    ["Days", stats.days],
    ["Periods", stats.periods],
  ];
  return `<div class="sb-st-review">
      <div class="sb-st-head">
        <h1 tabindex="-1">Check what was found</h1>
        <p class="sb-mute sb-st-lead">${esc(fileName || "Uploaded timetable")}${stats.placed ? `. ${plural(stats.placed, "placed period")}${stats.dayRange ? `, ${esc(stats.dayRange)}` : ""}.` : ""}</p>
      </div>

      <dl class="sb-st-stats">${cells.map(([label, n]) => `<div><dt>${label}</dt><dd>${n}</dd></div>`).join("")}</dl>

      <form class="sb-st-form" data-form="confirm" novalidate>
        <label class="sb-st-label" for="sb-start-name">School name</label>
        <input id="sb-start-name" class="sb-input sb-st-name-input" type="text" maxlength="120" value="${esc(draftName)}" placeholder="Enter school name" autocomplete="off">
        <p class="sb-mute sb-st-hint">This name appears on the morning notice and the monthly register. You can change it later.</p>
        ${state.error ? `<p class="sb-st-error" role="alert">${esc(state.error)}</p>` : ""}
        <div class="sb-st-review-actions">
          <button type="submit" class="sb-btn is-main" ${state.busy ? "disabled" : ""}>${state.busy === "save" ? "Opening today" : "Start with today"}</button>
          <button type="button" class="sb-btn" data-act="back-pick" ${state.busy ? "disabled" : ""}>Choose a different file</button>
        </div>
      </form>
    </div>`;
}

function paintView(focusTarget) {
  if (!state.root || !state.ctx) return;
  const key = state.pending ? `review:${state.pending.fileName}` : "pick";
  const nameInput = state.root.querySelector("#sb-start-name");
  const hadFocusOnName = nameInput && document.activeElement === nameInput;
  const selStart = hadFocusOnName ? nameInput.selectionStart : null;
  const selEnd = hadFocusOnName ? nameInput.selectionEnd : null;
  if (state.pending && nameInput) state.pending.draftName = nameInput.value;

  state.root.innerHTML = state.pending ? renderReviewHtml() : renderPickHtml(state.ctx);
  state.renderedKey = key;

  if (focusTarget === "name") {
    const inp = state.root.querySelector("#sb-start-name");
    if (inp) { inp.focus(); inp.select(); }
  } else if (focusTarget === "h1") {
    state.root.querySelector("h1")?.focus?.({ preventScroll: true });
  } else if (hadFocusOnName) {
    const inp = state.root.querySelector("#sb-start-name");
    if (inp) {
      inp.focus();
      if (selStart != null && selEnd != null) inp.setSelectionRange(selStart, selEnd);
    }
  }
}

async function refreshSchools() {
  if (!state.ctx?.store?.listWorkspaces) return;
  state.loadingSchools = true;
  try {
    state.schools = await state.ctx.store.listWorkspaces();
  } catch {
    state.schools = [];
  } finally {
    state.loadingSchools = false;
    if (state.root && !state.pending) paintView();
  }
}

async function handleFile(file) {
  if (!file) return;
  state.error = "";
  if (file.size === 0) {
    state.error = "That file is empty. Export your timetable again as aSc XML, Untis XML, or a Chronexa file.";
    paintView();
    return;
  }
  state.busy = "read";
  paintView();
  try {
    const school = await state.ctx.store.readTimetable(file);
    const stats = statsOf(school);
    if (!stats.teachers || !stats.classes || !stats.lessons) {
      throw new Error("That file is missing teachers, classes, or lessons. Export the full timetable and try again.");
    }
    state.pending = {
      school,
      fileName: file.name || "timetable.xml",
      stats,
      draftName: defaultSchoolName(school, file.name),
    };
    state.busy = "";
    state.error = "";
    paintView("name");
  } catch (err) {
    state.busy = "";
    state.error = plainError(err, "That file could not be read. Choose an aSc or Untis XML file, or a file saved from Chronexa.");
    paintView();
  }
}

async function handleRestore(file) {
  if (!file || !hasRestore(state.ctx)) return;
  state.error = "";
  if (file.size === 0) {
    state.error = "That backup file is empty.";
    paintView();
    return;
  }
  state.busy = "restore";
  paintView();
  try {
    const result = await state.ctx.store.restoreBackup(file);
    const ws = result?.timetables ? result : result?.workspace;
    state.busy = "";
    if (ws && ws.id) {
      await state.ctx.open(ws);
      return;
    }
    await refreshSchools();
    state.ctx.toast("Saved copy restored.");
    paintView();
  } catch (err) {
    state.busy = "";
    state.error = plainError(err, "That backup file could not be restored.");
    paintView();
  }
}

async function confirmCreate() {
  if (!state.pending || state.busy) return;
  const input = state.root?.querySelector("#sb-start-name");
  const name = (input ? input.value : state.pending.draftName).trim() || defaultSchoolName(state.pending.school, state.pending.fileName);
  state.pending.draftName = name;
  state.busy = "save";
  state.error = "";
  paintView();
  try {
    const ws = state.ctx.store.makeWorkspace(state.pending.school, {
      name,
      fileName: state.pending.fileName,
    });
    await state.ctx.store.saveWorkspace(ws);
    state.pending = null;
    state.busy = "";
    await state.ctx.open(ws);
  } catch (err) {
    state.busy = "";
    state.error = plainError(err, "This browser could not save your timetable. Check that storage is available and try again.");
    paintView();
  }
}

function wire(root) {
  root.addEventListener("click", async e => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === "pick-file") {
      root.querySelector("#sb-start-file")?.click();
    } else if (act === "restore") {
      root.querySelector("#sb-restore-file")?.click();
    } else if (act === "demo") {
      if (state.busy) return;
      state.busy = "demo";
      state.error = "";
      paintView();
      try {
        const ws = await state.ctx.store.demoWorkspace();
        state.busy = "";
        await state.ctx.open(ws);
      } catch (err) {
        state.busy = "";
        state.error = plainError(err, "The sample school did not load. Check your connection and try again.");
        paintView();
      }
    } else if (act === "open-ws") {
      const ws = (state.schools || []).find(w => w.id === btn.dataset.id);
      if (ws) await state.ctx.open(ws);
    } else if (act === "delete-ask") {
      state.confirmDeleteId = btn.dataset.id;
      paintView();
    } else if (act === "delete-cancel") {
      state.confirmDeleteId = null;
      paintView();
    } else if (act === "delete-confirm") {
      const id = btn.dataset.id;
      const ws = (state.schools || []).find(w => w.id === id);
      try {
        await state.ctx.store.deleteWorkspace(id);
        state.confirmDeleteId = null;
        if (state.ctx.ws?.id === id) state.ctx.close();
        await refreshSchools();
        if (ws) state.ctx.toast(`Deleted ${ws.name}.`);
      } catch (err) {
        state.error = plainError(err, "Could not delete that school from this browser.");
        paintView();
      }
    } else if (act === "back-pick") {
      state.pending = null;
      state.error = "";
      state.busy = "";
      paintView("h1");
      refreshSchools();
    }
  });

  root.addEventListener("change", e => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (e.target.id === "sb-start-file") handleFile(file);
    else if (e.target.id === "sb-restore-file") handleRestore(file);
    e.target.value = "";
  });

  root.addEventListener("input", e => {
    if (e.target.id === "sb-start-name" && state.pending) {
      state.pending.draftName = e.target.value;
    }
  });

  root.addEventListener("submit", e => {
    if (e.target.dataset.form === "confirm") {
      e.preventDefault();
      confirmCreate();
    }
  });

  root.addEventListener("dragenter", e => {
    if (state.pending || !isFileDrag(e)) return;
    state.dragDepth += 1;
    root.querySelector("[data-drop]")?.classList.add("is-over");
  });
  root.addEventListener("dragover", e => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    if (!state.pending) {
      e.dataTransfer.dropEffect = "copy";
      root.querySelector("[data-drop]")?.classList.add("is-over");
    }
  });
  root.addEventListener("dragleave", e => {
    if (!isFileDrag(e)) return;
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (state.dragDepth === 0 || e.relatedTarget === null) {
      root.querySelector("[data-drop]")?.classList.remove("is-over");
    }
  });
  root.addEventListener("drop", e => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    state.dragDepth = 0;
    root.querySelector("[data-drop]")?.classList.remove("is-over");
    if (state.pending) return;
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  });
}

export const startView = {
  render(host, ctx) {
    state.ctx = ctx;
    let root = host.querySelector(".sb-start");
    if (!root) {
      host.innerHTML = '<div class="sb-page sb-start"></div>';
      root = host.querySelector(".sb-start");
      state.root = root;
      wire(root);
      paintView();
      refreshSchools();
      return;
    }
    state.root = root;
    paintView();
  },
  leave() {
    state.pending = null;
    state.error = "";
    state.busy = "";
    state.confirmDeleteId = null;
    state.dragDepth = 0;
    state.root = null;
    state.renderedKey = "";
  },
};
