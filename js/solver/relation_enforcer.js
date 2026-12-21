import { schedulingView } from "./weekday_bells.js";
import { occurrenceSpan } from "./card_patterns.js";
/* Relation Enforcer — closes the #1 audit gap.
 *
 * The Classic audit identified the "30% done" trap: dialogs persist data
 * the solver ignores. All 18 n_* relations have a 3-step wizard at
 * /js/ui/entities/relations.js. This module exports:
 *
 *   TYPS — canonical relation type metadata (label, binary, hard, scope)
 *   check(school, lessonId, day, period) → { hard: [msg...], soft: [msg...] }
 *   explain(school, lessonId, day, period) → ["🚫 msg", "⚠️ msg", ...]
 *
 * Import by csp_solver.js for partner-set construction; imported by UI
 * for the constraint-explainer tooltip.
 *
 * Sourced from:
 *   /Users/abhishekchhetri/Downloads/Cloning CLASSIC/docs/ASC_CARDRELATIONSHIPS_DECODING_2026-04-20.md
 * Verbatim labels match Classic's wire.
 */

import { advancedViolations } from "./advanced_violations.js";
import { overlappingParallelScope, parallelCalendarScope, parallelMembers, validParallelShape } from "./parallel_subgroups.js";

const TYPS = Object.freeze({
    n_0:  { label: "cannot follow",                                  binary: false, hard: true,  scope: "consecutive" },
    n_1:  { label: "cannot be the same day",                         binary: false, hard: true,  scope: "sameDay" },
    // §4.7 — n_2, n_3, n_15 typs are not documented in Classic source.
    // Adopting reasonable interpretations based on adjacency to the
    // documented typs and Slovak/EU timetable convention. These can be
    // tightened once a Classic XML with these typs is sighted in the wild.
    n_2:  { label: "must not be at the same time (same period)",     binary: false, hard: true,  scope: "sameTime" },
    n_3:  { label: "must alternate days (no two same-day)",          binary: false, hard: false, scope: "alternateDay" },
    n_4:  { label: "Card distribution over the week",                binary: false, hard: false, scope: "distribution" },
    // Audit finding #4 — n_5 was incorrectly mapped to "consecutive"
    // (n_0 semantics: forbid adjacency). Its real meaning is the inverse:
    // A and B MUST sit in adjacent periods on the same day, either order.
    n_5:  { label: "Two subjects must follow (arbitrary order)",     binary: true,  hard: true,  scope: "mustFollow" },
    n_6:  { label: "Two subjects must follow",                       binary: true,  hard: true,  scope: "consecutiveOrdered" },
    n_7:  { label: "Break cannot be between group of lessons",       binary: false, hard: true,  scope: "betweenBreaks" },
    n_8:  { label: "Two subjects must be in one day (arbitrary)",    binary: true,  hard: true,  scope: "sameDay" },
    n_9:  { label: "Two subjects must be in one day (in order)",     binary: true,  hard: true,  scope: "sameDayOrdered" },
    n_10: { label: "Group of cards from different classes must be in one day", binary: false, hard: true, scope: "sameDay" },
    n_11: { label: "Divided cards from one subject must be in one day", binary: false, hard: false, scope: "sameDay" },
    n_12: { label: "These subjects for the groups of listed classes must start at the same time", binary: false, hard: true, scope: "simultaneous" },
    n_13: { label: "The selected subjects have to be at the same time in all selected classes", binary: false, hard: true, scope: "simultaneous" },
    n_14: { label: "This subject must be on the same period each day", binary: false, hard: false, scope: "samePeriodEachDay" },
    n_15: { label: "Cards must be evenly spaced across the week",    binary: false, hard: false, scope: "evenSpacing" },
    n_16: { label: "Subject must be first or last",                  binary: false, hard: true,  scope: "position" },
    n_17: { label: "The selected subjects can be in the afternoon",  binary: false, hard: false, scope: "afternoon" },
    n_18: { label: "Parallel subgroups",                            binary: false, hard: true,  scope: "parallel" },
    n_19: { label: "Reserve space for selected subjects",          binary: false, hard: true,  scope: "reserve" },
  });

// Both modern A/B subject lists and older [A, B] relations are supported.
export function orderedSubjects(rel) {
  const primary = rel.subjectids || [];
  const secondary = rel.subject2ids || [];
  return secondary.length ? [primary, secondary] : [primary.slice(0, 1), primary.slice(1, 2)];
}

// Valid START positions for an edge-anchored lesson. Operates on the same
// 0-based teaching mask as the CSP; a double ending at the last period fits.
export function positionStartMask(teachingMask, span, positions) {
  if (!teachingMask) return 0;
  const first = 31 - Math.clz32(teachingMask & -teachingMask);
  const last = 31 - Math.clz32(teachingMask);
  let allowed = 0;
  if (positions !== 'last') allowed |= 1 << first;
  if (positions !== 'first' && last + 1 >= span) allowed |= 1 << (last - span + 1);
  // Every occupied period must be teaching, including the tail of a lab.
  for (let offset = 0; offset < span; offset++) allowed &= teachingMask >>> offset;
  return allowed >>> 0;
}

export function lessonBells(school, lesson) {
  const bells = school.bells || [];
  const fallback = school.bell?.periods || bells[0]?.periods || [];
  const classes = lesson.classIds || [];
  return (classes.length ? classes : [null]).map(classId => {
    const cls = (school.classes || []).find(c => c.id === classId);
    const specific = bells.find(b => b.id === cls?.bellId)?.periods;
    return { classId, periods: specific?.length ? specific : fallback };
  });
}

// Older XML exports have no relationship ID. Use the row's position as a
// fallback within this snapshot without mutating or renumbering the school.
export function relationKey(relation, index) {
  return relation.id ?? `legacy-relation-${index + 1}`;
}

/** The CSP scope used for classic relationships. */
export function followSideMatchers(rel, school) {
  const whole = rel.dividedOnly && ["n_5", "n_6"].includes(rel.typ)
    ? new Set((school?.groups || []).filter(g => g.entireClass || g.entireclass).map(g => g.id)) : null;
  const dividedOk = l => !whole || (l.groupIds || []).some(id => !whole.has(id));
  const hasBFilters = Boolean(
    (rel.class2ids && rel.class2ids.length) ||
    (rel.teacher2ids && rel.teacher2ids.length) ||
    (rel.classroom2ids && rel.classroom2ids.length) ||
    (rel.optionsB && Object.keys(rel.optionsB).length)
  );
  const s1 = rel.subjectids || [];
  const s2 = rel.subject2ids || [];
  const { isA, isB } = relationSideMatchers(school, {
    ...rel,
    subjectids: s2.length ? s1 : s1.slice(0, 1),
    subject2ids: s2.length ? s2 : s1.slice(1, 2),
    class2ids: (rel.class2ids && rel.class2ids.length) ? rel.class2ids : rel.classids,
    teacher2ids: hasBFilters ? rel.teacher2ids : rel.teacherids,
    classroom2ids: hasBFilters ? rel.classroom2ids : rel.classroomids,
  });
  return {
    isA: l => Boolean(l) && dividedOk(l) && isA(l),
    isB: l => Boolean(l) && dividedOk(l) && isB(l),
    hasBFilters,
  };
}

export function relationLessonMatcher(relation, school) {
  if (relation.typ === "n_18") {
    const ids = new Set(relation.lessonids || []);
    return lesson => ids.has(lesson.srcId ?? lesson.id);
  }
  if (["n_5", "n_6"].includes(relation.typ)) {
    const { isA, isB } = followSideMatchers(relation, school);
    return lesson => isA(lesson) || isB(lesson);
  }
  const subjects = new Set([...(relation.subjectids || []), ...(relation.subject2ids || [])]);
  const classes = new Set(relation.classids || []);
  const teachers = new Set(relation.teacherids || []);
  const classrooms = new Set(relation.classroomids || []);
  return lesson =>
    (!subjects.size || subjects.has(lesson.subjectId)) &&
    (!classes.size || (lesson.classIds || []).some(id => classes.has(id))) &&
    (!teachers.size || (lesson.teacherIds || []).some(id => teachers.has(id))) &&
    (!classrooms.size || !_lessonRooms(lesson).length || _lessonRooms(lesson).some(id => classrooms.has(id)));
}

function _lessonRooms(lesson) {
  const rooms = new Set([
    ...(lesson._lessonRoomIds || []),
    ...(lesson.classroomIdsExpanded || []),
    ...(lesson.requiredRoomIds || []),
  ]);
  if (lesson.preferredRoomId) rooms.add(lesson.preferredRoomId);
  return [...rooms];
}

// ─── Advanced-relation meta controls (applyto / time maps / options) ───────

export const APPLYTO_OPTIONS = [
  { value: "teachers", label: "Apply to selected teachers" },
  { value: "classes", label: "Apply to selected classes" },
  { value: "global", label: "Apply globally" },
  { value: "subjects_classes", label: "Apply to selected subjects in selected classes" },
  { value: "classrooms", label: "(beta) Apply to selected classrooms" },
  { value: "students", label: "Apply to students in selected classes" },
  { value: "grades", label: "Apply to grades of selected classes" },
  { value: "groups", label: "Apply to groups in selected classes" },
  { value: "teachers_classes", label: "Apply to selected teachers' classes" },
  { value: "teachers_grades", label: "Apply to selected teachers' grades" },
  { value: "subjects", label: "Apply to selected subjects" },
  { value: "section_numbers", label: "Apply to section numbers" },
  { value: "subjects_section_numbers", label: "Apply to section numbers for each subject" },
  { value: "classes_incl_empty_seminars", label: "Apply to selected classes(include seminars without students)" },
  { value: "lessons", label: "Apply to lessons" },
];

const _APPLYTO_MAP = {
  "teachers": "teachers", "apply to selected teachers": "teachers",
  "classes": "classes", "apply to selected classes": "classes",
  "global": "global", "apply globally": "global",
  "subjects_classes": "subjects_classes",
  "apply to selected subjects in selected classes": "subjects_classes",
  "classrooms": "classrooms",
  "(beta) apply to selected classrooms": "classrooms",
  "apply to selected classrooms": "classrooms",
  "students": "students", "apply to students in selected classes": "students",
  "grades": "grades", "apply to grades of selected classes": "grades",
  "groups": "groups", "apply to groups in selected classes": "groups",
  "teachers_classes": "teachers_classes",
  "apply to selected teachers' classes": "teachers_classes",
  "teachers_grades": "teachers_grades",
  "apply to selected teachers' grades": "teachers_grades",
  "subjects": "subjects", "apply to selected subjects": "subjects",
  "section_numbers": "section_numbers", "apply to section numbers": "section_numbers",
  "subjects_section_numbers": "subjects_section_numbers",
  "apply to section numbers for each subject": "subjects_section_numbers",
  "classes_incl_empty_seminars": "classes_incl_empty_seminars",
  "apply to selected classes(include seminars without students)": "classes_incl_empty_seminars",
  "lessons": "lessons", "apply to lessons": "lessons",
};

/** Canonical applyto key for a raw UI/HAR/XML value, or null when unset/unknown. */
export function normalizeApplyTo(val) {
  if (val == null || val === "") return null;
  return _APPLYTO_MAP[String(val).trim().toLowerCase()] || null;
}

/**
 * Compile a positions value into per-day period bitmasks (Uint32Array(days),
 * bit p = grid period p checked). Accepts: null/undefined/"" (all cells),
 * {from,to} 1-based inclusive window (all days), a ppd-length bitstring
 * (broadcast), or a days*ppd row-major bitstring.
 */
export function compileTimeMap(pos, days, ppd) {
  const full = ppd >= 31 ? 0x7fffffff : (((1 << ppd) - 1) >>> 0);
  const out = new Uint32Array(Math.max(1, days)).fill(full);
  if (pos == null || pos === "") return out;
  if (typeof pos === "object") {
    const from = parseInt(pos.from, 10), to = parseInt(pos.to, 10);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return out;
    let m = 0;
    for (let p = Math.max(1, from); p <= Math.min(ppd, to); p++) m |= (1 << (p - 1));
    out.fill(m >>> 0);
    return out;
  }
  if (typeof pos === "string") {
    const s = pos.trim();
    if (!/^[01]+$/.test(s)) return out;
    if (s.length <= ppd) {
      let m = 0;
      for (let p = 0; p < s.length; p++) if (s[p] === "1") m |= (1 << p);
      out.fill(m >>> 0);
      return out;
    }
    if (s.length >= days * ppd) {
      for (let d = 0; d < days; d++) {
        let m = 0;
        for (let p = 0; p < ppd; p++) if (s[d * ppd + p] === "1") m |= (1 << p);
        out[d] = m >>> 0;
      }
    }
  }
  return out;
}

function _calendarMask(school, lesson, kind) {
  const own = kind === "week" ? lesson.weekMask : lesson.termMask;
  if (own != null) return own >>> 0;
  const defs = (kind === "week" ? school.weeksDefs : school.termsDefs) || [];
  const defId = kind === "week" ? lesson.weeksDefId : lesson.termsDefId;
  const def = defs.find(d => d && d.id === defId);
  const raw = def
    ? String(def.bits != null ? def.bits : (def.weeks != null ? def.weeks : (def.terms != null ? def.terms : ""))).trim()
    : String((kind === "week" ? lesson.weeks : lesson.terms) || "").trim();
  if (!raw) return 0x7fffffff;
  let mask = 0;
  for (const group of raw.split(",")) {
    const g = group.trim();
    for (let i = 0; i < g.length; i++) if (g[i] === "1") mask |= (1 << i);
  }
  return mask >>> 0;
}

function _optionsMatch(opts, lesson, school) {
  if (!opts) return true;
  const span = Math.max(1, lesson.periodsPerCard || lesson.lessonLength || (lesson.isLabDouble ? 2 : 1));
  if (opts.lengths?.length) {
    const ok = opts.lengths.some(n => n >= 3 ? span >= 3 : span === n);
    if (!ok) return false;
  }
  const groups = lesson.groupIds || [];
  if (opts.entireClassOnly && groups.length) return false;
  if (opts.dividedOnly && !groups.length) return false;
  if (opts.joinedOnly && !((lesson.classIds || []).length > 1)) return false;
  if (opts.weekIds?.length) {
    const want = opts.weekIds.reduce((m, w) => m | (1 << (w - 1)), 0);
    if (!(_calendarMask(school, lesson, "week") & want)) return false;
  }
  if (opts.termIds?.length) {
    const want = opts.termIds.reduce((m, t) => m | (1 << (t - 1)), 0);
    if (!(_calendarMask(school, lesson, "term") & want)) return false;
  }
  return true;
}

/**
 * Side A/B lesson matchers for an advanced relation. Empty filter lists
 * are wildcards (All …) on every axis; optionsA/optionsB predicates apply
 * per side. Works for source lessons and CSP expanded lessons alike.
 */
export function relationSideMatchers(school, rel) {
  const side = (subjects, classes, teachers, classrooms, opts) => {
    const S = new Set(subjects || []), C = new Set(classes || []);
    const T = new Set(teachers || []), R = new Set(classrooms || []);
    return (lesson) => {
      if (!lesson) return false;
      if (S.size && !S.has(lesson.subjectId)) return false;
      if (C.size && !(lesson.classIds || []).some(id => C.has(id))) return false;
      if (T.size && !(lesson.teacherIds || []).some(id => T.has(id))) return false;
      // Classroom axis: a lesson declaring no rooms passes (any room);
      // a_39/a_50-style watched-room sets still filter by assigned room
      // at score time, not here.
      if (R.size) {
        const rooms = _lessonRooms(lesson);
        if (rooms.length && !rooms.some(id => R.has(id))) return false;
      }
      return _optionsMatch(opts, lesson, school);
    };
  };
  return {
    isA: side(rel.subjectids, rel.classids, rel.teacherids, rel.classroomids, rel.optionsA),
    isB: side(rel.subject2ids, rel.class2ids, rel.teacher2ids, rel.classroom2ids, rel.optionsB),
  };
}

  function namesOf(school, kind, ids) {
    if (!school || !ids) return [];
    const list = (kind === "subjects") ? school.subjects
              : (kind === "classes")   ? school.classes
              : (kind === "teachers")  ? school.teachers
              : [];
    const out = [];
    for (const id of (ids || [])) {
      const r = list.find(x => x.id === id);
      if (r) out.push(r.name || r.short || id);
    }
    return out;
  }

  function lessonMatches(lesson, rel) {
    if (!lesson || !rel) return false;
    if (rel.typ === "n_18") return (rel.lessonids || []).includes(lesson.id);
    const ss = rel.subjectids || [];
    if (ss.length && !ss.includes(lesson.subjectId)) return false;
    const cs = rel.classids || [];
    if (cs.length && !(lesson.classIds || []).some(c => cs.includes(c))) return false;
    return true;
  }

  function lessonMatchesSecond(lesson, rel) {
    if (!lesson || !rel) return false;
    const s2 = rel.subject2ids || [];
    if (s2.length && !s2.includes(lesson.subjectId)) return false;
    return true;
  }

  /** Find existing placements of any lesson matching this relation's primary scope */
  function placedMatching(school, rel, matcher) {
    matcher = matcher || lessonMatches;
    const lessonById = (school._idx && school._idx.lessonById) ||
      Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
    const out = [];
    for (const c of (school.cards || [])) {
      const lesson = lessonById[c.lessonId];
      if (matcher(lesson, rel)) out.push({ card: c, lesson });
    }
    return out;
  }

  // First and last period a card's block fills. Imported doubles have one row
  // per period, so a row with a neighbour belongs to that whole run.
  function blockEnds(school, lesson, card) {
    const span = occurrenceSpan(lesson, card);
    let from = card.period, to = card.period + span - 1;
    if (span > 1 && !card.span) {
      const rows = new Set((school.cards || [])
        .filter(c => c.lessonId === lesson.id && c.day === card.day && !c.span).map(c => c.period));
      if (rows.has(card.period) && (rows.has(card.period - 1) || rows.has(card.period + 1))) {
        from = to = card.period;
        while (rows.has(from - 1)) from--;
        while (rows.has(to + 1)) to++;
      }
    }
    return { from, to };
  }

  function parallelStarts(cards, lessonId, span) {
    const calendarKey = card => JSON.stringify([card.weeks || "", card.terms || ""]);
    const ordered = cards.filter(card => card.lessonId === lessonId)
      .sort((a, b) => calendarKey(a).localeCompare(calendarKey(b)) || a.day - b.day || a.period - b.period);
    const starts = [];
    let lastStart = null;
    let lastPeriod = 0;
    for (const card of ordered) {
      // Imported aSc cards have one row per period. Generated cards only
      // carry their start, so a tail row exists only when it is adjacent.
      if (card.span || !lastStart || lastStart.span || card.day !== lastStart.day || card.period !== lastPeriod + 1 ||
          card.period >= lastStart.period + span || calendarKey(card) !== calendarKey(lastStart)) {
        lastStart = card;
        starts.push(card);
      }
      lastPeriod = card.period;
    }
    return starts.sort((a, b) => a.day - b.day || a.period - b.period);
  }

  function checkParallel(school, result, rel, lesson, byId, day, period, candidate) {
    const label = TYPS.n_18.label;
    const members = parallelMembers(rel, byId);
    const partners = members.filter(member => member.id !== lesson.id);
    const cards = school.cards || [];
    const shape = validParallelShape(rel, members);
    if (!shape) {
      result.soft.push(`${label} requires equal occurrence counts and periods per card`);
      const sourceScope = parallelCalendarScope(school, lesson, candidate);
      if (partners.some(partner => cards.some(card => card.lessonId === partner.id && card.day === day && card.period !== period &&
          overlappingParallelScope(sourceScope, parallelCalendarScope(school, partner, card))))) {
        result.hard.push(`${label} must start at the same period when partners are on the same day`);
      }
      return;
    }

    const ownStarts = parallelStarts(cards, lesson.id, shape.span);
    const placed = candidate || cards.find(card => card.lessonId === lesson.id && card.day === day && card.period === period);
    // Report once per occurrence, including when both periods of a double
    // are stored as rows. A move can be checked at its proposed destination.
    if (placed?.day === day && placed.period === period && !ownStarts.includes(placed)) return;
    const atSlot = (card, partner) => card.day === day && card.period === period
      && occurrenceSpan(lesson, placed) === occurrenceSpan(partner, card);
    const sourceScope = parallelCalendarScope(school, lesson, placed);
    const failures = [];
    for (const partner of partners) {
      const expected = overlappingParallelScope(sourceScope, parallelCalendarScope(school, partner));
      if (!expected) continue;
      const scopeOf = card => parallelCalendarScope(school, partner, card);
      const starts = parallelStarts(cards, partner.id, shape.span).filter(card => overlappingParallelScope(expected, scopeOf(card)));
      const at = starts.filter(card => atSlot(card, partner)).map(scopeOf);
      const slices = expected.map(axis => axis ? [...axis] : [null]);
      if (slices[0].every(week => slices[1].every(term => at.some(([weeks, terms]) =>
        (!weeks || week == null || weeks.has(week)) && (!terms || term == null || terms.has(term)))))) continue;
      const name = namesOf(school, "subjects", [partner.subjectId])[0] || partner.id;
      // Match already-shared slots first. The XML stores positions without an
      // occurrence index, so a missing earlier card must not shift the rest.
      const sameSlot = (a, b) => a.day === b.day && a.period === b.period;
      const mine = ownStarts.filter(card => overlappingParallelScope(sourceScope, parallelCalendarScope(school, lesson, card)) &&
        !starts.some(other => sameSlot(card, other)));
      const unmatched = starts.filter(card => !ownStarts.some(other => sameSlot(card, other)));
      const ordinal = mine.indexOf(placed);
      const other = unmatched[ordinal < 0 ? 0 : ordinal];
      const weekday = other && (["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][other.day] || `Day ${other.day + 1}`);
      failures.push(other ? `${name} is at ${weekday} P${other.period}` : `${name} is unplaced`);
    }
    if (failures.length) {
      const className = namesOf(school, "classes", rel.classids).join(", ");
      result.hard.push(`${label}${className ? ` (${className})` : ""} occurrence is unpaired (${failures.join("; ")})`);
    }
  }

  function check(school, lessonId, day, period, candidate) {
    school = schedulingView(school);
    const result = { hard: [], soft: [] };
    if (!school || !school.relations || !school.relations.length) return result;
    const lessonById = (school._idx && school._idx.lessonById) ||
      Object.fromEntries((school.lessons || []).map(l => [l.id, l]));
    const lesson = lessonById[lessonId];
    if (!lesson) return result;
    const placed = candidate || (school.cards || []).find(card =>
      card.lessonId === lessonId && card.day === day && card.period === period);
    const length = occurrenceSpan(lesson, placed);
    const mine = blockEnds(school, lesson, { span: placed?.span, day, period });
    const follows = (first, second) => first.to + 1 === second.from;
    const partnerBlock = o => blockEnds(school, o.lesson, o.card);

    for (const rel of school.relations) {
      if (rel.disabled) continue;
      const meta = TYPS[rel.typ];
      if (!meta) continue;
      const bin = meta.binary;
      const follow = ["n_5", "n_6"].includes(rel.typ) ? followSideMatchers(rel, school) : null;
      const sideA = follow ? l => follow.isA(l) : lessonMatches;
      const sideB = follow ? l => follow.isB(l) : lessonMatchesSecond;
      const primaryMatch = sideA(lesson, rel);
      const secondaryMatch = bin && sideB(lesson, rel);
      // Reserve-space (n_19) is evaluated for NON-matching lessons: the
      // violation is a reserved-subject lesson being crowded out.
      if (!primaryMatch && !secondaryMatch && meta.scope !== "reserve") continue;

      const sink = meta.hard ? result.hard : result.soft;

      switch (meta.scope) {
        case "parallel":
          checkParallel(school, result, rel, lesson, new Map((school.lessons || []).map(l => [l.id, l])), day, period, candidate);
          break;
        // Item 9 — n_2 "must not be at same time" (no same-period for
        // any other matched lesson). Hard violation if any matched
        // lesson is at the SAME (day, period).
        case "sameTime": {
          const others = placedMatching(school, rel, lessonMatches);
          for (const o of others) {
            const overlap = placed?.span || o.card.span
              ? o.card.period < period + length && o.card.period + occurrenceSpan(o.lesson, o.card) > period
              : o.card.period === period;
            if (o.card.day === day && overlap && o.card.lessonId !== lessonId) {
              sink.push(`${meta.label} — another matched lesson already at this period`);
              break;
            }
          }
          break;
        }
        // Item 9 — n_3 "alternate days". Soft. Penalise placement at a
        // day where any other matched lesson already sits.
        case "alternateDay": {
          const others = placedMatching(school, rel, lessonMatches);
          for (const o of others) {
            if (o.card.day === day && o.card.lessonId !== lessonId) {
              sink.push(`${meta.label} — already placed on this day`);
              break;
            }
          }
          break;
        }
        // Item 9 — n_15 "evenly spaced across the week". Soft. Penalise
        // when the placement creates back-to-back days for matched
        // lessons (variance proxy: any same-or-adjacent day with another
        // matched lesson).
        case "evenSpacing": {
          const others = placedMatching(school, rel, lessonMatches);
          for (const o of others) {
            if (o.card.lessonId === lessonId) continue;
            if (Math.abs(o.card.day - day) <= 1) {
              sink.push(`${meta.label} — spacing too tight (adjacent day)`);
              break;
            }
          }
          break;
        }
        case "consecutive": {
          // n_0: cannot follow.  Means: A then B (or vice-versa) cannot be consecutive periods.
          // Check existing placements at (day, period±1) for the "other side" of the relation.
          const others = placedMatching(school, rel,
            primaryMatch ? (bin ? (l => lessonMatchesSecond(l, rel)) : lessonMatches)
                         : lessonMatches
          ).filter(o => o.card.lessonId !== lessonId);
          for (const o of others) {
            if (o.card.day !== day) continue;
            const theirs = partnerBlock(o);
            if (follows(mine, theirs) || follows(theirs, mine)) {
              sink.push(`${meta.label} — already placed in the adjacent period`);
              break;
            }
          }
          break;
        }
        case "mustFollow": {
          // n_5: A and B MUST sit in adjacent periods on the same day, either order.
          // Hard violation if a matching partner exists on this day but NO card of the
          // opposite side touches this block. (This is the INVERSE of n_0:
          // n_0 forbids adjacency; n_5 requires it. The audit caught n_5 incorrectly
          // sharing "consecutive" — rejecting the very placement it should require.)
          const others = placedMatching(school, rel,
            primaryMatch ? sideB : sideA
          ).filter(o => o.card.lessonId !== lessonId && o.card.day === day);
          if (others.length === 0) break;   // partner not on this day yet — not a violation
          const adjacent = others.some(o => {
            const theirs = partnerBlock(o);
            return follows(mine, theirs) || follows(theirs, mine);
          });
          if (!adjacent) sink.push(`${meta.label} — partner must sit in the adjacent period`);
          break;
        }
        case "consecutiveOrdered": {
          // n_6: A must immediately precede B on the same day. Incremental
          // check against already-placed cards only (a missing partner is
          // not a violation — it may simply not be placed yet):
          //   placing A: if any B is on this day, one must start right after A's block;
          //   placing B: if any A is on this day, one must end right before B's block.
          // The old code only caught the reversed order (B at period-1) and
          // never enforced the positive "B must follow A" direction.
          if (primaryMatch) {
            const bs = placedMatching(school, rel, sideB)
              .filter(o => o.card.lessonId !== lessonId && o.card.day === day);
            if (bs.length && !bs.some(o => follows(mine, partnerBlock(o)))) {
              sink.push(`${meta.label} — follower must be in the next period`);
            }
          }
          if (secondaryMatch) {
            const as = placedMatching(school, rel, sideA)
              .filter(o => o.card.lessonId !== lessonId && o.card.day === day);
            if (as.length && !as.some(o => follows(partnerBlock(o), mine))) {
              sink.push(`${meta.label} — leader must be in the previous period`);
            }
          }
          break;
        }
        case "sameDay": {
          // n_1: cannot be the same day.  n_8 / n_10: must be same day.
          // Exclude the candidate's own cards (same filter every other case
          // uses) — without it a placed card evaluated in-place always found
          // itself on `day`, so n_1 fired on every check and the must-same-day
          // typs were masked. For binary typs match the OTHER side of the
          // relation (subject2 when placing the primary, primary when placing
          // the secondary), mirroring the consecutive case.
          const others = placedMatching(school, rel,
            bin ? (primaryMatch ? (l => lessonMatchesSecond(l, rel)) : lessonMatches)
                : lessonMatches)
            .filter(o => o.card.lessonId !== lessonId);
          const sameDay = others.some(o => o.card.day === day);
          const otherDayPresent = others.some(o => o.card.day !== day);
          if (rel.typ === "n_1") {
            if (others.some(o => o.card.day === day && (rel.subjectids?.length === 1 || o.lesson.subjectId !== lesson.subjectId))) sink.push(`${meta.label} — already placed on this day`);
          } else {
            // must be same day (n_8/n_10/n_11)
            if (!sameDay && otherDayPresent) sink.push(`${meta.label} — sibling lesson is on a different day`);
          }
          break;
        }
        case "sameDayOrdered": {
          const [leaders, followers] = orderedSubjects(rel);
          const inScope = l => !(rel.classids || []).length ||
            (l.classIds || []).some(c => rel.classids.includes(c));
          if (!inScope(lesson)) break;
          const isLeader = leaders.includes(lesson.subjectId);
          const isFollower = followers.includes(lesson.subjectId);
          const allOthers = placedMatching(school, rel, l => inScope(l) &&
            ((isLeader && followers.includes(l.subjectId)) || (isFollower && leaders.includes(l.subjectId))))
            .filter(o => o.card.lessonId !== lessonId);
          const myClasses = new Set(lesson.classIds || []);
          const sameClassOthers = myClasses.size
            ? allOthers.filter(o => (o.lesson.classIds || []).some(c => myClasses.has(c)))
            : allOthers;
          const others = sameClassOthers.length ? sameClassOthers : allOthers;
          if (!others.length) break;
          const sameDayOthers = others.filter(o => o.card.day === day);
          if (!sameDayOthers.length) {
            sink.push(`${meta.label} — sibling lesson is on a different day`);
            break;
          }
          const end = period + length;
          const orderedOk = sameDayOthers.some(o => {
            const otherEnd = o.card.period + occurrenceSpan(o.lesson, o.card);
            if (isLeader && followers.includes(o.lesson.subjectId)) return end <= o.card.period;
            if (isFollower && leaders.includes(o.lesson.subjectId)) return otherEnd <= period;
            return true;
          });
          if (!orderedOk) {
            sink.push(`${meta.label} — leader must finish before the follower starts`);
          }
          break;
        }
        case "betweenBreaks": {
          // n_7: a break-period cannot fall between the lessons in this set.
          // Simplified: warn if placement separates other matched cards by a break period.
          const bell = school.bell && school.bell.periods;
          if (!bell) break;
          const others = placedMatching(school, rel, lessonMatches)
            .filter(o => o.card.day === day);
          if (others.length) {
            const ps = others.map(o => o.card.period).concat(period).sort((a, b) => a - b);
            for (let i = 1; i < ps.length; i++) {
              // Select by period INDEX values (1-based, possibly sparse) —
              // slicing by array position was off by one and even included
              // the sibling's own slot.
              const between = bell.filter(p => p.index > ps[i - 1] && p.index < ps[i]);
              if (between.some(p => p.isTeaching === false)) {
                sink.push(`${meta.label} — a break falls between sibling lessons`);
                break;
              }
            }
          }
          break;
        }
        case "simultaneous": {
          // n_12/n_13: subjects must start at same time across classes/groups.
          // Hard violation if another matched lesson is placed at the same day but DIFFERENT period.
          // Only same-day siblings can be judged incrementally: a matched
          // card on ANOTHER day may be a different weekly occurrence, so
          // flagging cross-day period mismatches produced phantom conflicts
          // for multi-occurrence lessons. Periods are 1-based — print as-is.
          const others = placedMatching(school, rel, lessonMatches);
          for (const o of others) {
            if (o.card.lessonId === lessonId) continue;
            if (o.card.day === day && o.card.period !== period) {
              sink.push(`${meta.label} — sibling lesson is at period ${o.card.period}, this is ${period}`);
              break;
            }
          }
          break;
        }
        case "samePeriodEachDay": {
          // n_14: subject must be on the same period each day it's taught.
          const others = placedMatching(school, rel, lessonMatches);
          for (const o of others) {
            if (o.card.lessonId === lessonId) continue;
            if (o.card.day !== day && o.card.period !== period) {
              sink.push(`${meta.label} — placed at period ${o.card.period + 1} on day ${o.card.day + 1}; this is period ${period + 1}`);
              break;
            }
          }
          break;
        }
        case "position": {
          const span = length;
          for (const { periods } of lessonBells(school, lesson)) {
            let teachingMask = periods.length ? 0 : 255;
            for (const p of periods) {
              if (p.isTeaching !== false && p.index >= 1 && p.index <= 30) teachingMask |= 1 << (p.index - 1);
            }
            if (!(positionStartMask(teachingMask, span, rel.positions) & (1 << (period - 1)))) {
              const edge = rel.positions === 'first' ? 'first' : rel.positions === 'last' ? 'last' : 'first or last';
              sink.push(`${meta.label} — lesson must touch the ${edge} teaching period of its class bell`);
              break;
            }
          }
          break;
        }
        case "afternoon": {
          // n_17: subjects must be in the afternoon. Use the school's
          // configured cutoff (same setting csp_solver reads), falling back
          // to the middle period's INDEX (1-based), not the array midpoint.
          const periods = (school.bell && school.bell.periods) || [];
          const cutoff = (school.settings && school.settings.afternoonStartsAt != null)
            ? (school.settings.afternoonStartsAt | 0)
            : (periods.length ? periods[Math.floor(periods.length / 2)].index : 5);
          if (period < cutoff)
            sink.push(`${meta.label} — must be in the afternoon (later periods)`);
          break;
        }
        case "reserve": {
          // n_19 Reserve space: placing a NON-reserved lesson must leave
          // at least the still-unplaced reserved demand free in the class.
          const reservedSubjects = new Set(rel.subjectids || []);
          if (!reservedSubjects.size || reservedSubjects.has(lesson.subjectId)) break;
          // Both solvers refuse a placement only for a strict rule.
          const reserveSink = rel.importance === "strict" ? result.hard : result.soft;
          const spanR = length;
          const classSetR = new Set(rel.classids || []);
          const slotsOf = (l) => {
            const rows = (school.cards || []).filter(c => c.lessonId === l.id);
            const byDay = new Map();
            for (const c of rows) {
              if (!byDay.has(c.day)) byDay.set(c.day, []);
              byDay.get(c.day).push(c);
            }
            const out = [];
            for (const [d, ps] of byDay) {
              for (const card of ps) {
                const length = card.span || (ps.length === 1 ? occurrenceSpan(l, card) : 1);
                for (let k = 0; k < length; k++) out.push(`${d}|${card.period + k}`);
              }
            }
            return out;
          };
          for (const cid of (lesson.classIds || [])) {
            if (classSetR.size && !classSetR.has(cid)) continue;
            const tpNum = parseInt(rel.totalPeriods, 10);
            let demand = Number.isFinite(tpNum) && tpNum > 0 ? tpNum : 0;
            if (!demand) {
              for (const l of (school.lessons || [])) {
                if (reservedSubjects.has(l.subjectId) && (l.classIds || []).includes(cid)) {
                  demand += Number(l.periodsPerWeek) || 0;
                }
              }
            }
            if (!demand) continue;
            let reservedPlaced = 0;
            const occupied = new Set();
            for (const l of (school.lessons || [])) {
              if (!(l.classIds || []).includes(cid)) continue;
              const slots = slotsOf(l);
              for (const s of slots) occupied.add(s);
              if (reservedSubjects.has(l.subjectId)) reservedPlaced += slots.length;
            }
            const bellsR = lessonBells(school, lesson).find(b => b.classId === cid)?.periods
              || (school.bell && school.bell.periods) || [];
            const teachingCount = bellsR.filter(p => p.isTeaching !== false).length || bellsR.length;
            const daysR = school.daysPerWeek || 6;
            const usable = teachingCount * daysR;
            const rem = Math.max(0, demand - reservedPlaced);
            if (rem <= 0) continue;
            const freeAfter = usable - occupied.size - spanR;
            if (freeAfter < rem) {
              reserveSink.push(`${meta.label} — placing here leaves ${freeAfter} free slots for ${(school.classes || []).find(c => c.id === cid)?.name || cid} but ${rem} reserved period(s) are still needed`);
            }
          }
          break;
        }
        case "distribution": {
          // n_4: card distribution — soft pressure on uneven placement (placeholder).
          // Hint only when THE CANDIDATE'S day already piles up matched cards;
          // flagging any heavy day anywhere penalised unrelated placements.
          let onThisDay = 0;
          for (const o of placedMatching(school, rel, lessonMatches)) {
            if (o.card.lessonId !== lessonId && o.card.day === day) onThisDay++;
          }
          if (onThisDay >= 2) {
            sink.push(`${meta.label} — already ${onThisDay} on this day`);
          }
          break;
        }
      }
    }
    return result;
  }

  /** Return an array of human-readable enforcement summaries for the UI. */
  function explain(school, lessonId, day, period) {
    const r = check(school, lessonId, day, period);
  return [...r.hard.map(s => `🚫 ${s}`), ...r.soft.map(s => `⚠️ ${s}`)];
}

export { TYPS, check, explain, advancedViolations };

// Backward compat: UI code still uses window.RelationEnforcer
if (typeof globalThis !== "undefined") {
  globalThis.RelationEnforcer = { check, explain, TYPS, advancedViolations };
}
