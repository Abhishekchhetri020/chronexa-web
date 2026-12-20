import { ALL, bitsOf, defLabel, defsFor, isAllDef, lessonMatchesFilter, restrictiveDefs } from "./view_filter.js";

/**
 * Term scoping & exclusion helpers shared by Statistics and Advisor.
 *
 * Supports:
 *  - Explicit term exclusions (`excludeTermIds: string[]`) — excludes lessons
 *    whose active term bitmask falls entirely inside the excluded terms.
 *  - Single-term filter (`termFilter: string`) — matches `view_filter.js`.
 *  - Per-term capacity slicing (`activeTermSlices`) so multi-term schools do not
 *    sum disjoint terms (e.g. Term 1 "10" + Term 2 "01") into one weekly load.
 */

function indexById(list) {
  const out = Object.create(null);
  for (const item of Array.isArray(list) ? list : []) {
    if (item && item.id) out[item.id] = item;
  }
  return out;
}

function readableBits(raw) {
  const s = String(raw || "").trim();
  return /^[01]+$/.test(s) ? s : "";
}

function termBitWidth(defs) {
  let width = 0;
  for (const d of defs) {
    const b = readableBits(bitsOf(d, "term"));
    if (b.length > width) width = b.length;
  }
  return width;
}

/** All restrictive term definitions a user can toggle on/off. */
export function selectableTerms(school) {
  return restrictiveDefs(school, "term").map((d) => ({
    id: d.id,
    name: defLabel(d),
    short: d.short || "",
    bits: readableBits(bitsOf(d, "term")),
  }));
}

/**
 * Filter a school's lessons & cards by term exclusions and/or a termFilter.
 * Fails open when a school has no term definitions or when bitmasks are unreadable.
 */
export function scopeByTerms(school, options = {}) {
  const allLessons = Array.isArray(school?.lessons) ? school.lessons : [];
  const allCards = Array.isArray(school?.cards) ? school.cards : [];
  const defs = defsFor(school, "term");
  const byId = indexById(defs);
  const terms = selectableTerms(school);

  const excludeList = Array.isArray(options?.excludeTermIds)
    ? options.excludeTermIds.filter(Boolean)
    : [];
  const excludedIds = new Set(excludeList);
  const termFilter = typeof options?.termFilter === "string" && options.termFilter && options.termFilter !== ALL
    ? options.termFilter
    : ALL;

  const hasTermFilter = excludedIds.size > 0 || termFilter !== ALL;
  if (!hasTermFilter) {
    const lessonIds = new Set(allLessons.map((l) => l.id));
    return {
      lessons: allLessons,
      cards: allCards,
      lessonIds,
      excludedLessonCount: 0,
      excludedTerms: [],
      activeTerms: terms,
      hasTermFilter: false,
      summaryLabel: "all terms",
    };
  }

  const width = termBitWidth(defs);
  const excludedMask = new Array(width).fill(false);
  for (const tid of excludedIds) {
    const def = byId[tid];
    const b = def ? readableBits(bitsOf(def, "term")) : "";
    for (let i = 0; i < b.length && i < width; i++) {
      if (b[i] === "1") excludedMask[i] = true;
    }
  }

  const lessons = allLessons.filter((lesson) => {
    if (!lesson) return false;
    if (termFilter !== ALL && !lessonMatchesFilter(lesson, { term: termFilter }, school)) {
      return false;
    }
    if (excludedIds.size > 0) {
      if (lesson.termsDefId && excludedIds.has(lesson.termsDefId)) return false;
      if (width > 0) {
        const def = lesson.termsDefId ? byId[lesson.termsDefId] : null;
        let bits = "";
        if (!lesson.termsDefId || !def || isAllDef(def, "term")) {
          bits = "1".repeat(width);
        } else {
          bits = readableBits(bitsOf(def, "term"));
        }
        if (bits) {
          let hasRemainingTerm = false;
          for (let i = 0; i < bits.length && i < width; i++) {
            if (bits[i] === "1" && !excludedMask[i]) {
              hasRemainingTerm = true;
              break;
            }
          }
          if (!hasRemainingTerm) return false;
        }
      }
    }
    return true;
  });

  const lessonIds = new Set(lessons.map((l) => l.id));
  const cards = allCards.filter((c) => c && lessonIds.has(c.lessonId));
  const excludedTerms = terms.filter((t) => excludedIds.has(t.id));
  const activeTerms = terms.filter((t) => !excludedIds.has(t.id));
  const excludedLessonCount = Math.max(0, allLessons.length - lessons.length);

  let summaryLabel = "all terms";
  if (excludedTerms.length > 0) {
    summaryLabel = `${excludedTerms.map((t) => t.name).join(", ")} excluded`;
  } else if (termFilter !== ALL) {
    const tDef = byId[termFilter];
    summaryLabel = tDef ? defLabel(tDef) : termFilter;
  }

  return {
    lessons,
    cards,
    lessonIds,
    excludedLessonCount,
    excludedTerms,
    activeTerms,
    hasTermFilter: true,
    summaryLabel,
  };
}

/**
 * Partition included lessons into per-term weekly slices so capacity checks
 * evaluate each active term independently rather than summing disjoint terms.
 *
 * Returns a single `{ id: null, label: null, lessons }` slice when the school
 * has <= 1 term or no included lesson carries a restrictive term pattern.
 */
export function activeTermSlices(school, lessons, options = {}) {
  const list = Array.isArray(lessons) ? lessons : [];
  const defs = defsFor(school, "term");
  const byId = indexById(defs);
  const width = termBitWidth(defs);

  if (width < 2) return [{ id: null, label: null, lessons: list }];

  // Fast path: if no included lesson restricts its term, every term slice is identical.
  const hasRestrictedLesson = list.some((l) => {
    if (!l || !l.termsDefId) return false;
    const def = byId[l.termsDefId];
    if (!def || isAllDef(def, "term")) return false;
    const b = readableBits(bitsOf(def, "term"));
    return b.length > 0 && b.includes("0");
  });
  if (!hasRestrictedLesson) return [{ id: null, label: null, lessons: list }];

  const excludedIds = new Set(Array.isArray(options?.excludeTermIds) ? options.excludeTermIds.filter(Boolean) : []);
  const excludedMask = new Array(width).fill(false);
  for (const tid of excludedIds) {
    const def = byId[tid];
    const b = def ? readableBits(bitsOf(def, "term")) : "";
    for (let i = 0; i < b.length && i < width; i++) {
      if (b[i] === "1") excludedMask[i] = true;
    }
  }

  const termFilter = typeof options?.termFilter === "string" && options.termFilter && options.termFilter !== ALL
    ? options.termFilter
    : ALL;
  const filterBits = termFilter !== ALL && byId[termFilter]
    ? readableBits(bitsOf(byId[termFilter], "term"))
    : "";

  const slices = [];
  for (let i = 0; i < width; i++) {
    if (excludedMask[i]) continue;
    if (filterBits && i < filterBits.length && filterBits[i] !== "1") continue;

    // Prefer a single-bit definition matching bit i for the human label.
    const matchingDef = defs.find((d) => {
      const b = readableBits(bitsOf(d, "term"));
      if (b.length <= i || b[i] !== "1") return false;
      let ones = 0;
      for (let k = 0; k < b.length; k++) if (b[k] === "1") ones++;
      return ones === 1;
    });
    const label = matchingDef ? defLabel(matchingDef) : `Term ${i + 1}`;
    const sliceLessons = list.filter((l) => {
      if (!l || !l.termsDefId) return true;
      const def = byId[l.termsDefId];
      if (!def || isAllDef(def, "term")) return true;
      const b = readableBits(bitsOf(def, "term"));
      if (!b || i >= b.length) return true;
      return b[i] === "1";
    });
    slices.push({ id: matchingDef ? matchingDef.id : `term-${i + 1}`, label, lessons: sliceLessons });
  }

  return slices.length ? slices : [{ id: null, label: null, lessons: list }];
}
