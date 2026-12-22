// Conflicts grouped by cause, so a result reads "5 Class teacher missing:
// X A (2), VI B" instead of one bare number.
const CAUSES = [
  [/class teacher/i, "Class teacher missing"],
  [/marked unavailable|bell (has|schedule)|non-teaching|holiday|day pattern/i, "In time that is marked off"],
  [/^Class .* already has/i, "Two lessons for one class together"],
  [/^Room|"[^"]*" room/i, "Room problem"],
  [/already|busy|clash/i, "Teacher in two places"],
  [/limit|over capacity|maximum|more than/i, "Over a daily or weekly limit"],
  [/fixed to/i, "Moved away from its fixed time"],
];
const causeOf = v => (CAUSES.find(([test]) => test.test(v.message || "")) || [])[1]
  || (v.type === "relation" ? "Card relationship broken" : "Other rule broken");

function group(rows) {
  const groups = new Map();
  for (const v of rows) {
    const label = causeOf(v);
    if (!groups.has(label)) groups.set(label, { label, count: 0, places: new Map(), detail: [] });
    const g = groups.get(label);
    g.count++;
    // "Maths · IX A · Mon, period 1": the cause already says what, so say where.
    const parts = String(v.entity || "").split(" · ");
    const place = parts.length > 2 ? parts.slice(0, -1).join(" ") : parts[0];
    if (place) g.places.set(place, (g.places.get(place) || 0) + 1);
    if (g.detail.length < 40) g.detail.push([v.entity, v.message].filter(Boolean).join(": "));
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).map(({ label, count, places, detail }) => {
    const top = [...places].sort((a, b) => b[1] - a[1]);
    const where = top.slice(0, 4).map(([name, n]) => name + (n > 1 ? ` (${n})` : "")).join(", ")
      + (top.length > 4 ? ` and ${top.length - 4} more` : "");
    return { label, count, where, detail };
  });
}

/** conflicts: what a better timetable could fix. notes: what none can. */
export function conflictGroups(violations) {
  const rows = violations || [];
  return {
    conflicts: group(rows.filter(v => v.severity === "hard" && v.type !== "coverage")),
    notes: group(rows.filter(v => v.type === "class teacher" && /cannot be filled/.test(v.message || ""))),
  };
}
