// The grid and the solvers read the actual bell. The settings fields are
// mirrors, and may still contain an older count from a previous edit.
function defaultBell(s) {
  if (Array.isArray(s.bell?.periods)) return s.bell;
  return s.bells?.find(b => b.id === s.bell) || s.bells?.[0];
}

export function periodCount(s) {
  return defaultBell(s)?.periods?.length || Number(s.periodsPerDay) || Number(s.settings?.periodsPerDay) || 8;
}

function minutes(value) {
  const m = /^(\d{1,2}):(\d{2})/.exec(value || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function clock(t) {
  if (t == null) return "";
  return [Math.floor(t / 60) % 24, t % 60].map(v => String(v).padStart(2, "0")).join(":");
}

export function saveDefaultPeriods(s, periods) {
  const bell = defaultBell(s);
  s.bell = { ...bell, periods };
  s.periodsPerDay = periods.length;
  s.settings ??= {};
  s.settings.periodsPerDay = periods.length;
  // Never edit a short-day profile through the usual day's settings.
  const named = s.bells?.find(b => b.id && b.id === bell?.id) || s.bells?.[0];
  // A schedule linked by id is the usual day itself, whichever weekdays name it.
  const linked = named?.id && named.id === bell?.id;
  if (named && (linked || !Object.values(s.weekdayBellIds || {}).includes(named.id))) {
    named.periods = periods.map(p => ({
      index: p.index, label: p.label, isTeaching: p.isTeaching !== false,
      starttime: clock(p.startMin), endtime: clock(p.endMin),
    }));
  }
}

function orderedPeriods(s) {
  return (defaultBell(s)?.periods || []).map((p, i) => ({
    ...p, index: Number(p.index ?? i + 1),
    startMin: p.startMin ?? minutes(p.starttime), endMin: p.endMin ?? minutes(p.endtime),
  })).sort((a, b) => a.index - b.index);
}

export function gridSizeError(s, days, count) {
  if (!Number.isInteger(days) || days < 1 || days > 7) return "Choose 1 to 7 days.";
  if (!Number.isInteger(count) || count < 1 || count > 20) return "Choose 1 to 20 periods.";
  const rows = orderedPeriods(s);
  const indices = rows.length ? rows.map(p => p.index) : Array.from({ length: periodCount(s) }, (_, i) => i + 1);
  const removed = indices.slice(count);
  const lessons = new Map((s.lessons || []).map(l => [l.id, l]));
  for (const c of s.cards || []) {
    if (c.day == null || c.period == null) continue;
    const span = Number(c.span || lessons.get(c.lessonId)?.periodsPerCard || 1);
    if ((days < (s.daysPerWeek || s.settings?.daysPerWeek || 6) && c.day >= days) ||
        removed.some(p => p >= c.period && p < Number(c.period) + span)) {
      return "Move or unplace the lessons in the days or periods you want to remove first.";
    }
  }
  // A lesson fixed to a day or period, or a duty standing in one, would point
  // at a slot the school day no longer has.
  const taken = new Set(removed);
  for (const l of s.lessons || []) {
    if (l.fixedDay >= days || (l.fixedPeriod != null && taken.has(Number(l.fixedPeriod)))) {
      return "Move or unpin the lessons fixed to the days or periods you want to remove first.";
    }
  }
  for (const d of [...(s.classroomsupervisions || []), ...(s.supervisions || [])]) {
    if (d.day >= days || (d.period != null && taken.has(Number(d.period)))) {
      return "Move the supervision duties in the days or periods you want to remove first.";
    }
  }
  return "";
}

export function resizePeriods(s, count) {
  const rows = orderedPeriods(s).slice(0, count);
  const last = rows.at(-1);
  const duration = rows.filter(p => p.isTeaching !== false && p.startMin != null && p.endMin > p.startMin)
    .map(p => p.endMin - p.startMin).at(-1) || Number(s.settings?.defaultLessonDuration) || 40;
  let start = last ? last.endMin : minutes(s.settings?.periodStartTime) ?? 480;
  const breaks = (s.breaks || []).map(b => [minutes(b.starttime), minutes(b.endtime)])
    .filter(([a,b]) => a != null && b > a).sort((a,b) => a[0] - b[0]);
  while (rows.length < count) {
    if (start != null) {
      for (const [a,b] of breaks) if (start < b && start + duration > a) start = b;
    }
    const index = (rows.at(-1)?.index ?? 0) + 1;
    const endMin = start == null ? null : start + duration;
    rows.push({ index, label: String(index), isTeaching: true, startMin: start, endMin });
    start = endMin;
  }
  saveDefaultPeriods(s, rows);
}
