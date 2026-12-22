// The data side of the one bell editor (pages/bells_page.js): turn the school into
// drafts the editor can change freely, and write them back in one step.
import { saveDefaultPeriods } from "./school_grid.js";

export const toMin = t => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t == null ? "" : String(t));
  return m ? +m[1] * 60 + +m[2] : null;
};
export const toClock = m => {
  if (m == null || !Number.isFinite(m)) return "";
  const v = ((Math.round(m) % 1440) + 1440) % 1440;
  return String(Math.floor(v / 60)).padStart(2, "0") + ":" + String(v % 60).padStart(2, "0");
};

const startOf = p => toMin(p.starttime) ?? p.startMin ?? null;
const endOf = p => toMin(p.endtime) ?? p.endMin ?? null;

function draftPeriods(periods, isDefault) {
  return (periods || []).map((p, i) => ({
    kind: "p", src: p, index: Number(p.index ?? i + 1),
    label: String(p.label ?? p.index ?? i + 1),
    // school.bell keeps minutes; named schedules keep clock text.
    start: isDefault ? p.startMin ?? startOf(p) : startOf(p),
    end: isDefault ? p.endMin ?? endOf(p) : endOf(p),
    teaching: p.isTeaching !== false,
    transfer: p.isTeaching === false && !!p.sufficientForBuildingTransfer,
  })).sort((a, b) => a.index - b.index);
}

const sameTimes = (a, b) => a.length === b.length && a.every((p, i) =>
  p.index === b[i].index && p.start === b[i].start && p.end === b[i].end && p.teaching === b[i].teaching);

/** Which named schedule IS the school's usual day. Files without a link: the one
 * with the usual times, else the first, unless that is a short-day profile. */
export function defaultSchedule(school) {
  const bells = school.bells || [];
  const id = typeof school.bell === "string" ? school.bell : school.bell?.id;
  const linked = id && bells.find(b => b.id === id);
  if (linked) return linked;
  const first = bells[0];
  if (!first || !school.bell?.periods) return first || null;
  const usual = draftPeriods(school.bell.periods, true);
  return bells.find(b => sameTimes(draftPeriods(b.periods), usual))
    || (Object.values(school.weekdayBellIds || {}).includes(first.id) ? null : first);
}

export function readSchedules(school, uid) {
  const base = defaultSchedule(school);
  const taken = (school.bells || []).some(b => b.name === "Default");
  const usual = Array.isArray(school.bell?.periods) ? school.bell.periods : base?.periods;
  const schedules = [{ src: base, id: base?.id || uid("bell"), isDefault: true,
    name: base?.name || (taken ? "School default" : "Default"), short: base?.short || "",
    periods: draftPeriods(usual, Array.isArray(school.bell?.periods)) }];
  for (const b of school.bells || []) if (b !== base)
    schedules.push({ src: b, id: b.id, isDefault: false, name: b.name || "Unnamed", short: b.short || "", periods: draftPeriods(b.periods) });
  const breaks = (school.breaks || []).map(b => ({ kind: "b", src: b, name: b.name || "Break",
    start: toMin(b.starttime), end: toMin(b.endtime),
    printtext: b.printtext || "", transfer: !!b.sufficientForBuildingTransfer }));
  return { schedules, breaks, weekdays: { ...school.weekdayBellIds } };
}

export function newBreak(start, end) {
  return { kind: "b", src: null, name: "Break", start, end, printtext: "", transfer: false };
}

/** How many periods come before this break. Five minutes' overlap is allowed,
 * as on the printed timetable. */
export const periodsBefore = (periods, start) => start == null ? periods.length
  : periods.reduce((n, p, i) => p.end != null && p.end <= start + 5 ? i + 1 : n, 0);

/** Who follows this schedule, in words. */
export function usedBy(school, schedule, weekdays) {
  const classes = (school.classes || []).filter(c => c.bellId ? c.bellId === schedule.id : schedule.isDefault);
  const days = Object.keys(weekdays).filter(d => weekdays[d] === schedule.id).map(Number);
  // Teachers and rooms may name a schedule too; deleting it would strand them.
  const others = [...school.teachers || [], ...school.classrooms || []]
    .filter(e => (e.bellId || e.bell) === schedule.id).length;
  return { classes, days, others };
}

/** The first thing wrong with the drafts, or "". */
export function problemIn({ schedules, breaks }) {
  const names = new Set();
  for (const s of schedules) {
    const name = s.name.trim();
    if (!name) return { schedule: s, text: "Give this schedule a name." };
    if (names.has(name.toLowerCase())) return { schedule: s, text: `Two schedules are called “${name}”.` };
    names.add(name.toLowerCase());
    if (!s.periods.length) return { schedule: s, text: `“${name}” needs at least one period.` };
    for (const p of s.periods) {
      if (p.start == null && p.end == null) continue;
      if (p.start == null || p.end == null || p.end <= p.start)
        return { schedule: s, text: `Period ${p.label || p.index} in “${name}” needs a start time and a later end time.` };
    }
  }
  for (const b of breaks) if (b.start == null || b.end == null || b.end <= b.start)
    return { schedule: schedules.find(s => s.isDefault), text: `“${b.name || "Break"}” needs a start time and a later end time.` };
  return null;
}

function writtenPeriod(p, withMinutes) {
  const out = { ...p.src, index: p.index, label: p.label.trim() || String(p.index), isTeaching: p.teaching };
  delete out.starttime; delete out.endtime;
  if (!p.teaching && p.transfer) out.sufficientForBuildingTransfer = true; else delete out.sufficientForBuildingTransfer;
  if (withMinutes) return { ...out, startMin: p.start, endMin: p.end };
  delete out.startMin; delete out.endMin;
  return { ...out, starttime: toClock(p.start), endtime: toClock(p.end) };
}

/** Write every draft into the school. Runs inside APP.mutate. */
export function writeSchedules(school, { schedules, breaks, weekdays }, uid) {
  const base = schedules.find(s => s.isDefault);
  const oldPeriods = draftPeriods(school.bell?.periods, true);
  const old = new Map((school.bells || []).map(b => [b.id, b]));
  const keep = new Set(schedules.map(s => s.id));
  const written = s => ({ ...old.get(s.id), id: s.id, name: s.name.trim(), short: s.short.trim() || undefined,
    periods: s.periods.map(p => writtenPeriod(p, false)) });
  const order = [...old.keys()].filter(id => keep.has(id));
  school.bells = [...order.map(id => schedules.find(s => s.id === id)), ...schedules.filter(s => !old.has(s.id))].map(written);
  school.weekdayBellIds = Object.fromEntries(Object.entries(weekdays).filter(([, id]) => keep.has(id)));
  if (typeof school.bell === "string" || !school.bell) school.bell = { periods: [] };
  // From here on the usual day is linked by id, so nothing has to guess it.
  school.bell = { ...school.bell, id: base.id };
  saveDefaultPeriods(school, base.periods.map(p => writtenPeriod(p, true)));
  school.breaks = breaks.slice().sort((a, b) => a.start - b.start).map(b => {
    // The solver and the exported file trust a break's "3/4" (between periods 3
    // and 4) before its times, so a new or moved break needs a fresh one.
    const now = periodsBefore(base.periods, b.start);
    const stays = b.src && now === periodsBefore(oldPeriods, toMin(b.src.starttime));
    const between = base.periods[now - 1] && base.periods[now] && base.periods[now - 1].index + "/" + base.periods[now].index;
    return { ...b.src, name: b.name.trim() || "Break", printtext: b.printtext.trim() || undefined,
      index: stays ? b.src.index : between || undefined,
      starttime: toClock(b.start), endtime: toClock(b.end), sufficientForBuildingTransfer: b.transfer || undefined };
  });
}
