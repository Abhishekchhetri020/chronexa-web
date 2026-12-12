import { occurrenceSpan } from "./card_patterns.js";
/* Student choice / option blocks (gap #16, phase 1).
 *
 * Model: students choose elective subjects (school.studentSubjects[]
 * enrollments). An option block is a set of subjects taught at the SAME
 * time across sections (like an n_18 parallel set across subjects); a
 * student must therefore choose at most one subject per block.
 *
 * buildOptionBlocks greedily colours the elective conflict graph (two
 * subjects conflict when some student chose both): subjects sharing a
 * student never land in the same block, so a built block set is clash-free
 * by construction. validateOptionBlocks reports students who chose two
 * subjects of one block. studentClashes reports actual timetable
 * double-bookings (two chosen-subject lessons placed for the same student
 * in overlapping slots/slices).
 *
 * Pure module — shared by the JS CSP hard check, the WASM CP-SAT hard
 * constraints, the Option blocks dialog, and mirrored in Python.
 */

function enrollmentsByStudent(school) {
  const byStudent = new Map();
  for (const e of school.studentSubjects || []) {
    if (!e || e.studentId == null || e.subjectId == null) continue;
    if (!byStudent.has(e.studentId)) byStudent.set(e.studentId, new Set());
    byStudent.get(e.studentId).add(e.subjectId);
  }
  return byStudent;
}

export function electiveSubjects(school) {
  const counts = new Map();
  for (const subjects of enrollmentsByStudent(school).values()) {
    for (const sid of subjects) counts.set(sid, (counts.get(sid) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([id]) => id);
}

export function buildOptionBlocks(school) {
  const byStudent = enrollmentsByStudent(school);
  const subjectsOfStudent = (sid) => byStudent.get(sid) || new Set();
  const blocks = []; // {subjectIds:Set, students:Set}
  for (const sid of electiveSubjects(school)) {
    const takers = new Set([...byStudent.entries()]
      .filter(([, subs]) => subs.has(sid)).map(([stu]) => stu));
    let placed = false;
    for (const block of blocks) {
      const overlap = [...takers].some((stu) => block.students.has(stu));
      if (!overlap) {
        block.subjectIds.add(sid);
        for (const stu of takers) block.students.add(stu);
        placed = true;
        break;
      }
    }
    if (!placed) blocks.push({ subjectIds: new Set([sid]), students: new Set(takers) });
  }
  return blocks.map((b, i) => ({
    id: `block-${i + 1}`,
    name: `Block ${i + 1}`,
    subjectIds: [...b.subjectIds].sort(),
  }));
}

export function validateOptionBlocks(school, blocks) {
  const byStudent = enrollmentsByStudent(school);
  const clashes = [];
  for (const block of blocks || []) {
    const inBlock = new Set(block.subjectIds || []);
    for (const [studentId, chosen] of byStudent) {
      const both = [...chosen].filter((s) => inBlock.has(s));
      if (both.length > 1) clashes.push({ studentId, blockId: block.id, subjectIds: both.sort() });
    }
  }
  return clashes;
}

/** Student indexes (into school.students) a lesson applies to: enrolled in
 * the lesson's subject AND (lesson has no class restriction for them —
 * the student's class is among the lesson's classes, or either side is
 * unspecified). Mirrors the solver hard-check tagging in all 3 solvers. */
export function studentIndexesForLesson(school, lesson) {
  if (!lesson || lesson.subjectId == null) return [];
  const students = school.students || [];
  const studentIdx = new Map(students.map((s, i) => [s.id, i]));
  if (lesson.seminarGroup) return [...new Set(lesson.seminarStudentIds || [])].map(id => studentIdx.get(id)).filter(i => i != null);
  // Explicit attendee list wins (mirrors pivot print semantics); solvers
  // previously ignored it, causing false bans and missed double-bookings.
  if (Array.isArray(lesson.studentIds) && lesson.studentIds.length) {
    const out = [];
    const seen = new Set();
    for (const id of lesson.studentIds) {
      const si = studentIdx.get(id);
      if (si != null && !seen.has(si)) { seen.add(si); out.push(si); }
    }
    return out;
  }
  const out = [];
  const seen = new Set();
  for (const e of school.studentSubjects || []) {
    if (!e || e.subjectId !== lesson.subjectId || e.studentId == null) continue;
    const si = studentIdx.get(e.studentId);
    if (si == null || seen.has(si)) continue; // duplicate enrollment rows must not double-count
    const stu = students[si];
    const lessonClasses = lesson.classIds || [];
    // "" (unassigned in the Students dialog) behaves like null: no class
    // restriction to match against, rather than matching no lesson ever.
    if (stu.classId && lessonClasses.length && !lessonClasses.includes(stu.classId)) continue;
    seen.add(si);
    out.push(si);
  }
  return out;
}


function sliceMaskOf(school, lesson, cache) {
  const key = lesson.id;
  if (cache.has(key)) return cache.get(key);
  let wMask = 0, tMask = 0;
  const defsW = school.weeksDefs || school.weeks || [];
  const defsT = school.termsDefs || school.terms || [];
  const maskFrom = (defId, defs, field) => {
    const def = defId ? defs.find((d) => d && d.id === defId) : null;
    const raw = def ? (def.bits ?? def.weeks ?? def.terms ?? "") : field;
    let m = 0;
    for (const g of String(raw || "").split(",")) {
      const t = g.trim();
      for (let i = 0; i < t.length; i++) if (t[i] === "1") m |= (1 << i);
    }
    return m;
  };
  wMask = maskFrom(lesson.weeksDefId, defsW, lesson.weeks);
  tMask = maskFrom(lesson.termsDefId, defsT, lesson.terms);
  const out = { wMask, tMask };
  cache.set(key, out);
  return out;
}

/**
 * Per-student double-bookings in a placed timetable: two lessons that both
 * apply to a student overlapping in (day, period) with intersecting
 * week/term slices. `assignments` defaults to school.cards.
 */
export function studentClashes(school, assignments) {
  const cards = assignments || school.cards || [];
  const lessonById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const students = school.students || [];
  const sliceCache = new Map();
  const byStudentSlot = new Map(); // `${si}|${day}|${period}` -> [{lessonId, slices}]
  for (const card of cards) {
    const lesson = lessonById.get(card.lessonId);
    if (!lesson) continue;
    const sis = studentIndexesForLesson(school, lesson);
    if (!sis.length) continue;
    const { wMask, tMask } = sliceMaskOf(school, lesson, sliceCache);
    const span = occurrenceSpan(lesson, card);
    for (let off = 0; off < span; off++) {
      for (const si of sis) {
        const k = `${si}|${card.day}|${card.period + off}`;
        if (!byStudentSlot.has(k)) byStudentSlot.set(k, []);
        byStudentSlot.get(k).push({ lessonId: card.lessonId, wMask, tMask });
      }
    }
  }
  const clashes = [];
  const slicesOverlap = (a, b) =>
    (a.wMask === 0 || b.wMask === 0 || (a.wMask & b.wMask) !== 0) &&
    (a.tMask === 0 || b.tMask === 0 || (a.tMask & b.tMask) !== 0);
  for (const [k, entries] of byStudentSlot) {
    if (entries.length < 2) continue;
    const [si, day, period] = k.split("|").map(Number);
    const lessonIds = [...new Set(entries.map((e) => e.lessonId))];
    if (lessonIds.length < 2) continue;
    // Slice-disjoint lessons (e.g. Week A phy vs Week B chem) never clash.
    let overlaps = false;
    for (let a = 0; a < entries.length && !overlaps; a++) {
      for (let b = a + 1; b < entries.length; b++) {
        if (entries[a].lessonId !== entries[b].lessonId && slicesOverlap(entries[a], entries[b])) {
          overlaps = true; break;
        }
      }
    }
    if (!overlaps) continue;
    clashes.push({
      studentId: students[si] ? students[si].id : String(si),
      studentIndex: si,
      day, period,
      lessonIds,
    });
  }
  clashes.sort((a, b) => a.day - b.day || a.period - b.period || String(a.studentId).localeCompare(String(b.studentId)));
  return clashes;
}
