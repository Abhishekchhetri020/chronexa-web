// Short names, as the Teachers and Subjects forms make them. Shared with the paste box.

/** First letter of the first and last name; only a last name: its first two letters. */
export function teacherAbbr(first, last) {
  const f = (first || "").trim();
  const l = (last || "").trim();
  if (!f && !l) return "";
  const initF = f ? f.charAt(0).toUpperCase() : "";
  const initL = l ? l.charAt(0).toUpperCase() : "";
  if (!initF && initL) return l.substring(0, Math.min(2, l.length)).toUpperCase();
  return initF + initL;
}

/** One word: up to 10 characters as typed. More words: their first letters. */
export function subjectAbbr(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return words[0].substring(0, 10);
  return words.map(w => w.charAt(0).toUpperCase()).join("");
}
