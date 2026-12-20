// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";

const sample = readFileSync("docs/demo_sample-school.xml", "utf8");
const open = (text) => parseTimetableXml.parseText(text, "t.xml");
const notes = (text) => (open(text)._meta.warnings || []).join("\n");
const change = (pattern, to) => {
  expect(sample).toMatch(pattern);
  return sample.replace(pattern, to);
};

describe("damaged timetable files", () => {
  it("says nothing about a healthy file", () => {
    expect(open(sample)._meta.warnings).toBeUndefined();
  });

  it("explains an unreadable file in plain words", () => {
    expect(() => open(sample.slice(0, sample.length / 2))).toThrow(/incomplete.*Export it again/);
    expect(() => open("<!doctype html><html><body>Sign in")).toThrow(/web page/);
    expect(() => open("PK\u0003\u0004rest")).toThrow(/zip, Office or PDF/);
    expect(() => open("hello")).toThrow("This is not a timetable XML file.");
    expect(() => open(change(/<subject /, '<subject note="\u0001" '))).toThrow(/damaged/);
    expect(() => open('<?xml version="1.0"?><timetable></timetable>')).toThrow(/no classes, teachers, subjects or lessons/);
  });

  it("counts every part it cannot use", () => {
    expect(notes(change(/(<card [^>]*lessonid=")[^"]+/, "$1NOPE"))).toMatch(/1 card was left out: its lesson is not in the file/);
    expect(notes(sample.replace(/(<card [^>]*\bperiod=")\d+/g, "$1abc"))).toMatch(/\d+ cards were left unplaced/);
    expect(notes(change(/(<card [^>]*\bperiod=")\d+/, "$199"))).toMatch(/1 card is in a period that the bell/);
    expect(notes(change(/(<lesson [^>]*teacherids=")[^"]+/, "$1NOPE"))).toMatch(/1 lesson names a teacher/);
    expect(notes(change(/(<lesson [^>]*subjectid=")[^"]+/, "$1NOPE"))).toMatch(/1 lesson names a subject/);
    expect(notes(change(/(<lesson [^>]*classids=")[^"]+/, "$1NOPE"))).toMatch(/1 lesson was left out: its class/);
    expect(notes(change(/(<lesson [^>]*periodsperweek=")[^"]+/, "$1-3"))).toMatch(/1 lesson has an impossible number/);
    expect(notes(change(/(<teacher [^>]*\/>)/, "$1$1"))).toMatch(/1 entry uses an id/);
  });

  it("does not call an ordinary unplaced card damage", () => {
    expect(notes(change(/(<card [^>]*\bperiod=")\d+/, "$1"))).toBe("");
  });
});
