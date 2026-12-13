// Zero-based day -> named bell id. A profile restricts the existing grid,
// never renumbers slots or reopens a class break. Unknown ids inherit.
export function weekdayBell(school, day) {
  const id = school?.weekdayBellIds?.[day];
  if (!id) return null;
  return school.bells?.find(b => b.id === id && Array.isArray(b.periods)) || null;
}

export function weekdayClosed(school, day, period) {
  const bell = weekdayBell(school, day);
  return !!bell && !bell.periods.some(p => +p.index === +period && p.isTeaching !== false);
}

export function weekdayTime(school, day, period) {
  const row = weekdayBell(school, day)?.periods.find(p => +p.index === +period);
  if (!row || row.isTeaching === false) return "";
  const base = school.bell?.periods?.find(p => +p.index === +period);
  function clock(value, minutes) {
    if (value) return value;
    if (!Number.isFinite(minutes)) return "";
    return [Math.floor(minutes / 60), minutes % 60].map(v => String(v).padStart(2, "0")).join(":");
  }
  return [clock(row.starttime, row.startMin ?? base?.startMin),
          clock(row.endtime, row.endMin ?? base?.endMin)].filter(Boolean).join("–");
}
