import { describe, it, expect } from "vitest";
import {
  configure, createMemoryAdapter, VersionHistory, mount, planEvictions, currentStore, listForSchool,
} from "../js/ui/components/version_history.js";

function makeSchool(name) {
  return {
    schoolName: name, daysPerWeek: 6,
    teachers: [{ id: "t1", name: "A" }], classes: [{ id: "c1", name: "VI A" }],
    classrooms: [], subjects: [{ id: "s1", name: "Maths" }],
    lessons: [{ id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"] }],
    cards: [{ id: "k1", lessonId: "l1", day: 0, period: 1 }],
  };
}

describe("two schools in one browser: version history is not shared", () => {
  it("the Earlier versions page lists the open school's backups first, others apart", async () => {
    configure(createMemoryAdapter());
    window.APP.school = window.APP.school || {};
    const a = makeSchool("School A");
    const b = makeSchool("School B");
    b.cards[0].day = 2;
    await VersionHistory.record(a, { ts: 1, label: "A edit" });
    await VersionHistory.record(b, { ts: 2, label: "B edit" });
    window.APP.school = a;

    const root = await mount();
    const rows = [...root.querySelectorAll(".chrx-vh-list [data-vh-version]")];
    const others = root.querySelector(".chrx-vh-others").textContent;
    root.remove();
    expect(rows.map((r) => r.textContent)).toHaveLength(1);
    expect(rows[0].textContent).toContain("A edit");
    // The same school opened again from its file must still find its versions.
    expect(others).toContain("School B");
    expect(others).toContain("B edit");
  });

  it("recording versions of one school does not evict another school's versions", async () => {
    configure(createMemoryAdapter(), { maxVersions: 20, maxBytes: Number.MAX_SAFE_INTEGER });
    const a = makeSchool("School A");
    const b = makeSchool("School B");
    for (let i = 0; i < 12; i++) {
      a.cards[0].period = i + 1;                       // 12 distinct versions of A
      await VersionHistory.record(a, { ts: 1000 + i, label: "A " + i });
    }
    for (let i = 0; i < 12; i++) {
      b.cards[0].period = i + 1;                       // 12 distinct versions of B
      await VersionHistory.record(b, { ts: 2000 + i, label: "B " + i });
    }
    const all = await VersionHistory.list();
    const mine = all.filter((v) => v.schoolName === "School A");
    expect(mine).toHaveLength(12);
  });

  it("the count limit applies to each school on its own", async () => {
    configure(createMemoryAdapter(), { maxVersions: 3, maxBytes: Number.MAX_SAFE_INTEGER });
    const a = makeSchool("School A");
    const b = makeSchool("School B");
    for (let i = 0; i < 8; i++) {
      a.cards[0].period = i + 1;
      await VersionHistory.record(a, { ts: 100 + i, label: "A " + i });
    }
    for (let i = 0; i < 2; i++) {
      b.cards[0].period = i + 1;
      await VersionHistory.record(b, { ts: 200 + i, label: "B " + i });
    }
    const all = await VersionHistory.list();
    const aRows = all.filter((v) => v.schoolName === "School A");
    const bRows = all.filter((v) => v.schoolName === "School B");
    expect(aRows).toHaveLength(3);
    expect(aRows.map((v) => v.ts)).toEqual([107, 106, 105]);   // newest three of A
    expect(bRows).toHaveLength(2);                             // B keeps both
  });

  it("the byte cap still applies over all schools, but never removes a school's last version", async () => {
    const metas = [
      { id: "a1", ts: 1, bytes: 1000, historyKey: "a" },
      { id: "b1", ts: 2, bytes: 1000, historyKey: "b" },
      { id: "a2", ts: 3, bytes: 1000, historyKey: "a" },
    ];
    // One version per school fits the cap: nothing to drop.
    expect(planEvictions(metas, { maxVersions: 20, maxBytes: 2500 })).toEqual(["a1"]);
    // Room for one version only: each school still keeps its newest.
    expect(planEvictions(metas, { maxVersions: 20, maxBytes: 1000 })).toEqual(["a1"]);
    expect(planEvictions(metas, { maxVersions: 20, maxBytes: 0 })).toEqual(["a1"]);
    // Count cap is per school too.
    expect(planEvictions(metas, { maxVersions: 1, maxBytes: Number.MAX_SAFE_INTEGER })).toEqual(["a1"]);
  });

  it("older backups without a history key stay listed, under their own heading", async () => {
    const adapter = createMemoryAdapter();
    const store = configure(adapter);
    const legacy = makeSchool("Old school");
    await store.record(legacy, { ts: 1, label: "Before schools were kept apart" });
    expect((await store.list())[0].historyKey).toBeUndefined();

    const a = makeSchool("School A");
    window.APP.school = a;
    await VersionHistory.record(a, { ts: 5, label: "A edit" });

    const root = await mount();
    const rows = [...root.querySelectorAll("[data-vh-version]")];
    const text = root.textContent;
    root.remove();
    expect(rows.map((r) => r.textContent).join(" | ")).toContain("A edit");
    expect(rows.map((r) => r.textContent).join(" | ")).toContain("Before schools were kept apart");
    expect(rows).toHaveLength(2);
    expect(text).toContain("Other versions in this browser");
  });

  it("currentStore keeps the configured limits", () => {
    configure(createMemoryAdapter(), { maxVersions: 7, maxBytes: 99 });
    expect(currentStore().limits).toMatchObject({ maxVersions: 7, maxBytes: 99 });
  });
});

describe("listForSchool", () => {
  it("returns the open school's versions, never another school's", async () => {
    configure(createMemoryAdapter());
    const a = makeSchool("School A"), b = makeSchool("School B");
    await VersionHistory.record(a, { ts: 1, label: "A edit" });
    await VersionHistory.record(b, { ts: 2, label: "B edit" });
    const rows = await listForSchool(a);
    expect(rows.map((v) => v.label)).toEqual(["A edit"]);
  });
});
