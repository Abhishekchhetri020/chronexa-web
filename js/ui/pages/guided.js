/* What an empty page shows: one sentence, the first thing to do, and one other way. */
import { btn, esc, plural } from "./parts.js";

export const guided = (line, main, second = "") =>
  `<div class="pg-guided"><p>${esc(line)}</p><div class="pg-row">${main}${second}</div></div>`;
export const addFirst = (label, kind) => btn(label, "act", { act: "new", kind }, "is-main");
export const pasteFrom = kind => btn("Paste from Excel", "paste", { kind });
export const goTo = (label, id) => btn(label, "tab", { id }, "is-main");
export const openFile = () => `<button type="button" class="pg-btn" data-guided="file">Open a file</button>`;

const noTeacher = S => (S.lessons || []).filter(l => !(l.teacherIds || []).length).map(l => l.id);
/** Lessons left without anyone, for example after a teacher was deleted. */
export function orphanLine(S) {
  const n = noTeacher(S).length;
  return n ? `<div class="pg-orphans" role="status"><p>${plural(n, "lesson has", "lessons have")} no teacher.</p><button type="button" class="pg-btn" data-guided="orphans">Choose a teacher</button></div>` : "";
}

document.addEventListener("click", e => {
  const what = e.target.closest?.("[data-guided]")?.dataset.guided;
  if (what === "file") document.getElementById("xml-file")?.click();
  if (what === "orphans") window.EntityDialog.act(window.EntityLessons.open, "change", noTeacher(window.APP.school));
});
