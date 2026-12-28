// @vitest-environment jsdom
// Deleting a record leaves no lesson, card, rule or print layout pointing at
// something that is gone.
import { describe, it, expect } from "vitest";
import { deleteRecords } from "../../js/ui/entities/delete_records.js";
import { gridSizeError } from "../../js/ui/entities/school_grid.js";
import { rng, makeRandomSchool } from "./random.js";

function scan(value, id, path, out, seen = new Set()) {
  if (value === id) { out.push(path); return; }
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) value.forEach((v, i) => scan(v, id, path + "[" + i + "]", out, seen));
  else for (const key of Object.keys(value)) scan(value[key], id, path + "." + key, out, seen);
}

/** Every place the school's own data still names `id` (viewer indexes and _meta excluded). */
function traces(school, id) {
  const out = [];
  for (const key of Object.keys(school)) {
    if (key === "_idx" || key.startsWith("_")) continue;
    scan(school[key], id, key, out);
  }
  return out;
}

function richSchool(seed) {
  const r = rng(seed * 37 + 11);
  const s = makeRandomSchool(seed, { days: 4, periods: 6, teachers: 1 + r.int(3), classes: 1 + r.int(3), subjects: 1 + r.int(3), rooms: 1 + r.int(3), lessons: 1 + r.int(3) });
  const cls = s.classes[0], taught = s.teachers[0], subj = s.subjects[0], room = s.classrooms[0];
  s.divisions = [{ id: "div1", classid: cls.id, classId: cls.id, divisionTag: "a", groupids: s.groups.filter((g) => g.classId === cls.id).map((g) => g.id) }];
  s.coursegroups = [{ id: "cg1", name: "Group", subjectids: [...s.subjects.map((x) => x.id), "subj_elsewhere"] }];
  s.optionBlocks = [{ id: "ob1", name: "Block A", subjectIds: s.subjects.map((x) => x.id) }];
  s.savedViews = [{ id: "v1", name: "My view", perspective: "teacher", selectedEntityId: taught.id, selectedClassId: cls.id, focusRowByPerspective: { class: cls.id, teacher: taught.id } }];
  s.printReports = [{ id: "pr1", name: "My layout", baseTemplate: "class", reportSnapshot: { style: { filters: { classes: [cls.id, "c_else"], teachers: [taught.id, "t_else"], rooms: [room.id, "r_else"], subjects: [subj.id, "s_else"] } } }, filters: { classes: [cls.id], teachers: [taught.id], rooms: [room.id], subjects: [subj.id] } }];
  s.students = [{ id: "st1", classId: cls.id, firstName: "Pupil" }];
  s.studentSubjects = [{ id: "ss1", studentId: "st1", subjectId: subj.id }];
  s.classroomsupervisions = [{ id: "sup1", teacherid: taught.id, classroomid: room.id, day: 0, period: 1 }];
  s.subjectDailyLimit = { [cls.id]: { [subj.id]: 1 } };
  if (s.lessons[0] && room.id) s.lessons[0].preferredRoomId = room.id;
  return s;
}

describe("shrinking the school day leaves nothing pointing at a removed period or day", () => {
  const bell = (n) => ({ periods: Array.from({ length: n }, (_, i) => ({ index: i + 1, label: "P" + (i + 1), startMin: 480 + i * 45, endMin: 520 + i * 45, isTeaching: true })) });
  const base = () => ({
    daysPerWeek: 6, bell: bell(6),
    lessons: [], cards: [], classroomsupervisions: [],
    teachers: [], classes: [], subjects: [], classrooms: [],
    daysDefs: Array.from({ length: 6 }, (_, i) => ({ id: "dd" + i, name: "Day " + (i + 1), bits: Array.from({ length: 6 }, (_, k) => k === i ? "1" : "0").join("") })),
  });

  it("refuses to remove a period a lesson is fixed to", () => {
    const s = base();
    s.lessons.push({ id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1, fixedPeriod: 6 });
    expect(gridSizeError(s, 6, 5)).not.toBe("");
  });
  it("refuses to remove a day a lesson is fixed to", () => {
    const s = base();
    s.lessons.push({ id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1, fixedDay: 5 });
    expect(gridSizeError(s, 5, 6)).not.toBe("");
  });
  it("refuses to remove a period or day a supervision duty is on", () => {
    const s = base();
    s.classroomsupervisions.push({ id: "d1", teacherid: "t1", classroomid: "r1", day: 0, period: 6 });
    expect(gridSizeError(s, 6, 5)).not.toBe("");
    s.classroomsupervisions[0].period = 1;
    s.classroomsupervisions[0].day = 5;
    expect(gridSizeError(s, 5, 6)).not.toBe("");
  });
  it("still allows the shrink when nothing points there", () => {
    const s = base();
    s.lessons.push({ id: "l1", subjectId: "s1", classIds: ["c1"], teacherIds: ["t1"], periodsPerWeek: 1, fixedPeriod: 1, fixedDay: 1 });
    expect(gridSizeError(s, 5, 5)).toBe("");
  });
});

describe("deleting records on seeded schools", () => {
  for (const kind of ["teachers", "classes", "subjects", "classrooms", "lessons"]) {
    it(`leaves no trace of a deleted ${kind} item, in lessons, cards, rules or layouts`, () => {
      for (let seed = 1; seed <= 12; seed++) {
        const s = richSchool(seed);
        const id = s[kind][0]?.id;
        if (!id) continue;
        deleteRecords(s, kind, [id]);
        expect(traces(s, id), `${kind} ${id} seed ${seed}`).toEqual([]);
        for (const c of s.cards) expect(s.lessons.some((l) => l.id === c.lessonId), "card without a lesson, seed " + seed).toBe(true);
      }
    });
  }

  it("deletes the class's divisions but not another class's", () => {
    const s = richSchool(5);
    if (s.classes.length < 2) s.classes.push({ id: "c_other", name: "Other" });
    s.groups.push({ id: "g_other", classId: "c_other", name: "Other group" });
    s.divisions.push({ id: "div_other", classid: "c_other", groupids: ["g_other"] });
    const gone = s.classes[0].id;
    deleteRecords(s, "classes", [gone]);
    expect(s.divisions.some((d) => (d.classId ?? d.classid) === gone || d.classid === gone)).toBe(false);
    expect(s.divisions.some((d) => d.id === "div_other")).toBe(true);
    // Every group a division still names exists.
    const groups = new Set(s.groups.map((g) => g.id));
    for (const d of s.divisions) for (const g of d.groupids || []) expect(groups.has(g), "division group " + g).toBe(true);
  });

  it("leaves each saved view and print layout with only ids that still exist", () => {
    const s = richSchool(9);
    const gone = new Set([s.classes[0].id, s.teachers[0].id, s.subjects[0].id, s.classrooms[0].id]);
    deleteRecords(s, "classes", [s.classes[0].id]);
    deleteRecords(s, "teachers", [s.teachers[0].id]);
    deleteRecords(s, "subjects", [s.subjects[0].id]);
    deleteRecords(s, "classrooms", [s.classrooms[0].id]);
    const ids = new Set();
    for (const kind of ["classes", "teachers", "subjects", "classrooms"]) for (const x of s[kind]) ids.add(x.id);
    const v = s.savedViews[0];
    for (const x of [v.selectedEntityId, v.selectedClassId]) if (x != null) expect(ids.has(x), "view points at " + x).toBe(true);
    for (const x of Object.values(v.focusRowByPerspective || {})) expect(ids.has(x), "view focus points at " + x).toBe(true);
    const f = s.printReports[0].reportSnapshot.style.filters;
    for (const key of ["classes", "teachers", "rooms", "subjects"]) for (const x of f[key] || []) {
      if (x.endsWith("_else")) continue;
      expect(ids.has(x), "layout " + key + " points at " + x).toBe(true);
    }
    for (const id of gone) expect(traces({ printReports: s.printReports }, id), "layout points at " + id).toEqual([]);
  });
});
