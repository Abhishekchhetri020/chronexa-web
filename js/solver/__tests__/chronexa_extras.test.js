import { expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../../ui/io/export_timetable_xml.js";
test("everything set in Chronexa survives export and import, twice", () => {
  const parse = x => parseTimetableXml.parseText(x, "f.xml");
  const s = parse(readFileSync("docs/demo_sample-school.xml", "utf8"));
  const plain = l => l.classIds.length === 1 && !(l.periodsPerCard > 1) && l.periodsPerWeek > 2;
  const [l1, l2, l3] = s.lessons.filter(plain), joint = s.lessons.find(l => l.classIds.length > 1);
  const R = s.classrooms.map(r => r.id), S = s.subjects.map(x => x.id), T = s.teachers.map(x => x.id), C = s.classes.map(x => x.id);
  const set = [
    ["lesson per-card rooms", l1, "classroomIdsByCard", [[R[0]], [R[1]]]], ["lesson question-marked", l1, "conditional", true], ["lesson without teacher", l3, "allowNoTeacher", true],
    ["lesson max students", l1, "maxstudents", 33], ["lesson fixed day", l2, "fixedDay", 2], ["lesson fixed period", l2, "fixedPeriod", 3],
    ["lesson tags", l2, "tags", ["lab"]], ["lesson wildcard teacher", l2, "wildcardTeacher", true], ["lesson wildcard room", l2, "wildcardRoom", true],
    ["lesson class groups", joint, "classGroupMap", { [joint.classIds[0]]: "g" }], ["joint lesson room", joint, "requiredRoomIds", [R[0]]],
    ["lesson card lengths", l3, "cardPatterns", [[1, l3.periodsPerWeek - 1]]],
    ["class bell", s.classes[0], "bellId", "b2"], ["class size", s.classes[0], "studentCount", 31],
    ["class teacher periods", s.classes[0], "constraints", { teacherPositionMode: "mandatory", classTeacherPos: [[["1000000", "0000000"]]] }],
    ["teacher limits", s.teachers[0], "constraints", { teachers_maxgapsweek: 2, maxOnConditional: 1, conditionalScope: "day" }],
    ["teacher daily gaps", s.teachers[0], "maxGapsPerDay", 1], ["teacher max in a row", s.teachers[0], "maxConsecutivePeriods", 4],
    ["room capacity", s.classrooms[0], "capacity", 40], ["room lessons at once", s.classrooms[0], "maxConcurrentLessons", 2], ["room needs supervision", s.classrooms[0], "needsSupervision", true],
    ["subject constraints", s.subjects[0], "constraints", { distribution: "ideal" }],
    ["named bells", s, "bells", [...(s.bells || []), { id: "b2", name: "Early", periods: [{ index: 1, starttime: "07:00", endtime: "07:40" }] }]],
    ["supervision duties", s, "classroomsupervisions", [{ id: "d1", teacherid: T[0], classroomid: R[0], day: 1, period: 2, break: true }]],
    ["school limits", s, "globals", { ...(s.globals || {}), constraints: { teacherMaxGapsPerDay: 2 } }],
    ["students", s, "students", [{ id: "p1", name: "A", classId: C[0], subjectIds: [S[0]] }]], ["seminars", s, "seminars", [{ id: "q1", subjectId: S[0] }]],
    ["student choices", s, "studentSubjects", [{ id: "e1", studentId: "p1", subjectId: S[0] }]],
  ];
  const rel = [
    { typ: "n_12", importance: "strict", perClass: false, subjectids: [S[0]], classids: [] },
    { typ: "n_6", importance: "high", dividedOnly: true, disabled: true, note: "a & <b>", subjectids: [S[0]], subject2ids: [S[1]], classids: [C[0]], teacherids: [T[0]], classroomids: [R[0]] },
    { typ: "a_40", importance: "low", param1: 1, applyto: "classes", positions: "1".repeat(42), positions2: "0".repeat(42), optionsA: { dividedOnly: true, lengths: [1] }, optionsB: { joinedOnly: true }, subjectids: [S[0]], subject2ids: [S[1]], class2ids: [C[1]], teacher2ids: [T[1]], classroom2ids: [R[1]], classids: [] },
    { typ: "a_60", importance: "strict", positions: { from: 2, to: 4 }, subjectids: [S[0]], classids: [] }];
  for (const [, o, k, v] of set) o[k] = v;
  s.relations.push(...rel);
  let file = s;
  for (let round = 1; round <= 2; round++) {
    const back = parse(window.APP.io.exportFromTemplate(file));
    const all = ["lessons", "teachers", "classes", "classrooms", "subjects"].flatMap(k => back[k]);
    for (const [name, o, k, v] of set) {
      const got = o === s ? back : all.find(x => x.id === o.id);
      expect(got[k], `${name}, round ${round}`).toEqual(v);
    }
    const got = back.relations.slice(-rel.length);
    rel.forEach((r, i) => expect(got[i], `relation ${r.typ}, round ${round}`).toMatchObject(r));
    expect(back._idx.lessonById[l1.id].classroomIdsByCard).toEqual(l1.classroomIdsByCard);
    expect(back.cards).toHaveLength(s.cards.length);
    file = back;
  }
});

test("removing a setting removes it from the file, and damaged or unknown extras are ignored", () => {
  const parse = x => parseTimetableXml.parseText(x, "f.xml");
  const s = parse(readFileSync("docs/demo_sample-school.xml", "utf8"));
  s.classes[0].bellId = "b2";
  const withBell = window.APP.io.exportFromTemplate(s);
  expect(withBell).toContain("cx:extras");
  const again = parse(withBell);
  delete again.classes[0].bellId;
  expect(window.APP.io.exportFromTemplate(again)).not.toContain("cx:extras");
  const damaged = parse(withBell.replace(/(<cx:extras[^>]*>)[^<]*/, "$1{broken"));
  expect(damaged.classes[0].bellId).toBeUndefined();
  expect(damaged.lessons).toHaveLength(s.lessons.length);
  const id = s.classes[0].id;
  const foreign = parse(withBell.replace(/(<cx:extras[^>]*>)[^<]*/, (_, open) => open + JSON.stringify({ classes: { [id]: { id: "hijack", name: "X", bellId: "b3" } } })));
  expect(foreign.classes[0]).toMatchObject({ id, name: s.classes[0].name, bellId: "b3" });
});

test("a preferred room stays a preference, and a card left without a room stays without one", () => {
  const parse = x => parseTimetableXml.parseText(x, "f.xml");
  const s = parse(readFileSync("docs/demo_sample-school.xml", "utf8"));
  const placed = id => s.cards.filter(c => c.lessonId === id && !c.classroomId);
  const lesson = s.lessons.find(l => !l.preferredRoomId && !l.requiredRoomIds?.length && placed(l.id).length > 1);
  const room = s.classrooms[0].id;
  lesson.preferredRoomId = room;
  const [withRoom, without] = placed(lesson.id);
  withRoom.classroomId = room;
  withRoom._cardRoomIds = [room];
  let file = s;
  for (let round = 1; round <= 2; round++) {
    const back = parse(window.APP.io.exportFromTemplate(file));
    const same = back.lessons.find(l => l.id === lesson.id);
    expect(same.preferredRoomId).toBe(room);
    expect(same.requiredRoomIds ?? []).toEqual([]);
    const at = c => back.cards.find(x => x.lessonId === c.lessonId && x.day === c.day && x.period === c.period);
    expect(at(withRoom).classroomId, `round ${round}`).toBe(room);
    expect(at(without).classroomId, `round ${round}`).toBeUndefined();
    const inRoom = c => (back._idx.cardsByRoom[room] || []).some(e => e.lessonId === c.lessonId && e.day === c.day && e.period === c.period);
    expect([inRoom(withRoom), inRoom(without)]).toEqual([true, false]);
    file = back;
  }
});

test("an untouched file gets no extra block", () => {
  const s = parseTimetableXml.parseText(readFileSync("docs/demo_sample-school.xml", "utf8"), "f.xml");
  expect(window.APP.io.exportFromTemplate(s)).not.toContain("cx:extras");
});
