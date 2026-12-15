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

// Legacy files may refer to the default bell by ID, omit period indices,
// or supply only periodsPerDay. Resolve these before either solver builds
// its domains. Preserve non-contiguous indices and explicit teaching flags.
export function resolveSolverBells(school) {
  const indexed = bell => {
    if (!Array.isArray(bell?.periods) || !bell.periods.some(p => p && p.index == null)) return bell;
    return { ...bell, periods: bell.periods.map((p, i) => p && p.index == null
      ? { ...p, index: i + 1, isTeaching: p.isTeaching ?? !/^break$/i.test(p.label || "") }
      : p) };
  };
  const bells = (school.bells || []).map(indexed);
  let bell = indexed(school.bell);
  if (!Array.isArray(bell?.periods)) {
    bell = bells.find(b => b.id === school.bell) || bells[0];
    if (!bell && Number.isInteger(school.periodsPerDay) && school.periodsPerDay > 0 && school.periodsPerDay <= 32) {
      bell = { periods: Array.from({ length: school.periodsPerDay }, (_, i) => ({ index: i + 1 })) };
    }
  }
  if (bell === school.bell && bells.every((b, i) => b === school.bells[i])) return school;
  return { ...school, bell, bells };
}
