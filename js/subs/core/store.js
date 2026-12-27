/* What Substitution keeps, in this browser only (IndexedDB).
 *
 * A workspace is one school:
 *   { id, name, createdAt, updatedAt, revision,
 *     timetables: [{ from: "YYYY-MM-DD", addedAt, fileName, school }],  oldest first; `school` holds no cover records
 *     cover:  the records, shared by every timetable (see COVER_KEYS),
 *     staff:  { [teacherId]: { phone } } }
 * A timetable is in use from its `from` date until the next one starts. */
import "../../xml/parse_timetable_xml.js";
import { todayYmd } from "./kit.js";
import { compareTimetables } from "./timetable_update.js";

export const COVER_KEYS = ["absences", "substitutions", "dutyPool", "actingCT", "substitutionPublications", "substitutionWeights", "holidays", "coverRules", "dayRuns", "roomOut", "lessonChanges", "extraLessons", "classWork"];
const DB = "chronexa-substitution", LAST = "chronexa.substitution.last";
const FORMAT = "chronexa-substitution-1";
const INBOX_STORE = "inbox", INBOX_KEY = "pending";
const STALE = "This school was changed in another tab. Reload to get the latest.";

let opening = null;
function db() {
  return opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      // Existing workspaces are kept: the store is only created when missing.
      if (!d.objectStoreNames.contains("workspaces")) d.createObjectStore("workspaces", { keyPath: "id" });
      if (!d.objectStoreNames.contains(INBOX_STORE)) d.createObjectStore(INBOX_STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error); };
  });
}
async function runOn(storeName, mode, fn) {
  const tx = (await db()).transaction(storeName, mode), req = fn(tx.objectStore(storeName));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error || new Error("This browser could not save."));
  });
}
const run = (mode, fn) => runOn("workspaces", mode, fn);
export const listWorkspaces = async () => (await run("readonly", s => s.getAll()).catch(() => [])).sort((a, b) => b.updatedAt - a.updatedAt);
export const getWorkspace = id => run("readonly", s => s.get(id));
export const deleteWorkspace = id => run("readwrite", s => s.delete(id));

function staleError() {
  const error = new Error(STALE);
  error.code = "STALE";
  return error;
}

/** Save one workspace, refusing to overwrite a newer copy written elsewhere. */
async function persistWorkspace(ws) {
  const before = { revision: ws.revision, updatedAt: ws.updatedAt };
  let bumped = false;
  const database = await db();
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (bumped) { ws.revision = before.revision; ws.updatedAt = before.updatedAt; }
      reject(error);
    };
    const tx = database.transaction("workspaces", "readwrite");
    const store = tx.objectStore("workspaces");
    const req = store.get(ws.id);
    req.onsuccess = () => {
      const current = req.result;
      if (current && (Number(current.revision) || 0) !== (Number(ws.revision) || 0)) {
        try { tx.abort(); } catch { /* already done */ }
        if (!settled) { settled = true; reject(staleError()); }
        return;
      }
      ws.revision = (Number(ws.revision) || 0) + 1;
      ws.updatedAt = Date.now();
      bumped = true;
      try { store.put(ws); } catch (error) { fail(error); }
    };
    tx.oncomplete = () => { if (!settled) { settled = true; resolve(ws); } };
    tx.onabort = tx.onerror = () => fail(tx.error || new Error("This browser could not save."));
  });
}

/* Saves of the same workspace object are queued, so two quick edits in this
 * tab never read the same revision and trip over each other. */
const saving = new WeakMap();
export function saveWorkspace(ws) {
  const previous = saving.get(ws) || Promise.resolve();
  const task = previous.catch(() => {}).then(() => persistWorkspace(ws));
  saving.set(ws, task.then(() => {}, () => {}));
  return task;
}

export function remember(id) { try { if (id) localStorage.setItem(LAST, id); else localStorage.removeItem(LAST); } catch { /* private window */ } }
export async function lastWorkspace() {
  let id = null;
  try { id = localStorage.getItem(LAST); } catch { /* private window */ }
  return id ? getWorkspace(id).catch(() => null) : null;
}

/* ── Timetables ── */
const isSchool = s => s && ["lessons", "teachers", "subjects", "classes", "cards"].every(k => Array.isArray(s[k]));
/** Read any timetable file Chronexa reads. Throws an Error with a plain sentence. */
export async function readTimetable(file) {
  const name = file.name || "";
  let school;
  if (/\.xml$/i.test(name)) school = await window.parseTimetableXml.parseFile(file);
  else if (/\.(chronexa|json)$/i.test(name)) {
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { throw new Error("That file is damaged or is not a Chronexa file."); }
    if (raw?.format === FORMAT) throw new Error("That is a saved copy of Substitution. Choose Restore a saved copy to open it.");
    school = raw?.school || raw;
    if (!isSchool(school)) throw new Error("That file has no timetable in it.");
  } else throw new Error("Choose a timetable XML file, or a file saved from Chronexa.");
  if (!(school.cards || []).some(c => c.day != null && c.period)) throw new Error("No lessons are placed in that timetable yet. Finish the timetable first, then bring it here.");
  return school;
}
function split(school) {
  const bare = {}, cover = {};
  for (const [k, v] of Object.entries(school)) {
    if (k.startsWith("_")) continue;
    if (COVER_KEYS.includes(k)) cover[k] = v; else bare[k] = v;
  }
  return { bare: structuredClone(bare), cover: structuredClone(cover) };
}
export function makeWorkspace(school, { name, fileName = "", from = "2000-01-01" } = {}) {
  const { bare, cover } = split(school), now = Date.now();
  return { id: `ws_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`, name: name || school.schoolName || "My school", createdAt: now, updatedAt: now, revision: 0,
    timetables: [{ from, addedAt: now, fileName, school: bare }], cover, staff: {} };
}
/** The timetable entry in use on a date. An entry with `until` is left when the date passes it, and the earlier one returns. */
export function timetableOn(ws, date) {
  const list = Array.isArray(ws?.timetables) ? ws.timetables.slice().sort((a, b) => String(a?.from).localeCompare(String(b?.from))) : [];
  if (!list.length) return null;
  let found = null;
  for (const entry of list) {
    if (!entry || String(entry.from) > date) continue;
    const until = entry.until;
    if (validYmd(until) && until >= entry.from && date > until) continue;
    found = entry;
  }
  return found || list[0];
}
/** Set (or, with no until, clear) the last date a timetable is used. Bad values throw a plain sentence. */
export function setTimetableUntil(ws, from, until) {
  const entry = (ws?.timetables || []).find((t) => t && t.from === from);
  if (!entry) throw new Error("There is no timetable from that date.");
  if (until == null || until === "") { delete entry.until; return entry; }
  if (!validYmd(until)) throw new Error("Choose a valid last date.");
  if (until < from) throw new Error("The last date is before the first.");
  entry.until = until;
  return entry;
}

/** The timetable in use on a date, with the cover records on it. One object per timetable, kept while the page is open. */
const live = new WeakMap();
export function schoolOn(ws, date) {
  const entry = timetableOn(ws, date);
  let school = live.get(entry);
  if (!school) {
    school = structuredClone(entry.school);
    school.schoolName ||= ws.name;
    live.set(entry, school);
  }
  for (const k of COVER_KEYS) { if (ws.cover[k] === undefined) delete school[k]; else school[k] = ws.cover[k]; }
  school._idx = window.CreateNew.buildIndex(school);
  return school;
}
/** Take the cover records off the open school and keep them in the workspace. */
export function absorb(ws, school) {
  for (const k of COVER_KEYS) if (school[k] === undefined) delete ws.cover[k]; else ws.cover[k] = school[k];
}

/* ── Ways in ── */
export async function demoWorkspace() {
  const res = await fetch("./sample-school.xml");
  if (!res.ok) throw new Error("The sample did not load. Check the connection and try again.");
  const school = await window.parseTimetableXml.parseFile(new File([await res.blob()], "sample-school.xml", { type: "application/xml" }), { builtinSample: true });
  const ws = makeWorkspace(school, { name: school.schoolName || "Sample school", fileName: "sample-school.xml" });
  ws.id = "ws_demo"; ws.demo = true;
  // The demo replaces the previous demo, so it takes over that revision.
  const previous = await getWorkspace("ws_demo").catch(() => null);
  if (previous) ws.revision = Number(previous.revision) || 0;
  return saveWorkspace(ws);
}

/* ── Handoff from the timetable editor (?from=timetable) ─────────────────── */

/** Strip the viewer-only fields (anything starting with "_") and clone. */
function strippedSchool(school) {
  const copy = {};
  for (const [key, value] of Object.entries(school || {})) if (!key.startsWith("_")) copy[key] = value;
  return structuredClone(copy);
}
function schoolNameKey(name) {
  return String(name ?? "").replace(/\./g, "").toLowerCase().replace(/\s+/g, " ").trim();
}
function latestTimetableSchool(ws) {
  const list = Array.isArray(ws.timetables) ? ws.timetables.slice().sort((a, b) => String(a.from).localeCompare(String(b.from))) : [];
  return list.length ? list[list.length - 1].school : null;
}
function sameTimetable(ws, incoming) {
  const old = latestTimetableSchool(ws);
  if (!isSchool(old) || !isSchool(incoming)) return false;
  const diff = compareTimetables(old, incoming);
  for (const kind of ["teachers", "classes", "subjects"]) {
    const part = diff[kind];
    if (part.added.length || part.removed.length || part.maybeSame.length) return false;
  }
  return !diff.lessonsChanged;
}

/**
 * handOff(school) — the timetable editor leaves a stripped copy of its
 * timetable in the same database, in the "inbox" store, for Substitution.
 */
export async function handOff(school) {
  if (!isSchool(school)) throw new Error("There is no timetable to hand over.");
  const fileName = (school && (school.fileName || school._meta?.sourceFilename)) || "";
  const record = { id: INBOX_KEY, at: Date.now(), fileName, school: strippedSchool(school) };
  await runOn(INBOX_STORE, "readwrite", s => s.put(record));
  return record;
}

async function takeInbox() {
  const database = await db();
  return new Promise((resolve, reject) => {
    const tx = database.transaction(INBOX_STORE, "readwrite");
    const store = tx.objectStore(INBOX_STORE);
    let value = null;
    const req = store.get(INBOX_KEY);
    req.onsuccess = () => {
      value = req.result || null;
      if (value) store.delete(INBOX_KEY);
    };
    tx.oncomplete = () => resolve(value);
    tx.onerror = tx.onabort = () => reject(tx.error || new Error("This browser could not read the handed-over timetable."));
  });
}

/**
 * takeHandoff() → null when nothing was handed over, else
 *   { workspace }                   — open this one
 *   { workspace, incoming }         — same school, changed timetable: ask from
 *                                     which date (`incoming = { school, fileName, at }`)
 */
export async function takeHandoff() {
  const record = await takeInbox();
  if (!record || !isSchool(record.school)) return null;
  const incoming = { school: record.school, fileName: record.fileName || "", at: record.at || Date.now() };
  const name = record.school.schoolName || "My school";
  const key = schoolNameKey(name);
  const all = await listWorkspaces().catch(() => []);
  // The same school: its name here or in its file agrees, and so do most of its teachers.
  const people = s => new Set((s?.teachers || []).map(t => schoolNameKey(t.name || t.abbr)));
  const now = people(record.school);
  const match = all.find(w => {
    if (!w || w.demo || w.id === "ws_demo") return false;
    const last = latestTimetableSchool(w);
    if (schoolNameKey(w.name) !== key && schoolNameKey(last?.schoolName || "My school") !== key) return false;
    const old = [...people(last)];
    return old.filter(n => now.has(n)).length * 2 >= Math.min(old.length, now.size);
  });
  if (!match) {
    const ws = makeWorkspace(record.school, { name, fileName: incoming.fileName });
    await saveWorkspace(ws);
    return { workspace: ws };
  }
  if (sameTimetable(match, record.school)) return { workspace: match };
  return { workspace: match, incoming };
}

/* ── A copy to keep ── */
export const backup = ws => new Blob([JSON.stringify({ format: FORMAT, savedOn: todayYmd(), workspace: ws })], { type: "application/json" });

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
function assertSafeKeys(value, seen = new Set()) {
  if (!value || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key)) throw new Error("That backup has an unsafe part in it and was not opened.");
    assertSafeKeys(value[key], seen);
  }
}
const isPlain = v => !!v && typeof v === "object" && !Array.isArray(v);
const validYmd = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

function validateWorkspace(ws) {
  const bad = (why) => { throw new Error(`That file is not a complete Chronexa Substitution backup (${why}).`); };
  if (!isPlain(ws)) bad("no workspace");
  if (typeof ws.id !== "string" || !ws.id) bad("no workspace id");
  if (typeof ws.name !== "string" || !ws.name.trim()) bad("no school name");
  if (!Number.isFinite(ws.createdAt) || !Number.isFinite(ws.updatedAt)) bad("no dates");
  if (!Array.isArray(ws.timetables) || !ws.timetables.length) bad("no timetables");
  for (const entry of ws.timetables) {
    if (!isPlain(entry) || !validYmd(entry.from) || !isSchool(entry.school)) bad("a timetable is damaged");
    if (entry.fileName !== undefined && typeof entry.fileName !== "string") bad("a timetable has no file name");
    if (entry.addedAt !== undefined && !Number.isFinite(entry.addedAt)) bad("a timetable has no date");
  }
  if (ws.cover !== undefined) {
    if (!isPlain(ws.cover)) bad("the cover records are damaged");
    for (const key of ["absences", "substitutions", "dutyPool", "actingCT", "holidays"]) {
      if (ws.cover[key] !== undefined && !Array.isArray(ws.cover[key])) bad(`the ${key} list is damaged`);
    }
    for (const key of ["substitutionPublications", "substitutionWeights", "coverRules"]) {
      if (ws.cover[key] !== undefined && !isPlain(ws.cover[key])) bad(`the ${key} records are damaged`);
    }
    const rules = ws.cover.coverRules;
    if (rules && rules.teachers !== undefined && !isPlain(rules.teachers)) bad("the cover rules are damaged");
    if (rules && rules.keep !== undefined && !Array.isArray(rules.keep)) bad("the cover rules are damaged");
  }
  if (ws.staff !== undefined && !isPlain(ws.staff)) bad("the staff details are damaged");
  if (ws.revision !== undefined && !Number.isFinite(ws.revision)) bad("the revision number is damaged");
}

function freshWorkspaceId() {
  return `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Text of a File / Blob / string, with a FileReader fallback for old browsers. */
async function readFileText(file) {
  if (typeof file === "string") return file;
  if (file && typeof file.text === "function") return file.text();
  if (file && typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("That backup could not be read."));
      reader.readAsText(file);
    });
  }
  throw new Error("Choose a Chronexa backup file.");
}

/**
 * restoreBackup(file) → workspace (not saved yet; call saveWorkspace + open).
 * Reads what backup(ws) wrote; throws a plain sentence when the file is wrong.
 * When the id already exists the copy gets a new id.
 */
export async function restoreBackup(file) {
  const text = await readFileText(file);
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("That file is not a Chronexa backup. Choose the .json file saved from Staff and rules."); }
  assertSafeKeys(data);
  if (!isPlain(data) || data.format !== FORMAT) throw new Error("That file is not a Chronexa Substitution backup.");
  validateWorkspace(data.workspace);

  const ws = structuredClone(data.workspace);
  if (!ws.cover) ws.cover = {};
  if (!ws.staff) ws.staff = {};
  if (!Number.isFinite(ws.revision)) ws.revision = 0;

  let exists = await getWorkspace(ws.id).catch(() => null);
  if (exists) {
    do { ws.id = freshWorkspaceId(); } while (await getWorkspace(ws.id).catch(() => null));
    delete ws.demo;
  }
  return ws;
}
