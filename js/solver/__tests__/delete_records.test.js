// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import { deleteRecords, describeDeletion } from "../../ui/entities/delete_records.js";

const text = readFileSync("docs/demo_sample-school.xml", "utf8");
const open = () => parseTimetableXml.parseText(text, "t.xml");
const traces = (school, id) => Object.keys(school).filter((k) => !k.startsWith("_") && (JSON.stringify(school[k]) || "").includes(id));
const ghosts = (s) => {
  const has = (k) => new Set(s[k].map((x) => x.id)), lessons = has("lessons"), classes = has("classes"), groups = has("groups");
  return s.cards.filter((c) => !lessons.has(c.lessonId)).length + s.lessons.filter((l) => !l.classIds.length || l.classIds.some((id) => !classes.has(id)) || (l.groupIds || []).some((id) => !groups.has(id))).length;
};

describe("deleting records", () => {
  for (const kind of ["teachers", "classes", "subjects", "classrooms", "lessons"]) {
    it(`leaves no trace of any of the ${kind}`, () => {
      const s = open();
      for (const id of s[kind].slice(0, 8).map((x) => x.id)) {
        deleteRecords(s, kind, [id]);
        expect(traces(s, id), id).toEqual([]);
        expect(ghosts(s)).toBe(0);
      }
    });
  }

  it("keeps lessons when a teacher or room goes, and joint lessons when one class goes", () => {
    const s = open(), count = s.lessons.length, cards = s.cards.length;
    deleteRecords(s, "teachers", [s.teachers[0].id]);
    deleteRecords(s, "classrooms", [s.classrooms[0].id]);
    expect([s.lessons.length, s.cards.length]).toEqual([count, cards]);
    const joint = s.lessons.find((l) => l.classIds.length > 1), [first, ...rest] = joint.classIds;
    deleteRecords(s, "classes", [first]);
    expect(joint.classIds).toEqual(rest);
    expect(s.lessons).toContain(joint);
  });

  it("removes a rule rather than widening it to everyone", () => {
    const s = open(), [a, b, c] = s.classes.map((x) => x.id), [x, y] = s.subjects.map((v) => v.id);
    s.relations = [
      { id: "only", typ: "n_5", subjectids: [x], subject2ids: [y], classids: [a] },
      { id: "two", typ: "n_5", subjectids: [x], subject2ids: [y], classids: [a, b] },
      { id: "all", typ: "n_5", subjectids: [x], subject2ids: [y], classids: [] },
      { id: "other", typ: "n_5", subjectids: [x], subject2ids: [y], classids: [c] },
    ];
    deleteRecords(s, "classes", [a]);
    expect(s.relations.map((r) => [r.id, r.classids])).toEqual([["two", [b]], ["all", []], ["other", [c]]]);
  });

  it("moves a card to its second room when the first is deleted", () => {
    const s = open(), [a, b] = s.classrooms.map((r) => r.id), card = s.cards[0];
    Object.assign(card, { classroomId: a, _cardRoomIds: [a, b] });
    deleteRecords(s, "classrooms", [a]);
    expect([card.classroomId, card._cardRoomIds]).toEqual([b, [b]]);
  });

  it("says what else will go, with the same numbers as the deletion", () => {
    for (const kind of ["classes", "subjects", "teachers", "classrooms"]) {
      const s = open(), row = s[kind].find((x) => /\n/.test(describeDeletion(s, kind, [x])));
      const question = describeDeletion(s, kind, [row]), lessons = s.lessons.length, cards = s.cards.length;
      expect(question.startsWith(`Delete ${row.name}?`), question).toBe(true);
      deleteRecords(s, kind, [row.id]);
      const said = (word) => Number(question.match(new RegExp(`(?:deletes|,|and) (\\d+) ${word}`))?.[1] || 0);
      expect([said("lesson"), said("placed card")], question).toEqual([lessons - s.lessons.length, cards - s.cards.length]);
    }
  });
});
