// @vitest-environment jsdom
// Save and open: .chronexa project and XML out and in again give the same school.
import { describe, it, expect, beforeEach } from "vitest";
import "../../js/ui/state.js";
import "../../js/ui/io/snapshot.js";
import { parseTimetableXml } from "../../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../../js/xml/write_timetable_xml.js";
import { rng, makeRandomSchool, TRICKY_NAMES } from "./random.js";
import { lessonDayMask } from "../../js/solver/constraints.js";
import { lessonSliceIndexes } from "../../js/solver/time_off.js";
import { periodCards } from "../../js/solver/card_patterns.js";

const APP = window.APP;

/** The days a lesson really runs on; a mask covering every day reads as 0. */
function dayMask(s, lesson) {
  const mask = lessonDayMask(s, lesson);
  const full = (1 << Number(s.daysPerWeek || 0)) - 1;
  return full > 0 && (mask & full) === full ? 0 : mask;
}

/** What "the same school" means for a file round-trip. */
function picture(s) {
  const ids = (list) => (list || []).slice();
  return {
    schoolName: s.schoolName,
    bell: (s.bell?.periods || []).map((p) => [p.index, p.label, p.startMin, p.endMin, p.isTeaching !== false]),
    teachers: (s.teachers || []).map((t) => [t.id, t.name, t.abbr ?? t.name, t.color, t.timeOff, t.constraints]),
    classes: (s.classes || []).slice().sort((a, b) => a.id.localeCompare(b.id)).map((c) => [c.id, c.name, c.short ?? c.name, c.color]),
    subjects: (s.subjects || []).map((x) => [x.id, x.name, x.abbr ?? x.name, x.color]),
    classrooms: (s.classrooms || []).map((r) => [r.id, r.name, r.short ?? r.name, r.color, r.roomType, r.maxConcurrentLessons]),
    groups: (s.groups || []).map((g) => [g.id, g.classId, g.name, !!g.entireClass, g.divisionTag, g.studentCount ?? null, ids(g.studentIds)]),
    lessons: (s.lessons || []).map((l) => ({
      id: l.id, subjectId: l.subjectId, classIds: ids(l.classIds), teacherIds: ids(l.teacherIds),
      groupIds: ids(l.groupIds), periodsPerWeek: l.periodsPerWeek, periodsPerCard: l.periodsPerCard,
      lessonLength: l.lessonLength, cardPatterns: l.cardPatterns,
      preferredRoomId: l.preferredRoomId, requiredRoomIds: l.requiredRoomIds,
      fixedDay: l.fixedDay, fixedPeriod: l.fixedPeriod, isLabDouble: l.isLabDouble,
      days: dayMask(s, l), slices: lessonSliceIndexes(s, l),
      seminarGroup: l.seminarGroup, studentIds: l.studentIds, seminarStudentIds: l.seminarStudentIds,
      customValues: l.customValues, tags: l.tags,
    })),
    // One entry per period a card fills, so a generated double and the two
    // file rows aSc writes for it read as the same timetable.
    cards: periodCards(s).filter((c) => c.day != null && c.period != null).map((c) => ({
      lessonId: c.lessonId, day: c.day, period: c.period, classroomId: c.classroomId ?? null,
      locked: !!c.locked, weeks: c.weeks || "1", terms: c.terms || "1",
    })).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1),
    daysDefs: (s.daysDefs || []).map((d) => [d.id, d.name, d.short, d.bits]),
    weeksDefs: (s.weeksDefs || []).map((d) => [d.id, d.name, d.short, d.bits]),
    termsDefs: (s.termsDefs || []).map((d) => [d.id, d.name, d.short, d.bits]),
    holidays: s.holidays,
    customFields: s.customFields,
    relations: (s.relations || []).map((r) => JSON.parse(JSON.stringify(r, (k, v) => Array.isArray(v) && !v.length ? undefined : v))),
    bells: s.bells,
    weekdayBellIds: s.weekdayBellIds,
    seminarMaxGaps: s.seminarMaxGaps,
    printReports: s.printReports,
  };
}

function trimUndefined(value) {
  if (Array.isArray(value)) return value.map(trimUndefined);
  if (value && typeof value === "object") {
    const out = {};
    for (const k of Object.keys(value)) if (value[k] !== undefined) out[k] = trimUndefined(value[k]);
    return out;
  }
  return value;
}

/** A seeded school with every kind of name and setting a file must keep. */
function richSchool(seed) {
  const r = rng(seed * 7919 + 3);
  const s = makeRandomSchool(seed, { days: 1 + r.int(6), periods: 1 + r.int(6), teachers: 1 + r.int(4), classes: 1 + r.int(3), subjects: 1 + r.int(4), rooms: 1 + r.int(3), lessons: 1 + r.int(4) });
  const tricky = r.shuffle(TRICKY_NAMES);
  s.schoolName = tricky[0];
  s.teachers.forEach((t, i) => { t.name = `${tricky[i % tricky.length]} ${t.name}`; if (i === 0) t.color = "#c3122f"; });
  s.classes.forEach((c, i) => { c.name = `${tricky[(i + 1) % tricky.length]}`; if (i === 0) c.color = "#12805c"; });
  s.subjects.forEach((x, i) => { x.name = `${tricky[(i + 2) % tricky.length]}`; x.abbr = "S" + (i + 1); if (i === 0) x.color = "#f2a900"; });
  s.classrooms.forEach((room, i) => { room.name = `${tricky[(i + 3) % tricky.length]}`; if (i === 0) room.color = "#2563eb"; });
  s.groups.forEach((g, i) => { g.name = `${tricky[(i + 4) % tricky.length]}`; });
  s.weeksDefs = [
    { id: "wdA", name: "Week A", short: "A", bits: "10" },
    { id: "wdB", name: "Week B", short: "B", bits: "01" },
  ];
  s.termsDefs = [
    { id: "td1", name: "Term 1", short: "T1", bits: "10" },
    { id: "td2", name: "Term 2", short: "T2", bits: "01" },
  ];
  s.seminarMaxGaps = 1;
  s.printReports = [{ id: "pr" + seed, name: "Class print", baseTemplate: "class", structure: "rows-days", settings: { pageSize: "A4" } }];
  s.lessons.forEach((l, i) => {
    if (i === 0) { l.seminarGroup = "1"; l.seminarStudentIds = ["st1", "st2"]; l.studentIds = ["st3"]; }
    l.weeksDefId = i % 2 ? "wdA" : "wdB";
    l.termsDefId = i % 2 ? "td1" : "td2";
    if (i === 0) { l.fixedDay = 0; l.fixedPeriod = 1; }
    l.customValues = { Code: r.pick(TRICKY_NAMES) };
  });
  s.teachers[0].customValues = { Code: r.pick(TRICKY_NAMES) };
  s.classes[0].customValues = { Code: r.pick(TRICKY_NAMES) };
  s.subjects[0].customValues = { Code: r.pick(TRICKY_NAMES) };
  s.classrooms[0].customValues = { Code: r.pick(TRICKY_NAMES) };
  s.customFields = [{ id: "f1", entity: "teachers", name: "Code", type: "text" }];
  s.holidays = [{ startDate: "2026-09-07", endDate: "2026-09-08", name: tr(r, 0) }];
  s.relations = [
    { typ: "n_5", subjectids: [s.subjects[0].id], subject2ids: s.subjects[1] ? [s.subjects[1].id] : [], classids: s.classes.map((c) => c.id), note: tr(r, 1) },
    { typ: "a_53", param1: 2, subjectids: s.subjects.map((x) => x.id), importance: "strict" },
  ];
  s.cards.forEach((c, i) => {
    if (i === 0) { c.locked = true; c.weeks = "10"; c.terms = "01"; }
  });
  s.bells = [{ id: "bWinter", name: tr(r, 2), short: "W", periods: [{ index: 1, label: "P1", starttime: "09:00", endtime: "09:40" }] }];
  s.weekdayBellIds = { 5: "bWinter" };
  return s;
}
const tr = (r, i) => r.pick(TRICKY_NAMES) + " " + i;

describe("XML out and in again", () => {
  it("gives back the same teachers, classes, groups, rooms, lessons, cards, weeks, terms, bells and rules on 20 seeded schools", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = richSchool(seed);
      const xml = writeTimetableXml(s);
      const back = parseTimetableXml.parseText(xml, "out.xml");
      expect(trimUndefined(picture(back)), `seed ${seed}`).toEqual(trimUndefined(picture(s)));
    }
  });
});

describe(".chronexa project", () => {
  beforeEach(() => { APP.school = null; APP.history.clear(); });

  it("saves and opens the same school, exactly, on 20 seeded schools", async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const s = richSchool(seed);
      APP.school = s;
      window.CreateNew.refreshIndex();
      const before = JSON.parse(APP.io.exportJson(s));
      const file = await APP.io.exportProject(s);
      window.CreateNew.buildIndex(s);
      const reopened = await APP.io.importProject(file);
      expect(JSON.parse(APP.io.exportJson(reopened)), `seed ${seed}`).toEqual(before);
    }
  });
});
