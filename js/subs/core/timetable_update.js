/* A changed timetable: compare two schools, and apply a new one to a workspace.
 *
 * Pure functions — no DOM, no storage. A workspace is the shape store.js keeps:
 *   { timetables: [{ from, addedAt, fileName, school }], cover: {...}, ... }
 *
 * compareTimetables(oldSchool, newSchool) reports what is new, what is gone and
 * what may be the same person under a slightly different name. It never merges
 * two records on its own: a near match is put in maybeSame for a person to
 * confirm, and a name that appears twice is matched only by initials.
 *
 * addTimetable(ws, newSchool, { from, fileName, same }) rewrites the ids of
 * matched teachers, classes and subjects in the new school to the ids the
 * workspace already uses, everywhere they occur, and inserts the timetable.
 */
import { COVER_KEYS } from "./store.js";

const TITLES = new Set(["mr", "mrs", "ms", "miss", "dr", "shri", "smt"]);

/** Normalised name: titles, dots, case and extra spaces are ignored. */
export function normaliseName(value) {
  const cleaned = String(value ?? "")
    .replace(/\./g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.split(" ").filter((w) => w && !TITLES.has(w)).join(" ");
}

export function normaliseAbbr(value) {
  return String(value ?? "").replace(/[\s.]+/g, "").toLowerCase();
}

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const isSchool = (s) => isObject(s) && ["lessons", "teachers", "subjects", "classes", "cards"].every((k) => Array.isArray(s[k]));

function entryOf(record) {
  return {
    id: record?.id ?? "",
    name: record?.name || record?.short || record?.abbr || record?.id || "",
    abbr: record?.abbr || record?.short || "",
  };
}

function groupBy(list, keyFn) {
  const map = new Map();
  for (const item of list) {
    const key = keyFn(item);
    if (key === undefined || key === null || key === "") continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

/** Plain Levenshtein distance between two strings. */
export function editDistance(a, b) {
  const s = String(a ?? "");
  const t = String(b ?? "");
  if (s === t) return 0;
  if (!s.length) return t.length;
  if (!t.length) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[t.length];
}

/** "Small spelling change": at most 2 edits, or 3 for a long name. */
function smallChange(a, b) {
  if (!a || !b || a === b) return 0;
  const allowed = Math.max(a.length, b.length) >= 12 ? 3 : 2;
  const d = editDistance(a, b);
  return d > 0 && d <= allowed ? d : 0;
}

/**
 * Match one list of records (teachers, classes or subjects).
 * Returns added / removed / maybeSame / same plus the id maps the caller needs.
 */
function matchKind(oldRecords, newRecords, label) {
  const olds = oldRecords.filter(isObject).map((r) => {
    const e = entryOf(r);
    return { ...e, norm: normaliseName(e.name), abbrNorm: normaliseAbbr(e.abbr) };
  });
  const news = newRecords.filter(isObject).map((r) => {
    const e = entryOf(r);
    return { ...e, norm: normaliseName(e.name), abbrNorm: normaliseAbbr(e.abbr) };
  });

  const matchedOld = new Set();
  const matchedNew = new Set();
  const blockedOld = new Set();
  const blockedNew = new Set();
  const samePairs = [];
  const notes = [];
  const match = (o, n) => {
    matchedOld.add(o.id);
    matchedNew.add(n.id);
    samePairs.push({ oldId: o.id, newId: n.id });
  };

  // 1. Same normalised name. One on each side is a match; two on either side
  //    is a duplicate that may only be told apart by initials.
  const oldByName = groupBy(olds, (e) => e.norm);
  const newByName = groupBy(news, (e) => e.norm);
  const names = new Set([...oldByName.keys(), ...newByName.keys()]);
  for (const norm of names) {
    const os = oldByName.get(norm) || [];
    const ns = newByName.get(norm) || [];
    if (!os.length || !ns.length) continue;
    if (os.length === 1 && ns.length === 1) {
      match(os[0], ns[0]);
      continue;
    }
    // Duplicated (or one side duplicated) name: only initials inside this group.
    const oAbbr = groupBy(os.filter((e) => e.abbrNorm), (e) => e.abbrNorm);
    const nAbbr = groupBy(ns.filter((e) => e.abbrNorm), (e) => e.abbrNorm);
    for (const [abbr, listO] of oAbbr) {
      const listN = nAbbr.get(abbr) || [];
      if (listO.length === 1 && listN.length === 1) match(listO[0], listN[0]);
    }
    const leftO = os.filter((e) => !matchedOld.has(e.id));
    const leftN = ns.filter((e) => !matchedNew.has(e.id));
    for (const e of leftO) blockedOld.add(e.id);
    for (const e of leftN) blockedNew.add(e.id);
    const shown = os[0].name || ns[0].name || norm;
    if (leftO.length || leftN.length) {
      notes.push(`More than one ${label} has the name "${shown}"; their initials did not tell them apart, so they were left unmatched.`);
    } else {
      notes.push(`More than one ${label} has the name "${shown}"; they were matched by their initials.`);
    }
  }

  // 3. Near matches are never applied — they wait for the person to confirm.
  const leftOld = olds.filter((e) => !matchedOld.has(e.id) && !blockedOld.has(e.id));
  const leftNew = news.filter((e) => !matchedNew.has(e.id) && !blockedNew.has(e.id));
  const pairs = [];
  // Initials that one old and one new entry share can be the same person under a
  // new name, or a new person in an old place: ask, after the close spellings.
  const once = (list) => { const g = groupBy(list, (e) => e.abbrNorm); return (e) => !!e.abbrNorm && g.get(e.abbrNorm)?.length === 1; };
  const onceOld = once(leftOld), onceNew = once(leftNew);
  for (const o of leftOld) {
    for (const n of leftNew) {
      const dist = smallChange(o.norm, n.norm);
      if (dist) pairs.push({ o, n, dist });
      else if (o.abbrNorm === n.abbrNorm && onceOld(o) && onceNew(n)) pairs.push({ o, n, dist: 9 });
    }
  }
  pairs.sort((a, b) =>
    a.dist - b.dist ||
    String(a.o.name).localeCompare(String(b.o.name)) ||
    String(a.n.name).localeCompare(String(b.n.name)) ||
    String(a.o.id).localeCompare(String(b.o.id)));
  const maybeSame = [];
  for (const { o, n, dist } of pairs) {
    if (matchedOld.has(o.id) || matchedNew.has(n.id)) continue;
    matchedOld.add(o.id);
    matchedNew.add(n.id);
    const letters = dist === 1 ? "1 letter" : `${dist} letters`;
    const initials = o.abbrNorm && o.abbrNorm === n.abbrNorm ? `; both have the initials "${o.abbr}"` : "";
    maybeSame.push({
      old: entryOf(o),
      new: entryOf(n),
      why: dist === 9 ? `"${o.name}" and "${n.name}" have the same initials (${o.abbr}).` : `The name "${o.name}" is close to "${n.name}" (${letters} different${initials}).`,
    });
  }

  const newToOld = new Map(samePairs.map((p) => [p.newId, p.oldId]));
  const oldToNew = new Map(samePairs.map((p) => [p.oldId, p.newId]));
  return {
    added: news.filter((e) => !matchedNew.has(e.id)).map(entryOf),
    removed: olds.filter((e) => !matchedOld.has(e.id)).map(entryOf),
    maybeSame,
    same: samePairs,
    notes,
    oldToNew,
    newToOld,
  };
}

function pluralWord(n, one, many) {
  return n === 1 ? one : many;
}

function kindSentences(result, one, many) {
  const out = [];
  if (result.added.length) {
    out.push(`${result.added.length} new ${pluralWord(result.added.length, one, many)}: ${result.added.map((e) => e.name).join(", ")}.`);
  }
  if (result.removed.length) {
    out.push(`${result.removed.length} ${pluralWord(result.removed.length, one, many)} no longer in the timetable: ${result.removed.map((e) => e.name).join(", ")}.`);
  }
  for (const m of result.maybeSame) out.push(m.why);
  out.push(...result.notes);
  return out;
}

function canonicalSchoolSignatures(school, canon) {
  const lessonById = new Map((school.lessons || []).map((l) => [l.id, l]));
  const lessons = [];
  const cards = [];
  for (const l of school.lessons || []) {
    if (!isObject(l)) continue;
    lessons.push(JSON.stringify([
      canon.subject(l.subjectId),
      (l.classIds || []).map(canon.class).sort(),
      (l.teacherIds || []).map(canon.teacher).sort(),
      Number(l.periodsPerWeek) || 0,
      Number(l.periodsPerCard ?? l.lessonLength ?? 1) || 1,
      l.fixedDay ?? null,
      l.fixedPeriod ?? null,
    ]));
  }
  for (const c of school.cards || []) {
    if (!isObject(c) || c.day == null || c.period == null) continue;
    const l = lessonById.get(c.lessonId);
    if (!l) continue;
    cards.push(JSON.stringify([
      canon.subject(l.subjectId),
      (l.classIds || []).map(canon.class).sort(),
      (l.teacherIds || []).map(canon.teacher).sort(),
      Number(c.day),
      Number(c.period),
    ]));
  }
  lessons.sort();
  cards.sort();
  return { lessons, cards };
}

function multisetDelta(a, b) {
  const counts = new Map();
  for (const x of a) counts.set(x, (counts.get(x) || 0) + 1);
  let added = 0;
  for (const x of b) {
    const n = counts.get(x) || 0;
    if (n > 0) counts.set(x, n - 1);
    else added++;
  }
  let removed = 0;
  for (const n of counts.values()) removed += n;
  return { added, removed };
}

/**
 * compareTimetables(oldSchool, newSchool)
 *   → { teachers: { added, removed, maybeSame:[{old,new,why}], same:[{oldId,newId}] },
 *       classes: {…}, subjects: {…},
 *       lessonsChanged, summary: ["plain sentence", …] }
 * `added`/`removed`/`old`/`new` are `{ id, name, abbr }`.
 */
export function compareTimetables(oldSchool, newSchool) {
  const oldS = isObject(oldSchool) ? oldSchool : {};
  const newS = isObject(newSchool) ? newSchool : {};
  const teachers = matchKind(oldS.teachers || [], newS.teachers || [], "teacher");
  const classes = matchKind(oldS.classes || [], newS.classes || [], "class");
  const subjects = matchKind(oldS.subjects || [], newS.subjects || [], "subject");

  const oldCanon = {
    teacher: (id) => `old:${id}`,
    class: (id) => `old:${id}`,
    subject: (id) => `old:${id}`,
  };
  const newCanon = {
    teacher: (id) => (teachers.newToOld.has(id) ? `old:${teachers.newToOld.get(id)}` : `new:${id}`),
    class: (id) => (classes.newToOld.has(id) ? `old:${classes.newToOld.get(id)}` : `new:${id}`),
    subject: (id) => (subjects.newToOld.has(id) ? `old:${subjects.newToOld.get(id)}` : `new:${id}`),
  };
  const before = canonicalSchoolSignatures(oldS, oldCanon);
  const after = canonicalSchoolSignatures(newS, newCanon);
  const lessonsDelta = multisetDelta(before.lessons, after.lessons);
  const cardsDelta = multisetDelta(before.cards, after.cards);
  const lessonsChanged = JSON.stringify(before) !== JSON.stringify(after);

  const summary = [
    ...kindSentences(teachers, "teacher", "teachers"),
    ...kindSentences(classes, "class", "classes"),
    ...kindSentences(subjects, "subject", "subjects"),
  ];
  if (lessonsChanged) {
    const bits = [];
    if (lessonsDelta.added || lessonsDelta.removed) {
      bits.push(`${lessonsDelta.added} added, ${lessonsDelta.removed} removed`);
    }
    if (cardsDelta.added || cardsDelta.removed) {
      bits.push(`${cardsDelta.added} placed card${cardsDelta.added === 1 ? "" : "s"} added, ${cardsDelta.removed} removed`);
    }
    summary.push(`Lessons changed${bits.length ? ` (${bits.join("; ")})` : ""}.`);
  } else if (!summary.length) {
    summary.push("The timetable is the same as the one already in use.");
  } else {
    summary.push("The lessons and their placed periods are unchanged.");
  }
  return { teachers, classes, subjects, lessonsChanged, summary };
}

/* ── Applying a changed timetable ──────────────────────────────────────── */

function validYmd(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

const KIND_TABLES = { teacher: "teachers", class: "classes", subject: "subjects" };
const ID_FIELDS = {
  teacherId: "teacher", teacherid: "teacher", _teacherId: "teacher", classTeacherId: "teacher",
  classteacher: "teacher", classTeacher: "teacher", teacherIds: "teacher", teacherids: "teacher",
  teacher2ids: "teacher", absentTeacherId: "teacher", substituteTeacherId: "teacher",
  classId: "class", classid: "class", _classId: "class", classIds: "class", classids: "class",
  class2ids: "class",
  subjectId: "subject", subjectid: "subject", subjectIds: "subject", subjectids: "subject",
  subject2ids: "subject",
};

function tableIds(school, kind) {
  return new Set((school?.[KIND_TABLES[kind]] || []).map((r) => r?.id).filter((id) => typeof id === "string" && id));
}

function collectWorkspaceIds(ws) {
  const ids = { teacher: new Set(), class: new Set(), subject: new Set() };
  for (const entry of ws.timetables || []) {
    for (const kind of Object.keys(ids)) {
      for (const id of tableIds(entry?.school, kind)) ids[kind].add(id);
    }
  }
  return ids;
}

function remapValue(maps, kind, value) {
  const map = maps[kind];
  if (typeof value === "string") return map.has(value) ? map.get(value) : value;
  if (Array.isArray(value)) return value.map((v) => (typeof v === "string" && map.has(v) ? map.get(v) : v));
  return value;
}

/** Rewrite every teacher / class / subject id occurrence inside `value`. */
function remapDeep(value, maps) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) remapDeep(item, maps);
    return;
  }
  for (const key of Object.keys(value)) {
    const kind = ID_FIELDS[key];
    if (kind) {
      value[key] = remapValue(maps, kind, value[key]);
      continue;
    }
    if (key === "classGroupMap" && isObject(value[key])) {
      const out = {};
      for (const [classId, groupId] of Object.entries(value[key])) {
        out[maps.class.has(classId) ? maps.class.get(classId) : classId] = groupId;
      }
      value[key] = out;
      continue;
    }
    // Maps keyed by a class id and then a subject id: the per-pair daily
    // caps in school.subjectDailyLimit.
    if (key === "subjectDailyLimit" && isObject(value[key])) {
      const out = {};
      for (const [classId, perSubject] of Object.entries(value[key])) {
        const cid = maps.class.has(classId) ? maps.class.get(classId) : classId;
        if (!isObject(perSubject)) { out[cid] = perSubject; continue; }
        const caps = {};
        for (const [subjectId, cap] of Object.entries(perSubject)) {
          caps[maps.subject.has(subjectId) ? maps.subject.get(subjectId) : subjectId] = cap;
        }
        out[cid] = caps;
      }
      value[key] = out;
      continue;
    }
    remapDeep(value[key], maps);
  }
}

function remapSavedViews(school, maps) {
  for (const view of Array.isArray(school.savedViews) ? school.savedViews : []) {
    if (!isObject(view)) continue;
    if (typeof view.selectedClassId === "string" && maps.class.has(view.selectedClassId)) {
      view.selectedClassId = maps.class.get(view.selectedClassId);
    }
    if (typeof view.selectedEntityId === "string") {
      for (const kind of ["teacher", "class", "subject"]) {
        if (maps[kind].has(view.selectedEntityId)) {
          view.selectedEntityId = maps[kind].get(view.selectedEntityId);
          break;
        }
      }
    }
    if (isObject(view.focusRowByPerspective)) {
      for (const kind of ["teacher", "class", "subject"]) {
        const key = kind === "teacher" ? "teacher" : kind === "class" ? "class" : "subject";
        const v = view.focusRowByPerspective[key];
        if (typeof v === "string" && maps[kind].has(v)) view.focusRowByPerspective[key] = maps[kind].get(v);
      }
    }
  }
}

const cardIdOf = (card) =>
  card.cardId || card.id || `placed_${card.lessonId}_${card.day}_${card.period}`;

function entryOn(timetables, date) {
  const list = timetables || [];
  return list.findLast((t) => t.from <= date) || list[list.length - 1] || list[0] || null;
}

function oldName(ws, kind, id, date) {
  if (!id) return "";
  const entries = ws.timetables || [];
  const ordered = [entryOn(entries, date), ...entries.slice().reverse(), ...entries].filter(Boolean);
  for (const entry of ordered) {
    const list = entry.school?.[KIND_TABLES[kind]] || [];
    const found = list.find((r) => r && r.id === id);
    if (found) return found.name || found.short || found.abbr || id;
  }
  return id;
}

/**
 * addTimetable(ws, newSchool, { from, fileName, same })
 *   → { workspace: ws, orphans: [{ date, teacher, className, period }] }
 *
 * Mutates ws.timetables only after everything has been validated and built, so
 * a throw leaves the workspace exactly as it was. `same` is [{ oldId, newId }]
 * saying which new teacher/class/subject is which old one. Cover records are
 * left untouched; records on or after `from` whose cardId is gone from the new
 * timetable are listed in orphans. Ids may repeat between kinds, so say which:
 * same: [{ kind: "teacher" | "class" | "subject", oldId, newId }].
 */
export function addTimetable(ws, newSchool, { from, fileName = "", same = [] } = {}) {
  if (!isObject(ws) || !Array.isArray(ws.timetables)) throw new Error("There is no school to update.");
  if (!isSchool(newSchool)) throw new Error("That file has no timetable in it.");
  if (!validYmd(from)) throw new Error("Choose a valid date for the timetable to start from.");
  if (!Array.isArray(same)) throw new Error("The list of matched people is not a list.");

  const existingIds = collectWorkspaceIds(ws);
  const newIds = {
    teacher: tableIds(newSchool, "teacher"),
    class: tableIds(newSchool, "class"),
    subject: tableIds(newSchool, "subject"),
  };

  // newId → oldId, for each kind
  const mapped = { teacher: new Map(), class: new Map(), subject: new Map() };
  const claimedOld = { teacher: new Map(), class: new Map(), subject: new Map() };
  for (const pair of same) {
    if (!isObject(pair) || typeof pair.oldId !== "string" || !pair.oldId || typeof pair.newId !== "string" || !pair.newId) {
      throw new Error("A matched entry needs an old id and a new id.");
    }
    let anyKind = false;
    for (const kind of pair.kind ? [pair.kind] : ["teacher", "class", "subject"]) {
      const oldOk = existingIds[kind].has(pair.oldId);
      const newOk = newIds[kind].has(pair.newId);
      if (!oldOk && !newOk) continue;
      if (!oldOk) throw new Error("A matched entry names something that is not in this school.");
      if (!newOk) throw new Error("A matched entry names something that is not in the new timetable.");
      anyKind = true;
      if (mapped[kind].has(pair.newId) && mapped[kind].get(pair.newId) !== pair.oldId) {
        throw new Error("The new timetable matched one entry to two old ones.");
      }
      if (claimedOld[kind].has(pair.oldId) && claimedOld[kind].get(pair.oldId) !== pair.newId) {
        throw new Error("Two new entries were matched to the same old entry.");
      }
      mapped[kind].set(pair.newId, pair.oldId);
      claimedOld[kind].set(pair.oldId, pair.newId);
    }
    if (!anyKind) throw new Error("A matched entry was not found in either timetable.");
  }

  // Final id for every id in the new school: matched → old id; anyone else
  // keeps their id unless it would collide with an old id already used in the
  // workspace (which includes the ids the matched entries now take).
  const finalMaps = { teacher: new Map(), class: new Map(), subject: new Map() };
  for (const kind of ["teacher", "class", "subject"]) {
    const map = finalMaps[kind];
    const taken = new Set();
    for (const [newId, oldId] of mapped[kind]) {
      map.set(newId, oldId);
      taken.add(oldId);
    }
    for (const id of newIds[kind]) {
      if (map.has(id)) continue;
      if (!taken.has(id) && !existingIds[kind].has(id)) {
        map.set(id, id);
        taken.add(id);
        continue;
      }
      let n = 2;
      let fresh = `${id}_${n}`;
      while (taken.has(fresh) || newIds[kind].has(fresh) || existingIds[kind].has(fresh)) fresh = `${id}_${++n}`;
      map.set(id, fresh);
      taken.add(fresh);
    }
  }

  const school = structuredClone(newSchool);
  for (const key of Object.keys(school)) {
    if (key.startsWith("_") || COVER_KEYS.includes(key)) delete school[key];
  }

  // Teachers, classes and subjects themselves, then every reference to them.
  for (const kind of ["teacher", "class", "subject"]) {
    const map = finalMaps[kind];
    for (const record of school[KIND_TABLES[kind]] || []) {
      if (record && typeof record.id === "string" && map.has(record.id)) record.id = map.get(record.id);
    }
  }
  remapDeep(school, finalMaps);
  remapSavedViews(school, finalMaps);

  // Orphans: cover records on/after `from` whose card is not in the new timetable.
  const newCardIds = new Set(
    (school.cards || [])
      .filter((c) => isObject(c) && c.day != null && c.period != null)
      .map(cardIdOf)
  );
  const newLessonIds = new Set((school.lessons || []).map((l) => l?.id));
  const newCardsByLesson = new Map();
  for (const c of school.cards || []) {
    if (!isObject(c) || c.day == null || c.period == null) continue;
    const row = lessonByIdLookup(school, c.lessonId);
    if (!row) continue;
    if (!newCardsByLesson.has(c.lessonId)) newCardsByLesson.set(c.lessonId, new Set());
    newCardsByLesson.get(c.lessonId).add(Number(c.period));
  }

  const orphans = [];
  for (const rec of ws.cover?.substitutions || []) {
    if (!isObject(rec) || typeof rec.date !== "string" || rec.date < from) continue;
    let gone = true;
    if (typeof rec.cardId === "string" && rec.cardId) {
      gone = !newCardIds.has(rec.cardId);
    } else if (rec.lessonId && newLessonIds.has(rec.lessonId)) {
      gone = !(newCardsByLesson.get(rec.lessonId)?.has(Number(rec.period)));
    }
    if (!gone) continue;
    const teacherId = rec.absentTeacherId || rec.substituteTeacherId || "";
    const classId = rec.classId || (Array.isArray(rec.classIds) ? rec.classIds[0] : "") || "";
    orphans.push({
      date: rec.date,
      teacher: oldName(ws, "teacher", teacherId, rec.date) || teacherId,
      className: oldName(ws, "class", classId, rec.date) || classId,
      period: rec.period ?? null,
    });
  }
  orphans.sort((a, b) => String(a.date).localeCompare(String(b.date)) || (Number(a.period) || 0) - (Number(b.period) || 0));

  const entry = { from, addedAt: Date.now(), fileName: String(fileName || ""), school };
  const timetables = (ws.timetables || []).filter((t) => t?.from !== from).concat(entry);
  timetables.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));

  // Commit only now: everything above worked on copies.
  ws.timetables = timetables;
  return { workspace: ws, orphans };
}

function lessonByIdLookup(school, id) {
  return (school.lessons || []).find((l) => l && l.id === id);
}
