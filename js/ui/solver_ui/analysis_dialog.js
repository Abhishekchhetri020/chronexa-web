import { EntityDialog } from "../entities/dialog_shell.js";

const { el, closeSheet, openSheet } = EntityDialog;

function action(label, run) {
  return el("button", { class: "chrx-btn", type: "button", onclick: () => {
    closeSheet();
    run();
  } }, label);
}

function relationLine(school, index) {
  const row = window.EntityRelations.summaryRow(school.relations[index], index);
  return el("li", null, [row.label, row.subjects, row.classes, row.parameters, row.note].filter(Boolean).join(" · "),
    " ", action("Open relation", () => window.EntityRelations.open({ focusRelationId: row.id })));
}

function generationReport(root, school, data) {
  const names = items => new Map(items.map(item => [item.id, item.name || item.short || item.id]));
  const teachers = names(school.teachers), classes = names(school.classes), subjects = names(school.subjects);
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  root.append(el("p", null, data.complete ? "Found a complete timetable." : "No complete timetable found in these runs."));
  if (!data.lessons.length) return;
  root.append(el("p", null, "Counts show runs with at least one unplaced card. A possible blocker is a relation whose removal let the lesson fit on a repeat run."),
    el("h4", null, "Lessons"));
  const list = el("ol");
  for (const { id, hits, blockers } of data.lessons) {
    const l = lessons.get(id);
    const label = [subjects.get(l.subjectId), ...(l.classIds || []).map(c => classes.get(c)),
      ...(l.teacherIds || []).map(t => teachers.get(t))].filter(Boolean).join(" · ");
    const item = el("li", null, el("strong", null, label || String(id)), ` — ${hits}/${data.runs} `,
      action("Show card", () => window.EntityLessons.open({ focusLessonId: id })));
    if (blockers.length) item.append(el("div", null, "Possible blockers"),
      el("ul", null, ...blockers.map(i => relationLine(school, i))));
    list.append(item);
  }
  root.append(list);
  for (const [label, entries, lookup] of [["Teachers", data.teachers, teachers], ["Classes", data.classes, classes]]) {
    root.append(el("h4", null, label), el("ol", null, ...entries.map(([id, hits]) =>
      el("li", null, `${lookup.get(id) || id} — ${hits}/${data.runs}`))));
  }
}

function extendedReport(root, school, data, timedOut) {
  if (data.complete) return root.append("Found a complete timetable with all active relations.");
  if (data.baselineFailed || data.best?.length === 0) {
    return root.append("With relations off, the search found no complete solution within its two-second budget. This does not prove a conflict or invalidate an existing timetable. Review availability, workloads and locks, or try a longer run.");
  }
  if (!data.best || (timedOut && data.checked < 2)) return root.append("Too few tests finished to isolate a conflict.");
  root.append(el("p", null, timedOut
    ? "Smallest failing group found so far. Smaller groups may still fail."
    : "Smallest group that prevented completion in these tests. The timetable fit with all relations off."),
    el("ul", null, ...data.best.map(i => relationLine(school, i))),
    el("p", null, "Each group had up to two seconds. A failed search suggests a conflict but does not prove one."));
}

export function openAnalysis(extended) {
  const school = window.APP.school;
  if (!school) return;
  const title = extended ? "Extended tests" : "Analyze by generation";
  const seconds = extended ? 60 : 30;
  const status = el("p", { role: "status" }, "Starting…");
  const progress = el("progress", { max: seconds, value: 0, "aria-label": title, style: "width:100%" });
  const results = el("div", { class: "chrx-relation-test__results" });
  const close = el("button", { class: "chrx-btn", onclick: closeSheet }, "Cancel");
  const content = el("div", { class: "chrx-relation-test" },
    el("p", null, extended ? "Testing the full timetable with groups of relations switched off. Your file stays unchanged."
      : "Trying different starting points and checking possible blockers. Your cards stay unchanged."),
    progress, status, results, el("div", { class: "chrx-ent-form__foot" }, close));
  let worker, timer, last;
  const start = performance.now();
  function stop() {
    clearInterval(timer);
    worker?.terminate();
    worker = null;
  }
  openSheet(content, { title, onClose: stop });
  close.focus();

  function finish(message, result, timedOut = false) {
    stop();
    progress.hidden = true;
    close.textContent = "Done";
    status.textContent = message;
    if (result && extended) extendedReport(results, school, result, timedOut);
    if (result && !extended) generationReport(results, school, result);
  }
  function summary() {
    return extended ? `${last?.checked || 0} groups tested`
      : `${last?.runs || 0} runs · ${last?.probes || 0} of ${(school.relations || []).filter(r => !r.disabled).length} relations checked`;
  }
  if (!school.lessons?.length) return finish("Add lessons before running this analysis.");
  try {
    worker = new Worker(new URL("../../solver/timetable_analysis_worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (!worker) return;
      if (data.progress) last = data.progress;
      else finish(summary(), data.result);
    };
    worker.onerror = () => finish("Analysis failed. Check the school data and try again.");
    timer = setInterval(() => {
      const elapsed = Math.floor((performance.now() - start) / 1000);
      progress.value = elapsed;
      status.textContent = `${elapsed} / ${seconds} s · ${summary()}`;
      if (elapsed >= seconds) finish("Time limit reached · " + summary(), last, true);
    }, 250);
    worker.postMessage({ school, extended });
  } catch {
    finish("Could not start analysis. Reload the file and try again.");
  }
}
