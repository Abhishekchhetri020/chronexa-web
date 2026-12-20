import { cardPeriods } from "../../solver/card_patterns.js";
/* W3-1 · Automatic backups + version history (gap study §3 / P2-2 "partial").
 *
 * Two halves, deliberately separated so the policy is unit-testable without a
 * browser:
 *
 *   1. The RING — `createBackupStore(adapter, limits)` keeps the last
 *      MAX_VERSIONS snapshots (20) of the whole school, size-capped
 *      (MAX_TOTAL_BYTES = 50 MB): newest first, oldest dropped. Every write
 *      goes to IndexedDB (`chronexa-backups`), never localStorage — a 1482-card
 *      school is ~280 KB of JSON and localStorage is ~5 MB total. A tiny
 *      `meta` store mirrors each record without `payload` so listing 20
 *      versions does not read 5 MB of payloads.
 *      `components/auto_save.js` drives it on a timer and on meaningful change
 *      (`app:school-changed`); failures are a quiet notice and never touch the
 *      localStorage autosave, so a broken backup ring cannot lose work.
 *
 *   2. The PANEL — list (time · size · label = last undo label), read-only
 *      PREVIEW (C2 snapshot via `io/publish.js` buildSnapshot + the published
 *      viewer), DIFF vs the current timetable (lessons moved / added /
 *      removed), and RESTORE. Restore applies the stored school through
 *      `APP.mutate` (contract C1) so ⌘Z puts the edit back.
 *
 * No new dependencies; IndexedDB is the platform API.
 */
import "../state.js";

export const MAX_VERSIONS = 20;
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
/** Editing is bursty — one backup per burst, not one per keystroke. */
export const CHANGE_DEBOUNCE_MS = 800;

const DB_NAME = "chronexa-backups";
const DB_VERSION = 1;
const STORE = "versions";
const META_STORE = "meta";

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const DEFAULT_LIMITS = { maxVersions: MAX_VERSIONS, maxBytes: MAX_TOTAL_BYTES };

// ─── pure helpers (unit-tested; no DOM, no IndexedDB) ───────────────────────

export function hashString(s) {
  let h = 5381;
  const str = String(s == null ? "" : s);
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function deepClone(value) {
  try {
    if (typeof structuredClone === "function") return structuredClone(value);
  } catch (e) { /* fall through to JSON */ }
  return JSON.parse(JSON.stringify(value));
}

/** A copy of the school fit for storage: `_idx` is derived, so it is dropped
 *  (CreateNew.refreshIndex rebuilds it on restore). */
export function stripForBackup(school) {
  if (!school || typeof school !== "object") return null;
  const out = {};
  for (const key of Object.keys(school)) {
    if (key === "_idx") continue;
    out[key] = school[key];
  }
  return deepClone(out);
}

/** Is this school worth a slot in the ring? */
export function isBackupWorthy(school) {
  if (!school || typeof school !== "object") return false;
  return !!(school.schoolName
    || (school.cards || []).length
    || (school.lessons || []).length
    || (school.classes || []).length);
}

/**
 * Which ids must go? Newest-first greedy keep: always keep at least one
 * version, then keep while under BOTH the count cap and the byte cap.
 * @param {Array<{id:string,ts:number,bytes?:number}>} metas
 * @param {{maxVersions?:number,maxBytes?:number}} [limits]
 * @returns {string[]} ids to delete (oldest first)
 */
export function planEvictions(metas, limits) {
  const lim = Object.assign({}, DEFAULT_LIMITS, limits || {});
  const sorted = (metas || []).slice().sort((a, b) =>
    (a.ts - b.ts) || String(a.id).localeCompare(String(b.id)));
  const drop = [];
  let kept = 0;
  let total = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const m = sorted[i];
    const bytes = Math.max(0, m && Number.isFinite(m.bytes) ? m.bytes : 0);
    const fits = kept === 0 || (kept < lim.maxVersions && total + bytes <= lim.maxBytes);
    if (fits) { kept += 1; total += bytes; }
    else drop.push(m.id);
  }
  return drop.reverse();
}

function placementsByLesson(school) {
  const out = new Map();
  const lessonById = new Map(((school && school.lessons) || []).map((l) => [l.id, l]));
  const cards = ((school && school.cards) || []).filter((c) => c && c.lessonId != null);
  for (const { card } of cardPeriods(cards, (c) => lessonById.get(c.lessonId) || {})) {
    const day = card.day | 0;
    const period = card.period | 0;
    if (period < 1) continue;
    const key = String(card.lessonId);
    let slots = out.get(key);
    if (!slots) { slots = new Map(); out.set(key, slots); }
    slots.set(day + "|" + period, { day, period });
  }
  return out;
}

function slotsOf(map, lessonId) {
  const slots = map.get(String(lessonId));
  return slots ? [...slots.values()].sort((a, b) => (a.day - b.day) || (a.period - b.period)) : [];
}

/**
 * What changed between two schools, at the level a coordinator cares about:
 * where each LESSON sits. Slots removed and added for the same lesson are
 * paired into a "move", so a drag reads as one moved lesson, not as
 * removed+added.
 * @returns {{moved:Array,added:Array,removed:Array,counts:object,total:number}}
 */
export function diffSchools(before, after) {
  const b = placementsByLesson(before);
  const a = placementsByLesson(after);
  const ids = new Set([...b.keys(), ...a.keys()]);
  const moved = [], added = [], removed = [];
  for (const id of [...ids].sort()) {
    const bs = slotsOf(b, id);
    const as = slotsOf(a, id);
    const paired = Math.min(bs.length, as.length);
    for (let i = 0; i < paired; i++) {
      if (bs[i].day !== as[i].day || bs[i].period !== as[i].period) {
        moved.push({ lessonId: id, from: bs[i], to: as[i] });
      }
    }
    for (let i = paired; i < bs.length; i++) removed.push({ lessonId: id, day: bs[i].day, period: bs[i].period });
    for (let i = paired; i < as.length; i++) added.push({ lessonId: id, day: as[i].day, period: as[i].period });
  }
  const counts = { moved: moved.length, added: added.length, removed: removed.length };
  return { moved, added, removed, counts, total: counts.moved + counts.added + counts.removed };
}

function findById(list, id) {
  for (const item of list || []) if (item && item.id === id) return item;
  return null;
}

export function lessonLabel(school, lessonId) {
  const lesson = (school && school._idx && school._idx.lessonById
    && school._idx.lessonById[lessonId]) || findById(school && school.lessons, lessonId);
  const subject = lesson ? findById(school && school.subjects, lesson.subjectId) : null;
  const name = subject ? (subject.name || subject.abbr || subject.id) : (lessonId || "lesson");
  const classes = lesson
    ? (lesson.classIds || []).map((id) => {
        const cls = findById(school && school.classes, id);
        return cls ? (cls.name || cls.short || id) : id;
      })
    : [];
  return classes.length ? name + " (" + classes.join(", ") + ")" : String(name);
}

export function dayLabel(school, day) {
  const d = day | 0;
  for (const def of (school && school.daysDefs) || []) {
    const bits = String((def && def.bits) || "");
    if (!bits || bits.includes(",")) continue;
    if (bits.split("").filter((c) => c === "1").length !== 1) continue;
    if (bits.indexOf("1") === d) return String(def.name || DAY_NAMES[d] || "Day " + (d + 1));
  }
  return DAY_NAMES[d] || "Day " + (d + 1);
}

export function periodLabel(school, period) {
  const bell = (school && school.bell && Array.isArray(school.bell.periods) && school.bell)
    || (school && Array.isArray(school.bells) && school.bells.find((b) => b && Array.isArray(b.periods)))
    || null;
  const p = bell ? (bell.periods || []).find((x) => (x.index | 0) === (period | 0)) : null;
  return p && p.label ? String(p.label) : String(period | 0);
}

export function slotLabel(school, slot) {
  return dayLabel(school, slot.day) + " · " + periodLabel(school, slot.period);
}

const ENTITY_COLLECTIONS = [
  { key: "classes", label: "classes" },
  { key: "lessons", label: "lessons" },
  { key: "teachers", label: "teachers" },
  { key: "subjects", label: "subjects" },
  { key: "classrooms", label: "classrooms" },
  { key: "relations", label: "relations", byContent: true },
  { key: "groups", label: "groups" },
  { key: "classroomsupervisions", label: "supervisions" },
];

function stableStringify(v) {
  if (v == null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
  return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stableStringify(v[k])).join(",") + "}";
}

function entityName(collKey, school, row) {
  if (!row) return "?";
  if (row.name || row.short) return String(row.name || row.short);
  if (collKey === "lessons") return lessonLabel(school, row.id);
  if (collKey === "relations") return String(row.typ || "relation");
  return String(row.id || "?");
}

/**
 * Entity-level diff between two schools (gap #17): per collection, ids
 * added / removed / changed (same id, different content). Relations carry
 * no stable id, so they diff by content hash multiset (a changed relation
 * reads as one removed + one added).
 */
export function diffEntities(before, after) {
  const out = {};
  for (const coll of ENTITY_COLLECTIONS) {
    const bList = (before && before[coll.key]) || [];
    const aList = (after && after[coll.key]) || [];
    const added = [], removed = [], changed = [];
    if (coll.byContent) {
      const countHashes = (list) => {
        const m = new Map();
        for (const r of list) {
          const h = hashString(stableStringify(r));
          m.set(h, (m.get(h) || 0) + 1);
        }
        return m;
      };
      const bH = countHashes(bList), aH = countHashes(aList);
      const rowByHash = new Map();
      for (const r of bList) rowByHash.set(hashString(stableStringify(r)), r);
      for (const r of aList) rowByHash.set(hashString(stableStringify(r)), r);
      for (const [h, n] of bH) {
        const extra = n - (aH.get(h) || 0);
        for (let i = 0; i < extra; i++) removed.push(rowByHash.get(h));
      }
      for (const [h, n] of aH) {
        const extra = n - (bH.get(h) || 0);
        for (let i = 0; i < extra; i++) added.push(rowByHash.get(h));
      }
    } else {
      const bMap = new Map(bList.filter((r) => r && r.id != null).map((r) => [String(r.id), r]));
      const aMap = new Map(aList.filter((r) => r && r.id != null).map((r) => [String(r.id), r]));
      for (const [id, r] of aMap) if (!bMap.has(id)) added.push(r);
      for (const [id, r] of bMap) {
        if (!aMap.has(id)) removed.push(r);
        else if (stableStringify(r) !== stableStringify(aMap.get(id))) changed.push({ id, before: r, after: aMap.get(id) });
      }
    }
    out[coll.key] = { label: coll.label, added, removed, changed };
  }
  return out;
}

/** One-line itemised summary, e.g. "+4 classes, +172 lessons, 38 cards moved, 2 relations changed". */
export function entitySummary(before, after, cardDiff) {
  const ed = diffEntities(before, after);
  const parts = [];
  for (const coll of ENTITY_COLLECTIONS) {
    const e = ed[coll.key];
    if (e.added.length) parts.push(`+${e.added.length} ${e.label}`);
    if (e.removed.length) parts.push(`-${e.removed.length} ${e.label}`);
    if (e.changed.length) parts.push(`${e.changed.length} ${e.label} changed`);
  }
  const c = (cardDiff && cardDiff.counts) || {};
  if (c.moved) parts.push(`${c.moved} cards moved`);
  if (c.added) parts.push(`${c.added} cards placed`);
  if (c.removed) parts.push(`${c.removed} cards removed`);
  return parts.length ? parts.join(", ") : "No changes";
}

/**
 * Per-cell placement diff for one class or teacher (gap #17 grid diff):
 * cells keyed `${day}|${period}` with before/after lesson ids and a status.
 */
export function gridDiffForEntity(before, after, perspective, entityId) {
  const belongs = (school, lesson) => {
    if (!lesson) return false;
    if (perspective === "teacher") return (lesson.teacherIds || []).includes(entityId);
    return (lesson.classIds || []).includes(entityId);
  };
  const spanOf = (l) => Math.max(1, l.lessonLength || l.periodsPerCard || (l.isLabDouble ? 2 : 1));
  const cellsOf = (school) => {
    const lessonById = new Map(((school && school.lessons) || []).map((l) => [l.id, l]));
    const cells = new Map();
    const addCell = (day, period, lessonId) => {
      const k = `${day}|${period}`;
      if (!cells.has(k)) cells.set(k, []);
      if (!cells.get(k).includes(lessonId)) cells.get(k).push(lessonId);
    };
    // Group rows per (lesson, day) and expand spans like the editor:
    // solver cards are one row per occurrence (start period only), while
    // imported cards are one row per occupied period. A consecutive run
    // shorter than the lesson span is a single-row occurrence and expands
    // to the full span; longer runs are already per-period rows.
    const byLessonDay = new Map();
    for (const card of (school && school.cards) || []) {
      const lesson = lessonById.get(card.lessonId);
      if (!belongs(school, lesson)) continue;
      const gk = `${card.lessonId}|${card.day}`;
      if (!byLessonDay.has(gk)) byLessonDay.set(gk, { lesson, day: card.day, periods: new Set() });
      byLessonDay.get(gk).periods.add(card.period);
    }
    for (const { lesson, day, periods } of byLessonDay.values()) {
      const span = spanOf(lesson);
      const sorted = [...periods].sort((a, b) => a - b);
      let i = 0;
      while (i < sorted.length) {
        let j = i + 1;
        while (j < sorted.length && sorted[j] === sorted[j - 1] + 1) j++;
        const run = sorted.slice(i, j);
        if (span > 1 && run.length < span) {
          for (let p = run[0]; p < run[0] + span; p++) addCell(day, p, lesson.id);
        } else {
          for (const p of run) addCell(day, p, lesson.id);
        }
        i = j;
      }
    }
    return cells;
  };
  const bCells = cellsOf(before), aCells = cellsOf(after);
  const keys = new Set([...bCells.keys(), ...aCells.keys()]);
  const days = Math.max(1, Math.min(7, parseInt((after && after.daysPerWeek) || (before && before.daysPerWeek) || 6, 10) || 6));
  const bellPeriods = ((after && after.bell && after.bell.periods) || (before && before.bell && before.bell.periods) || [])
    .filter((p) => p && p.isTeaching !== false)
    .map((p) => Number(p.index))
    .filter(Number.isFinite);
  const periods = bellPeriods.length ? bellPeriods : [1, 2, 3, 4, 5, 6, 7, 8];
  const cells = [];
  for (const k of keys) {
    const [day, period] = k.split("|").map(Number);
    const b = bCells.get(k) || [], a = aCells.get(k) || [];
    const same = b.length === a.length && b.every((x) => a.includes(x));
    cells.push({
      day, period, before: b, after: a,
      status: same ? "same" : (b.length && a.length ? "changed" : (a.length ? "added" : "removed")),
    });
  }
  return { days, periods, cells };
}

/** Human-readable diff: a count summary plus one line per change. */
export function describeDiff(school, diff) {
  const d = diff || { moved: [], added: [], removed: [], counts: {} };
  const lines = [];
  for (const m of d.moved || []) {
    lines.push({ kind: "moved", lessonId: m.lessonId,
      text: lessonLabel(school, m.lessonId) + " · moved " + slotLabel(school, m.from) + " → " + slotLabel(school, m.to) });
  }
  for (const a of d.added || []) {
    lines.push({ kind: "added", lessonId: a.lessonId,
      text: lessonLabel(school, a.lessonId) + " · added at " + slotLabel(school, a) });
  }
  for (const r of d.removed || []) {
    lines.push({ kind: "removed", lessonId: r.lessonId,
      text: lessonLabel(school, r.lessonId) + " · removed from " + slotLabel(school, r) });
  }
  const c = d.counts || {};
  const summary = (c.moved | 0) + " moved · " + (c.added | 0) + " added · " + (c.removed | 0) + " removed";
  return { summary, lines, counts: { moved: c.moved | 0, added: c.added | 0, removed: c.removed | 0 } };
}

// ─── adapters ────────────────────────────────────────────────────────────────

function toMeta(rec) {
  return {
    id: rec.id, historyKey: rec.historyKey, ts: rec.ts, bytes: rec.bytes, sizeKB: rec.sizeKB, hash: rec.hash,
    label: rec.label, schoolName: rec.schoolName, cards: rec.cards, lessons: rec.lessons,
  };
}

/** In-memory adapter: identical contract to IndexedDB, used by unit tests. */
export function createMemoryAdapter() {
  const rows = new Map();
  return {
    kind: "memory",
    async list() { return [...rows.values()].map(toMeta); },
    async get(id) { const rec = rows.get(id); return rec ? deepClone(rec) : null; },
    async put(rec) { rows.set(rec.id, deepClone(rec)); },
    async remove(id) { rows.delete(id); },
    async clear() { rows.clear(); },
    _size() { return rows.size; },
  };
}

export function createIdbAdapter() {
  let dbPromise = null;

  function openDb() {
    return new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const os = db.createObjectStore(STORE, { keyPath: "id" });
          os.createIndex("ts", "ts", { unique: false });
        }
        if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB unavailable"));
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    });
  }
  function db() { if (!dbPromise) dbPromise = openDb(); return dbPromise; }
  function request(r) {
    return new Promise((resolve, reject) => {
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error || new Error("IndexedDB request failed"));
    });
  }
  function settle(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction failed"));
    });
  }
  async function write(work) {
    const d = await db();
    const tx = d.transaction([STORE, META_STORE], "readwrite");
    work(tx.objectStore(STORE), tx.objectStore(META_STORE));
    await settle(tx);
  }

  return {
    kind: "indexeddb",
    async list() {
      const d = await db();
      const tx = d.transaction(META_STORE, "readonly");
      const all = await request(tx.objectStore(META_STORE).getAll());
      return all || [];
    },
    async get(id) {
      const d = await db();
      const tx = d.transaction(STORE, "readonly");
      const rec = await request(tx.objectStore(STORE).get(id));
      return rec || null;
    },
    async put(rec) { await write((full, meta) => { full.put(rec); meta.put(toMeta(rec)); }); },
    async remove(id) { await write((full, meta) => { full.delete(id); meta.delete(id); }); },
    async clear() { await write((full, meta) => { full.clear(); meta.clear(); }); },
  };
}

function noopStore(limits) {
  return {
    limits: limits,
    available: false,
    record: async () => null,
    list: async () => [],
    get: async () => null,
    remove: async () => false,
    clear: async () => false,
  };
}

/**
 * The rolling ring. All calls are serialized: a slow write can never interleave
 * with the next one, and a rejected call cannot poison the chain.
 */
export function createBackupStore(adapter, limits) {
  const lim = Object.assign({}, DEFAULT_LIMITS, limits || {});
  if (!adapter) return noopStore(lim);

  let chain = Promise.resolve();
  function serialize(fn) {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  }

  function newId(ts) {
    return "bk_" + Number(ts).toString(36) + "_" + Math.random().toString(36).slice(2, 7);
  }

  async function recordImpl(school, opts) {
    const o = opts || {};
    if (!isBackupWorthy(school)) return null;
    const payload = stripForBackup(school);
    const json = JSON.stringify(payload);
    const bytes = json.length;   // UTF-16 code units: a close-enough ASCII size
    const hash = hashString(json);
    const metas = await adapter.list();
    const newest = metas.filter(m => m.historyKey === o.historyKey).sort((a, b) => (b.ts - a.ts))[0] || null;
    // Nothing changed since the newest version — do not burn a ring slot.
    if (!o.force && newest && newest.hash === hash) return null;
    const ts = Number.isFinite(o.ts) ? o.ts : Date.now();
    const rec = {
      id: newId(ts), historyKey: o.historyKey,
      ts: ts,
      bytes: bytes,
      sizeKB: Math.max(1, Math.round(bytes / 1024)),
      hash: hash,
      label: String(o.label || "Change"),
      schoolName: payload.schoolName || payload.name || "(untitled)",
      cards: (payload.cards || []).length,
      lessons: (payload.lessons || []).length,
      payload: payload,
    };
    await adapter.put(rec);
    const after = await adapter.list();
    for (const id of planEvictions(after, lim)) {
      try { await adapter.remove(id); } catch (e) { /* keep the rest of the ring */ }
    }
    return rec;
  }

  return {
    limits: lim,
    available: true,
    record: (school, opts) => serialize(() => recordImpl(school, opts)),
    list: () => serialize(async () => (await adapter.list()).slice().sort((a, b) => b.ts - a.ts)),
    get: (id) => serialize(() => adapter.get(id)),
    remove: (id) => serialize(() => adapter.remove(id)),
    clear: () => serialize(() => adapter.clear()),
  };
}

// ─── app singleton ───────────────────────────────────────────────────────────

const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

function pickAdapter() {
  if (!isBrowser) return null;
  try {
    if (typeof indexedDB !== "undefined" && indexedDB) return createIdbAdapter();
  } catch (e) { /* private mode / blocked storage */ }
  return null;
}

let activeStore = createBackupStore(pickAdapter(), DEFAULT_LIMITS);
let warnMissingOnce = false;

function notify(msg, tone) {
  const fn = (isBrowser && window._chrxNotify) || console.log;
  try { fn(msg, tone); } catch (e) { /* never let a notice break editing */ }
}

/** Swap the store (tests) — returns the new store. */
export function configure(adapter, limits) {
  activeStore = createBackupStore(adapter, limits || DEFAULT_LIMITS);
  return activeStore;
}

export function currentStore() { return activeStore; }

// Schools with identical names can belong to different people. Keep the
// browser-local history key outside the school and out of portable files.
const historyKeys = new WeakMap();
export function attachHistory(school, key) {
  if (key) historyKeys.set(school, key);
}
export function historyKey(school) {
  if (!historyKeys.has(school)) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    historyKeys.set(school, Array.from(bytes, b => b.toString(16).padStart(2, "0")).join(""));
  }
  return historyKeys.get(school);
}

export async function exportVersions(school) {
  const key = historyKey(school);
  const rows = (await list()).filter(row => row.historyKey === key);
  return Promise.all(rows.map(async row => {
    const { ts, label, payload } = await get(row.id);
    return { ts, label, payload };
  }));
}

export async function importVersions(school, versions) {
  if (!versions.length) return;
  if (!activeStore.available) throw new Error("Version storage is unavailable in this browser.");
  if (versions.length > MAX_VERSIONS) throw new Error("Too many project versions.");
  const key = historyKey(school);
  for (const v of versions.slice().reverse()) {
    await activeStore.record(v.payload, { historyKey: key, ts: v.ts, label: v.label, force: true });
  }
}

export function record(school, opts) {
  if (!activeStore.available) {
    if (!warnMissingOnce) {
      warnMissingOnce = true;
      notify("Automatic backups are off in this browser — the localStorage autosave still protects your work.", "warn");
    }
    return Promise.resolve(null);
  }
  return activeStore.record(school, { ...opts, historyKey: historyKey(school) }).catch(() => {
    if (!warnMissingOnce) {
      warnMissingOnce = true;
      notify("Backup skipped (storage error) — your autosave is unaffected.", "warn");
    }
    return null;
  });
}

export function list() { return activeStore.list(); }
export function get(id) { return activeStore.get(id); }
export function remove(id) { return activeStore.remove(id); }
export function clear() { return activeStore.clear(); }
export function available() { return activeStore.available; }

// ─── restore (through APP.mutate, so ⌘Z puts the edit back) ──────────────────

function replaceSchoolContents(target, source) {
  for (const key of Object.keys(target)) {
    if (key !== "_idx") delete target[key];
  }
  for (const key of Object.keys(source || {})) {
    if (key === "_idx") continue;
    target[key] = deepClone(source[key]);
  }
}

/** Undoable re-render of the workspace after a restore / undo / redo. The
 *  editor activator rebuilds the grid on `entity:changed`. */
export function syncWorkspace() {
  if (!isBrowser) return;
  try {
    document.dispatchEvent(new CustomEvent("entity:changed",
      { detail: { entity: "school", source: "version-history" } }));
  } catch (e) { /* no DOM */ }
}

export function applyRestore(payload, label) {
  if (!isBrowser) return false;
  const APP = window.APP;
  if (!APP || !APP.school || !payload) return false;
  if (typeof APP.mutate === "function") {
    APP.mutate(label || "Restore version", (school) => { replaceSchoolContents(school, payload); });
  } else {
    replaceSchoolContents(APP.school, payload);
    if (window.CreateNew && typeof window.CreateNew.refreshIndex === "function") {
      try { window.CreateNew.refreshIndex(); } catch (e) { /* derived index only */ }
    }
  }
  syncWorkspace();
  return true;
}

// ─── panel ───────────────────────────────────────────────────────────────────

const PANEL_ID = "chrx-version-history";

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function ensureStyles() {
  if (document.getElementById("chrx-vh-styles")) return;
  const style = document.createElement("style");
  style.id = "chrx-vh-styles";
  style.textContent = `
.chrx-vh-scrim{position:fixed;inset:0;background:rgba(15,23,42,.55);display:flex;align-items:flex-start;justify-content:center;padding:24px;z-index:1000;overflow:auto}
.chrx-vh-panel{background:var(--chrx-bg-elev,#fff);color:var(--chrx-fg,#0f172a);border:1px solid var(--chrx-line,#e2e8f0);border-radius:12px;max-width:820px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.3);font-family:var(--chrx-font-sans,-apple-system,BlinkMacSystemFont,sans-serif);display:flex;flex-direction:column;max-height:88vh}
.chrx-vh-panel header{display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1px solid var(--chrx-line,#e2e8f0)}
.chrx-vh-panel h2{margin:0;font-family:var(--chrx-font-sans,sans-serif);font-size:17px;font-weight:700;color:var(--chrx-fg,#0f172a);display:flex;align-items:center;gap:8px}
.chrx-vh-close{background:none;border:0;font-size:22px;line-height:1;cursor:pointer;color:var(--chrx-fg-secondary,#64748b)}
.chrx-vh-close:hover{color:var(--chrx-fg,#0f172a)}
.chrx-vh-body{padding:10px 18px 16px;overflow:auto}
.chrx-vh-note{font-size:12px;color:var(--chrx-fg-secondary,#64748b);margin:0 0 10px}
.chrx-vh-empty{padding:24px;text-align:center;color:var(--chrx-fg-secondary,#94a3b8);font-size:13px}
.chrx-vh-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 8px;border-bottom:1px solid var(--chrx-line-soft,#f1f5f9);border-radius:6px}
.chrx-vh-row.is-newest{background:var(--chrx-bg-tile,#f8fafc)}
.chrx-vh-meta{min-width:0}
.chrx-vh-badges{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.chrx-vh-badges span{font-size:11px;font-weight:600;border-radius:5px;padding:2px 6px;background:var(--chrx-line-soft,#f1f5f9)}
.chrx-vh-badges .is-added{background:#dcfce7;color:#166534}
.chrx-vh-badges .is-changed{background:#fef3c7;color:#92400e}
.chrx-vh-badges .is-removed{background:#fee2e2;color:#991b1b}
.chrx-vh-label{display:block;font-size:14px;font-weight:600;color:var(--chrx-fg,#0f172a)}
.chrx-vh-time{display:block;font-size:11px;color:var(--chrx-fg-secondary,#64748b)}
.chrx-vh-stat{display:block;font-size:11px;color:var(--chrx-fg-tertiary,#94a3b8)}
.chrx-vh-actions{display:flex;gap:6px;flex-shrink:0}
.chrx-vh-actions button{border:1px solid var(--chrx-line,#cbd5e1);background:var(--chrx-bg-tile,#fff);color:var(--chrx-fg,#0f172a);padding:4px 10px;border-radius:5px;font-size:12px;cursor:pointer}
.chrx-vh-actions button:hover{filter:brightness(.95)}
.chrx-vh-actions button.danger{color:#dc2626;border-color:rgba(220,38,38,.4)}
:root[data-theme="dark"] .chrx-vh-actions button.danger{color:#f87171;border-color:rgba(248,113,113,.45)}
.chrx-vh-preview-head,.chrx-vh-diff-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.chrx-vh-preview-head span,.chrx-vh-diff-head span{font-size:12px;color:var(--chrx-fg-secondary,#475569)}
.chrx-vh-preview-mount{border:1px solid var(--chrx-line,#e2e8f0);border-radius:8px;overflow:auto;max-height:62vh;background:var(--chrx-bg-tile,#f8fafc)}
.chrx-vh-diff-summary{font-weight:600;color:var(--chrx-accent,#0d4f54)}
.chrx-vh-diff-list{list-style:none;margin:6px 0 0;padding:0;font-size:13px}
.chrx-vh-diff-controls,.chrx-vh-gridcontrols{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:8px 0;font-size:13px}
.chrx-vh-entity{margin:6px 0;font-size:13px}
.chrx-vh-entity summary{cursor:pointer;font-weight:600}
.chrx-vh-grids{display:flex;gap:16px;flex-wrap:wrap;margin-top:10px}
.chrx-vh-gridwrap{flex:1 1 320px;min-width:0;overflow-x:auto}
.chrx-vh-grid{table-layout:fixed}
.chrx-vh-grid td{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chrx-vh-gridwrap h4{margin:4px 0;font-size:13px}
.chrx-vh-grid{border-collapse:collapse;font-size:12px;width:100%}
.chrx-vh-grid th,.chrx-vh-grid td{border:1px solid var(--chrx-line,#cbd5e1);padding:3px 6px;text-align:left;min-width:44px}
.chrx-vh-grid th{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chrx-vh-dayshort{display:none}
@media (max-width:640px){.chrx-vh-dayfull{display:none}.chrx-vh-dayshort{display:inline}}
.chrx-vh-cell.is-added{background:#dcfce7}
.chrx-vh-cell.is-removed{background:#fee2e2}
.chrx-vh-cell.is-changed{background:#fef9c3}
.chrx-vh-legend{padding:1px 6px;border-radius:3px}
.chrx-vh-diff__item{padding:6px 8px;border-left:3px solid var(--chrx-line,#cbd5e1);margin-bottom:4px;background:var(--chrx-bg-tile,#f8fafc);color:var(--chrx-fg,#0f172a)}
.chrx-vh-diff__item--moved{border-left-color:var(--chrx-accent,#0d4f54)}
.chrx-vh-diff__item--added{border-left-color:#059669}
.chrx-vh-diff__item--removed{border-left-color:#dc2626}
.chrx-vh-back{border:1px solid var(--chrx-line,#cbd5e1);background:var(--chrx-bg-tile,#fff);color:var(--chrx-fg,#0f172a);border-radius:5px;padding:4px 10px;font-size:12px;cursor:pointer}
`;
  document.head.appendChild(style);
}

let vhKeyHandler = null;
let vhPreviousFocus = null;
function closePanel() {
  if (vhKeyHandler) {
    document.removeEventListener("keydown", vhKeyHandler, true);
    vhKeyHandler = null;
  }
  const existing = document.getElementById(PANEL_ID);
  if (existing) existing.remove();
  if (vhPreviousFocus && vhPreviousFocus.isConnected && typeof vhPreviousFocus.focus === "function") {
    try { vhPreviousFocus.focus(); } catch (_) {}
  }
  vhPreviousFocus = null;
}

async function ensureViewer() {
  if (window.ChronexaViewer && typeof window.ChronexaViewer.render === "function") return window.ChronexaViewer;
  try {
    const mod = await import("../../viewer/render.js");
    if (mod && typeof mod.render === "function") return { render: mod.render };
  } catch (e) { /* published viewer not reachable */ }
  return window.ChronexaViewer && typeof window.ChronexaViewer.render === "function" ? window.ChronexaViewer : null;
}

function showBadges(host, before, after) {
  function badge(text, kind, title = "") {
    const tag = document.createElement("span");
    tag.className = kind;
    tag.textContent = text;
    tag.title = title;
    host.appendChild(tag);
  }
  const entities = Object.values(diffEntities(before, after));
  for (const e of entities) {
    if (e.added.length) badge(`+${e.added.length} ${e.label}`, "is-added");
  }
  for (const [key, sign] of [["changed", "~"], ["removed", "-"]]) {
    const counts = entities.filter(e => e[key].length);
    const total = counts.reduce((sum, e) => sum + e[key].length, 0);
    if (total) badge(`${sign}${total} ${key}`, "is-" + key,
      counts.map(e => `${e[key].length} ${e.label}`).join(", "));
  }
  const { moved, added, removed } = diffSchools(before, after).counts;
  if (moved) badge(`${moved} cards moved`, "is-changed");
  if (added) badge(`+${added} cards placed`, "is-added");
  if (removed) badge(`-${removed} cards removed`, "is-removed");
  if (!host.childElementCount) badge("No entity or placement changes", "");
}

// Keep list() metadata-only. Read each snapshot once, newest first, retaining
// just the adjacent pair. This also covers older backups and deleted versions.
async function fillBadges(hosts, versions) {
  let newer;
  for (const [i, version] of versions.entries()) {
    if (!hosts[i].isConnected) return;
    const older = await get(version.id).catch(() => null);
    if (i > 0) {
      const host = hosts[i - 1];
      if (older?.payload && newer?.payload) showBadges(host, older.payload, newer.payload);
      else host.textContent = "Comparison unavailable";
    }
    newer = older;
  }
}

function renderList(body, versions) {
  if (!versions.length) {
    body.innerHTML = '<div class="chrx-vh-empty">'
      + (available()
        ? "No versions yet. Backups are taken automatically as you edit."
        : "Automatic backups are unavailable in this browser. The localStorage autosave still holds your latest state.")
      + "</div>";
    return;
  }
  const rows = versions.map((v, i) => `
    <div class="chrx-vh-row${i === 0 ? " is-newest" : ""}" data-vh-version data-vh-id="${esc(v.id)}"
         data-vh-ts="${v.ts}" data-vh-label="${esc(v.label)}">
      <div class="chrx-vh-meta">
        <strong class="chrx-vh-label">${esc(v.label || "Version")}</strong>
        <span class="chrx-vh-time">${esc(new Date(v.ts).toLocaleString())}${i === 0 ? " · newest" : ""}</span>
        <span class="chrx-vh-stat">${v.sizeKB | 0} KB · ${v.cards | 0} cards · ${v.lessons | 0} lessons</span>
        <div class="chrx-vh-badges" aria-label="Changes since previous version">${i === versions.length - 1 ? "<span>Oldest saved version</span>" : ""}</div>
      </div>
      <div class="chrx-vh-actions">
        <button type="button" data-vh-act="preview" data-vh-id="${esc(v.id)}">Preview</button>
        <button type="button" data-vh-act="diff" data-vh-id="${esc(v.id)}">Compare</button>
        <button type="button" data-vh-act="restore" data-vh-id="${esc(v.id)}">↶ Restore</button>
        <button type="button" class="danger" data-vh-act="delete" data-vh-id="${esc(v.id)}" aria-label="Delete version">✕</button>
      </div>
    </div>`).join("");
  const cap = currentStore().limits || DEFAULT_LIMITS;
  body.innerHTML = `<p class="chrx-vh-note">${versions.length} of ${cap.maxVersions} versions kept automatically`
    + (available() ? " (newest first; oldest dropped)" : "") + ".</p>" + rows;
  if (versions.length > 1) void fillBadges(body.querySelectorAll(".chrx-vh-badges"), versions);
}

function versionHead(extra) {
  return `<button type="button" class="chrx-vh-back" data-vh-act="back">← Back to list</button>`
    + `<span>${esc(extra)}</span>`;
}

async function showPreview(body, rec) {
  body.innerHTML = `<div class="chrx-vh-preview">
      <div class="chrx-vh-preview-head">${versionHead("Read-only preview · " + new Date(rec.ts).toLocaleString())}</div>
      <div class="chrx-vh-preview-mount" data-vh-preview-mount></div>
    </div>`;
  const mount = body.querySelector("[data-vh-preview-mount]");
  const build = window.APP && window.APP.io && window.APP.io.buildSnapshot;
  if (typeof build !== "function") {
    mount.innerHTML = '<div class="chrx-vh-empty">The published-view snapshot builder is unavailable.</div>';
    return;
  }
  let snapshot;
  try { snapshot = build(rec.payload, "staff"); }
  catch (e) {
    mount.innerHTML = '<div class="chrx-vh-empty">This version could not be rendered: ' + esc(e.message) + "</div>";
    return;
  }
  const viewer = await ensureViewer();
  if (!viewer) {
    mount.innerHTML = '<div class="chrx-vh-empty">The timetable viewer is unavailable.</div>';
    return;
  }
  try { viewer.render(mount, snapshot); }
  catch (e) { mount.innerHTML = '<div class="chrx-vh-empty">Preview failed: ' + esc(e.message) + "</div>"; }
}

function gridTableHtml(title, grid, side, school) {
  const shortOf = (lessonId) => {
    const lesson = findById(school.lessons, lessonId);
    const subj = lesson ? findById(school.subjects, lesson.subjectId) : null;
    return subj ? (subj.abbr || subj.name || lessonId) : String(lessonId);
  };
  const byKey = new Map(grid.cells.map((c) => [`${c.day}|${c.period}`, c]));
  let html = `<div class="chrx-vh-gridwrap"><h4>${esc(title)}</h4><table class="chrx-vh-grid"><thead><tr><th></th>`;
  for (let d = 0; d < grid.days; d++) {
    const full = dayLabel(school, d);
    const short = full.length > 3 ? full.slice(0, 3) : full;
    html += `<th><span class="chrx-vh-dayfull">${esc(full)}</span><span class="chrx-vh-dayshort">${esc(short)}</span></th>`;
  }
  html += `</tr></thead><tbody>`;
  for (const p of grid.periods) {
    html += `<tr><th>${esc(periodLabel(school, p))}</th>`;
    for (let d = 0; d < grid.days; d++) {
      const cell = byKey.get(`${d}|${p}`);
      const ids = cell ? cell[side] : [];
      const status = cell ? cell.status : "same";
      const cls = side === "after"
        ? (status === "added" ? " is-added" : status === "changed" ? " is-changed" : "")
        : (status === "removed" ? " is-removed" : status === "changed" ? " is-changed" : "");
      html += `<td class="chrx-vh-cell${cls}">${ids.length ? ids.map(shortOf).map(esc).join(", ") : ""}</td>`;
    }
    html += `</tr>`;
  }
  return html + `</tbody></table></div>`;
}

async function showDiff(body, rec) {
  const versions = await list().catch(() => []);
  const current = stripForBackup(window.APP.school) || {};
  const state = { fromId: rec.id, toId: "current", perspective: "class", entityId: "" };

  const optionsHtml = (selected) => {
    const opts = versions.map((v) =>
      `<option value="${esc(v.id)}" ${v.id === selected ? "selected" : ""}>${esc(v.label || "Version")} · ${esc(new Date(v.ts).toLocaleString())}</option>`).join("");
    return opts + `<option value="current" ${selected === "current" ? "selected" : ""}>Current timetable</option>`;
  };

  async function loadSide(id) {
    if (id === "current") return { payload: current, label: "Current timetable" };
    try { return await get(id); } catch (_) { return null; }
  }

  async function render() {
    const fromRec = await loadSide(state.fromId);
    const toRec = await loadSide(state.toId);
    if (!fromRec || !toRec) { body.innerHTML = '<p class="chrx-vh-empty">That version is no longer stored.</p>'; return; }
    const before = fromRec.payload || {}, after = toRec.payload || {};
    const diff = diffSchools(before, after);
    const described = describeDiff(after, diff);
    const ed = diffEntities(before, after);
    const summary = entitySummary(before, after, diff);
    const entityDetails = ENTITY_COLLECTIONS.map((coll) => {
      const e = ed[coll.key];
      if (!e.added.length && !e.removed.length && !e.changed.length) return "";
      const lines = [
        ...e.added.map((r) => `<li>+ ${esc(entityName(coll.key, after, r))} added</li>`),
        ...e.removed.map((r) => `<li>− ${esc(entityName(coll.key, before, r))} removed</li>`),
        ...e.changed.map((c) => `<li>~ ${esc(entityName(coll.key, after, c.after))} changed</li>`),
      ].join("");
      return `<details class="chrx-vh-entity"><summary>${esc(e.label)} (+${e.added.length} −${e.removed.length} ~${e.changed.length})</summary><ul class="chrx-vh-diff-list">${lines}</ul></details>`;
    }).join("");

    const perspective = state.perspective;
    const entityList = perspective === "teacher" ? (after.teachers || []) : (after.classes || []);
    if (!state.entityId || !entityList.some((x) => x.id === state.entityId)) {
      state.entityId = entityList[0] ? entityList[0].id : "";
    }
    const grid = state.entityId ? gridDiffForEntity(before, after, perspective, state.entityId) : null;

    body.innerHTML = `<div class="chrx-vh-diff" data-vh-counts="${esc(summary)}">
      <div class="chrx-vh-diff-head">${versionHead("What changed")}</div>
      <div class="chrx-vh-diff-controls">
        <label>From <select data-vh-from>${optionsHtml(state.fromId)}</select></label>
        <label>To <select data-vh-to>${optionsHtml(state.toId)}</select></label>
      </div>
      <p class="chrx-vh-note"><span class="chrx-vh-diff-summary" data-vh-diff-summary>${esc(described.summary)}${summary && summary !== "No changes" ? " · " + esc(summary) : ""}</span></p>
      ${entityDetails}
      ${described.lines.length
        ? `<ul class="chrx-vh-diff-list">${described.lines.map((l) =>
            `<li class="chrx-vh-diff__item chrx-vh-diff__item--${l.kind}">${esc(l.text)}</li>`).join("")}</ul>`
        : '<p class="chrx-vh-empty">No lesson placements changed.</p>'}
      <div class="chrx-vh-gridcontrols">
        <label>Grid for
          <select data-vh-perspective>
            <option value="class" ${perspective === "class" ? "selected" : ""}>Class</option>
            <option value="teacher" ${perspective === "teacher" ? "selected" : ""}>Teacher</option>
          </select>
        </label>
        <select data-vh-entity>
          ${entityList.map((x) => `<option value="${esc(x.id)}" ${x.id === state.entityId ? "selected" : ""}>${esc(x.name || x.id)}</option>`).join("")}
        </select>
      </div>
      <div class="chrx-vh-grids" data-vh-grids>
        ${grid ? gridTableHtml("Before", grid, "before", before) + gridTableHtml("After", grid, "after", after) : '<p class="chrx-vh-empty">No classes or teachers to compare.</p>'}
      </div>
      <p class="chrx-vh-note">After grid: <span class="chrx-vh-legend is-added">added</span> <span class="chrx-vh-legend is-changed">changed</span>; before grid: <span class="chrx-vh-legend is-removed">removed</span>.</p>
    </div>`;

    const fromSel = body.querySelector("[data-vh-from]");
    const toSel = body.querySelector("[data-vh-to]");
    const perspSel = body.querySelector("[data-vh-perspective]");
    const entSel = body.querySelector("[data-vh-entity]");
    if (fromSel) fromSel.onchange = () => { state.fromId = fromSel.value; render(); };
    if (toSel) toSel.onchange = () => { state.toId = toSel.value; render(); };
    if (perspSel) perspSel.onchange = () => { state.perspective = perspSel.value; state.entityId = ""; render(); };
    if (entSel) entSel.onchange = () => { state.entityId = entSel.value; render(); };
  }

  await render();
}

function openAppConfirm({ title, message, confirmLabel, danger }) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const scrim = document.createElement("div");
    scrim.className = "chrx-vh-confirm-scrim";
    scrim.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,0.52);backdrop-filter:blur(4px);z-index:10050;display:flex;align-items:center;justify-content:center;padding:16px;";
    const box = document.createElement("div");
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-modal", "true");
    box.style.cssText = "background:var(--chrx-bg-elev,#ffffff);color:var(--chrx-fg,#0f172a);border:1px solid var(--chrx-line,#e2e8f0);border-radius:12px;box-shadow:0 24px 64px rgba(15,23,42,0.28);padding:20px 22px;max-width:440px;width:100%;font-family:var(--chrx-font-sans,system-ui,-apple-system,sans-serif);";
    box.innerHTML =
      `<h3 style="margin:0 0 8px;font-size:16px;font-weight:700;color:var(--chrx-fg,#0f172a);">${esc(title)}</h3>` +
      `<p style="margin:0 0 18px;font-size:13.5px;line-height:1.5;color:var(--chrx-fg-secondary,#475569);">${esc(message)}</p>` +
      `<div style="display:flex;gap:8px;justify-content:flex-end;">` +
        `<button type="button" data-vh-confirm-cancel class="chrx-btn">Cancel</button>` +
        `<button type="button" data-vh-confirm-ok class="chrx-btn ${danger ? "chrx-btn--danger" : "chrx-btn--primary"}">${esc(confirmLabel || "Confirm")}</button>` +
      `</div>`;
    scrim.appendChild(box);
    document.body.appendChild(scrim);
    const done = (val) => {
      document.removeEventListener("keydown", onKey, true);
      scrim.remove();
      if (prev && typeof prev.focus === "function") { try { prev.focus(); } catch (_) {} }
      resolve(val);
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); done(false); }
    };
    document.addEventListener("keydown", onKey, true);
    scrim.addEventListener("click", (ev) => { if (ev.target === scrim) done(false); });
    box.querySelector("[data-vh-confirm-cancel]").addEventListener("click", () => done(false));
    box.querySelector("[data-vh-confirm-ok]").addEventListener("click", () => done(true));
    box.querySelector("[data-vh-confirm-cancel]").focus();
  });
}

async function showRestore(rec) {
  const when = new Date(rec.ts).toLocaleString();
  const ok = await openAppConfirm({
    title: "Restore this version?",
    message: 'Restore "' + (rec.label || "version") + '" from ' + when
      + ". Your current timetable will be replaced, and you can press ⌘Z (Undo) to go back.",
    confirmLabel: "Restore version",
  });
  if (!ok) return false;
  const applied = applyRestore(rec.payload, "Restore backup · " + (rec.label || "version"));
  closePanel();
  notify(applied
    ? "Restored the version from " + when + " — press ⌘Z to undo."
    : "Restore failed.", applied ? "info" : "error");
  return applied;
}

/**
 * Open the Version history dialog. Reachable from the Files menu
 * (`app:open-version-history`).
 */
export async function open() {
  if (!isBrowser) return null;
  const APP = window.APP;
  if (!APP || !APP.school) { notify("Open a timetable first.", "warn"); return null; }
  closePanel();
  vhPreviousFocus = document.activeElement;
  ensureStyles();

  const clockSvg = window.ChrxIcons ? window.ChrxIcons.svg("clock", 18) : "";
  const root = document.createElement("div");
  root.className = "chrx-vh-scrim";
  root.id = PANEL_ID;
  root.innerHTML = `<div class="chrx-vh-panel" role="dialog" aria-modal="true" aria-label="Version history" tabindex="-1">
      <header><h2>${clockSvg}Version history</h2>
        <button type="button" class="chrx-vh-close" aria-label="Close">×</button></header>
      <div class="chrx-vh-body"></div>
    </div>`;
  document.body.appendChild(root);

  const body = root.querySelector(".chrx-vh-body");
  root.querySelector(".chrx-vh-close").onclick = closePanel;
  root.addEventListener("click", (e) => { if (e.target === root) closePanel(); });
  vhKeyHandler = (e) => { if (e.key === "Escape") { e.preventDefault(); closePanel(); } };
  document.addEventListener("keydown", vhKeyHandler, true);

  async function refresh() {
    let versions = [];
    try { versions = await list(); }
    catch (e) { versions = []; }
    renderList(body, versions);
  }

  body.addEventListener("click", async (e) => {
    const btn = e.target && e.target.closest && e.target.closest("[data-vh-act]");
    if (!btn) return;
    const act = btn.getAttribute("data-vh-act");
    if (act === "back") { await refresh(); return; }
    const id = btn.getAttribute("data-vh-id");
    if (!id) return;
    let rec = null;
    try { rec = await get(id); } catch (err) { rec = null; }
    if (!rec) { notify("That version is no longer stored.", "warn"); await refresh(); return; }
    if (act === "preview") showPreview(body, rec);
    else if (act === "diff") showDiff(body, rec);
    else if (act === "restore") showRestore(rec);
    else if (act === "delete") {
      const delOk = await openAppConfirm({
        title: "Delete this saved version?",
        message: "Remove the backup from " + new Date(rec.ts).toLocaleString() + ". Your current timetable will not change.",
        confirmLabel: "Delete",
        danger: true,
      });
      if (!delOk) return;
      await remove(id);
      await refresh();
    }
  });

  await refresh();
  return root;
}

// ─── wiring ──────────────────────────────────────────────────────────────────

const VersionHistory = {
  MAX_VERSIONS, MAX_TOTAL_BYTES, CHANGE_DEBOUNCE_MS,
  record, list, get, remove, clear, available, configure, currentStore,
  applyRestore, syncWorkspace, open,
  hashString, planEvictions, diffSchools, describeDiff, diffEntities, entitySummary, gridDiffForEntity, stripForBackup,
  createMemoryAdapter, createIdbAdapter, createBackupStore,
};

if (isBrowser) {
  window.VersionHistory = VersionHistory;
  window.VersionHistoryPanel = { open };
  if (!window.__chrxVersionHistoryWired) {
    window.__chrxVersionHistoryWired = true;
    window.addEventListener("app:open-version-history", () => { open(); });
    // A restore/undo/redo rewrites APP.school in place; the editor activator
    // rebuilds the grid on `entity:changed`, which nothing was sending.
    let refreshTimer = null;
    document.addEventListener("app:school-changed", (e) => {
      const source = e && e.detail && e.detail.source;
      if (source !== "undo" && source !== "redo") return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(syncWorkspace, 60);
    });
  }
}

export { VersionHistory };
