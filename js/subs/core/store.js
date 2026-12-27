/* What Substitution keeps, in this browser only (IndexedDB).
 *
 * A workspace is one school:
 *   { id, name, createdAt, updatedAt,
 *     timetables: [{ from: "YYYY-MM-DD", addedAt, fileName, school }],  oldest first; `school` holds no cover records
 *     cover:  the records, shared by every timetable (see COVER_KEYS),
 *     staff:  { [teacherId]: { phone } } }
 * A timetable is in use from its `from` date until the next one starts. */
import "../../xml/parse_timetable_xml.js";
import { todayYmd } from "./kit.js";

export const COVER_KEYS = ["absences", "substitutions", "dutyPool", "actingCT", "substitutionPublications", "substitutionWeights", "holidays", "coverRules"];
const DB = "chronexa-substitution", LAST = "chronexa.substitution.last";
const FORMAT = "chronexa-substitution-1";

let opening = null;
function db() {
  return opening ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore("workspaces", { keyPath: "id" }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error); };
  });
}
async function run(mode, fn) {
  const tx = (await db()).transaction("workspaces", mode), req = fn(tx.objectStore("workspaces"));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error || new Error("This browser could not save."));
  });
}
export const listWorkspaces = async () => (await run("readonly", s => s.getAll()).catch(() => [])).sort((a, b) => b.updatedAt - a.updatedAt);
export const getWorkspace = id => run("readonly", s => s.get(id));
export const deleteWorkspace = id => run("readwrite", s => s.delete(id));
export async function saveWorkspace(ws) { ws.updatedAt = Date.now(); await run("readwrite", s => s.put(ws)); return ws; }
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
    school = raw?.school || raw;
    if (!isSchool(school)) throw new Error("That file has no timetable in it.");
  } else throw new Error("Choose the timetable as an XML file from aSc or Untis, or a file saved from Chronexa.");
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
  return { id: `ws_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`, name: name || school.schoolName || "My school", createdAt: now, updatedAt: now,
    timetables: [{ from, addedAt: now, fileName, school: bare }], cover, staff: {} };
}
/** The timetable in use on a date, with the cover records on it. One object per timetable, kept while the page is open. */
const live = new WeakMap();
export function schoolOn(ws, date) {
  const entry = ws.timetables.findLast(t => t.from <= date) || ws.timetables[0];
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
  return saveWorkspace(ws);
}
/** The timetable editor leaves a timetable here for Substitution (?from=timetable). */
export async function takeHandoff() { return null; }

/* ── A copy to keep ── */
export const backup = ws => new Blob([JSON.stringify({ format: FORMAT, savedOn: todayYmd(), workspace: ws })], { type: "application/json" });
