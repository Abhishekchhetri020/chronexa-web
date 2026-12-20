// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../../xml/write_timetable_xml.js";

const text = readFileSync("docs/demo_sample-school.xml", "utf8");
const open = (xml) => parseTimetableXml.parseText(xml, "t.xml");
/** The sample as Generate leaves it: new cards, and one row for each double. */
function generated(span) {
  const s = open(text), lesson = new Map(s.lessons.map((l) => [l.id, l]));
  const at = new Map(s.cards.map((c) => [`${c.lessonId}|${c.day}|${c.period}`, c])), later = new Set();
  for (const c of [...s.cards].sort((a, b) => a.period - b.period)) {
    const next = at.get(`${c.lessonId}|${c.day}|${c.period + 1}`);
    if (lesson.get(c.lessonId).lessonLength > 1 && !later.has(c) && next) later.add(next);
  }
  s.cards = s.cards.filter((c) => !later.has(c)).map((c) => ({
    lessonId: c.lessonId, day: c.day, period: c.period, classroomId: c.classroomId,
    ...(span && lesson.get(c.lessonId).lessonLength > 1 ? { span } : {}),
  }));
  return { s, doubles: later.size, isDouble: (c) => lesson.get(c.lessonId).lessonLength > 1 };
}
// What another program sees: a row fills one period and nothing more.
const periods = (xml) => [...new DOMParser().parseFromString(xml, "text/xml").querySelectorAll("cards > card")].flatMap((c) =>
  [...c.getAttribute("days")].flatMap((on, day) => (on === "1" ? [`${c.getAttribute("lessonid")}|${day}|${c.getAttribute("period")}`] : []))).sort();

describe.each([["without a span", undefined], ["with a span", 2]])("an aSc file exported after Generate, doubles stored %s", (_name, span) => {
  it.each([["into the original file", true], ["as a new file", false]])("has a row for every period, %s", (_n, template) => {
    const { s, doubles } = generated(span), before = JSON.stringify(s.cards);
    expect(doubles).toBeGreaterThan(3);
    const xml = writeTimetableXml(s, template ? text : undefined);
    expect(periods(xml)).toEqual(periods(text));
    expect(xml).not.toMatch(/<card [^>]*durationperiods="[^"]/);
    expect(JSON.stringify(s.cards)).toBe(before);
  });

  it("keeps the lock and the room, or having no room, on both periods", () => {
    const { s, isDouble } = generated(span), [a, b] = s.cards.filter(isDouble), room = s.classrooms[0].id;
    s.lessons.find((l) => l.id === b.lessonId).preferredRoomId = room;
    Object.assign(a, { locked: true, classroomId: room });
    b.classroomId = undefined;
    const back = open(writeTimetableXml(s, text));
    const rows = (c) => back.cards.filter((x) => x.lessonId === c.lessonId && x.day === c.day).map((x) => [x.period, x.classroomId, !!x.locked]);
    expect(rows(a)).toEqual([[a.period, room, true], [a.period + 1, room, true]]);
    expect(rows(b)).toEqual([[b.period, undefined, false], [b.period + 1, undefined, false]]);
  });
});

it("a generated single lesson without a room also stays without one, in old files too", () => {
  const s = open(text), lesson = s.lessons.find((l) => !(l.lessonLength > 1)), room = s.classrooms[0].id;
  lesson.preferredRoomId = room;
  s.cards = [{ lessonId: lesson.id, day: 0, period: 1, classroomId: null }];
  const xml = writeTimetableXml(s, text);
  expect(open(xml).cards.map((c) => c.classroomId)).toEqual([undefined]);
  const old = xml.replace("|0|1|1|1", "|0|1||");
  expect(old).not.toBe(xml);
  expect(open(old).cards.map((c) => c.classroomId)).toEqual([undefined]);
});
