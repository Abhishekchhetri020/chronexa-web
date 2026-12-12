import { popcount32 } from "./bitmask.js";

export const AVAILABLE = 0;
export const CONDITIONAL = 1;
export const UNAVAILABLE = 2;

function stateOf(value) {
  if (value === 2 || value === "2" || value === "blocked" || value === "unavailable") return UNAVAILABLE;
  if (value === 1 || value === "1" || value === "preferred" || value === "conditional") return CONDITIONAL;
  return AVAILABLE;
}

export function timeOffState(raw, day, period) {
  const value = Array.isArray(raw) ? raw[day]?.[period - 1] : raw?.[`${day}_${period}`];
  return stateOf(value);
}

export function timeOffMasks(entities, days, periods) {
  const available = new Uint32Array(entities.length * days).fill(periods >= 32 ? 0xffffffff : ((1 << periods) - 1) >>> 0);
  const conditional = new Uint32Array(entities.length * days);
  let hasUnavailable = false;
  for (const [index, entity] of entities.entries()) {
    if (!entity.timeOff) continue;
    for (let day = 0; day < days; day++) {
      const key = index * days + day;
      for (let period = 1; period <= periods; period++) {
        const state = timeOffState(entity.timeOff, day, period);
        const bit = 1 << (period - 1);
        if (state === UNAVAILABLE) {
          available[key] &= ~bit;
          hasUnavailable = true;
        } else if (state === CONDITIONAL) conditional[key] |= bit;
      }
    }
  }
  return { available, conditional, hasUnavailable };
}

function blockMask(period, span) {
  return ((1 << span) - 1) << period;
}

export function unavailableInBlock(mask, period, span) {
  return (blockMask(period, span) & ~mask) !== 0;
}

export function conditionalPeriods(mask, period, span) {
  return popcount32(mask & blockMask(period, span));
}

// ─── Holidays (school.holidays[]) ───────────────────────────────────────────
// Holiday entries block (week, term, weekday) cells. Scope resolution:
//  - weekday: entry.day (0-based), entry.days[] (0-based list), entry.dayPattern
//    (daysDef id -> pattern bits), else the weekday of entry.startDate (UTC).
//  - week: entry.week / entry.weeksDefId / entry.weekIndex (def id or index),
//    else all weeks. Term likewise (entry.term / termsDefId / termIndex).
// Cells are strings `${weekIdx}|${termIdx}|${day}` with day 0-based Mon=0.
function _inferAxisCount(arr, defs) {
  let n = Array.isArray(arr) ? arr.length : 0;
  for (const d of defs || []) {
    const raw = String(d && (d.bits != null ? d.bits : (d.weeks != null ? d.weeks : (d.terms != null ? d.terms : (Array.isArray(d.vals) ? d.vals.join(",") : "")))) || "");
    for (const g of raw.split(",")) {
      const len = g.trim().length;
      if (len > n) n = len;
    }
  }
  return Math.max(1, n);
}

function _maskFromRaw(raw) {
  let mask = 0;
  for (const g of String(raw || "").split(",")) {
    const t = g.trim();
    for (let i = 0; i < t.length; i++) if (t[i] === "1") mask |= (1 << i);
  }
  return mask >>> 0;
}

function _axisMaskForLesson(lesson, kind, defs) {
  const defId = kind === "week" ? lesson.weeksDefId : lesson.termsDefId;
  const def = defId ? (defs || []).find((d) => d && d.id === defId) : null;
  if (def) {
    const raw = def.bits != null ? def.bits : (kind === "week" ? def.weeks : def.terms);
    return _maskFromRaw(raw != null ? raw : (Array.isArray(def.vals) ? def.vals.join(",") : ""));
  }
  const own = kind === "week" ? lesson.weekMask : lesson.termMask;
  if (own != null) return own >>> 0;
  const field = kind === "week" ? lesson.weeks : lesson.terms;
  if (field != null && field !== "") return _maskFromRaw(field);
  return 0; // caller expands to all
}

export function lessonSliceIndexes(school, lesson) {
  const weekCount = _inferAxisCount(school.weeks, school.weeksDefs);
  const termCount = _inferAxisCount(school.terms, school.termsDefs);
  let wMask = _axisMaskForLesson(lesson, "week", school.weeksDefs || school.weeks);
  let tMask = _axisMaskForLesson(lesson, "term", school.termsDefs || school.terms);
  if (!wMask) wMask = ((1 << weekCount) - 1) >>> 0;
  if (!tMask) tMask = ((1 << termCount) - 1) >>> 0;
  const out = [];
  for (let w = 0; w < weekCount; w++) {
    if (!((wMask >>> w) & 1)) continue;
    for (let t = 0; t < termCount; t++) {
      if ((tMask >>> t) & 1) out.push(w * termCount + t);
    }
  }
  return out.length ? out : [0];
}

export function holidayBlockedCells(school) {
  const cells = new Set();
  if (!school || !Array.isArray(school.holidays) || !school.holidays.length) return cells;
  const weekCount = _inferAxisCount(school.weeks, school.weeksDefs);
  const termCount = _inferAxisCount(school.terms, school.termsDefs);
  const dayDefs = school.daysDefs || school.days || [];
  const resolveAxis = (h, kind, count) => {
    const all = new Set(Array.from({ length: count }, (_, i) => i));
    const rawId = kind === "week" ? (h.weeksDefId ?? h.week) : (h.termsDefId ?? h.term);
    const rawIdx = kind === "week" ? h.weekIndex : h.termIndex;
    if (rawIdx != null && Number.isFinite(+rawIdx)) {
      return (+rawIdx >= 0 && +rawIdx < count) ? new Set([+rawIdx]) : new Set();
    }
    if (rawId != null && rawId !== "") {
      if (typeof rawId === "number" || /^\d+$/.test(String(rawId))) {
        const i = +rawId;
        return (i >= 0 && i < count) ? new Set([i]) : new Set();
      }
      const defs = kind === "week" ? (school.weeksDefs || school.weeks || []) : (school.termsDefs || school.terms || []);
      const idx = defs.findIndex((d) => d && d.id === rawId);
      if (idx < 0) return all; // unknown id: fail open (block in every slice)
      const def = defs[idx];
      const mask = _maskFromRaw(def.bits ?? (kind === "week" ? def.weeks : def.terms) ?? "");
      const out = new Set();
      for (let i = 0; i < count; i++) if ((mask >>> i) & 1) out.add(i);
      return out.size ? out : new Set([idx < count ? idx : 0]);
    }
    return all;
  };
  for (const h of school.holidays) {
    if (!h) continue;
    const weekdays = new Set();
    if (typeof h.day === "number" && Number.isFinite(h.day)) weekdays.add(h.day);
    if (Array.isArray(h.days)) for (const d of h.days) if (Number.isFinite(+d)) weekdays.add(+d);
    if (h.dayPattern) {
      const def = dayDefs.find((d) => d && d.id === h.dayPattern);
      if (def) {
        const mask = _maskFromRaw(def.bits ?? def.days ?? "");
        for (let i = 0; i < 7; i++) if ((mask >>> i) & 1) weekdays.add(i);
      }
    }
    if (!weekdays.size && h.startDate) {
      const dt = new Date(`${h.startDate}T12:00:00Z`);
      if (!Number.isNaN(dt.getTime())) weekdays.add((dt.getUTCDay() + 6) % 7);
    }
    if (!weekdays.size) continue;
    for (const w of resolveAxis(h, "week", weekCount)) {
      for (const t of resolveAxis(h, "term", termCount)) {
        for (const d of weekdays) cells.add(`${w}|${t}|${d}`);
      }
    }
  }
  return cells;
}
