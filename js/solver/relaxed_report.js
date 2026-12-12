// Relaxed-conditions report — aSc's "OK. Show me the relaxed conditions."
//
// After a run, list every card relationship and every per-teacher limit the
// timetable breaks, grouped by importance (strict / high / normal / low), so
// "generated with relaxation" names WHAT was relaxed. Read-only: evaluates
// school.cards as they are.

import { check as checkRelation, TYPS } from "./relation_enforcer.js";
import {
  classBuildingViolations, buildingTransferViolations, roomCapacityViolations,
  emergencyRoomViolations, roomTierRelationViolations, classEducationViolations, holidayViolations,
} from "./constraints.js";
import { advancedViolations } from "./advanced_violations.js";

export const IMPORTANCE_ORDER = ["strict", "high", "normal", "low"];

function importanceOf(rel) {
  const i = rel.importance || "normal";
  return IMPORTANCE_ORDER.includes(i) ? i : "normal";
}

/** Relations that at least one placed card violates, with violation counts. */
export function relationViolations(school) {
  const out = [];
  for (const rel of school.relations || []) {
    if (rel.disabled || !TYPS[rel.typ]) continue;
    const only = { ...school, relations: [rel] };
    let count = 0;
    const examples = [];
    for (const c of school.cards || []) {
      const r = checkRelation(only, c.lessonId, c.day, c.period);
      const msgs = [...r.hard, ...r.soft];
      if (!msgs.length) continue;
      count++;
      if (examples.length < 3) examples.push({ lessonId: c.lessonId, day: c.day, period: c.period, message: msgs[0] });
    }
    if (count) out.push({ kind: "relation", id: rel.id, typ: rel.typ, label: TYPS[rel.typ].label,
      importance: importanceOf(rel), count, examples });
  }
  return out;
}

const num = (v) => {
  if (v === "" || v == null || v === "*" || v === "i") return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

/** Per-teacher limits (edit sheet fields, falling back to the Constraints dialog keys). */
export function teacherLimits(t) {
  const c = t.constraints || {};
  return {
    maxPerDay:     num(t.maxPerDay) ?? num(c.lessonsPerDayMax),
    minPerDay:     num(c.lessonsPerDayMin),
    maxConsec:     num(t.maxConsecutivePeriods) ?? num(c.teachers_maxconsecutiveperiods),
    maxGapsDay:    num(t.maxGapsPerDay) ?? num(c.teachers_maxgapsday),
    maxGapsWeek:   num(c.teachers_maxgapsweek),
    maxDaysWeek:   num(c.maxDaysPerWeek),
  };
}

/** Teacher occupancy: Map teacherId → Map day → sorted periods. */
function occupancy(school) {
  const lessonById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const occ = new Map();
  for (const c of school.cards || []) {
    const l = lessonById.get(c.lessonId);
    if (!l) continue;
    const span = Math.max(1, l.periodsPerCard | 0);
    for (const t of l.teacherIds || []) {
      if (!occ.has(t)) occ.set(t, new Map());
      const days = occ.get(t);
      if (!days.has(c.day)) days.set(c.day, new Set());
      for (let k = 0; k < span; k++) days.get(c.day).add(c.period + k);
    }
  }
  for (const days of occ.values()) for (const [d, s] of days) days.set(d, [...s].sort((a, b) => a - b));
  return occ;
}

function longestRun(ps) {
  let best = 0, run = 0;
  for (let i = 0; i < ps.length; i++) { run = i && ps[i] === ps[i - 1] + 1 ? run + 1 : 1; best = Math.max(best, run); }
  return best;
}

/** Teacher limits the placement exceeds. Limits are soft in the solver, hence "relaxed". */
export function limitViolations(school) {
  const occ = occupancy(school);
  const out = [];
  for (const t of school.teachers || []) {
    const L = teacherLimits(t);
    const days = occ.get(t.id);
    if (!days) continue;
    const name = t.name || t.short || t.id;
    let gapsWeek = 0;
    const push = (rule, limit, actual, where) =>
      out.push({ kind: "limit", entity: "teacher", id: t.id, name, rule, limit, actual, where, importance: "normal" });
    for (const [d, ps] of [...days].sort((a, b) => a[0] - b[0])) {
      const gaps = ps[ps.length - 1] - ps[0] + 1 - ps.length;
      gapsWeek += gaps;
      if (L.maxGapsDay != null && gaps > L.maxGapsDay) push("Max gaps per day", L.maxGapsDay, gaps, d);
      if (L.maxPerDay != null && ps.length > L.maxPerDay) push("Max lessons per day", L.maxPerDay, ps.length, d);
      if (L.minPerDay != null && ps.length < L.minPerDay) push("Min lessons per day", L.minPerDay, ps.length, d);
      const run = longestRun(ps);
      if (L.maxConsec != null && run > L.maxConsec) push("Max consecutive periods", L.maxConsec, run, d);
    }
    if (L.maxGapsWeek != null && gapsWeek > L.maxGapsWeek) push("Max gaps per week", L.maxGapsWeek, gapsWeek, null);
    if (L.maxDaysWeek != null && days.size > L.maxDaysWeek) push("Max days per week", L.maxDaysWeek, days.size, null);
  }
  return out;
}

/** Subjects with more cards in one period than subject maxParallel allows. */
export function subjectParallelViolations(school) {
  const lessonById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const caps = new Map();
  for (const sj of school.subjects || []) {
    const v = num(sj.maxParallel ?? (sj.constraints && sj.constraints.maxParallel));
    if (v != null && v > 0) caps.set(sj.id, { cap: v, name: sj.name || sj.short || sj.id });
  }
  if (!caps.size) return [];
  const count = new Map();
  for (const c of school.cards || []) {
    const l = lessonById.get(c.lessonId);
    if (!l || !caps.has(l.subjectId)) continue;
    for (let k = 0; k < Math.max(1, l.periodsPerCard | 0); k++) {
      const key = `${l.subjectId}|${c.day}|${c.period + k}`;
      count.set(key, (count.get(key) || 0) + 1);
    }
  }
  const out = [];
  for (const [key, n] of count) {
    const [sid, d, p] = key.split("|");
    const { cap, name } = caps.get(sid);
    if (n > cap) out.push({ kind: "limit", entity: "subject", id: sid, name, rule: "Max cards in one period",
      limit: cap, actual: n, where: +d, period: +p, importance: "normal" });
  }
  return out;
}

/** n_19 reserve-space shortfalls: free class slots below unplaced reserved demand. */
export function reserveSpaceViolations(school) {
  const out = [];
  const lessonById = new Map((school.lessons || []).map(l => [l.id, l]));
  const perDaySpan = (l) => Math.max(1, l.lessonLength || (l.periodsPerCard | 0) || 1);
  for (const rel of (school.relations || [])) {
    if (!rel || rel.disabled || rel.typ !== "n_19") continue;
    const subjSet = new Set(rel.subjectids || []);
    if (!subjSet.size) continue;
    const classSet = new Set(rel.classids || []);
    const classIds = (school.classes || []).map(c => c.id).filter(cid => !classSet.size || classSet.has(cid));
    for (const cid of classIds) {
      let demand = parseInt(rel.totalPeriods, 10);
      if (!Number.isFinite(demand) || demand <= 0) {
        demand = 0;
        for (const l of (school.lessons || [])) {
          if (subjSet.has(l.subjectId) && (l.classIds || []).includes(cid)) demand += Number(l.periodsPerWeek) || 0;
        }
      }
      if (!demand) continue;
      let reservedPlaced = 0;
      const occupied = new Set();
      for (const c of (school.cards || [])) {
        const l = lessonById.get(c.lessonId);
        if (!l || !(l.classIds || []).includes(cid)) continue;
        const sameDayRows = (school.cards || []).filter(x => x.lessonId === c.lessonId && x.day === c.day).length;
        const span = perDaySpan(l);
        const positions = (span > 1 && sameDayRows === 1)
          ? Array.from({ length: span }, (_, k) => c.period + k)
          : [c.period];
        for (const p of positions) {
          occupied.add(`${c.day}|${p}`);
          if (subjSet.has(l.subjectId)) reservedPlaced++;
        }
      }
      const teaching = ((school.bell && school.bell.periods) || []).filter(p => p.isTeaching !== false).length;
      const usable = teaching * (school.daysPerWeek || 6);
      const free = usable - occupied.size;
      const rem = Math.max(0, demand - reservedPlaced);
      if (free < rem) {
        const cls = (school.classes || []).find(x => x.id === cid);
        out.push({
          kind: "relation", id: rel.id, typ: "n_19",
          label: "Reserve space for selected subjects",
          importance: rel.importance || "normal", count: rem - free,
          examples: [`Class ${cls?.name || cid}: ${free + reservedPlaced} free/reserved slots, needed ${demand}`],
        });
      }
    }
  }
  return out;
}

/** Everything the current timetable relaxes, grouped by importance. */
export function relaxedReport(school) {
  // Solver output can carry expanded ids ("<lesson>#2"); score against the lesson.
  const known = new Set((school.lessons || []).map((l) => l.id));
  const cards = (school.cards || []).map((c) => {
    const base = String(c.lessonId).replace(/#\d+$/, "");
    return known.has(c.lessonId) || !known.has(base) ? c : { ...c, lessonId: base };
  });
  school = { ...school, cards };
  const advItems = advancedViolations(school).map(v => ({
    kind: "relation", typ: v.typ, label: v.label, importance: v.importance || "normal",
    count: 1, examples: [{ lessonId: v.lessonIds[0], day: v.day, period: v.period, message: v.message }],
  })).filter(i => i.importance !== "optimize");
  const items = [...relationViolations(school), ...limitViolations(school), ...subjectParallelViolations(school),
    ...classBuildingViolations(school), ...buildingTransferViolations(school), ...roomCapacityViolations(school),
    ...emergencyRoomViolations(school), ...reserveSpaceViolations(school), ...classEducationViolations(school), ...holidayViolations(school), ...advItems];
  const byImportance = Object.fromEntries(IMPORTANCE_ORDER.map((k) => [k, items.filter((i) => i.importance === k)]));
  return { total: items.length, items, byImportance };
}
