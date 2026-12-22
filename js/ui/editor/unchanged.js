/**
 * Remembers a result about a timetable for as long as nothing in it changes.
 *
 * Edits come from many places (drag, undo, import, solver, dialogs), so this
 * never relies on being told. It compares the whole timetable with the one the
 * result was made from, which takes about 2 ms where rechecking takes 500.
 */
const text = school => {
  // The index is built from the rest. A rebuilt one still counts as a change,
  // because a result made from an outdated index may be wrong.
  try { return JSON.stringify({ ...school, _idx: undefined }); } catch { return null; }
};

export function whileUnchanged() {
  let school = null, index = null, lessonIndex = null, was = null, value;
  return {
    /** The remembered result, or make() again when anything changed. */
    get(S, make) {
      const now = text(S);
      if (now === null) return make();
      if (S !== school || S._idx !== index || S._idx?.lessonById !== lessonIndex || now !== was) {
        value = make();
        school = S; index = S._idx; lessonIndex = S._idx?.lessonById; was = now;
      }
      return value;
    },
    forget() { school = was = null; },
  };
}
