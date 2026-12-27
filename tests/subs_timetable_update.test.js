import { describe, it, expect } from "vitest";
import "../js/ui/wizard/create_new.js";
import { makeWorkspace, schoolOn } from "../js/subs/core/store.js";
import { compareTimetables, addTimetable, normaliseName, editDistance } from "../js/subs/core/timetable_update.js";

function oldSchool() {
  return {
    schoolName: "Riverside Public School",
    teachers: [
      { id: "T1", name: "Mr. Arun Mehta", abbr: "AM" },
      { id: "T2", name: "Ms. Bina Roy", abbr: "BR" },
      { id: "T3", name: "Mr. Chetan Das", abbr: "CD" },
      { id: "T4", name: "Mrs. Dolly Sen", abbr: "DS" },
    ],
    classes: [
      { id: "C1", name: "VI A", short: "VIA", _teacherId: "T1" },
      { id: "C2", name: "VI B", short: "VIB", _teacherId: "T2" },
    ],
    subjects: [
      { id: "S1", name: "Mathematics", abbr: "MAT" },
      { id: "S2", name: "English", abbr: "ENG" },
    ],
    classrooms: [{ id: "R1", name: "Room 1" }],
    lessons: [
      { id: "L1", classIds: ["C1"], teacherIds: ["T1"], subjectId: "S1", periodsPerWeek: 2 },
      { id: "L2", classIds: ["C2"], teacherIds: ["T2"], subjectId: "S2", periodsPerWeek: 1 },
      { id: "L3", classIds: ["C1"], teacherIds: ["T3"], subjectId: "S2", periodsPerWeek: 1 },
    ],
    groups: [{ id: "G1", classId: "C1", name: "Whole" }],
    cards: [
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L1", day: 0, period: 2 },
      { lessonId: "L2", day: 0, period: 1 },
      { lessonId: "L3", day: 1, period: 3 },
    ],
    relations: [
      { typ: "n_1", subjectids: ["S1"], classids: ["C1"], teacherids: ["T1"], class2ids: ["C2"] },
    ],
    classroomsupervisions: [{ id: "Sup1", classroomid: "R1", teacherid: "T1", day: 0, period: 5 }],
    studentSubjects: [{ id: "E1", studentId: "ST1", subjectId: "S2" }],
  };
}

/** A changed file: every teacher, class and subject has a new id. */
function newSchool() {
  return {
    schoolName: "Riverside Public School",
    teachers: [
      { id: "N1", name: "Arun Mehta", abbr: "AM" },
      { id: "N2", name: "Bina Roy", abbr: "BR" },
      { id: "N4", name: "Dolly Sen", abbr: "DS" },
      { id: "N5", name: "Esha Kapoor", abbr: "EK" },
    ],
    classes: [
      { id: "NC1", name: "VI A", short: "VIA", _teacherId: "N1", classTeacherId: "N1" },
      { id: "NC2", name: "VI B", short: "VIB", _teacherId: "N2" },
    ],
    subjects: [
      { id: "NS1", name: "Mathematics", abbr: "MAT" },
      { id: "NS2", name: "English", abbr: "ENG" },
      { id: "NS3", name: "Science", abbr: "SCI" },
    ],
    classrooms: [{ id: "R1", name: "Room 1" }],
    lessons: [
      { id: "NL1", classIds: ["NC1"], teacherIds: ["N1"], subjectId: "NS1", periodsPerWeek: 2 },
      { id: "NL2", classIds: ["NC2"], teacherIds: ["N2"], subjectId: "NS2", periodsPerWeek: 1 },
      { id: "NL3", classIds: ["NC1"], teacherIds: ["N5"], subjectId: "NS3", periodsPerWeek: 1 },
    ],
    groups: [{ id: "NG1", classId: "NC1", name: "Whole" }],
    cards: [
      { lessonId: "NL1", day: 0, period: 1 },
      { lessonId: "NL1", day: 0, period: 2 },
      { lessonId: "NL2", day: 0, period: 1 },
      { lessonId: "NL3", day: 1, period: 3 },
    ],
    relations: [
      { typ: "n_1", subjectids: ["NS1"], classids: ["NC1"], teacherids: ["N1"], class2ids: ["NC2"] },
    ],
    classroomsupervisions: [{ id: "NSup", classroomid: "R1", teacherid: "N1", day: 0, period: 5 }],
    studentSubjects: [{ id: "NE1", studentId: "ST1", subjectId: "NS1" }],
  };
}

/** The same changed file, but the common lesson ids were kept (so cardIds match). */
function newSchoolKeepingLessonIds() {
  const s = newSchool();
  s.lessons = [
    { id: "L1", classIds: ["NC1"], teacherIds: ["N1"], subjectId: "NS1", periodsPerWeek: 2 },
    { id: "L2", classIds: ["NC2"], teacherIds: ["N2"], subjectId: "NS2", periodsPerWeek: 1 },
    { id: "L9", classIds: ["NC1"], teacherIds: ["N5"], subjectId: "NS3", periodsPerWeek: 1 },
  ];
  s.cards = [
    { lessonId: "L1", day: 0, period: 1 },
    { lessonId: "L1", day: 0, period: 2 },
    { lessonId: "L2", day: 0, period: 1 },
    { lessonId: "L9", day: 1, period: 3 },
  ];
  return s;
}

const SAME = [
  { oldId: "T1", newId: "N1" }, { oldId: "T2", newId: "N2" }, { oldId: "T4", newId: "N4" },
  { oldId: "C1", newId: "NC1" }, { oldId: "C2", newId: "NC2" },
  { oldId: "S1", newId: "NS1" }, { oldId: "S2", newId: "NS2" },
];

const names = (list) => list.map((e) => e.name);

describe("normaliseName", () => {
  it("ignores titles, dots, case and extra spaces", () => {
    expect(normaliseName("Mr. Arun Mehta")).toBe("arun mehta");
    expect(normaliseName("  MRS.   BINA   ROY ")).toBe("bina roy");
    expect(normaliseName("Dr. R.K. Sharma")).toBe("rk sharma");
    expect(normaliseName("Miss Anita")).toBe("anita");
    expect(normaliseName("Shri Ram Kumar")).toBe("ram kumar");
    expect(normaliseName("Smt. Sita Devi")).toBe("sita devi");
    expect(editDistance("anita", "anitha")).toBe(1);
  });
});

describe("compareTimetables", () => {
  it("matches by normalised name, then reports added and removed without guessing", () => {
    const res = compareTimetables(oldSchool(), newSchool());
    expect(names(res.teachers.added)).toEqual(["Esha Kapoor"]);
    expect(names(res.teachers.removed)).toEqual(["Mr. Chetan Das"]);
    expect(res.teachers.maybeSame).toEqual([]);
    expect(res.teachers.same).toEqual(expect.arrayContaining([
      { oldId: "T1", newId: "N1" },
      { oldId: "T2", newId: "N2" },
      { oldId: "T4", newId: "N4" },
    ]));
    expect(names(res.classes.added)).toEqual([]);
    expect(names(res.classes.removed)).toEqual([]);
    expect(names(res.subjects.added)).toEqual(["Science"]);
    expect(res.lessonsChanged).toBe(true);
    expect(Array.isArray(res.summary)).toBe(true);
    expect(res.summary.every((s) => typeof s === "string" && s.length > 5)).toBe(true);
    expect(res.summary.join(" ")).toMatch(/new teacher: Esha Kapoor/);
    expect(res.summary.join(" ")).toMatch(/no longer in the timetable: Mr\. Chetan Das/);
    expect(res.summary.join(" ")).toMatch(/Lessons changed/);
  });

  it("says the timetable is the same when nothing changed", () => {
    const a = oldSchool();
    const b = JSON.parse(JSON.stringify(a));
    const res = compareTimetables(a, b);
    expect(res.teachers.added).toEqual([]);
    expect(res.teachers.removed).toEqual([]);
    expect(res.teachers.maybeSame).toEqual([]);
    expect(res.lessonsChanged).toBe(false);
    expect(res.summary.join(" ")).toMatch(/same/);
  });

  it("matches a name with a title removed but leaves a spelling change for the person to confirm", () => {
    const base = { ...oldSchool() };
    base.teachers = [
      { id: "o1", name: "Mr. Arun Mehta", abbr: "AM" },
      { id: "o2", name: "Anita Sharma", abbr: "" },
      { id: "o3", name: "Zoya Khan", abbr: "" },
    ];
    const next = { ...oldSchool() };
    next.teachers = [
      { id: "n1", name: "arun   mehta", abbr: "AM" },
      { id: "n2", name: "Anitha Sharma", abbr: "" },
      { id: "n3", name: "Ravi Iyer", abbr: "" },
    ];
    const res = compareTimetables(base, next);
    expect(res.teachers.same.map((p) => p.oldId)).toContain("o1");
    expect(res.teachers.maybeSame).toHaveLength(1);
    expect(res.teachers.maybeSame[0].old.id).toBe("o2");
    expect(res.teachers.maybeSame[0].new.id).toBe("n2");
    expect(res.teachers.maybeSame[0].why).toMatch(/close/i);
    // A near match is never silently applied.
    expect(res.teachers.same.map((p) => p.oldId)).not.toContain("o2");
    expect(res.teachers.added.map((e) => e.id)).toEqual(["n3"]);
    expect(res.teachers.removed.map((e) => e.id)).toEqual(["o3"]);
  });

  it("asks when only the initials agree, and never decides it alone", () => {
    const old = { teachers: [{ id: "o1", name: "R. Sharma", abbr: "RS" }], classes: [], subjects: [], lessons: [], cards: [] };
    const neu = { teachers: [{ id: "n1", name: "Raj Sharma", abbr: "RS" }], classes: [], subjects: [], lessons: [], cards: [] };
    let res = compareTimetables(old, neu);
    expect(res.teachers.same).toEqual([]);
    expect(res.teachers.maybeSame.map((m) => [m.old.id, m.new.id])).toEqual([["o1", "n1"]]);
    neu.teachers[0].name = "Meena Verma";    // a new person in the old place
    res = compareTimetables(old, neu);
    expect(res.teachers.same).toEqual([]);
    expect(res.teachers.maybeSame).toHaveLength(1);
    neu.teachers[0].name = "Raj Sharma";

    // Two old teachers share the initials → the initials are not unique.
    old.teachers.push({ id: "o2", name: "Rina Sen", abbr: "RS" });
    res = compareTimetables(old, neu);
    expect(res.teachers.same).toEqual([]);
    // "R. Sharma" and "Raj Sharma" are a near match, so they wait for a person.
    expect(res.teachers.maybeSame.map((m) => [m.old.id, m.new.id])).toEqual([["o1", "n1"]]);
    expect(res.teachers.removed.map((e) => e.id)).toEqual(["o2"]);
    expect(res.teachers.added.map((e) => e.id)).toEqual([]);
  });

  it("never merges two teachers who share one name: initials tell them apart, or both stay unmatched", () => {
    const old = {
      teachers: [
        { id: "a1", name: "Ram Kumar", abbr: "RK1" },
        { id: "a2", name: "Ram Kumar", abbr: "RK2" },
      ],
      classes: [], subjects: [], lessons: [], cards: [],
    };
    const neu = {
      teachers: [
        { id: "b1", name: "Ram Kumar", abbr: "RK2" },
        { id: "b2", name: "Ram Kumar", abbr: "RK1" },
        { id: "b3", name: "Ram Kumar", abbr: "RK3" },
      ],
      classes: [], subjects: [], lessons: [], cards: [],
    };
    const res = compareTimetables(old, neu);
    expect(res.teachers.maybeSame).toEqual([]);
    expect(res.teachers.same).toEqual(expect.arrayContaining([
      { oldId: "a1", newId: "b2" },
      { oldId: "a2", newId: "b1" },
    ]));
    expect(res.teachers.added.map((e) => e.id)).toEqual(["b3"]);
    expect(res.teachers.removed).toEqual([]);
    expect(res.summary.join(" ")).toMatch(/More than one teacher has the name "Ram Kumar"/);

    // No initials on either side → two old and one new all remain unmatched.
    const oldNoAbbr = {
      teachers: [{ id: "a1", name: "Ram Kumar" }, { id: "a2", name: "Ram Kumar" }],
      classes: [], subjects: [], lessons: [], cards: [],
    };
    const newNoAbbr = {
      teachers: [{ id: "b1", name: "Ram Kumar" }],
      classes: [], subjects: [], lessons: [], cards: [],
    };
    const res2 = compareTimetables(oldNoAbbr, newNoAbbr);
    expect(res2.teachers.same).toEqual([]);
    expect(res2.teachers.maybeSame).toEqual([]);
    expect(res2.teachers.removed.map((e) => e.id).sort()).toEqual(["a1", "a2"]);
    expect(res2.teachers.added.map((e) => e.id)).toEqual(["b1"]);
    expect(res2.summary.join(" ")).toMatch(/left unmatched/);
  });
});

describe("addTimetable", () => {
  it("rewrites every id occurrence to the old ids and keeps the old timetable for old dates", () => {
    const ws = makeWorkspace(oldSchool(), { name: "Riverside Public School" });
    const oldEntrySnapshot = JSON.stringify(ws.timetables[0]);
    const inputSnapshot = JSON.stringify(newSchoolKeepingLessonIds());

    const result = addTimetable(ws, newSchoolKeepingLessonIds(), {
      from: "2026-09-01", fileName: "september.xml", same: SAME,
    });
    expect(result.workspace).toBe(ws);
    expect(result.orphans).toEqual([]);
    expect(ws.timetables).toHaveLength(2);
    expect(ws.timetables.map((t) => t.from)).toEqual(["2000-01-01", "2026-09-01"]);
    expect(ws.timetables[0]).toMatchObject({ from: "2000-01-01" });
    expect(JSON.stringify(ws.timetables[0])).toBe(oldEntrySnapshot);

    const entry = ws.timetables[1];
    expect(entry.fileName).toBe("september.xml");
    const s = entry.school;
    expect(s.teachers.map((t) => t.id)).toEqual(["T1", "T2", "T4", "N5"]);
    expect(s.classes.map((c) => c.id)).toEqual(["C1", "C2"]);
    const c1 = s.classes.find((c) => c.id === "C1");
    expect(c1._teacherId).toBe("T1");
    expect(c1.classTeacherId).toBe("T1");
    expect(s.classes.find((c) => c.id === "C2")._teacherId).toBe("T2");
    expect(s.subjects.map((x) => x.id)).toEqual(["S1", "S2", "NS3"]);
    expect(s.lessons.find((l) => l.id === "L1")).toMatchObject({ classIds: ["C1"], teacherIds: ["T1"], subjectId: "S1" });
    expect(s.lessons.find((l) => l.id === "L2")).toMatchObject({ classIds: ["C2"], teacherIds: ["T2"], subjectId: "S2" });
    expect(s.lessons.find((l) => l.id === "L9")).toMatchObject({ classIds: ["C1"], teacherIds: ["N5"], subjectId: "NS3" });
    expect(s.groups[0].classId).toBe("C1");
    expect(s.relations[0]).toMatchObject({
      subjectids: ["S1"], classids: ["C1"], teacherids: ["T1"], class2ids: ["C2"],
    });
    expect(s.classroomsupervisions[0].teacherid).toBe("T1");
    expect(s.studentSubjects[0].subjectId).toBe("S1");
    for (const key of ["absences", "substitutions", "holidays", "coverRules", "_idx", "_meta"]) {
      expect(s).not.toHaveProperty(key);
    }
    // The new file handed in was not mutated.
    expect(JSON.stringify(newSchoolKeepingLessonIds())).toBe(inputSnapshot);

    // Old dates still get the old timetable, the start date gets the new one.
    const before = schoolOn(ws, "2026-08-31");
    expect(before.teachers.map((t) => t.id)).toEqual(["T1", "T2", "T3", "T4"]);
    expect(before.teachers.some((t) => t.name === "Mr. Chetan Das")).toBe(true);
    const after = schoolOn(ws, "2026-09-01");
    expect(after.teachers.map((t) => t.id)).toEqual(["T1", "T2", "T4", "N5"]);
    expect(after.teachers.some((t) => t.name === "Mr. Chetan Das")).toBe(false);
  });

  it("renames an unrelated new id instead of colliding with an old id", () => {
    const ws = makeWorkspace(oldSchool(), { name: "Riverside Public School" });
    const incoming = newSchoolKeepingLessonIds();
    incoming.teachers = [
      { id: "N1", name: "Arun Mehta", abbr: "AM" },    // matched to old T1
      { id: "T1", name: "Zoya Khan", abbr: "ZK" },     // unrelated, reuses old T1
      { id: "T3", name: "Iqbal Noor", abbr: "IN" },    // unrelated, reuses old T3 (removed)
      { id: "T4", name: "Dolly Sen", abbr: "DS" },     // matched to old T4 (same id)
    ];
    incoming.lessons = [
      { id: "L1", classIds: ["NC1"], teacherIds: ["N1"], subjectId: "NS1", periodsPerWeek: 1 },
      { id: "L2", classIds: ["NC2"], teacherIds: ["T1"], subjectId: "NS2", periodsPerWeek: 1 },
      { id: "L3", classIds: ["NC1"], teacherIds: ["T3"], subjectId: "NS1", periodsPerWeek: 1 },
      { id: "L4", classIds: ["NC2"], teacherIds: ["T4"], subjectId: "NS2", periodsPerWeek: 1 },
    ];
    incoming.cards = [
      { lessonId: "L1", day: 0, period: 1 },
      { lessonId: "L2", day: 0, period: 2 },
      { lessonId: "L3", day: 0, period: 3 },
      { lessonId: "L4", day: 0, period: 4 },
    ];
    const same = [
      { oldId: "T1", newId: "N1" }, { oldId: "T4", newId: "T4" },
      { oldId: "C1", newId: "NC1" }, { oldId: "C2", newId: "NC2" },
      { oldId: "S1", newId: "NS1" }, { oldId: "S2", newId: "NS2" },
    ];
    const { workspace } = addTimetable(ws, incoming, { from: "2026-09-01", same });
    const school = workspace.timetables[workspace.timetables.length - 1].school;
    const byName = Object.fromEntries(school.teachers.map((t) => [t.name, t.id]));
    expect(byName["Arun Mehta"]).toBe("T1");
    expect(byName["Dolly Sen"]).toBe("T4");
    expect(byName["Zoya Khan"]).not.toBe("T1");
    expect(byName["Iqbal Noor"]).not.toBe("T3");
    const ids = school.teachers.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(school.lessons.find((l) => l.id === "L1").teacherIds).toEqual(["T1"]);
    expect(school.lessons.find((l) => l.id === "L2").teacherIds).toEqual([byName["Zoya Khan"]]);
    expect(school.lessons.find((l) => l.id === "L3").teacherIds).toEqual([byName["Iqbal Noor"]]);
    expect(school.lessons.find((l) => l.id === "L4").teacherIds).toEqual(["T4"]);
  });

  it("lists orphan cover records on or after the new start date and leaves them alone", () => {
    const ws = makeWorkspace(oldSchool(), { name: "Riverside Public School" });
    ws.cover.substitutions = [
      { id: "old", date: "2026-08-31", cardId: "placed_L3_1_3", absentTeacherId: "T3", classId: "C1", period: 3, status: "FILLED", substituteTeacherId: "T2" },
      { id: "kept", date: "2026-09-08", cardId: "placed_L1_0_1", absentTeacherId: "T1", classId: "C1", period: 1, status: "FILLED", substituteTeacherId: "T2" },
      { id: "gone", date: "2026-09-07", cardId: "placed_L3_1_3", absentTeacherId: "T3", classId: "C1", period: 3, status: "FILLED", substituteTeacherId: "T2" },
    ];
    const before = JSON.stringify(ws.cover);
    const { orphans } = addTimetable(ws, newSchoolKeepingLessonIds(), { from: "2026-09-01", same: SAME });
    expect(orphans).toEqual([
      { date: "2026-09-07", teacher: "Mr. Chetan Das", className: "VI A", period: 3 },
    ]);
    expect(JSON.stringify(ws.cover)).toBe(before);
  });

  it("replaces the entry with the same start date and holds no cover records of its own", () => {
    const ws = makeWorkspace(oldSchool(), { name: "Riverside Public School" });
    ws.cover.holidays = [{ startDate: "2026-09-10", endDate: "2026-09-10", name: "Day off" }];
    const incoming = newSchoolKeepingLessonIds();
    incoming.absences = [{ date: "2026-09-01", teacherId: "T1", type: "Sick", periods: "all" }];
    incoming.substitutions = [{ date: "2026-09-01", cardId: "placed_L1_0_1", substituteTeacherId: "T2" }];
    incoming.holidays = [{ startDate: "2026-01-01", endDate: "2026-01-01", name: "Old" }];
    incoming.coverRules = { teachers: {}, keep: [] };

    addTimetable(ws, incoming, { from: "2026-09-01", fileName: "first.xml", same: SAME });
    addTimetable(ws, newSchoolKeepingLessonIds(), { from: "2026-09-01", fileName: "second.xml", same: SAME });
    expect(ws.timetables.map((t) => t.from)).toEqual(["2000-01-01", "2026-09-01"]);
    expect(ws.timetables[1].fileName).toBe("second.xml");
    const stored = ws.timetables[1].school;
    for (const key of ["absences", "substitutions", "holidays", "coverRules"]) expect(stored).not.toHaveProperty(key);
    expect(ws.cover.holidays).toEqual([{ startDate: "2026-09-10", endDate: "2026-09-10", name: "Day off" }]);
  });

  it("throws and returns the workspace unchanged when the input is wrong", () => {
    const ws = makeWorkspace(oldSchool(), { name: "Riverside Public School" });
    const snapshot = JSON.stringify(ws);
    expect(() => addTimetable(ws, newSchool(), { from: "31-09-2026", same: [] })).toThrow(/date/);
    expect(JSON.stringify(ws)).toBe(snapshot);
    expect(() => addTimetable(ws, newSchool(), { from: "2026-09-01", same: [{ oldId: "T9", newId: "N1" }] })).toThrow();
    expect(JSON.stringify(ws)).toBe(snapshot);
    expect(() => addTimetable(ws, { lessons: [] }, { from: "2026-09-01" })).toThrow(/timetable/);
    expect(JSON.stringify(ws)).toBe(snapshot);
    expect(() => addTimetable(ws, newSchool(), {
      from: "2026-09-01",
      same: [{ oldId: "T1", newId: "N1" }, { oldId: "T2", newId: "N1" }],
    })).toThrow();
    expect(JSON.stringify(ws)).toBe(snapshot);
  });
});
