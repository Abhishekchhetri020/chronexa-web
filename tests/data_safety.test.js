import { beforeEach, expect, it } from "vitest";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../js/xml/write_timetable_xml.js";
import { VersionHistory } from "../js/ui/components/version_history.js";
import "../js/ui/io/snapshot.js";

const xml = `<timetable schoolname="Example">
  <periods><period period="1" name="Morning" starttime="08:00" endtime="08:35"/></periods>
  <teachers><teacher id="T" name="Tutor" timeoff=".1,.0"/></teachers>
  <classes><class id="C" name="Year 1"/></classes>
  <subjects><subject id="S" name="Art"/></subjects>
  <groups><group id="G" classid="C" name="Red" divisiontag="1" entireclass="0"/></groups>
  <lessons><lesson id="L" classids="C" teacherids="T" subjectid="S" groupids="G" periodspercard="1" periodsperweek="1" capacity="12" seminargroup="2"/></lessons>
  <cards><card lessonid="L" days="10" period="1" locked="1"/></cards>
</timetable>`;

const app = window.APP;
const data = s => JSON.parse(app.io.exportJson(s));
const edits = [
  s => { s.schoolName = "Workshop & Lab"; },
  s => { s.groups[0].name = "Blue"; },
  s => { s.groups.push({ id: "G2", classId: "C", name: "Green", divisionTag: 1 }); },
  s => { s.lessons[0].periodsPerWeek = 3; },
  s => { s.lessons[0].groupIds = ["G2"]; },
  s => { s.lessons.push({ ...s.lessons[0], id: "L2", seminarGroup: "3", groupIds: ["G"] }); },
  s => { s.relations = [{ typ: "n_1", classids: ["C"], subjectids: ["S"] }]; },
  s => { s.relations.push({ typ: "a_53", param1: 1, subjectids: ["S"], importance: "strict" }); },
  s => { s.teachers[0].timeOff = { "2_1": "unavailable", "3_1": "preferred" }; },
  s => { s.bell.periods[0].endMin = 535; },
  s => { s.bells = [{ id: "winter", periods: [{ index: 1, startMin: 510, endMin: 545 }] }]; },
  s => { s.buildings = [{ id: "B", name: "East" }]; },
  s => { s.classrooms.push({ id: "R", buildingId: "B", name: "Lab" }); },
  s => { s.supervisions = [{ teacherId: "T", classroomId: "R", day: 1, period: 1 }]; },
  s => { s.absences = [{ date: "2026-12-14", teacherId: "T" }]; },
  s => { s.substitutions = [{ date: "2026-12-14", lessonId: "L", status: "CANCELLED" }]; },
  s => { s.substitutionPublications = { "2026-12-14": { confirmedAt: "2026-12-13T08:00:00Z" } }; },
  s => { s.students = [{ id: "P", classId: "C", firstName: "Student" }]; },
  s => { s.studentSubjects = [{ id: "E", studentId: "P", subjectId: "S" }]; },
  s => { s.lessons[0].seminarStudentIds = ["P"]; },
  s => { s.lessons[0].maxstudents = 9; },
  s => { s.seminarMaxGaps = 0; },
  s => { s.cards[0].day = 3; },
  s => { s.cards.unshift({ lessonId: "L2", day: 4, period: 1, locked: true }); },
  s => { s.savedViews = [{ name: "Lab", perspective: "room", selectedEntityId: "R" }]; },
  s => { s.teachers.push({ id: "T2", name: "Other" }); },
  s => { s.lessons[0].teacherIds = ["T2"]; },
  s => { s.teachers.splice(0, 1); },
  s => { s.cards.reverse(); },
  s => { s.savedViews[0].termFilter = "spring"; },
];

beforeEach(() => {
  VersionHistory.configure(VersionHistory.createMemoryAdapter());
  app.school = parseTimetableXml.parseText(xml, "fixture.xml");
  window.CreateNew.refreshIndex();
  app.history.clear();
});

it("uses the edited school for native JSON, preserving added and deleted rows and rebuilding lookups", () => {
  edits.forEach(edit => edit(app.school));
  const saved = data(app.school);
  expect(saved).not.toHaveProperty("_idx");
  const opened = app.io.importJson(JSON.stringify(saved));
  expect(data(opened)).toStrictEqual(saved);
  expect(opened._idx.groupById.G2).toBe(opened.groups[1]);
  expect(opened._idx.teacherById.T).toBeUndefined();
  const { lessonId, day, period } = opened.cards[0];
  expect(opened._idx.cardsByTeacher.T2).toContainEqual(expect.objectContaining({ lessonId, day, period, teacherIds: ["T2"] }));
});

it("transfers project history by identity even when two schools have the same name", async () => {
  const other = parseTimetableXml.parseText(xml);
  await VersionHistory.record(other, { label: "Other school" });
  await VersionHistory.record(app.school, { label: "First" });
  edits.forEach(edit => edit(app.school));
  await VersionHistory.record(app.school, { label: "Second" });
  const saved = data(app.school);
  const file = await app.io.exportProject(app.school);
  await VersionHistory.clear();
  const restored = await app.io.importProject(file);
  expect(data(restored)).toStrictEqual(saved);
  const versions = await VersionHistory.list();
  expect(versions.map(v => v.label).sort()).toEqual(["First", "Second"]);
  const first = await VersionHistory.get(versions.find(v => v.label === "First").id);
  expect(first.payload.lessons[0].periodsPerWeek).toBe(1);
  await expect(app.io.importProject('{"format":"chronexa-1","school":{}}')).rejects.toThrow();
  expect(app.school).toBe(restored);
});

it("undoes and redoes 30 mixed edits exactly, including derived indexes at both endpoints", () => {
  const before = structuredClone(app.school);
  edits.forEach((edit, i) => app.mutate("Edit " + i, edit));
  expect(app.history._state.undo).toHaveLength(30);
  const after = structuredClone(app.school);
  for (let i = 0; i < 30; i++) app.undo();
  expect(app.school).toStrictEqual(before);
  for (let i = 0; i < 30; i++) app.redo();
  expect(app.school).toStrictEqual(after);
});

it("keeps aSc group references, seminar number, capacity, availability and locked placements", () => {
  const s = app.school;
  const reopened = parseTimetableXml.parseText(writeTimetableXml(s, s._meta.sourceText));
  expect(reopened._meta.counts).toEqual(s._meta.counts);
  for (const key of ["teachers", "classes", "subjects", "groups", "lessons", "cards", "bell"]) {
    expect(reopened[key]).toEqual(s[key]);
  }
  expect(reopened.lessons[0]).toMatchObject({ groupIds: ["G"], seminarGroup: "2", _capacityRaw: "12" });
  expect(reopened.cards[0].locked).toBe(true);
});
