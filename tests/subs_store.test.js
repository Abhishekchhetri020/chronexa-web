import { describe, it, expect, beforeEach, vi } from "vitest";

/* ── Tiny in-memory IndexedDB (only what store.js uses) ─────────────────── */
function makeFakeIndexedDB() {
  const dbs = new Map();
  const clone = (value) => (value === undefined ? undefined : structuredClone(value));
  const freshRequest = () => ({ result: undefined, error: null, onsuccess: null, onerror: null });

  function makeTransaction(state) {
    const tx = { error: null, oncomplete: null, onerror: null, onabort: null };
    let finished = false;
    let scheduled = false;
    const queue = [];
    function pump() {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (finished) return;
        if (queue.length) {
          const { run, req } = queue.shift();
          try {
            req.result = run();
            req.onsuccess?.();
          } catch (error) {
            tx.error = error;
            req.onerror?.();
            tx.onerror?.();
            finished = true;
            return;
          }
          pump();
        } else {
          finished = true;
          tx.oncomplete?.();
        }
      });
    }
    function enqueue(run) {
      const req = freshRequest();
      queue.push({ run, req });
      pump();
      return req;
    }
    tx.abort = () => {
      if (finished) return;
      finished = true;
      tx.error = tx.error || new Error("AbortError");
      queueMicrotask(() => tx.onabort?.());
    };
    tx.objectStore = (name) => {
      const store = state.stores.get(name);
      if (!store) throw new Error(`No object store ${name}`);
      return {
        get: (key) => enqueue(() => (store.rows.has(key) ? clone(store.rows.get(key)) : undefined)),
        put: (value) => enqueue(() => {
          const key = store.keyPath ? value[store.keyPath] : value;
          store.rows.set(key, clone(value));
          return key;
        }),
        delete: (key) => enqueue(() => { store.rows.delete(key); }),
        getAll: () => enqueue(() => [...store.rows.values()].map(clone)),
      };
    };
    return tx;
  }

  const indexedDB = {
    open(name, version = 1) {
      const req = freshRequest();
      queueMicrotask(() => {
        let state = dbs.get(name);
        const oldVersion = state ? state.version : 0;
        if (!state) { state = { version: 0, stores: new Map() }; dbs.set(name, state); }
        const db = {
          name,
          objectStoreNames: { contains: (storeName) => state.stores.has(storeName) },
          createObjectStore: (storeName, options = {}) => {
            const store = { keyPath: options.keyPath ?? null, rows: new Map() };
            state.stores.set(storeName, store);
            return store;
          },
          transaction: (storeNames) => makeTransaction(state),
          close() {},
        };
        req.result = db;
        if (version > oldVersion) {
          state.version = version;
          try {
            req.onupgradeneeded?.({ target: req, oldVersion, newVersion: version });
          } catch (error) {
            req.error = error;
            req.onerror?.();
            return;
          }
        }
        req.onsuccess?.();
      });
      return req;
    },
  };

  return { indexedDB, dbs };
}

function seedDatabase(fake, name, version, stores) {
  const map = new Map();
  for (const [storeName, { keyPath, rows }] of Object.entries(stores)) {
    const mapRows = new Map();
    for (const row of rows) mapRows.set(keyPath ? row[keyPath] : row, structuredClone(row));
    map.set(storeName, { keyPath: keyPath ?? null, rows: mapRows });
  }
  fake.dbs.set(name, { version, stores: map });
}

let fake;
let store;

function textOf(blob) {
  if (typeof blob.text === "function") return blob.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

beforeEach(async () => {
  fake = makeFakeIndexedDB();
  globalThis.indexedDB = fake.indexedDB;
  vi.resetModules();
  store = await import("../js/subs/core/store.js");
});

function sampleSchool(name = "Hill View School", overrides = {}) {
  return {
    schoolName: name,
    teachers: [
      { id: "T1", name: "Asha Rao", abbr: "AR" },
      { id: "T2", name: "Bala Iyer", abbr: "BI" },
    ],
    classes: [{ id: "C1", name: "VI A" }],
    subjects: [{ id: "S1", name: "Maths", abbr: "MAT" }],
    classrooms: [{ id: "R1", name: "Room 1" }],
    lessons: [{ id: "L1", classIds: ["C1"], teacherIds: ["T1"], subjectId: "S1", periodsPerWeek: 1 }],
    cards: [{ lessonId: "L1", day: 0, period: 1 }],
    _idx: { teacherById: {} },
    _meta: { sourceFilename: "hill.xml", sourceText: "<timetable/>" },
    ...overrides,
  };
}

describe("saveWorkspace revisions", () => {
  it("saves a new workspace and bumps its revision", async () => {
    const ws = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    expect(ws.revision).toBe(0);
    await store.saveWorkspace(ws);
    expect(ws.revision).toBe(1);
    expect((await store.getWorkspace(ws.id)).revision).toBe(1);
  });

  it("refuses a stale save from another tab instead of overwriting newer data", async () => {
    const ws = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    await store.saveWorkspace(ws);                       // revision 1
    const otherTab = await store.getWorkspace(ws.id);    // same revision 1

    ws.name = "Hill View School (tab A)";
    await store.saveWorkspace(ws);                       // revision 2

    otherTab.name = "Hill View School (tab B)";
    let error = null;
    try {
      await store.saveWorkspace(otherTab);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe("STALE");
    expect(error.message).toBe("This school was changed in another tab. Reload to get the latest.");
    // The newer data is still what the database holds.
    const stored = await store.getWorkspace(ws.id);
    expect(stored.name).toBe("Hill View School (tab A)");
    expect(stored.revision).toBe(2);
    expect(otherTab.revision).toBe(1);
  });

  it("lets the same workspace object save twice in a row without tripping over itself", async () => {
    const ws = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    await Promise.all([store.saveWorkspace(ws), store.saveWorkspace(ws)]);
    expect(ws.revision).toBe(2);
    expect((await store.getWorkspace(ws.id)).revision).toBe(2);
  });
});

describe("restoreBackup", () => {
  it("reads what backup(ws) writes and gives the copy a new id when the id is taken", async () => {
    const ws = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    await store.saveWorkspace(ws);
    const textual = await textOf(store.backup(ws));
    const restored = await store.restoreBackup(new Blob([textual], { type: "application/json" }));
    expect(restored.id).not.toBe(ws.id);
    expect(restored.name).toBe("Hill View School");
    expect(restored.timetables).toHaveLength(1);
    expect(restored.timetables[0].school.schoolName).toBe("Hill View School");
    // The copy can be saved as a new workspace.
    await store.saveWorkspace(restored);
    expect((await store.getWorkspace(restored.id)).name).toBe("Hill View School");
  });

  it("keeps the id when it does not exist in this browser yet", async () => {
    const ws = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    ws.id = "ws_fresh_copy";
    const restored = await store.restoreBackup(store.backup(ws));
    expect(restored.id).toBe("ws_fresh_copy");
  });

  it("throws a plain sentence on a wrong format, a damaged shape or prototype keys", async () => {
    const ws = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    await expect(store.restoreBackup("not json at all")).rejects.toThrow(/backup/i);
    await expect(store.restoreBackup(JSON.stringify({ format: "another-format", workspace: ws }))).rejects.toThrow(/not a Chronexa Substitution backup/i);
    await expect(store.restoreBackup(JSON.stringify({
      format: "chronexa-substitution-1",
      workspace: { ...ws, timetables: [] },
    }))).rejects.toThrow(/backup/i);
    await expect(store.restoreBackup(JSON.stringify({
      format: "chronexa-substitution-1",
      workspace: { ...ws, timetables: [{ from: "2000-01-01", school: { teachers: [] } }] },
    }))).rejects.toThrow(/backup/i);

    const poisoned = JSON.stringify({
      format: "chronexa-substitution-1",
      workspace: { ...ws, ["__proto__"]: { polluted: true } },
    });
    await expect(store.restoreBackup(poisoned)).rejects.toThrow(/unsafe/i);
    expect({}.polluted).toBeUndefined();
  });
});

describe("handOff and takeHandoff", () => {
  it("stores a stripped copy in the inbox and takes it out again", async () => {
    const handed = sampleSchool();
    await store.handOff(handed);
    const state = fake.dbs.get("chronexa-substitution");
    expect(state.version).toBe(2);
    const inbox = state.stores.get("inbox");
    const record = inbox.rows.get("pending");
    expect(record.school.schoolName).toBe("Hill View School");
    expect(record.school).not.toHaveProperty("_idx");
    expect(record.school).not.toHaveProperty("_meta");
    expect(record.fileName).toBe("hill.xml");

    const result = await store.takeHandoff();
    expect(result.workspace.name).toBe("Hill View School");
    expect(result.incoming).toBeUndefined();
    expect(result.workspace.timetables[0].fileName).toBe("hill.xml");
    expect(result.workspace.timetables[0].school.schoolName).toBe("Hill View School");
    expect(inbox.rows.has("pending")).toBe(false);
    expect(await store.takeHandoff()).toBeNull();
  });

  it("returns workspace and incoming when a non-demo workspace has the same school name", async () => {
    const existing = store.makeWorkspace(sampleSchool("Hill View School", {
      cards: [{ lessonId: "L1", day: 0, period: 2 }],
    }), { name: "Hill View School" });
    await store.saveWorkspace(existing);

    await store.handOff(sampleSchool("hill  view school."));
    const result = await store.takeHandoff();
    expect(result.workspace.id).toBe(existing.id);
    expect(result.incoming).toBeTruthy();
    expect(result.incoming.school.cards[0].period).toBe(1);
    expect(result.incoming.fileName).toBe("hill.xml");
    const stored = await store.getWorkspace(existing.id);
    expect(stored.timetables).toHaveLength(1);
    expect(stored.timetables[0].school.cards[0].period).toBe(2);
    expect(await store.takeHandoff()).toBeNull();
  });

  it("returns only the workspace when the handed-off timetable is identical", async () => {
    const existing = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    await store.saveWorkspace(existing);
    await store.handOff(sampleSchool());
    const result = await store.takeHandoff();
    expect(result.workspace.id).toBe(existing.id);
    expect(result.incoming).toBeUndefined();
    expect((await store.getWorkspace(existing.id)).timetables).toHaveLength(1);
  });

  it("does not match the demo workspace", async () => {
    const demo = store.makeWorkspace(sampleSchool(), { name: "Hill View School" });
    demo.id = "ws_demo";
    demo.demo = true;
    await store.saveWorkspace(demo);
    await store.handOff(sampleSchool());
    const result = await store.takeHandoff();
    expect(result.workspace.id).not.toBe("ws_demo");
    expect(result.incoming).toBeUndefined();
    expect(result.workspace.demo).toBeUndefined();
  });

  it("keeps existing workspaces when a version 1 database is upgraded", async () => {
    const old = store.makeWorkspace(sampleSchool("Old School"), { name: "Old School" });
    old.id = "ws_old";
    old.revision = 4;
    seedDatabase(fake, "chronexa-substitution", 1, {
      workspaces: { keyPath: "id", rows: [old] },
    });
    const list = await store.listWorkspaces();
    expect(list.map((w) => w.id)).toEqual(["ws_old"]);
    const state = fake.dbs.get("chronexa-substitution");
    expect(state.version).toBe(2);
    expect(state.stores.has("inbox")).toBe(true);
    await store.handOff(sampleSchool("New School"));
    const result = await store.takeHandoff();
    expect(result.workspace.name).toBe("New School");
    expect((await store.listWorkspaces()).map((w) => w.id)).toContain("ws_old");
  });
});
