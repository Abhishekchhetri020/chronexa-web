import { seminarViolations } from "./seminars.js";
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
import { occurrenceSpan } from "./card_patterns.js";
import { normalizeApplyTo, compileTimeMap, relationSideMatchers } from "./relation_enforcer.js";

const ADV_GLOBAL_DEFAULT_TYPS = new Set([
  "a_15", "a_16", "a_36", "a_39", "a_43", "a_50", "a_51", "a_24", "a_25", "a_58", "a_79",
]);
function _defaultApplyTo(typ) {
  return typ === "a_61" ? "subjects"
    : ADV_GLOBAL_DEFAULT_TYPS.has(typ) ? "global" : typ === "a_84" ? "teachers" : "classes";
}
function _bucketsForOccurrence(school, rel, occ) {
  const scope = rel.applyto || rel.applyTo || _defaultApplyTo(rel.typ || "");
  const lesson = occ.lesson;
  const classIdsOf = lesson.classIds || [];
  const teachersOf = (lesson.teacherIds || []).filter(t => !(rel.teacherids || []).length || rel.teacherids.includes(t));
  const subj = lesson.subjectId;
  const gradeOf = (cid) => {
    const cls = (school.classes || []).find(c => c.id === cid);
    return String((cls && (cls.grade ?? cls._grade)) ?? "");
  };
  const classNameOf = (cid) => (school.classes || []).find(c => c.id === cid)?.name || cid;
  const teacherNameOf = (tid) => (school.teachers || []).find(t => t.id === tid)?.name || tid;
  const subjectNameOf = (sid) => (school.subjects || []).find(s => s.id === sid)?.name || sid;
  switch (scope) {
    case "global": return [{ key: "G", label: "All" }];
    case "teachers": return teachersOf.map(t => ({ key: `t:${t}`, label: teacherNameOf(t) }));
    case "subjects": return [{ key: `s:${subj}`, label: subjectNameOf(subj) }];
    case "subjects_classes": return classIdsOf.map(cid => ({ key: `${cid}:${subj}`, label: `${classNameOf(cid)} ${subjectNameOf(subj)}` }));
    case "teachers_classes": return teachersOf.flatMap(t => classIdsOf.map(cid => ({ key: `${t}:${cid}`, label: `${teacherNameOf(t)} · ${classNameOf(cid)}` })));
    case "teachers_grades": {
      const seen = new Set(), out = [];
      for (const t of teachersOf) for (const cid of classIdsOf) {
        const g = gradeOf(cid), k = `${t}:${g}`;
        if (!seen.has(k)) { seen.add(k); out.push({ key: k, label: `${teacherNameOf(t)} · Grade ${g}` }); }
      }
      return out;
    }
    case "grades": {
      const seen = new Set(), out = [];
      for (const cid of classIdsOf) {
        const g = gradeOf(cid);
        if (!seen.has(g)) { seen.add(g); out.push({ key: `g:${g}`, label: `Grade ${g}` }); }
      }
      return out;
    }
    case "groups": {
      const out = [];
      const groupById = new Map((school.groups || []).map(g => [g.id, g]));
      for (const cid of classIdsOf) {
        const gids = (lesson.groupIds || []).filter(gid => groupById.get(gid)?.classId === cid);
        if (gids.length) for (const gid of gids) out.push({ key: `${cid}:${gid}`, label: `${classNameOf(cid)} ${groupById.get(gid)?.name || gid}` });
        else out.push({ key: `${cid}:__entire__`, label: `${classNameOf(cid)} entire class` });
      }
      return out;
    }
    case "classrooms":
      return occ.roomId ? [{ key: `r:${occ.roomId}`, label: (school.classrooms || []).find(r => r.id === occ.roomId)?.name || occ.roomId }] : [];
    case "students":
      return (lesson.studentIds || []).map(sid => ({ key: `st:${sid}`, label: sid }));
    case "section_numbers": {
      const sec = lesson.sectionNumber ?? 0;
      return [{ key: `sec:${sec}`, label: `Section ${sec}` }];
    }
    case "subjects_section_numbers": {
      const sec = lesson.sectionNumber ?? 0;
      return [{ key: `${subj}:${sec}`, label: `${subjectNameOf(subj)} Section ${sec}` }];
    }
    case "lessons": return [{ key: lesson.id, label: subjectNameOf(subj) }];
    default: return classIdsOf.map(cid => ({ key: cid, label: classNameOf(cid) }));
  }
}

const ADV_NO_PARAM = new Set(["a_11", "a_30", "a_34", "a_49", "a_55", "a_60", "a_76", "a_63", "a_64"]);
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
  "a_63", "a_64", "a_28", "a_61", "a_86",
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
  a_28: "Max gaps per week (Israel)",
  a_61: "Max different sections",
  a_63: "Lessons cannot be faster with curriculum per week",
  a_64: "Lessons cannot be faster with curriculum per week (at the end of each day)",
  a_86: "Min free days between cards per all weeks",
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
  const violations = seminarViolations(school);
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
  const occurrencesByLesson = new Map();
  for (const card of (school.cards || [])) {
    const lesson = lessonsById.get(card.lessonId);
    if (!lesson) continue;
    const pos = posOfPeriod.get(card.period);
    if (pos == null) continue;
    if (card.span || lesson.cardPatterns?.length) {
      const span = occurrenceSpan(lesson, card);
      const positions = Array.from({ length: span }, (_, i) => posOfPeriod.get(card.period + i))
        .filter(p => p != null);
      const roomId = card.classroomId || lesson.preferredRoomId || (lesson.requiredRoomIds || [])[0] || null;
      if (!occurrencesByLesson.has(lesson.id)) occurrencesByLesson.set(lesson.id, []);
      occurrencesByLesson.get(lesson.id).push({
        lessonId: lesson.id, lesson, day: card.day, positions,
        startPos: pos, endPos: positions.at(-1), span, roomByPos: new Map(positions.map(p => [p, roomId])),
        roomId, firstCard: card,
      });
      continue;
    }
    const key = `${card.lessonId}|${card.day}`;
    if (!rowsByLessonDay.has(key)) rowsByLessonDay.set(key, []);
    rowsByLessonDay.get(key).push({
      pos, day: card.day, roomId: card.classroomId || null, card,
    });
  }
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
    const { isA, isB } = relationSideMatchers(school, rel);
    const hasB = (rel.subject2ids || []).length || (rel.class2ids || []).length || (rel.teacher2ids || []).length
      || (rel.classroom2ids || []).length || Object.keys(rel.optionsB || {}).length;
    for (const l of matched) {
      for (const o of (occurrencesByLesson.get(l.id) || [])) {
        let flag = flagOf(l);
        if (o.firstCard.span || l.cardPatterns?.length) {
          const occurrence = { ...l, periodsPerCard: o.span };
          const a = isA(occurrence);
          const b = hasB ? isB(occurrence) : bSet.size ? bSet.has(l.subjectId) : ADV_PAIR_TYPS.has(typ) && a;
          flag = (a ? 1 : 0) | (b ? 2 : 0);
        }
        if (flag) occs.push({ ...o, flag });
      }
    }
    if (!occs.length) continue;

    const label = LABELS[typ] || typ;
    const emit = (detail, { lessonIds = [], classIds = [], teacherIds = [], day = null, period = null } = {}) => {
      violations.push({ typ, label, severity: "hard", message: `${label} — ${detail}`, lessonIds, classIds, teacherIds, day, period });
    };
    const allLessonIds = [...new Set(occs.map(o => o.lessonId))];
    const allClassIds = [...new Set(occs.flatMap(o => o.lesson.classIds || []))];
    const allTeacherIds = [...new Set(occs.flatMap(o => o.lesson.teacherIds || []))];
    // Bucket key -> display label, for aggregate branches that loop by bucket.
    const bucketLabels = new Map();
    for (const o of occs) for (const bkt of _bucketsForOccurrence(school, rel, o)) if (!bucketLabels.has(bkt.key)) bucketLabels.set(bkt.key, bkt.label);
    for (const l of matched) for (const bkt of _bucketsForOccurrence(school, rel, { lesson: l, roomId: null })) if (!bucketLabels.has(bkt.key)) bucketLabels.set(bkt.key, bkt.label);
    const bucketLabel = (k) => bucketLabels.get(k) || k;

    // Per (class, day) masks, mirroring scoreAdvanced's build.
    const masks = new Map();
    const weekView = new Map();
    const spanAt = typ === "a_55" ? new Map() : null;
    const subjAt = typ === "a_56" ? new Map() : null;
    const touch = (key, bucket, day, label) => {
      let e = masks.get(key);
      if (!e) masks.set(key, e = { bucket, day, label, all: 0, A: 0, B: 0, subj: new Set(), lessons: new Set(), classIds: new Set() });
      return e;
    };
    const weekOf = (bk) => {
      let w = weekView.get(bk);
      if (!w) weekView.set(bk, w = { dayMask: 0, dayMaskA: 0, dayMaskB: 0, minA: Infinity, maxA: -Infinity, minB: Infinity, maxB: -Infinity, lessons: new Set() });
      return w;
    };
    const timeMapA = compileTimeMap(rel.positions, days, ppd);
    const timeMapB = compileTimeMap(rel.positions2, days, ppd);
    for (const o of occs) {
      const buckets = _bucketsForOccurrence(school, rel, o);
      if (!buckets.length) continue;
      for (const p of o.positions) {
        const bit = (1 << p) >>> 0;
        const hitA = (o.flag & 1) && (timeMapA[o.day] & bit) !== 0;
        const hitB = (o.flag & 2) && (timeMapB[o.day] & bit) !== 0;
        if (!hitA && !hitB) continue;
        for (const bkt of buckets) {
          const key = `${bkt.key}|${o.day}`;
          const e = touch(key, bkt.key, o.day, bkt.label);
          e.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) e.classIds.add(cid);
          e.all |= bit;
          if (hitA) e.A |= bit;
          if (hitB) e.B |= bit;
          e.subj.add(o.lesson.subjectId);
          if (spanAt || subjAt) {
            const m = (spanAt || subjAt).get(key) || new Map();
            (spanAt || subjAt).set(key, m);
            m.set(p, spanAt ? o.span : o.lesson.subjectId);
          }
          const w = weekOf(bkt.key);
          w.lessons.add(o.lessonId);
          const slotIdx = o.day * ppd + p;
          w.dayMask |= (1 << o.day);
          if (hitA) {
            w.dayMaskA |= (1 << o.day);
            if (slotIdx < w.minA) w.minA = slotIdx;
            if (slotIdx > w.maxA) w.maxA = slotIdx;
          }
          if (hitB) {
            w.dayMaskB |= (1 << o.day);
            if (slotIdx < w.minB) w.minB = slotIdx;
            if (slotIdx > w.maxB) w.maxB = slotIdx;
          }
        }
      }
    }
    const maskList = [...masks.values()]
      .map(e => ({ cid: e.bucket, label: e.label, d: e.day, e }));

    if (typ === "a_69" || typ === "a_70" || typ === "a_67" || typ === "a_68") {
      const byDay = typ === "a_69" || typ === "a_70";
      const countStart = typ === "a_69" || typ === "a_67";
      const countEnd = typ === "a_70" || typ === "a_68";
      const weekGaps = new Map();
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        const g = gapLengths(e.all, ppd, countStart, countEnd);
        const total = g.internal.reduce((a, b) => a + b, 0) + g.lead + g.trail;
        if (byDay) {
          if (total > p1) emit(`${label} on ${DAY_NAMES[d] || d} has ${total} gaps (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else {
          weekGaps.set(cid, (weekGaps.get(cid) || 0) + total);
        }
      }
      if (!byDay) for (const [cid, total] of weekGaps) if (total > p1) emit(`${bucketLabel(cid)} has ${total} gaps across the week (max ${p1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      continue;
    }

    if (typ === "a_18" || typ === "a_19") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        const first = 31 - Math.clz32(e.all & -e.all);
        const last = 31 - Math.clz32(e.all);
        const span = last - first + 1;
        if (typ === "a_18" && span < p1) emit(`${label} on ${DAY_NAMES[d] || d} spans only ${span} periods (min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        if (typ === "a_19" && span > p1) emit(`${label} on ${DAY_NAMES[d] || d} spans ${span} periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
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
        if (used > p1) emit(`${bucketLabel(cid)} uses ${used} different period numbers (max ${p1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      }
      continue;
    }

    if (typ === "a_21") {
      for (const { cid, label, d, e } of maskList) {
        if (e.A && e.B && (e.A & e.B)) {
          for (let p = 0; p < ppd; p++) if ((e.A & e.B) & (1 << p)) emit(`A and B both run on ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${label}`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
        }
      }
      continue;
    }

    if (typ === "a_4" || typ === "a_5" || typ === "a_6" || typ === "a_26" || typ === "a_27" || typ === "a_28") {
      const weekGaps = new Map();
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        const runs = internalGapRuns(e.all, ppd);
        const total = runs.reduce((a, b) => a + b, 0);
        if (typ === "a_4") {
          if (total > p1) emit(`${label} on ${DAY_NAMES[d] || d} has ${total} gap periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_5" || typ === "a_28") {
          weekGaps.set(cid, (weekGaps.get(cid) || 0) + total);
        } else if (typ === "a_6") {
          const run = longestRun(e.all, ppd);
          if (run > p1) emit(`${label} on ${DAY_NAMES[d] || d} has a run of ${run} consecutive periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_26") {
          for (const len of runs) if (len < p1) emit(`${label} on ${DAY_NAMES[d] || d} has a gap of ${len} period(s) (min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_27") {
          for (const len of runs) if (len > p1) emit(`${label} on ${DAY_NAMES[d] || d} has a gap of ${len} periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        }
      }
      if (typ === "a_5" || typ === "a_28") for (const [cid, total] of weekGaps) if (total > p1) emit(`${bucketLabel(cid)} has ${total} gap periods across the week (max ${p1})`, { classIds: [cid], lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
      continue;
    }

    if (typ === "a_50" || typ === "a_51") {
      const roomSet = new Set((rel.classroomids || rel.classrooms || []).filter(Boolean));
      if (!roomSet.size) continue;
      const perBucket = new Map();   // bk -> {label, n, lessons, classIds}
      const expected = new Map();    // bk -> label (incl. zero-placement buckets)
      for (const l of matched) for (const bkt of _bucketsForOccurrence(school, rel, { lesson: l, roomId: null })) if (!expected.has(bkt.key)) expected.set(bkt.key, bkt.label);
      for (const o of occs) {
        if (!o.roomId || !roomSet.has(o.roomId)) continue;
        let n = 0;
        for (const p of o.positions) {
          const bit = (1 << p) >>> 0;
          if (!(timeMapA[o.day] & bit)) continue;
          n++;
        }
        if (!n) continue;
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          if (!expected.has(bkt.key)) expected.set(bkt.key, bkt.label);
          let rec = perBucket.get(bkt.key);
          if (!rec) perBucket.set(bkt.key, rec = { label: bkt.label, n: 0, lessons: new Set(), classIds: new Set() });
          rec.n += n;
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
        }
      }
      if (typ === "a_50") {
        for (const [, rec] of perBucket) if (rec.n > p1) emit(`${rec.n} periods in the selected classrooms for ${rec.label} (max ${p1})`, { lessonIds: [...rec.lessons], classIds: [...rec.classIds], teacherIds: allTeacherIds });
      } else {
        for (const [bk, bl] of expected) {
          const rec = perBucket.get(bk);
          const n = rec ? rec.n : 0;
          if (n < p1) emit(`only ${n} periods in the selected classrooms for ${bl} (min ${p1})`, { lessonIds: rec ? [...rec.lessons] : allLessonIds, classIds: rec ? [...rec.classIds] : allClassIds, teacherIds: allTeacherIds });
        }
      }
      continue;
    }

    if (typ === "a_24" || typ === "a_25" || typ === "a_58" || typ === "a_79" ||
        typ === "a_39" || typ === "a_43") {
      const dayRooms = new Map();        // bk|day -> {label, set, lessons}
      const dayBuildings = new Map();    // bk|day -> {label, set, lessons}
      const weekRooms = new Map();       // bk -> {label, set, lessons}
      const weekBuildings = new Map();   // bk -> {label, set, lessons}
      const slotCount = new Map();       // bk|day|p -> {label, n|set, lessons}
      const gated = (o, p) => (timeMapA[o.day] & ((1 << p) >>> 0)) !== 0;
      const recFor = (map, key, label) => {
        let r = map.get(key);
        if (!r) map.set(key, r = { label, set: new Set(), lessons: new Set(), classIds: new Set() });
        return r;
      };
      for (const o of occs) {
        const buckets = _bucketsForOccurrence(school, rel, o);
        if (typ === "a_39" || typ === "a_43") {
          if (typ === "a_39" && !o.roomId) continue;
          for (const p of o.positions) {
            if (!gated(o, p)) continue;
            for (const bkt of buckets) {
              const key = `${bkt.key}|${o.day}|${p}`;
              let r = slotCount.get(key);
              if (!r) slotCount.set(key, r = { label: bkt.label, n: 0, set: new Set(), lessons: new Set(), classIds: new Set() });
              if (typ === "a_39") r.set.add(o.roomId);
              else r.n += (o.lesson.teacherIds || []).length;
              r.lessons.add(o.lessonId);
              for (const cid of (o.lesson.classIds || [])) r.classIds.add(cid);
            }
          }
          continue;
        }
        if (!o.roomId) continue;
        for (const p of o.positions) {
          if (!gated(o, p)) continue;
          for (const bkt of buckets) {
            if (typ === "a_24" || typ === "a_25") {
              const rd = recFor(dayRooms, `${bkt.key}|${o.day}`, bkt.label);
              rd.set.add(o.roomId); rd.lessons.add(o.lessonId);
              for (const cid of (o.lesson.classIds || [])) rd.classIds.add(cid);
              const rw = recFor(weekRooms, bkt.key, bkt.label);
              rw.set.add(o.roomId); rw.lessons.add(o.lessonId);
              for (const cid of (o.lesson.classIds || [])) rw.classIds.add(cid);
            } else {
              const b = buildingOfRoom.get(o.roomId);
              if (!b) continue;
              const bd = recFor(dayBuildings, `${bkt.key}|${o.day}`, bkt.label);
              bd.set.add(b); bd.lessons.add(o.lessonId);
              for (const cid of (o.lesson.classIds || [])) bd.classIds.add(cid);
              const bw = recFor(weekBuildings, bkt.key, bkt.label);
              bw.set.add(b); bw.lessons.add(o.lessonId);
              for (const cid of (o.lesson.classIds || [])) bw.classIds.add(cid);
            }
          }
        }
      }
      if (typ === "a_24") {
        for (const [key, r] of dayRooms) if (r.set.size > p1) { const d = Number(key.split("|").pop()); emit(`${r.set.size} different rooms used on ${DAY_NAMES[d] || d} for ${r.label} (max ${p1})`, { lessonIds: [...r.lessons], classIds: [...r.classIds], day: d }); }
      } else if (typ === "a_25") {
        for (const [, r] of weekRooms) if (r.set.size > p1) emit(`${r.set.size} different rooms used across the week for ${r.label} (max ${p1})`, { lessonIds: [...r.lessons], classIds: [...r.classIds] });
      } else if (typ === "a_58") {
        for (const [key, r] of dayBuildings) if (r.set.size > p1) { const d = Number(key.split("|").pop()); emit(`${r.set.size} different buildings used on ${DAY_NAMES[d] || d} for ${r.label} (max ${p1})`, { lessonIds: [...r.lessons], classIds: [...r.classIds], day: d }); }
      } else if (typ === "a_79") {
        for (const [, r] of weekBuildings) if (r.set.size > p1) emit(`${r.set.size} different buildings used across the week for ${r.label} (max ${p1})`, { lessonIds: [...r.lessons], classIds: [...r.classIds] });
      } else {
        for (const [key, r] of slotCount) {
          const n = typ === "a_39" ? r.set.size : r.n;
          if (n > p1) {
            const parts = key.split("|");
            const d = Number(parts[parts.length - 2]), p = Number(parts[parts.length - 1]);
            emit(`${n} ${typ === "a_39" ? "classrooms" : "teachers"} active on ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${r.label} (max ${p1})`, { lessonIds: [...r.lessons], classIds: [...r.classIds], day: d, period: p });
          }
        }
      }
      continue;
    }

    if (typ === "a_80") {
      const roomsByBucket = new Map();
      for (const o of occs) {
        if (!o.roomId) continue;
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          let rec = roomsByBucket.get(bkt.key);
          if (!rec) roomsByBucket.set(bkt.key, rec = { label: bkt.label, set: new Set(), lessons: new Set(), classIds: new Set() });
          rec.set.add(o.roomId);
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
        }
      }
      for (const [, rec] of roomsByBucket) if (rec.set.size > p1) emit(`${rec.label} uses ${rec.set.size} different rooms across all weeks/terms (max ${p1}): ${[...rec.set].map(roomName).join(", ")}`, { classIds: [...rec.classIds], lessonIds: [...rec.lessons] });
      continue;
    }

    if (typ === "a_7") {
      const perClass = new Map();
      for (const { cid, label, d, e } of maskList) {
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
          if (used > p1) emit(`${bucketLabel(cid)} has a lesson on ${periodLabel(p)} on ${used} days (max ${p1})`, { classIds: [cid], day: null, period: p, lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) });
        }
      }
      continue;
    }

    if (typ === "a_8") {
      const byBucketPeriod = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const p of o.positions) {
          const bit = (1 << p) >>> 0;
          if (!(timeMapA[o.day] & bit)) continue;
          for (const bkt of _bucketsForOccurrence(school, rel, o)) {
            const key = `${bkt.key}|${p}`;
            let rec = byBucketPeriod.get(key);
            if (!rec) byBucketPeriod.set(key, rec = { label: bkt.label, p, set: new Set(), lessons: new Set(), classIds: new Set() });
            rec.lessons.add(o.lessonId);
            for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
            for (let w = 0; w < weekCount; w++) if ((wm >>> w) & 1) rec.set.add(w * days + o.day);
          }
        }
      }
      for (const [, rec] of byBucketPeriod) {
        if (rec.set.size > p1) emit(`${rec.label} has a lesson on ${periodLabel(rec.p)} on ${rec.set.size} days across all weeks (max ${p1})`, { classIds: [...rec.classIds], period: rec.p, lessonIds: [...rec.lessons] });
      }
      continue;
    }

    if (typ === "a_30") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.A) continue;
        if (!e.B) {
          emit(`A lesson runs on ${DAY_NAMES[d] || d} for ${label} with no B lesson that day`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
          continue;
        }
        for (let p = 0; p < ppd; p++) {
          if (!(e.A & (1 << p))) continue;
          const laterB = e.B & ~((1 << (p + 1)) - 1);
          if (!laterB) emit(`A lesson on ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${label} has no B lesson after it that day`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
        }
      }
      continue;
    }

    if (typ === "a_34") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const firstA = 31 - Math.clz32(e.A & -e.A);
        const lastA = 31 - Math.clz32(e.A);
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastB = 31 - Math.clz32(e.B);
        const aFullyBefore = lastA < firstB;
        const bFullyBefore = lastB < firstA;
        if (!aFullyBefore && !bFullyBefore) emit(`A and B interleave on ${DAY_NAMES[d] || d} for ${label}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_0" || typ === "a_9" || typ === "a_3" ||
        typ === "a_10" || typ === "a_12" || typ === "a_13") {
      const perClass = new Map();
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        let acc = perClass.get(cid);
        if (!acc) perClass.set(cid, acc = { dayMask: 0, periods: 0, lessons: new Set() });
        acc.lessons.add(...e.lessons);
        acc.dayMask |= (1 << d);
        acc.periods += popcount32(e.all >>> 0);
        if (typ === "a_3" || typ === "a_10") {
          const n = popcount32(e.all >>> 0);
          if (typ === "a_3" && n < p1) emit(`${label} has only ${n} periods on ${DAY_NAMES[d] || d} (min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
          if (typ === "a_10" && n > p1) emit(`${label} has ${n} periods on ${DAY_NAMES[d] || d} (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        }
      }
      for (const [cid, acc] of perClass) {
        const usedDays = popcount32(acc.dayMask >>> 0);
        if (typ === "a_0" && usedDays > p1) emit(`${bucketLabel(cid)} runs on ${usedDays} days (max ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        if (typ === "a_9" && usedDays < p1) emit(`${bucketLabel(cid)} runs on only ${usedDays} days (min ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        if (typ === "a_12" && acc.periods < p1) emit(`${bucketLabel(cid)} has only ${acc.periods} periods in the week (min ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        if (typ === "a_13" && acc.periods > p1) emit(`${bucketLabel(cid)} has ${acc.periods} periods in the week (max ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
      }
      continue;
    }

    if (typ === "a_74" || typ === "a_78") {
      const distinctByBucket = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        const gatedAny = o.positions.some(p => (timeMapA[o.day] & ((1 << p) >>> 0)) !== 0);
        if (!gatedAny) continue;
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          let rec = distinctByBucket.get(bkt.key);
          if (!rec) distinctByBucket.set(bkt.key, rec = { label: bkt.label, set: new Set(), lessons: new Set(), classIds: new Set() });
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
          for (let w = 0; w < weekCount; w++) {
            if (!((wm >>> w) & 1)) continue;
            rec.set.add(typ === "a_74" ? w * days + o.day : o.day);
          }
        }
      }
      for (const [, rec] of distinctByBucket) {
        if (rec.set.size > p1) emit(typ === "a_74"
          ? `${rec.label} runs on ${rec.set.size} days across all weeks (max ${p1})`
          : `${rec.label} uses ${rec.set.size} different weekdays across all weeks (max ${p1})`,
          { classIds: [...rec.classIds], lessonIds: [...rec.lessons] });
      }
      continue;
    }

    if (typ === "a_14") {
      const bad = [];
      for (const { cid, label, d, e } of maskList) {
        if (!e.A && !e.B) continue;
        if (e.A !== e.B) bad.push({ cid, d, e });
      }
      bad.slice(p1).forEach(({ cid, d, e }) =>
        emit(`A and B positions differ on ${DAY_NAMES[d] || d} for ${bucketLabel(cid)} (${bad.length} differing days, ${p1} allowed)`, { lessonIds: [...e.lessons], classIds: [cid], day: d }));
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
              emit(`Run of ${run} consecutive periods for ${bucketLabel(cid55)} on ${DAY_NAMES[Number(d55)] || d55} exceeds the 3-or-two-doubles rule`, { classIds: [cid55], day: Number(d55) });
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
      // Per bucket-day masks (default scope is teachers: fatigue rule).
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        const n = popcount32(e.all >>> 0);
        if (p2v != null && n < p2v) continue;
        const run = longestRun(e.all, ppd);
        if (run > p1) {
          const tids = [...new Set([...e.lessons].flatMap(id => lessonsById.get(id)?.teacherIds || []))];
          emit(`${label} has a run of ${run} consecutive periods on ${DAY_NAMES[d] || d} (max ${p1})`, { lessonIds: [...e.lessons], teacherIds: tids, day: d, classIds: [...e.classIds] });
        }
      }
      continue;
    }

    if (typ === "a_29" || typ === "a_31" || typ === "a_38") {
      const perClass = new Map();
      for (const { cid, label, d, e } of maskList) {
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
            if (n < p1) emit(`${bucketLabel(cid)} has only ${n} periods on ${DAY_NAMES[d] || d} (min ${p1} every day)`, { classIds: [cid], day: d, lessonIds: [...acc.lessons] });
          }
        } else {
          if (typ === "a_31" && acc.periods > p1) emit(`${bucketLabel(cid)} has ${acc.periods} periods across all weeks/terms (max ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
          if (typ === "a_38" && acc.periods < p1) emit(`${bucketLabel(cid)} has only ${acc.periods} periods across all weeks/terms (min ${p1})`, { classIds: [cid], lessonIds: [...acc.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_15" || typ === "a_16" || typ === "a_36") {
      const perSlot = new Map();
      const topByBucket = new Map();
      for (const o of occs) {
        for (const p of o.positions) {
          const bit = (1 << p) >>> 0;
          if (timeMapA[o.day] !== undefined && !(timeMapA[o.day] & bit)) continue;
          for (const bkt of _bucketsForOccurrence(school, rel, o)) {
            const key = `${bkt.key}|${o.day}|${p}`;
            if (!perSlot.has(key)) perSlot.set(key, { n: 0, lessons: new Set(), label: bkt.label });
            const rec = perSlot.get(key);
            rec.n++;
            rec.lessons.add(o.lessonId);
            if (rec.n > (topByBucket.get(bkt.key)?.top || 0)) topByBucket.set(bkt.key, { top: rec.n, key });
          }
        }
      }
      if (typ === "a_15") {
        for (const [key, rec] of perSlot) {
          if (rec.n > p1) {
            const [, d, p] = key.split("|");
            emit(`${rec.n} cards share ${DAY_NAMES[Number(d)] || d} ${periodLabel(Number(p))} for ${rec.label} (max ${p1})`, { lessonIds: [...rec.lessons], classIds: allClassIds, teacherIds: allTeacherIds, day: Number(d), period: Number(p) });
          }
        }
      } else if (perSlot.size) {
        const expected = new Set();
        for (const o of occs) for (const bkt of _bucketsForOccurrence(school, rel, o)) expected.add(bkt.key);
        for (const bk of expected) {
          const topRec = topByBucket.get(bk);
          const top = topRec ? topRec.top : 0;
          if (top < p1) {
            const [, d, p] = (topRec ? topRec.key : `${bk}|0|0`).split("|");
            emit(`at most ${top} card(s) share one period for ${bk} (min ${p1} together; best ${DAY_NAMES[Number(d)] || d} ${periodLabel(Number(p))})`, { lessonIds: allLessonIds, classIds: allClassIds, teacherIds: allTeacherIds, day: Number(d), period: Number(p) });
          }
        }
      }
      continue;
    }

    if (typ === "a_32" || typ === "a_33") {
      // Banned cells: bitstring positions are the checked (banned) cells;
      // list/range positions name banned 1-based periods on every day.
      const bannedMasks = (() => {
        const pos = rel.positions;
        if (typeof pos === "string" && /^[01]+$/.test(pos.trim()) && pos.trim().length >= ppd) {
          return compileTimeMap(pos, days, ppd);
        }
        const out = new Uint32Array(Math.max(1, days));
        const addPeriod = (n) => { if (Number.isFinite(n) && n >= 1 && n <= ppd) { const b = (1 << (n - 1)) >>> 0; for (let d = 0; d < days; d++) out[d] |= b; } };
        if (Array.isArray(pos)) pos.forEach(v => addPeriod(parseInt(v, 10)));
        else if (typeof pos === "string") {
          for (const tokRaw of pos.split(",")) {
            const tok = tokRaw.trim();
            if (!tok) continue;
            const range = tok.match(/^(\d+)\s*-\s*(\d+)$/);
            if (range) { for (let p = parseInt(range[1], 10); p <= parseInt(range[2], 10); p++) addPeriod(p); }
            else addPeriod(parseInt(tok, 10));
          }
        } else if (pos && typeof pos === "object") {
          const from = parseInt(pos.from, 10), to = parseInt(pos.to, 10);
          if (Number.isFinite(from) && Number.isFinite(to)) for (let p = from; p <= to; p++) addPeriod(p);
        }
        return out;
      })();
      if (bannedMasks.some(m => m)) {
        const hits = [];
        for (const o of occs) {
          const probePos = typ === "a_32" ? o.startPos : o.endPos;
          if (bannedMasks[o.day] & (1 << probePos)) hits.push(o);
        }
        hits.slice(p1).forEach(o =>
          emit(`${subjectName(o.lesson.subjectId)} ${typ === "a_32" ? "starts" : "ends"} on banned ${typ === "a_32" ? "start" : "end"} period ${periodLabel(typ === "a_32" ? o.startPos : o.endPos)} on ${DAY_NAMES[o.day] || o.day} (${hits.length} banned, ${p1} allowed)`,
            { lessonIds: [o.lessonId], classIds: o.lesson.classIds || [], teacherIds: o.lesson.teacherIds || [], day: o.day, period: typ === "a_32" ? o.startPos : o.endPos }));
      }
      continue;
    }

    if (typ === "a_59") {
      const perSlot = new Map();
      for (const { cid, label, d, e } of maskList) {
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
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        let prev = -1;
        for (let p = 0; p < ppd; p++) {
          if (!(e.all & (1 << p))) continue;
          if (prev >= 0 && p - prev < p1) emit(`${label} lessons on ${DAY_NAMES[d] || d} are only ${p - prev} period(s) apart (${periodLabel(prev)} and ${periodLabel(p)}, min ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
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
          if (free < p1) emit(`${bucketLabel(cid)} has only ${free} free day(s) between ${DAY_NAMES[used[i - 1]]} and ${DAY_NAMES[used[i]]} (min ${p1})`, { classIds: [cid], day: used[i], lessonIds: [...w.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_49") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.A) continue;
        const first = 31 - Math.clz32(e.A & -e.A);
        const last = 31 - Math.clz32(e.A);
        for (let p = first + 1; p < last; p++) {
          if (e.A & (1 << p)) continue;
          if (!(e.B & (1 << p))) emit(`gap at ${DAY_NAMES[d] || d} ${periodLabel(p)} for ${label} is not filled by B`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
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
          emit(`run of ${best} consecutive periods with different subjects for ${bucketLabel(cid)} on ${DAY_NAMES[Number(d)] || d} (max ${p1})`, { lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)), classIds: [cid], day: Number(d) });
        }
      }
      continue;
    }

    if (typ === "a_76") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const adjacent = (e.A << 1) & e.B | (e.B << 1) & e.A;
        for (let p = 0; p < ppd; p++) if ((adjacent >>> 0) & (1 << p)) emit(`A and B are adjacent on ${DAY_NAMES[d] || d} around ${periodLabel(p)} for ${label}`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: p });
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
            emit(`${bucketLabel(cid)} changes ${typ === "a_81" ? "classroom" : "building"} ${changes} time(s) on ${DAY_NAMES[Number(d)] || d} (max ${p1}; change at ${periodLabel(p)})`, { classIds: [cid], day: Number(d), period: p, lessonIds: allLessonIds.filter(id => (lessonsById.get(id).classIds || []).includes(cid)) }));
        }
      }
      continue;
    }

    if (typ === "a_54") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.subj || !e.subj.size) continue;
        if (e.subj.size > p1) emit(`${label} has ${e.subj.size} different subjects on ${DAY_NAMES[d] || d} (max ${p1}): ${[...e.subj].map(subjectName).join(", ")}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_37") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.all) continue;
        const run = longestRun(e.all, ppd);
        if (run > p1) emit(`${label} on ${DAY_NAMES[d] || d} has a combined run of ${run} consecutive periods (max ${p1})`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_11") {
      for (const [cid, w] of weekView) {
        for (let d = 0; d + 1 < days; d++) {
          if ((w.dayMaskA >> d) & 1 && (w.dayMaskB >> (d + 1)) & 1) emit(`A on ${DAY_NAMES[d]} is followed by B on ${DAY_NAMES[d + 1]} for ${bucketLabel(cid)}`, { classIds: [cid], day: d + 1, lessonIds: [...w.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_48") {
      const byBucket = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          let rec = byBucket.get(bkt.key);
          if (!rec) byBucket.set(bkt.key, rec = { label: bkt.label, wMask: 0, lessons: new Set(), classIds: new Set() });
          rec.wMask = (rec.wMask | wm) >>> 0;
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
        }
      }
      for (const [, rec] of byBucket) {
        const wMask = rec.wMask;
        if (!wMask) continue;
        const first = 31 - Math.clz32(wMask & -wMask);
        const last = 31 - Math.clz32(wMask);
        let run = 0;
        for (let w = first; w <= last; w++) {
          if ((wMask >>> w) & 1) { run = 0; continue; }
          run++;
          if (run > p1) emit(`${rec.label} has a run of ${run} free weeks (max ${p1}; around week ${w + 1})`, { classIds: [...rec.classIds], lessonIds: [...rec.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_57") {
      const byBucketSlot = new Map();
      for (const o of occs) {
        const sm = sliceMaskOf(o.lesson);
        for (const p of o.positions) {
          const bit = (1 << p) >>> 0;
          if (!(timeMapA[o.day] & bit)) continue;
          for (const bkt of _bucketsForOccurrence(school, rel, o)) {
            const key = `${bkt.key}|${o.day}|${p}`;
            let rec = byBucketSlot.get(key);
            if (!rec) byBucketSlot.set(key, rec = { label: bkt.label, sm: 0, lessons: new Set(), classIds: new Set() });
            rec.sm = (rec.sm | sm) >>> 0;
            rec.lessons.add(o.lessonId);
            for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
          }
        }
      }
      for (const [key, rec] of byBucketSlot) {
        const cnt = popcount32(rec.sm);
        if (cnt > p1) {
          const parts = key.split("|");
          const d = Number(parts[parts.length - 2]), p = Number(parts[parts.length - 1]);
          emit(`${rec.label} ${DAY_NAMES[d] || d} ${periodLabel(p)} is used in ${cnt} weeks/terms (max ${p1})`, { classIds: [...rec.classIds], day: d, period: p, lessonIds: [...rec.lessons] });
        }
      }
      continue;
    }

    if (typ === "a_73") {
      const byBucketDays = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        const gatedAny = o.positions.some(p => (timeMapA[o.day] & ((1 << p) >>> 0)) !== 0);
        if (!gatedAny) continue;
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          let rec = byBucketDays.get(bkt.key);
          if (!rec) byBucketDays.set(bkt.key, rec = { label: bkt.label, set: new Set(), lessons: new Set(), classIds: new Set() });
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
          for (let w = 0; w < weekCount; w++) if ((wm >>> w) & 1) rec.set.add(w * days + o.day);
        }
      }
      for (const [, rec] of byBucketDays) {
        if (rec.set.size < 2) continue;
        const sorted = Array.from(rec.set).sort((a, b) => a - b);
        for (let idx = 1; idx < sorted.length; idx++) {
          const gap = sorted[idx] - sorted[idx - 1] - 1;
          if (gap > p1) {
            const d = sorted[idx] % days;
            emit(`${rec.label} has ${gap} free days between cards across weeks (max ${p1}; before ${DAY_NAMES[d] || d})`, { classIds: [...rec.classIds], day: d, lessonIds: [...rec.lessons] });
          }
        }
      }
      continue;
    }

    if (typ === "a_86") {
      const byBucketDays86 = new Map();
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        const gatedAny = o.positions.some(p => (timeMapA[o.day] & ((1 << p) >>> 0)) !== 0);
        if (!gatedAny) continue;
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          let rec = byBucketDays86.get(bkt.key);
          if (!rec) byBucketDays86.set(bkt.key, rec = { label: bkt.label, set: new Set(), lessons: new Set(), classIds: new Set() });
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
          for (let w = 0; w < weekCount; w++) if ((wm >>> w) & 1) rec.set.add(w * days + o.day);
        }
      }
      for (const [, rec] of byBucketDays86) {
        if (rec.set.size < 2) continue;
        const sorted = Array.from(rec.set).sort((a, b) => a - b);
        for (let idx = 1; idx < sorted.length; idx++) {
          const free = sorted[idx] - sorted[idx - 1] - 1;
          if (free < p1) {
            const d = sorted[idx] % days;
            emit(`${rec.label} has only ${free} free day(s) between cards across weeks (min ${p1}; before ${DAY_NAMES[d] || d})`, { classIds: [...rec.classIds], day: d, lessonIds: [...rec.lessons] });
          }
        }
      }
      continue;
    }

    if (typ === "a_63" || typ === "a_64") {
      const classesBySubject = new Map();
      for (const l of matched) {
        let set = classesBySubject.get(l.subjectId);
        if (!set) classesBySubject.set(l.subjectId, set = new Set());
        for (const cid of (l.classIds || [])) set.add(cid);
      }
      const occList = [];
      for (const o of occs) {
        const wm = weekMaskOf(o.lesson);
        for (const p of o.positions) {
          if (!((timeMapA[o.day] & ((1 << p) >>> 0)) !== 0)) continue;
          for (let w = 0; w < weekCount; w++) {
            if (!((wm >>> w) & 1)) continue;
            for (const cid of (o.lesson.classIds || [])) {
              occList.push({ t: w * days + o.day, subj: o.lesson.subjectId, cid, lessonId: o.lessonId });
            }
          }
        }
      }
      occList.sort((x, y2) => x.t - y2.t);
      const checkpoints = [];
      if (typ === "a_64") for (let t = 0; t < weekCount * days; t++) checkpoints.push(t);
      else for (let w = 0; w < weekCount; w++) checkpoints.push((w + 1) * days - 1);
      for (const [subj, classSet] of classesBySubject) {
        if (classSet.size < 2) continue;
        const counts = new Map();
        for (const cid of classSet) counts.set(cid, 0);
        let ptr = 0;
        const mine = occList.filter(o2 => o2.subj === subj);
        for (const cp of checkpoints) {
          while (ptr < mine.length && mine[ptr].t <= cp) {
            const o2 = mine[ptr++];
            counts.set(o2.cid, (counts.get(o2.cid) || 0) + 1);
          }
          let hi = -Infinity, lo = Infinity, hiCid = null;
          for (const [cid, v] of counts) { if (v > hi) { hi = v; hiCid = cid; } if (v < lo) lo = v; }
          const spread = hi - lo;
          if (spread > p1) {
            const d = cp % days;
            emit(`${subjectName(subj)} pacing diverges by ${spread} lessons at ${typ === "a_64" ? `end of ${DAY_NAMES[d] || d}` : `week end`} (${className(hiCid)} ahead; max lead ${p1})`,
              { classIds: [...classSet], day: d, lessonIds: allLessonIds.filter(id => (lessonsById.get(id)?.classIds || []).some(c => classSet.has(c))) });
          }
        }
      }
      continue;
    }

    if (typ === "a_61") {
      const bySubject61 = new Map();
      for (const o of occs) {
        const gatedAny = o.positions.some(p => (timeMapA[o.day] & ((1 << p) >>> 0)) !== 0);
        if (!gatedAny) continue;
        let rec = bySubject61.get(o.lesson.subjectId);
        if (!rec) bySubject61.set(o.lesson.subjectId, rec = { classes: new Set(), lessons: new Set() });
        rec.lessons.add(o.lessonId);
        for (const cid of (o.lesson.classIds || [])) rec.classes.add(cid);
      }
      for (const [subj, rec] of bySubject61) {
        if (rec.classes.size > p1) emit(`${subjectName(subj)} spans ${rec.classes.size} different sections (max ${p1})`, { classIds: [...rec.classes], lessonIds: [...rec.lessons] });
      }
      continue;
    }

    if (typ === "a_40") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastA = 31 - Math.clz32(e.A);
        if (lastA > firstB) emit(`an A lesson falls after a B lesson on ${DAY_NAMES[d] || d} for ${label}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
      }
      continue;
    }

    if (typ === "a_41") {
      for (const [cid, w] of weekView) {
        if (w.minA === Infinity || w.minB === Infinity) continue;
        if (w.maxA > w.minB) emit(`an A lesson falls after a B lesson in the week for ${bucketLabel(cid)}`, { classIds: [cid], lessonIds: [...w.lessons] });
      }
      continue;
    }

    if (typ === "a_42") {
      for (const [cid, w] of weekView) {
        if (!w.dayMaskA || !w.dayMaskB) continue;
        const firstB = 31 - Math.clz32(w.dayMaskB & -w.dayMaskB);
        const lastA = 31 - Math.clz32(w.dayMaskA);
        if (lastA > firstB) emit(`an A day falls after a B day in the week for ${bucketLabel(cid)}`, { classIds: [cid], lessonIds: [...w.lessons] });
      }
      continue;
    }

    if (typ === "a_23") {
      for (const [cid, w] of weekView) {
        let best = 0, run = 0;
        for (let d = 0; d < days; d++) {
          if ((w.dayMask >> d) & 1) { run++; if (run > best) best = run; } else run = 0;
        }
        if (best > p1) emit(`${bucketLabel(cid)} runs on ${best} consecutive days (max ${p1})`, { classIds: [cid], lessonIds: [...w.lessons] });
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
          if (run > p1) emit(`${bucketLabel(cid)} has a run of ${run} free days between cards (max ${p1}; around ${DAY_NAMES[d] || d})`, { classIds: [cid], day: d, lessonIds: [...w.lessons] });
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
      // Per bucket: a_71 caps emergency-tier periods/week, a_72 floors
      // optimal-tier periods/week including zero-placement buckets.
      const wantTier = typ === "a_71" ? "emergency" : "optimal";
      const expected = new Map();
      for (const l of matched) for (const bkt of _bucketsForOccurrence(school, rel, { lesson: l, roomId: null })) if (!expected.has(bkt.key)) expected.set(bkt.key, bkt.label);
      const perBucket = new Map();
      for (const o of occs) {
        if (!o.roomId || _resolveRoomTierName(school, o.lesson, o.roomId) !== wantTier) continue;
        let n = 0;
        for (const p of o.positions) {
          if (!(timeMapA[o.day] & ((1 << p) >>> 0))) continue;
          n++;
        }
        if (!n) continue;
        for (const bkt of _bucketsForOccurrence(school, rel, o)) {
          if (!expected.has(bkt.key)) expected.set(bkt.key, bkt.label);
          let rec = perBucket.get(bkt.key);
          if (!rec) perBucket.set(bkt.key, rec = { n: 0, lessons: new Set(), classIds: new Set() });
          rec.n += n;
          rec.lessons.add(o.lessonId);
          for (const cid of (o.lesson.classIds || [])) rec.classIds.add(cid);
        }
      }
      for (const [bk, bl] of expected) {
        const rec = perBucket.get(bk);
        const n = rec ? rec.n : 0;
        if (typ === "a_71" && n > p1) emit(`${bl} has ${n} periods in emergency classrooms (max ${p1})`, { classIds: rec ? [...rec.classIds] : [], lessonIds: rec ? [...rec.lessons] : [] });
        if (typ === "a_72" && n < p1) emit(`${bl} has only ${n} periods in optimal classrooms (min ${p1})`, { classIds: rec ? [...rec.classIds] : allClassIds, lessonIds: rec ? [...rec.lessons] : allLessonIds });
      }
      continue;
    }

    // Ordering family — needs both sides.
    if (typ === "a_1") {
      let violations = 0;
      const badDays = [];
      for (const { cid, label, d, e } of maskList) {
        if (e.A && e.B) { violations++; badDays.push({ cid, d, e }); }
      }
      badDays.slice(p1).forEach(({ cid, d, e }) =>
        emit(`A and B run on the same day (${DAY_NAMES[d] || d}) for ${label} (${violations} such days, ${p1} allowed)`, { lessonIds: [...e.lessons], classIds: [cid], day: d }));
      continue;
    }
    if (typ === "a_22" || typ === "a_82" || typ === "a_83") {
      for (const { cid, label, d, e } of maskList) {
        if (!e.A || !e.B) continue;
        const firstA = 31 - Math.clz32(e.A & -e.A);
        const lastA = 31 - Math.clz32(e.A);
        const firstB = 31 - Math.clz32(e.B & -e.B);
        const lastB = 31 - Math.clz32(e.B);
        if (typ === "a_22") {
          for (let pa = firstA; pa <= lastA; pa++) {
            if (!(e.A & (1 << pa))) continue;
            for (let pb = nextSetBit(e.B, pa + 1); pb >= 0 && pb < ppd; pb = nextSetBit(e.B, pb + 1)) {
              if (pb - pa <= p1 + 1) emit(`B starts ${pb - pa} period(s) after A on ${DAY_NAMES[d] || d} ${periodLabel(pb)} for ${label} (needs more than ${p1} empty period(s) between)`, { lessonIds: [...e.lessons], classIds: [cid], day: d, period: pb });
            }
          }
        } else if (typ === "a_82") {
          if (!(firstA < lastB)) emit(`no A lesson before a B lesson on ${DAY_NAMES[d] || d} for ${label}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        } else if (typ === "a_83") {
          if (!(lastB > firstA)) emit(`no B lesson after an A lesson on ${DAY_NAMES[d] || d} for ${label}`, { lessonIds: [...e.lessons], classIds: [cid], day: d });
        }
      }
      continue;
    }
  }
  return violations;
}
