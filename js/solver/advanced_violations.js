/* Advanced (a_*) relation verification — pure module over placed cards.
 *
 * Mirrors the JS CSP scorer's semantics (advancedRelationPenalty in
 * csp_solver.js, including the PR #18 fixes: a_22 gap comparison,
 * per-class a_81/a_85 counters, per-teacher a_84, multi-week
 * a_8/a_74/a_78/a_80, empty-subjectids = All subjects) but reports each
 * violated relation in plain English instead of returning one summed
 * penalty. Used by VerificationPro and the editor constraint explainer,
 * which previously only saw n_* relations (relation_enforcer.js).
 *
 * Keep SCORED_TYPS / ADV_NO_PARAM / ADV_PAIR_TYPS in sync with
 * csp_solver.js (ADV_REL_TYPS / ADV_NO_PARAM / the pair set in buildModel).
 */
import { popcount32 } from "./bitmask.js";

const ADV_NO_PARAM = new Set(["a_30", "a_34", "a_49", "a_55", "a_60", "a_76"]);
const ADV_PAIR_TYPS = new Set([
  "a_1", "a_11", "a_14", "a_21", "a_22", "a_30", "a_34",
  "a_40", "a_41", "a_42", "a_49", "a_76", "a_82", "a_83",
]);
const SCORED_TYPS = new Set([
  "a_1", "a_4", "a_5", "a_6", "a_22", "a_26", "a_27", "a_82", "a_83",
  "a_0", "a_3", "a_9", "a_10", "a_12", "a_13", "a_54", "a_74",
  "a_17", "a_18", "a_19", "a_21", "a_67", "a_68", "a_69", "a_70",
  "a_11", "a_20", "a_23", "a_37", "a_40", "a_41", "a_42", "a_48", "a_57", "a_73",
  "a_7", "a_8", "a_30", "a_34", "a_60", "a_32", "a_33",
  "a_24", "a_25", "a_39", "a_43", "a_58",
  "a_50", "a_51",
  "a_29", "a_31", "a_38", "a_36", "a_49", "a_56", "a_76", "a_85", "a_15", "a_16",
  "a_14", "a_55", "a_59", "a_75", "a_77", "a_78", "a_79", "a_80", "a_81", "a_84", "a_71", "a_72",
]);

const LABELS = {
  a_0: "Max days per week", a_1: "Can not be on the same day (with exceptions)",
  a_3: "Min periods per day (empty day is OK)", a_4: "Max gaps per day",
  a_5: "Max gaps per week", a_6: "Max consecutive periods",
  a_7: "Max days with lesson on the same period",
  a_8: "Max days with lesson on the same period (all weeks)",
  a_9: "Min days per week", a_10: "Max periods per day",
  a_11: "No A one day and B the next day", a_12: "Min periods per week",
  a_13: "Max periods per week", a_14: "Must be on the same positions (A = B)",
  a_15: "Max cards on one period", a_16: "Min cards on one period",
  a_17: "Max different period numbers per week",
  a_18: "Min periods+gaps per day (empty day is OK)", a_19: "Max periods+gaps per day",
  a_20: "Max free days between cards per week", a_21: "Can not be on the same period",
  a_22: "Cards can not follow (in specified order)", a_23: "Max consecutive days",
  a_24: "Max different rooms per day", a_25: "Max different rooms per week",
  a_26: "If a gap exists, it has to be at least this long", a_27: "Max gap length",
  a_29: "Min periods per day (every day counts)", a_30: "A lessons only on positions of B lessons (A before B)",
  a_31: "Max periods per all weeks/terms", a_32: "Card can not start on selected positions",
  a_33: "Card can not end on selected positions", a_34: "A must be before or after B in a day (no mixing)",
  a_36: "Min cards on one period (empty period is OK)", a_37: "Max consecutive periods (A and B together)",
  a_38: "Min periods per week (empty week is OK)", a_39: "Max classrooms on one period",
  a_40: "A lessons must be before B lessons in a day", a_41: "A lessons must be before B lessons in a week",
  a_42: "A days must be before B days in a week", a_43: "Max teachers on one period",
  a_48: "Max free weeks between cards per year", a_49: "Gaps in A must be filled with B",
  a_50: "Max periods per week in the selected classrooms",
  a_51: "Min periods per week in the selected classrooms",
  a_54: "Max different subjects per day", a_55: "Max 3 consecutive periods, or 2 doubles",
  a_56: "Max consecutive different lessons", a_57: "Max weeks/terms on one period",
  a_58: "Max different buildings per day", a_59: "Min periods per week where ALL selected classes run the lesson",
  a_60: "Cards must only be placed on selected positions",
  a_67: "Max gaps per week (empty starting periods count)",
  a_68: "Max gaps per week (empty ending periods count)",
  a_69: "Max gaps per day (empty starting periods count)",
  a_70: "Max gaps per day (empty ending periods count)",
  a_73: "Max free days between cards per all weeks", a_74: "Max days per all weeks",
  a_75: "Min distance between lessons in one day", a_76: "Cards can not follow (either order)",
  a_77: "Min free days between lessons", a_78: "Max different days per week (all weeks)",
  a_79: "Max different buildings per week", a_80: "Max different rooms per all weeks/terms",
  a_81: "Max classroom changes per day", a_82: "There must be at least one A before B in a day",
  a_83: "There must be at least one B after A in a day", a_84: "Max consecutive periods (extended)",
  a_85: "Max building changes per day",
  a_71: "Max periods per week in emergency classrooms",
  a_72: "Min periods per week in optimal classrooms",
};

// ─── Room tiers (mirrors constraints.js expandRoomTiers/resolveRoomTier) ───
const _TIER_NAMES = ["optimal", "normal", "bad", "emergency"];
function _tierValue(v) {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, Math.min(3, v | 0));
  const i = _TIER_NAMES.indexOf(String(v || "").toLowerCase());
  return i >= 0 ? i : undefined;
}
function _expandRoomTiers(school, lesson) {
  const out = new Map();
  if (!school || !lesson) return out;
  const subject = (school.subjects || []).find(s => s.id === lesson.subjectId);
  const declared = (lesson.roomTiers && Object.keys(lesson.roomTiers).length)
    ? lesson.roomTiers : (subject && subject.roomTiers) || {};
  const classById = new Map((school.classes || []).map(c => [c.id, c]));
  const teacherById = new Map((school.teachers || []).map(t => [t.id, t]));
  const allRooms = school.classrooms || [];
  const add = (roomId, tier) => { if (roomId && tier != null) out.set(roomId, tier); };
  for (const [key, raw] of Object.entries(declared)) {
    const tier = _tierValue(raw);
    if (tier == null) continue;
    if (key === "@home") {
      for (const cid of (lesson.classIds || [])) {
        const c = classById.get(cid);
        (c && (c.classroomIds || c._classroomIds) || []).forEach(id => add(id, tier));
      }
    } else if (key === "@teacher") {
      for (const tid of (lesson.teacherIds || [])) {
        const t = teacherById.get(tid);
        (t && t.classroomIds || []).forEach(id => add(id, tier));
      }
    } else if (key === "@shared") {
      allRooms.filter(rm => rm.isShared).forEach(rm => add(rm.id, tier));
    } else if (key === "@subject") {
      allRooms.filter(rm => (rm.allowedSubjectIds || []).includes(lesson.subjectId)).forEach(rm => add(rm.id, tier));
    } else {
      add(key, tier);
    }
  }
  return out;
}
function _resolveRoomTierName(school, lesson, roomId) {
  if (!roomId || !lesson) return "normal";
  const expanded = _expandRoomTiers(school, lesson);
  if (expanded.has(roomId)) return _TIER_NAMES[expanded.get(roomId)];
  const declared = (lesson.roomTiers && Object.keys(lesson.roomTiers).length)
    || (school.subjects || []).find(s => s.id === lesson.subjectId)?.roomTiers;
  if (!declared && roomId === lesson.preferredRoomId
      && (((lesson._lessonRoomIds || []).length > 1) || ((lesson.classroomIdsExpanded || []).length > 1))) {
    return "optimal";
  }
  return "normal";
}

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function internalGapRuns(mask, ppd) {
  if (!mask) return [];
  const first = 31 - Math.clz32(mask & -mask);
  const last = 31 - Math.clz32(mask);
  const runs = [];
  let run = 0;
  for (let p = first; p <= last; p++) {
    if (mask & (1 << p)) {
      if (run) { runs.push(run); run = 0; }
    } else run++;
  }
  return runs;
}
function gapLengths(mask, ppd, countStart, countEnd) {
  if (!mask) return { internal: [], lead: 0, trail: 0 };
  const first = 31 - Math.clz32(mask & -mask);
  const last = 31 - Math.clz32(mask);
  return {
    internal: internalGapRuns(mask, ppd),
    lead: countStart ? first : 0,
    trail: countEnd ? Math.max(0, ppd - 1 - last) : 0,
  };
}
function longestRun(mask, ppd) {
  let best = 0, run = 0;
  for (let p = 0; p < ppd; p++) {
    if (mask & (1 << p)) { run++; if (run > best) best = run; } else run = 0;
  }
  return best;
}
function nextSetBit(mask, from) {
  const shifted = (mask >>> from) << from;
  if (!shifted) return -1;
  return 31 - Math.clz32(shifted & -shifted);
}
function inferCount(arr, defs) {
  let n = Array.isArray(arr) ? arr.length : 0;
  for (const d of (defs || [])) {
    const raw = String(d && (d.bits != null ? d.bits : (d.weeks != null ? d.weeks : (d.terms != null ? d.terms : (Array.isArray(d.vals) ? d.vals.join(",") : "")))) || "");
    for (const g of raw.split(",")) {
      const len = g.trim().length;
      if (len > n) n = len;
    }
  }
  return Math.max(1, n);
}
function parseCalendarMask(def, count, fallbackBits) {
  const full = count >= 31 ? 0x7FFFFFFF : (((1 << count) - 1) >>> 0);
  const raw = def
    ? String(def.bits != null ? def.bits : (def.weeks != null ? def.weeks : (def.terms != null ? def.terms : (Array.isArray(def.vals) ? def.vals.join(",") : "")))).trim()
    : String(fallbackBits || "").trim();
  if (!raw) return full;
  let mask = 0;
  for (const group of raw.split(",")) {
    const g = group.trim();
    for (let i = 0; i < g.length && i < count; i++) {
      if (g[i] === "1") mask |= (1 << i);
    }
  }
  return mask >>> 0;
}

export function advancedViolations(school) {
  const violations = [];
  if (!school || !Array.isArray(school.relations) || !school.relations.length) return violations;
  const lessonsById = new Map((school.lessons || []).map(l => [l.id, l]));
  const className = (id) => (school.classes || []).find(c => c.id === id)?.name || id;
  const subjectName = (id) => (school.subjects || []).find(s => s.id === id)?.name || id;
  const teacherName = (id) => (school.teachers || []).find(t => t.id === id)?.name || id;
  const roomName = (id) => (school.classrooms || []).find(r => r.id === id)?.name || id;
  const buildingOfRoom = new Map((school.classrooms || []).map(r => [r.id, r.buildingId || r.buildingid || null]));

  const bellPeriods = ((school.bell && school.bell.periods) || (school.bells || [])[0]?.periods || [])
    .filter(p => p && p.isTeaching !== false)
    .slice().sort((a, b) => (a.index || 0) - (b.index || 0));
  const posOfPeriod = new Map(bellPeriods.map((p, i) => [p.index, i]));
  const periodLabel = (pos) => "P" + (bellPeriods[pos] ? bellPeriods[pos].index : pos + 1);
  let maxCardDay = -1;
  for (const c of (school.cards || [])) if (Number.isFinite(c.day) && c.day > maxCardDay) maxCardDay = c.day;
  const days = Math.max(1, school.daysPerWeek || (maxCardDay >= 0 ? maxCardDay + 1 : 5));
  const ppd = bellPeriods.length || 8;

  const weeksDefById = Object.create(null);
  for (const wd of (school.weeksDefs || [])) if (wd && wd.id) weeksDefById[wd.id] = wd;
  const termsDefById = Object.create(null);
  for (const td of (school.termsDefs || [])) if (td && td.id) termsDefById[td.id] = td;
  const weekCount = inferCount(school.weeks, school.weeksDefs);
  const termCount = inferCount(school.terms, school.termsDefs);
  const weekMaskOf = (l) => parseCalendarMask(l.weeksDefId ? weeksDefById[l.weeksDefId] : null, weekCount, l.weeks);
  const termMaskOf = (l) => parseCalendarMask(l.termsDefId ? termsDefById[l.termsDefId] : null, termCount, l.terms);
  const sliceMaskOf = (l) => {
    const wm = weekMaskOf(l), tm = termMaskOf(l);
    let sm = 0;
    for (let w = 0; w < weekCount; w++) if ((wm >>> w) & 1)
      for (let t = 0; t < termCount; t++) if ((tm >>> t) & 1) sm |= (1 << (w * termCount + t));
    return sm >>> 0;
  };

  // Placed occurrences from cards: group rows by (lesson, day). A lone row
  // of a multi-period lesson expands to its span (solver-applied shape);
  // per-period rows (imported doubles) contribute one position each.
  const rowsByLessonDay = new Map();
  for (const card of (school.cards || [])) {
    const lesson = lessonsById.get(card.lessonId);
    if (!lesson) continue;
    const pos = posOfPeriod.get(card.period);
    if (pos == null) continue;
    const key = `${card.lessonId}|${card.day}`;
    if (!rowsByLessonDay.has(key)) rowsByLessonDay.set(key, []);
    rowsByLessonDay.get(key).push({
      pos, day: card.day, roomId: card.classroomId || null, card,
    });
  }
  const occurrencesByLesson = new Map(); // lessonId -> occurrence[]
  for (const [key, rows] of rowsByLessonDay) {
    const lessonId = key.slice(0, key.lastIndexOf("|"));
    const lesson = lessonsById.get(lessonId);
    rows.sort((a, b) => a.pos - b.pos);
    const span = Math.max(1, lesson.lessonLength || (lesson.isLabDouble ? 2 : 1));
    let positions, roomByPos;
    if (span > 1 && rows.length === 1) {
      positions = [];
      roomByPos = new Map();
      for (let p = rows[0].pos; p < Math.min(ppd, rows[0].pos + span); p++) {
        positions.push(p);
        roomByPos.set(p, rows[0].roomId);
      }
    } else {
      positions = rows.map(r => r.pos);
      roomByPos = new Map(rows.map(r => [r.pos, r.roomId]));
    }
    if (!occurrencesByLesson.has(lessonId)) occurrencesByLesson.set(lessonId, []);
    occurrencesByLesson.get(lessonId).push({
      lessonId, lesson, day: rows[0].day, positions,
      startPos: positions[0], endPos: positions[positions.length - 1],
      span, roomByPos,
      roomId: rows[0].roomId || lesson.preferredRoomId || (lesson.requiredRoomIds || [])[0] || null,
      firstCard: rows[0].card,
    });
  }

  for (const rel of school.relations) {
    if (!rel || rel.disabled) continue;
    const typ = rel.typ;
    if (!SCORED_TYPS.has(typ)) continue;
    const rawP = rel.param1;
    let p1 = rawP == null || rawP === "" ? null : parseInt(rawP, 10);
    if (Number.isNaN(p1) || p1 < 0) p1 = null;
    if (p1 == null) {
      if (!ADV_NO_PARAM.has(typ)) continue;
      p1 = 0;
    }
    const p2raw = rel.param2;
    const p2 = p2raw == null || p2raw === "" ? null : parseInt(p2raw, 10);
    const p2v = Number.isNaN(p2) ? null : p2;

    const aSet = new Set((rel.subjectids || []).filter(Boolean));
    const bSet = new Set((rel.subject2ids || []).filter(Boolean));
    if (!bSet.size && aSet.size > 1) new Set(Array.from(aSet).slice(1, 2)).forEach(x => bSet.add(x));
    const classSet = new Set((rel.classids || []).filter(Boolean));
    const aIsAllSubjects = !aSet.size && !ADV_PAIR_TYPS.has(typ);
    const matched = (school.lessons || []).filter(l =>
      (!classSet.size || (l.classIds || []).some(c => classSet.has(c))) &&
      (aIsAllSubjects || aSet.has(l.subjectId) || bSet.has(l.subjectId)));
    if (!matched.length) continue;
    const flagOf = (l) => ((aIsAllSubjects || aSet.has(l.subjectId)) ? 1 : 0) | (bSet.has(l.subjectId) ? 2 : 0);
    const occs = [];
    for (const l of matched) {
      for (const o of (occurrencesByLesson.get(l.id) || [])) occs.push({ ...o, flag: flagOf(l) });
    }
    if (!occs.length) continue;

    const label = LABELS[typ] || typ;
    const emit = (detail, { lessonIds = [], classIds = [], teacherIds = [], day = null, period = null } = {}) => {
      violations.push({ typ, label, severity: "hard", message: `${label} — ${detail}`, lessonIds, classIds, teacherIds, day, period });
    };
    const allLessonIds = [...new Set(occs.map(o => o.lessonId))];
    const allClassIds = [...new Set(occs.flatMap(o => o.lesson.classIds || []))];
    const allTeacherIds = [...new Set(occs.flatMap(o => o.lesson.teacherIds || []))];

    // Per (class, day) masks, mirroring scoreAdvanced's build.
    const masks = new Map();
    const weekView = new Map();
    const spanAt = typ === "a_55" ? new Map() : null;
    const subjAt = typ === "a_56" ? new Map() : null;
    const touch = (key) => {
      let e = masks.get(key);
      if (!e) masks.set(key, e = { all: 0, A: 0, B: 0, subj: new Set(), lessons: new Set() });
      return e;
    };
    const weekOf = (cid) => {
      let w = weekView.get(cid);
      if (!w) weekView.set(cid, w = { dayMask: 0, dayMaskA: 0, dayMaskB: 0, minA: Infinity, maxA: -Infinity, minB: Infinity, maxB: -Infinity, lessons: new Set() });
      return w;
    };
    for (const o of occs) {
      for (const cid of (o.lesson.classIds || [])) {
        const e = touch(`${cid}|${o.day}`);
        e.lessons.add(o.lessonId);
        for (const p of o.positions) {
          const bit = (1 << p) >>> 0;
          e.all |= bit;
          if (o.flag & 1) e.A |= bit;
          if (o.flag & 2) e.B |= bit;
          e.subj.add(o.lesson.subjectId);
          if (spanAt || subjAt) {
            const m = (spanAt || subjAt).get(`${cid}|${o.day}`) || new Map();
            (spanAt || subjAt).set(`${cid}|${o.day}`, m);
            m.set(p, spanAt ? o.span : o.lesson.subjectId);
          }
          const w = weekOf(cid);
          w.lessons.add(o.lessonId);
          const slotIdx = o.day * ppd + p;
          w.dayMask |= (1 << o.day);
          if (o.flag & 1) {
            w.dayMaskA |= (1 << o.day);
            if (slotIdx < w.minA) w.minA = slotIdx;
            if (slotIdx > w.maxA) w.maxA = slotIdx;
          }
          if (o.flag & 2) {
            w.dayMaskB |= (1 << o.day);
            if (slotIdx < w.minB) w.minB = slotIdx;
            if (slotIdx > w.maxB) w.maxB = slotIdx;
          }
        }
      }
    }
    const maskList = [...masks.entries()].map(([key, e]) => {
      const [cid, d] = key.split("|");
      return { cid, d: Number(d), e };
    });

    if (typ === "a_69" || typ === "a_70" || typ === "a_67" || typ === "a_68") {
      const byDay = typ === "a_69" || typ === "a_70";
      const countStart = typ === "a_69" || typ === "a_67";
      const countEnd = typ === "a_70" || typ === "a_68";
      const weekGaps = new Map();
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        const g = gapLengths(e.all, ppd, countStart, countEnd);
        const total = g.internal.reduce((a, b) => a + b, 0) + g.lead + g.trail;
        if (byDay) {
          if (total > p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} has ${total} gaps (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else {
          weekGaps.set(cid, (weekGaps.get(cid) || 0) + total);
        }
      }
      if (!byDay) for (const [cid, total] of weekGaps) if (total > p1) emit(`${className(cid)} has ${total} gaps across the week (max ${p1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      continue;
    }

    if (typ === "a_18" || typ === "a_19") {
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        const first = 31 - Math.clz32(e.all & -e.all);
        const last = 31 - Math.clz32(e.all);
        const span = last - first + 1;
        if (typ === "a_18" && span < p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} spans only ${span} periods (min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        if (typ === "a_19" && span > p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} spans ${span} periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_17") {
      const perClass = new Map();
      for (const { cid, e } of maskList) {
        if (!e.all) continue;
        perClass.set(cid, (perClass.get(cid) || 0) | e.all);
      }
      for (const [cid, periodMask] of perClass) {
        const used = popcount32(periodMask >>> 0);
        if (used > p1) emit(`${className(cid)} uses ${used} different period numbers (max ${p1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      }
      continue;
    }

    if (typ === "a_21") {
      for (const { cid, d, e } of maskList) {
        if (e.A && e.B && (e.A & e.B)) {
          for (let p = 0; p < ppd; p++) if ((e.A & e.B) & (1 << p)) emit(`A and B both run on ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${className(cid)}`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
        }
      }
      continue;
    }

    if (typ === "a_4" || typ === "a_5" || typ === "a_6" || typ === "a_26" || typ === "a_27") {
      const weekGaps = new Map();
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        const runs = internalGapRuns(e.all, ppd);
        const total = runs.reduce((a, b) => a + b, 0);
        if (typ === "a_4") {
          if (total > p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} has ${total} gap periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_5") {
          weekGaps.set(cid, (weekGaps.get(cid) || 0) + total);
        } else if (typ === "a_6") {
          const run = longestRun(e.all, ppd);
          if (run > p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} has a run of ${run} consecutive periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_26") {
          for (const len of runs) if (len < p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} has a gap of ${len} period(s) (min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_27") {
          for (const len of runs) if (len > p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} has a gap of ${len} periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        }
      }
      if (typ === "a_5") for (const [cid, total] of weekGaps) if (total > p1) emit(`${className(cid)} has ${total} gap periods across the week (max ${p1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      continue;
    }

    if (typ === "a_50" || typ === "a_51") {
      const roomSet = new Set((rel.classroomids || rel.classrooms || []).filter(Boolean));
      if (!roomSet.size) continue;
      let periods = 0;
      const hit = [];
      for (const o of occs) {
        if (!o.roomId || !roomSet.has(o.roomId)) continue;
        periods += o.positions.length;
        hit.push(o.lessonId);
      }
      if (typ === "a_50" && periods > p1) emit(`${periods} periods in the selected classrooms (max ${p1})`, { lessonIds: [...new Set(hit)], classIds: allClassIds, teacherIds: allTeacherIds });
      if (typ === "a_51" && periods < p1) emit(`only ${periods} periods in the selected classrooms (min ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds, teacherIds: allTeacherIds });
      continue;
    }

    if (typ === "a_24" || typ === "a_25" || typ === "a_58" || typ === "a_79" ||
        typ === "a_39" || typ === "a_43") {
      const dayRooms = new Map();
      const dayBuildings = new Map();
      const weekRooms = new Set();
      const weekBuildings = new Set();
      const slotCount = new Map();
      for (const o of occs) {
        if (typ === "a_39" || typ === "a_43") {
          for (const p of o.positions) {
            const key = `${o.day}|${p}`;
            if (typ === "a_39") {
              if (!o.roomId) continue;
              let set = slotCount.get(key);
              if (!set) slotCount.set(key, set = new Set());
              set.add(o.roomId);
            } else {
              slotCount.set(key, (slotCount.get(key) || 0) + (o.lesson.teacherIds || []).length);
            }
          }
          continue;
        }
        if (!o.roomId) continue;
        for (const p of o.positions) {
          if (typ === "a_24" || typ === "a_25") {
            let set = dayRooms.get(o.day);
            if (!set) dayRooms.set(o.day, set = new Set());
            set.add(o.roomId);
            weekRooms.add(o.roomId);
          } else {
            const b = buildingOfRoom.get(o.roomId);
            if (!b) continue;
            let set = dayBuildings.get(o.day);
            if (!set) dayBuildings.set(o.day, set = new Set());
            set.add(b);
            weekBuildings.add(b);
          }
        }
      }
      if (typ === "a_24") {
        for (const [d, set] of dayRooms) if (set.size > p1) emit(`${set.size} different rooms used on ${DAY_NAMES[d] || d} (max ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds, day: d });
      } else if (typ === "a_25") {
        if (weekRooms.size > p1) emit(`${weekRooms.size} different rooms used across the week (max ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds });
      } else if (typ === "a_58") {
        for (const [d, set] of dayBuildings) if (set.size > p1) emit(`${set.size} different buildings used on ${DAY_NAMES[d] || d} (max ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds, day: d });
      } else if (typ === "a_79") {
        if (weekBuildings.size > p1) emit(`${weekBuildings.size} different buildings used across the week (max ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds });
      } else {
        for (const [key, v] of slotCount) {
          const n = typeof v === "number" ? v : v.size;
          if (n > p1) {
            const [d, p] = key.split("|").map(Number);
            emit(`${n} ${typ === "a_39" ? "classrooms" : "teachers"} active on ${DAY_NAMES[d] || d} ${periodLabel(p)} (max ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds, day: d, period: p });
          }
        }
      }
      continue;
    }

    if (typ === "a_80") {
      const roomsByClass = new Map();
      for (const o of occs) {
        if (!o.roomId) continue;
        for (const cid of (o.lesson.classIds || [])) {
          let set = roomsByClass.get(cid);
          if (!set) roomsByClass.set(cid, set = new Set());
          set.add(o.roomId);
        }
      }
      for (const [cid, set] of roomsByClass) if (set.size > p1) emit(`${className(cid)} uses ${set.size} different rooms across all weeks/terms (max ${p1}): ${[...set].map(roomName).join(", ")}`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      continue;
    }

    if (typ === "a_7") {
      const perClass = new Map();
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        let slots = perClass.get(cid);
        if (!slots) perClass.set(cid, slots = new Map());
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          slots.set(p, (slots.get(p) || 0) | (1 << d));
        }
      }
      for (const [cid, slots] of perClass) {
        for (const [p, dayMask] of slots) {
          const used = popcount32(dayMask >>> 0);
          if (used > p1) emit(`${className(cid)} has a lesson on ${periodLabel(p)} on ${used} days (max ${p1})`, { classIds: [cid], day: null, period: p, lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
        }
      }
      continue;
    }

    if (typ === "a_8") {
      const byClassPeriod = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const p of o.positions) {
          for (const cid of (o.lesson.classIds || [])) {
            const key = `${cid}|${p}`;
            let set = byClassPeriod.get(key);
            if (!set) byClassPeriod.set(key, set = new Set());
            for (let w = 0; w < weekCount; w++) if ((wm >>> w) & 1) set.add(w * days + o.day);
          }
        }
      }
      for (const [key, set] of byClassPeriod) {
        if (set.size > p1) {
          const [cid, p] = key.split("|");
          emit(`${className(cid)} has a lesson on ${periodLabel(Number(p))} on ${set.size} days across all weeks (max ${p1})`, { classIds: [cid], period: Number(p), lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
        }
      }
      continue;
    }

    if (typ === "a_30") {
      for (const { cid, d, e } of maskList) {
        if (!e.A) continue;
        if (!e.B) {
          emit(`A lesson runs on ${DAY_NAMES[d] || d} for ${className(cid)} with no B lesson that day`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
          continue;
        }
        for (let p = 0; p < ppd; p++) {
          if (!(e.A & (1 << p))) continue;
          const laterB = e.B & ~((1 << (p + 1)) - 1);
          if (!laterB) emit(`A lesson on ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${className(cid)} has no B lesson after it that day`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
        }
      }
      continue;
    }

    if (typ === "a_34") {
      for (const { cid, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const firstA = 31 - Math.clz32(e.A & -e.A);
        const lastA = 31 - Math.clz32(e.A);
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastB = 31 - Math.clz32(e.B);
        const aFullyBefore = lastA < firstB;
        const bFullyBefore = lastB < firstA;
        if (!aFullyBefore && !bFullyBefore) emit(`A and B interleave on ${DAY_NAMES[d] || d} for ${className(cid)}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_0" || typ === "a_9" || typ === "a_3" ||
        typ === "a_10" || typ === "a_12" || typ === "a_13") {
      const perClass = new Map();
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        let acc = perClass.get(cid);
        if (!acc) perClass.set(cid, acc = { dayMask: 0, periods: 0, lessons: new Set() });
        acc.lessons.add(...e.lessons);
        acc.dayMask |= (1 << d);
        acc.periods += popcount32(e.all >>> 0);
        if (typ === "a_3" || typ === "a_10") {
          const n = popcount32(e.all >>> 0);
          if (typ === "a_3" && n < p1) emit(`${className(cid)} has only ${n} periods on ${DAY_NAMES[d] || d} (min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
          if (typ === "a_10" && n > p1) emit(`${className(cid)} has ${n} periods on ${DAY_NAMES[d] || d} (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        }
      }
      for (const [cid, acc] of perClass) {
        const usedDays = popcount32(acc.dayMask >>> 0);
        if (typ === "a_0" && usedDays > p1) emit(`${className(cid)} runs on ${usedDays} days (max ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        if (typ === "a_9" && usedDays < p1) emit(`${className(cid)} runs on only ${usedDays} days (min ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        if (typ === "a_12" && acc.periods < p1) emit(`${className(cid)} has only ${acc.periods} periods in the week (min ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        if (typ === "a_13" && acc.periods > p1) emit(`${className(cid)} has ${acc.periods} periods in the week (max ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
      }
      continue;
    }

    if (typ === "a_74" || typ === "a_78") {
      const distinctByClass = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const cid of (o.lesson.classIds || [])) {
          let set = distinctByClass.get(cid);
          if (!set) distinctByClass.set(cid, set = new Set());
          for (let w = 0; w < weekCount; w++) {
            if (!((wm >>> w) & 1)) continue;
            set.add(typ === "a_74" ? w * days + o.day : o.day);
          }
        }
      }
      for (const [cid, set] of distinctByClass) {
        if (set.size > p1) emit(typ === "a_74"
          ? `${className(cid)} runs on ${set.size} days across all weeks (max ${p1})`
          : `${className(cid)} uses ${set.size} different weekdays across all weeks (max ${p1})`,
          { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      }
      continue;
    }

    if (typ === "a_14") {
      const bad = [];
      for (const { cid, d, e } of maskList) {
        if (!e.A && !e.B) continue;
        if (e.A !== e.B) bad.push({ cid, d, e });
      }
      bad.slice(p1).forEach(({ cid, d, e }) =>
        emit(`A and B positions differ on ${DAY_NAMES[d] || d} for ${className(cid)} (${bad.length} differing days, ${p1} allowed)`, { lessonIds: [...e.lessons], classIds: [cid], day: d }));
      continue;
    }

    if (typ === "a_55") {
      if (!spanAt) continue;
      for (const [key, row] of spanAt) {
        const ps = [...row.keys()].sort((a, b) => a - b);
        let run = 0, start = 0;
        const flush = () => {
          if (run > 3) {
            const fourAsTwoDoubles = run === 4
              && row.get(start) === 2 && row.get(start + 2) === 2
              && row.get(start) !== undefined;
            if (!fourAsTwoDoubles) {
              const [cid55, d55] = key.split("|");
              emit(`Run of ${run} consecutive periods for ${className(cid55)} on ${DAY_NAMES[Number(d55)] || d55} exceeds the 3-or-two-doubles rule`, { classIds: [cid55], day: Number(d55) });
            }
          }
        };
        for (let i = 0; i < ps.length; i++) {
          if (i === 0 || ps[i] !== ps[i - 1] + 1) { flush(); run = 1; start = ps[i]; }
          else run += 1;
        }
        flush();
      }
      continue;
    }

    if (typ === "a_84") {
      const perTeacherDay = new Map();
      for (const o of occs) {
        for (const p of o.positions) {
          for (const tid of (o.lesson.teacherIds || [])) {
            const key = `${tid}|${o.day}`;
            if (!perTeacherDay.has(key)) perTeacherDay.set(key, { mask: 0, lessons: new Set() });
            const rec = perTeacherDay.get(key);
            rec.mask = (rec.mask | (1 << p)) >>> 0;
            rec.lessons.add(o.lessonId);
          }
        }
      }
      for (const [key, rec] of perTeacherDay) {
        const n = popcount32(rec.mask >>> 0);
        if (p2v != null && n < p2v) continue;
        const run = longestRun(rec.mask, ppd);
        if (run > p1) {
          const [tid, d] = key.split("|");
          emit(`${teacherName(tid)} has a run of ${run} consecutive periods on ${DAY_NAMES[Number(d)] || d} (max ${p1})`, { lessonIds: [...rec.lessons], teacherIds: [tid], day: Number(d), classIds: allClassIds });
        }
      }
      continue;
    }

    if (typ === "a_29" || typ === "a_31" || typ === "a_38") {
      const perClass = new Map();
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        let acc = perClass.get(cid);
        if (!acc) perClass.set(cid, acc = { periods: 0, dayMask: 0, lessons: new Set(), perDay: new Map() });
        acc.lessons.add(...e.lessons);
        acc.periods += popcount32(e.all >>> 0);
        acc.dayMask |= 1 << d;
        acc.perDay.set(d, popcount32(e.all >>> 0));
      }
      for (const [cid, acc] of perClass) {
        if (typ === "a_29") {
          for (let d = 0; d < days; d++) {
            const n = acc.perDay.get(d) || 0;
            if (n < p1) emit(`${className(cid)} has only ${n} periods on ${DAY_NAMES[d] || d} (min ${p1} every day)`, { classIds: [cid], day: d, lessonIds: [...acc.lessons] });
          }
        } else {
          if (typ === "a_31" && acc.periods > p1) emit(`${className(cid)} has ${acc.periods} periods across all weeks/terms (max ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
          if (typ === "a_38" && acc.periods < p1) emit(`${className(cid)} has only ${acc.periods} periods across all weeks/terms (min ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_15" || typ === "a_16" || typ === "a_36") {
      const perSlot = new Map();
      for (const o of occs) {
        for (const p of o.positions) {
          const key = `${o.day}|${p}`;
          if (!perSlot.has(key)) perSlot.set(key, { n: 0, lessons: new Set() });
          const rec = perSlot.get(key);
          rec.n++;
          rec.lessons.add(o.lessonId);
        }
      }
      if (typ === "a_15") {
        for (const [key, rec] of perSlot) {
          if (rec.n > p1) {
            const [d, p] = key.split("|").map(Number);
            emit(`${rec.n} cards share ${DAY_NAMES[d] || d} ${periodLabel(p)} (max ${p1})`, { lessonIds: [...rec.lessons], classIds: allClassIds, teacherIds: allTeacherIds, day: d, period: p });
          }
        }
      } else if (perSlot.size) {
        let top = 0, topKey = null;
        for (const [key, rec] of perSlot) if (rec.n > top) { top = rec.n; topKey = key; }
        if (top < p1) {
          const [d, p] = topKey.split("|").map(Number);
          emit(`at most ${top} card(s) share one period (min ${p1} together; best ${DAY_NAMES[d] || d} ${periodLabel(p)})`, { lessonIds: allLessonIds, classIds: allClassIds, teacherIds: allTeacherIds, day: d, period: p });
        }
      }
      continue;
    }

    if (typ === "a_32" || typ === "a_33") {
      const banned = new Set();
      const pos = rel.positions;
      const addRange = (a, b) => { for (let p = a; p <= b; p++) banned.add(p); };
      if (Array.isArray(pos)) {
        for (const v of pos) { const n = parseInt(v, 10); if (Number.isFinite(n)) banned.add(n); }
      } else if (typeof pos === "string") {
        for (const tokRaw of pos.split(",")) {
          const tok = tokRaw.trim();
          if (!tok) continue;
          const range = tok.match(/^(\d+)\s*-\s*(\d+)$/);
          if (range) addRange(parseInt(range[1], 10), parseInt(range[2], 10));
          else { const n = parseInt(tok, 10); if (Number.isFinite(n)) banned.add(n); }
        }
      } else if (pos && typeof pos === "object") {
        const from = parseInt(pos.from, 10), to = parseInt(pos.to, 10);
        if (Number.isFinite(from) && Number.isFinite(to)) addRange(from, to);
      }
      if (banned.size) {
        const hits = [];
        for (const o of occs) {
          const startNum = (bellPeriods[o.startPos] ? bellPeriods[o.startPos].index : o.startPos + 1);
          const endNum = (bellPeriods[o.endPos] ? bellPeriods[o.endPos].index : o.endPos + 1);
          const probe = typ === "a_32" ? startNum : endNum;
          if (banned.has(probe)) hits.push(o);
        }
        hits.slice(p1).forEach(o =>
          emit(`${subjectName(o.lesson.subjectId)} ${typ === "a_32" ? "starts" : "ends"} on banned ${typ === "a_32" ? "start" : "end"} period ${periodLabel(typ === "a_32" ? o.startPos : o.endPos)} on ${DAY_NAMES[o.day] || o.day} (${hits.length} banned, ${p1} allowed)`,
            { lessonIds: [o.lessonId], classIds: o.lesson.classIds || [], teacherIds: o.lesson.teacherIds || [], day: o.day, period: typ === "a_32" ? o.startPos : o.endPos }));
      }
      continue;
    }

    if (typ === "a_59") {
      const perSlot = new Map();
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          const slotKey = `${d}|${p}`;
          let set = perSlot.get(slotKey);
          if (!set) perSlot.set(slotKey, set = new Set());
          set.add(cid);
        }
      }
      const scoped = new Set(allClassIds);
      let together = 0;
      const togetherSlots = [];
      for (const [key, set] of perSlot) if (scoped.size && set.size >= scoped.size) { together++; togetherSlots.push(key); }
      if (scoped.size && together < p1) emit(`all selected classes run together in only ${together} period(s) (min ${p1})`, { lessonIds: allLessonIds, classIds: allClassIds, teacherIds: allTeacherIds });
      continue;
    }

    if (typ === "a_75") {
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        let prev = -1;
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          if (prev >= 0 && p - prev < p1) emit(`${className(cid)} lessons on ${DAY_NAMES[d] || d} are only ${p - prev} period(s) apart (${periodLabel(prev)} and ${periodLabel(p)}, min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
          prev = p;
        }
      }
      continue;
    }

    if (typ === "a_77") {
      for (const [cid, w] of weekView) {
        const used = [];
        for (let d = 0; d < days; d++) if ((w.dayMask >> d) & 1) used.push(d);
        for (let i = 1; i < used.length; i++) {
          const free = used[i] - used[i - 1] - 1;
          if (free < p1) emit(`${className(cid)} has only ${free} free day(s) between ${DAY_NAMES[used[i - 1]]} and ${DAY_NAMES[used[i]]} (min ${p1})`, { classIds: [cid], day: used[i], lessonIds: [...w.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_49") {
      for (const { cid, d, e } of maskList) {
        if (!e.A) continue;
        const first = 31 - Math.clz32(e.A & -e.A);
        const last = 31 - Math.clz32(e.A);
        for (let p = first + 1; p < last; p++) {
          if (e.A & (1 << p)) continue;
          if (!(e.B & (1 << p))) emit(`gap at ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${className(cid)} is not filled by B`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
        }
      }
      continue;
    }

    if (typ === "a_56") {
      if (!subjAt) continue;
      for (const [key, row] of subjAt) {
        if (!row.size) continue;
        const ps = [...row.keys()].sort((a, b) => a - b);
        let run = 1, best = 1, prevP = ps[0], prevS = row.get(ps[0]);
        for (let i = 1; i < ps.length; i++) {
          const p = ps[i], subj = row.get(p);
          if (p === prevP + 1 && subj !== prevS) run += 1;
          else run = 1;
          if (run > best) best = run;
          prevP = p; prevS = subj;
        }
        if (best > p1) {
          const [cid, d] = key.split("|");
          emit(`run of ${best} consecutive periods with different subjects for ${className(cid)} on ${DAY_NAMES[Number(d)] || d} (max ${p1})`, { lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)), classIds: [cid], day: Number(d) });
        }
      }
      continue;
    }

    if (typ === "a_76") {
      for (const { cid, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const adjacent = (e.A << 1) & e.B | (e.B << 1) & e.A;
        for (let p = 0; p < ppd; p++) if ((adjacent >>> 0) & (1 << p)) emit(`A and B are adjacent on ${DAY_NAMES[d] || d} around ${periodLabel(p)} for ${className(cid)}`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
      }
      continue;
    }

    if (typ === "a_85" || typ === "a_81") {
      const perDay = new Map();
      for (const o of occs) {
        for (const p of o.positions) {
          const roomId = o.roomByPos.get(p);
          if (!roomId) continue;
          const value = typ === "a_81" ? roomId : buildingOfRoom.get(roomId);
          if (!value) continue;
          for (const cid of (o.lesson.classIds || [])) {
            const key = `${cid}|${o.day}`;
            let row = perDay.get(key);
            if (!row) perDay.set(key, row = new Map());
            row.set(p, value);
          }
        }
      }
      for (const [key, row] of perDay) {
        const ps = [...row.keys()].sort((a, b) => a - b);
        let changes = 0;
        const changeAt = [];
        for (let i = 1; i < ps.length; i++) {
          if (ps[i] === ps[i - 1] + 1 && row.get(ps[i]) !== row.get(ps[i - 1])) { changes++; changeAt.push(ps[i]); }
        }
        if (changes > p1) {
          const [cid, d] = key.split("|");
          changeAt.slice(0, changes - p1).forEach(p =>
            emit(`${className(cid)} changes ${typ === "a_81" ? "classroom" : "building"} ${changes} time(s) on ${DAY_NAMES[Number(d)] || d} (max ${p1}; change at ${periodLabel(p)})`, { classIds: [cid], day: Number(d), period: p, lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) }));
        }
      }
      continue;
    }

    if (typ === "a_54") {
      for (const { cid, d, e } of maskList) {
        if (!e.subj || !e.subj.size) continue;
        if (e.subj.size > p1) emit(`${className(cid)} has ${e.subj.size} different subjects on ${DAY_NAMES[d] || d} (max ${p1}): ${[...e.subj].map(subjectName).join(", ")}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_37") {
      for (const { cid, d, e } of maskList) {
        if (!e.all) continue;
        const run = longestRun(e.all, ppd);
        if (run > p1) emit(`${className(cid)} on ${DAY_NAMES[d] || d} has a combined run of ${run} consecutive periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_11") {
      for (const [cid, w] of weekView) {
        for (let d = 0; d + 1 < days; d++) {
          if ((w.dayMaskA >> d) & 1 && (w.dayMaskB >> (d + 1)) & 1) emit(`A on ${DAY_NAMES[d]} is followed by B on ${DAY_NAMES[d + 1]} for ${className(cid)}`, { classIds: [cid], day: d + 1, lessonIds: [...w.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_48") {
      const byClass = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const cid of (o.lesson.classIds || [])) {
          byClass.set(cid, ((byClass.get(cid) || 0) | wm) >>> 0);
        }
      }
      for (const [cid, wMask] of byClass) {
        if (!wMask) continue;
        const first = 31 - Math.clz32(wMask & -wMask);
        const last = 31 - Math.clz32(wMask);
        let run = 0;
        for (let w = first; w <= last; w++) {
          if ((wMask >>> w) & 1) { run = 0; continue; }
          run++;
          if (run > p1) emit(`${className(cid)} has a run of ${run} free weeks (max ${p1}; around week ${w + 1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
        }
      }
      continue;
    }

    if (typ === "a_57") {
      const byClassSlot = new Map();
      for (const o of occs) {
        const sm = sliceMaskOf(o.lesson);
        for (const p of o.positions) {
          for (const cid of (o.lesson.classIds || [])) {
            const key = `${cid}|${o.day}|${p}`;
            byClassSlot.set(key, ((byClassSlot.get(key) || 0) | sm) >>> 0);
          }
        }
      }
      for (const [key, sm] of byClassSlot) {
        const cnt = popcount32(sm);
        if (cnt > p1) {
          const [cid, d, p] = key.split("|");
          emit(`${className(cid)} ${DAY_NAMES[Number(d)] || d} ${periodLabel(Number(p))} is used in ${cnt} weeks/terms (max ${p1})`, { classIds: [cid], day: Number(d), period: Number(p), lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
        }
      }
      continue;
    }

    if (typ === "a_73") {
      const byClassDays = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const cid of (o.lesson.classIds || [])) {
          let set = byClassDays.get(cid);
          if (!set) byClassDays.set(cid, set = new Set());
          for (let w = 0; w < weekCount; w++) if ((wm >>> w) & 1) set.add(w * days + o.day);
        }
      }
      for (const [cid, set] of byClassDays) {
        if (set.size < 2) continue;
        const sorted = Array.from(set).sort((a, b) => a - b);
        for (let idx = 1; idx < sorted.length; idx++) {
          const gap = sorted[idx] - sorted[idx - 1] - 1;
          if (gap > p1) {
            const d = sorted[idx] % days;
            emit(`${className(cid)} has ${gap} free days between cards across weeks (max ${p1}; before ${DAY_NAMES[d] || d})`, { classIds: [cid], day: d, lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
          }
        }
      }
      continue;
    }

    if (typ === "a_40") {
      for (const { cid, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastA = 31 - Math.clz32(e.A);
        if (lastA > firstB) emit(`an A lesson falls after a B lesson on ${DAY_NAMES[d] || d} for ${className(cid)}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_41") {
      for (const [cid, w] of weekView) {
        if (w.minA === Infinity || w.minB === Infinity) continue;
        if (w.maxA > w.minB) emit(`an A lesson falls after a B lesson in the week for ${className(cid)}`, { classIds: [cid], lessonIds: [...w.lessons] });
      }
      continue;
    }

    if (typ === "a_42") {
      for (const [cid, w] of weekView) {
        if (!w.dayMaskA || !w.dayMaskB) continue;
        const firstB = 31 - Math.clz32(w.dayMaskB & -w.dayMaskB);
        const lastA = 31 - Math.clz32(w.dayMaskA);
        if (lastA > firstB) emit(`an A day falls after a B day in the week for ${className(cid)}`, { classIds: [cid], lessonIds: [...w.lessons] });
      }
      continue;
    }

    if (typ === "a_23") {
      for (const [cid, w] of weekView) {
        let best = 0, run = 0;
        for (let d = 0; d < days; d++) {
          if ((w.dayMask >> d) & 1) { run++; if (run > best) best = run; } else run = 0;
        }
        if (best > p1) emit(`${className(cid)} runs on ${best} consecutive days (max ${p1})`, { classIds: [cid], lessonIds: [...w.lessons] });
      }
      continue;
    }

    if (typ === "a_20") {
      for (const [cid, w] of weekView) {
        if (!w.dayMask) continue;
        const first = 31 - Math.clz32(w.dayMask & -w.dayMask);
        const last = 31 - Math.clz32(w.dayMask);
        let run = 0;
        for (let d = first; d <= last; d++) {
          if ((w.dayMask >> d) & 1) { run = 0; continue; }
          run++;
          if (run > p1) emit(`${className(cid)} has a run of ${run} free days between cards (max ${p1}; around ${DAY_NAMES[d] || d})`, { classIds: [cid], day: d, lessonIds: [...w.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_60") {
      const pos = rel.positions;
      let from = null, to = null;
      if (typeof pos === "string" && /^\d+-\d+$/.test(pos.trim())) {
        [from, to] = pos.trim().split("-").map(n => parseInt(n, 10));
      } else if (pos && typeof pos === "object") {
        from = parseInt(pos.from, 10); to = parseInt(pos.to, 10);
      }
      if (Number.isFinite(from) && Number.isFinite(to)) {
        for (const o of occs) {
          const startNum = bellPeriods[o.startPos] ? bellPeriods[o.startPos].index : o.startPos + 1;
          if (startNum < from || startNum > to) emit(`${subjectName(o.lesson.subjectId)} starts at ${periodLabel(o.startPos)} on ${DAY_NAMES[o.day] || o.day}, outside the allowed positions ${from}–${to}`, { lessonIds: [o.lessonId], classIds: o.lesson.classIds || [], teacherIds: o.lesson.teacherIds || [], day: o.day, period: o.startPos });
        }
      }
      continue;
    }

    if (typ === "a_71" || typ === "a_72") {
      // Per-class buckets (self-contained form until applyto scopes land):
      // a_71 caps emergency-tier periods/week, a_72 floors optimal-tier
      // periods/week including zero-placement buckets.
      const wantTier = typ === "a_71" ? "emergency" : "optimal";
      const expected = new Set();
      for (const l of matched) for (const cid of (l.classIds || [])) expected.add(cid);
      const perClass = new Map();
      for (const o of occs) {
        if (!o.roomId || _resolveRoomTierName(school, o.lesson, o.roomId) !== wantTier) continue;
        for (const cid of (o.lesson.classIds || [])) {
          if (!perClass.has(cid)) perClass.set(cid, { n: 0, lessons: new Set() });
          const rec = perClass.get(cid);
          rec.n += o.positions.length;
          rec.lessons.add(o.lessonId);
        }
      }
      for (const cid of expected) {
        const rec = perClass.get(cid);
        const n = rec ? rec.n : 0;
        if (typ === "a_71" && n > p1) emit(`${className(cid)} has ${n} periods in emergency classrooms (max ${p1})`, { classIds: [cid], lessonIds: rec ? [...rec.lessons] : [] });
        if (typ === "a_72" && n < p1) emit(`${className(cid)} has only ${n} periods in optimal classrooms (min ${p1})`, { classIds: [cid], lessonIds: rec ? [...rec.lessons] : allLessonIds.filter(id => (lessonsById.get(id)?.classIds || []).includes(cid)) });
      }
      continue;
    }

    // Ordering family — needs both sides.
    if (typ === "a_1") {
      let violations = 0;
      const badDays = [];
      for (const { cid, d, e } of maskList) {
        if (e.A && e.B) { violations++; badDays.push({ cid, d, e }); }
      }
      badDays.slice(p1).forEach(({ cid, d, e }) =>
        emit(`A and B run on the same day (${DAY_NAMES[d] || d}) for ${className(cid)} (${violations} such days, ${p1} allowed)`, { lessonIds: [...e.lessons], classIds: [cid], day: d }));
      continue;
    }
    if (typ === "a_22" || typ === "a_82" || typ === "a_83") {
      for (const { cid, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const firstA = 31 - Math.clz32(e.A & -e.A);
        const lastA = 31 - Math.clz32(e.A);
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastB = 31 - Math.clz32(e.B);
        if (typ === "a_22") {
          for (let pa = firstA; pa <= lastA; pa++) {
            if (!(e.A & (1 << pa))) continue;
            for (let pb = nextSetBit(e.B, pa + 1); pb >= 0 && pb < ppd; pb = nextSetBit(e.B, pb + 1)) {
              if (pb - pa <= p1 + 1) emit(`B starts ${pb - pa} period(s) after A on ${DAY_NAMES[d] || d} ${periodLabel(pb)} for ${className(cid)} (needs more than ${p1} empty period(s) between)`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: pb });
            }
          }
        } else if (typ === "a_82") {
          if (!(firstA < lastB)) emit(`no A lesson before a B lesson on ${DAY_NAMES[d] || d} for ${className(cid)}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_83") {
          if (!(lastB > firstA)) emit(`no B lesson after an A lesson on ${DAY_NAMES[d] || d} for ${className(cid)}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        }
      }
      continue;
    }
  }
  return violations;
}
