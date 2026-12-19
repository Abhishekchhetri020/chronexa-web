// Findings S-01, S-02, C-03, V-01, V-02, X-01, X-02 and X-03 of the
// 2026-12-18 audit: every solver and the checking panel must agree on the
// hard rules. backend/test_hard_rule_parity.py holds the cloud half.
import { describe, it, expect } from "vitest";
import "../../xml/parse_timetable_xml.js";
import { writeTimetableXml } from "../../xml/write_timetable_xml.js";
import { solve } from "../csp_solver.js";
import { checkPlacement, roomCapacityViolations, lessonRoomDomain } from "../constraints.js";
import "../relation_enforcer.js";

const lesson = (n, extra = {}) => ({
  id: `L${n}`, subjectId: `S${n}`, classIds: [`C${n}`], teacherIds: [`T${n}`],
  periodsPerWeek: 1, periodsPerCard: 1, lessonLength: 1, ...extra,
});
const double = (n, extra) => lesson(n, { periodsPerWeek: 2, periodsPerCard: 2, lessonLength: 2, isLabDouble: true, ...extra });
const school = (lessons, extra = {}) => {
  const rows = (key) => [...new Set(lessons.flatMap(l => l[key]))].map(id => ({ id, name: id }));
  return {
    daysPerWeek: 1, bell: { periods: [1, 2, 3, 4, 5].map(index => ({ index })) },
    teachers: rows("teacherIds"), classes: rows("classIds"),
    subjects: [...new Set(lessons.map(l => l.subjectId))].map(id => ({ id, name: id })),
    classrooms: [], groups: [], relations: [], cards: [], lessons, ...extra,
  };
};
const placedCount = (data) => solve(data, { timeBudgetMs: 400, seed: 1 }).assignment.length;
const relations = (typ) => [typ === "n_6"
  ? { typ, subjectids: ["S1"], subject2ids: ["S2"] } : { typ, subjectids: ["S1", "S2"] }];
const enforcer = () => window.RelationEnforcer;

describe("rules between neighbouring lessons use whole blocks", () => {
  // [double starts at, single starts at, allowed?]
  const cases = {
    n_5: [[1, 3, true], [2, 1, true], [1, 4, false]],
    n_0: [[1, 3, false], [2, 1, false], [1, 4, true]],
    n_6: [[1, 3, true], [2, 1, false], [1, 4, false]],
  };
  for (const [typ, rows] of Object.entries(cases)) {
    for (const [first, second, allowed] of rows) {
      for (const order of ["double first", "single first"]) {
        it(`${typ}: double at P${first}, single at P${second}, ${order}`, () => {
          const pair = [double(1, { fixedDay: 0, fixedPeriod: first }), lesson(2, { fixedDay: 0, fixedPeriod: second })];
          const data = school(order === "double first" ? pair : pair.reverse(), { relations: relations(typ) });
          expect(placedCount(data) === 2).toBe(allowed);
        });
      }
      for (const stored of ["one row", "one row per period"]) {
        it(`panel agrees on ${typ}: P${first} and P${second}, double stored as ${stored}`, () => {
          const cards = [{ lessonId: "L1", day: 0, period: first }, { lessonId: "L2", day: 0, period: second }];
          if (stored !== "one row") cards.push({ lessonId: "L1", day: 0, period: first + 1 });
          const data = school([double(1), lesson(2)], { relations: relations(typ), cards });
          for (const card of cards) {
            const found = enforcer().check(data, card.lessonId, card.day, card.period, card).hard;
            expect(found.length === 0).toBe(allowed);
          }
        });
      }
    }
  }
});

describe("browser solver limits", () => {
  it("counts every period of a triple against a daily limit", () => {
    const triple = lesson(1, { periodsPerWeek: 3, periodsPerCard: 3, lessonLength: 3 });
    const data = school([triple]);
    expect(placedCount(data)).toBe(1);
    data.teachers[0].maxPerDay = 2;
    expect(placedCount(data)).toBe(0);
  });

  it("applies the required room type to an explicit room list", () => {
    const classrooms = [{ id: "R1", roomType: "Class" }, { id: "R2", roomType: "Lab" }, { id: "R3" }];
    const data = school([lesson(1, { requiredRoomIds: ["R1", "R2"], requiredRoomType: "Lab" })], { classrooms });
    expect(solve(data, { timeBudgetMs: 300 }).assignment[0].classroomId).toBe("R2");
    data.lessons[0].requiredRoomIds = ["R1"];
    expect(placedCount(data)).toBe(0);
    expect(lessonRoomDomain(data, { requiredRoomIds: ["R1", "R3"], requiredRoomType: "Lab" }).rooms).toEqual(["R3"]);
    expect(lessonRoomDomain(data, { requiredRoomType: "Lab" }).rooms).toEqual(["R2"]);
    expect(lessonRoomDomain(data, { preferredRoomId: "R1" }).rooms).toEqual(["R1"]);
  });
});

describe("checking panel", () => {
  const hard = (data, n, period = 1, day = 0, card = null) =>
    checkPlacement(data, `L${n}`, day, period, card?.classroomId ?? null, card).hard;

  it("reports class, subject and room time off", () => {
    const off = { "0_1": "unavailable" };
    for (const kind of ["classes", "subjects", "classrooms"]) {
      const data = school([lesson(1, { preferredRoomId: "R1" })], { classrooms: [{ id: "R1", name: "R1" }] });
      expect(hard(data, 1)).toEqual([]);
      data[kind][0].timeOff = off;
      expect(hard(data, 1)).toHaveLength(1);
      expect(hard(data, 1, 2)).toEqual([]);
    }
  });

  it("reports a day the lesson's pattern excludes", () => {
    const data = school([lesson(1, { daysDefId: "MON" })], { daysPerWeek: 7, daysDefs: [{ id: "MON", bits: "1000000" }] });
    expect(hard(data, 1)).toEqual([]);
    expect(hard(data, 1, 1, 6)[0]).toContain("Sun");
  });

  it("reports only the periods past a daily limit", () => {
    const cards = [1, 2, 3].map(period => ({ lessonId: "L1", day: 0, period }));
    for (const [kind, field] of [["teachers", "maxPerDay"], ["classes", "maxPerDay"]]) {
      const data = school([lesson(1, { periodsPerWeek: 3 })], { cards });
      data[kind][0][field] = 2;
      expect(cards.map(c => hard(data, 1, c.period, 0, c).length)).toEqual([0, 0, 1]);
    }
    const data = school([lesson(1, { periodsPerWeek: 3 })], { cards, subjectDailyLimit: { C1: { S1: 2 } } });
    expect(cards.map(c => hard(data, 1, c.period, 0, c).length)).toEqual([0, 0, 1]);
    // Moving a card inside its own full day adds nothing.
    data.subjectDailyLimit.C1.S1 = 3;
    expect(hard(data, 1, 5)).toEqual([]);
  });

  it("counts a double as two periods and parallel groups as one", () => {
    const cards = [{ lessonId: "L1", day: 0, period: 1 }, { lessonId: "L2", day: 0, period: 3 }];
    const data = school([double(1), lesson(2, { teacherIds: ["T1"] })], { cards });
    data.teachers[0].maxPerDay = 2;
    expect(hard(data, 2, 3, 0, cards[1])).toHaveLength(1);
    const groups = [{ id: "G1", classId: "C1", divisionTag: 1 }, { id: "G2", classId: "C1", divisionTag: 1 }];
    const split = school([1, 2].map(n => lesson(n, { classIds: ["C1"], groupIds: [`G${n}`] })),
      { groups, cards: [1, 2].map(n => ({ lessonId: `L${n}`, day: 0, period: 1 })) });
    split.classes[0].maxPerDay = 1;
    expect(split.cards.flatMap(c => checkPlacement(split, c.lessonId, 0, 1, null, c).hard)).toEqual([]);
  });

  it("lets Week A and Week B share a teacher, class and room", () => {
    const weeksDefs = [{ id: "A", bits: "10" }, { id: "B", bits: "01" }, { id: "ANY", bits: "10,01" }];
    const build = (one, two, weeks = []) => {
      const cards = [1, 2].map(n => ({ lessonId: `L${n}`, day: 0, period: 1, classroomId: "R1", weeks: weeks[n - 1] }));
      const same = { classIds: ["C1"], teacherIds: ["T1"] };
      const data = school([lesson(1, { ...same, weeksDefId: one }), lesson(2, { ...same, weeksDefId: two })],
        { weeksDefs, cards, classrooms: [{ id: "R1", name: "R1" }] });
      return hard(data, 1, 1, 0, cards[0]).length + roomCapacityViolations(data).length;
    };
    expect(build("A", "B")).toBe(0);
    expect(build("A", "A")).toBe(4);
    expect(build("ANY", "ANY")).toBe(4);
    expect(build("ANY", "ANY", ["10", "01"])).toBe(0);
  });

  it("treats reserve space as hard only when strict", () => {
    const build = (importance) => school([lesson(1, { classIds: ["C1"] }), lesson(2, { classIds: ["C1"] })], {
      bell: { periods: [{ index: 1 }] }, relations: [{ typ: "n_19", subjectids: ["S2"], importance }],
    });
    const check = (importance) => enforcer().check(build(importance), "L1", 0, 1);
    expect(check("strict").hard).toHaveLength(1);
    expect(check("normal").hard).toEqual([]);
    expect(check("normal").soft).toHaveLength(1);
  });
});

describe("XML", () => {
  const parse = (xml) => window.parseTimetableXml.parseText(xml, "t.xml");
  const source = (days) => `<?xml version="1.0" encoding="UTF-8"?>
<timetable displayname="F"><periods><period name="1" short="1" period="1"/><period name="2" short="2" period="2"/></periods>
<daysdefs>${Array.from({ length: days }, (_, i) => `<daysdef id="D${i}" name="d${i}" short="d${i}" days="${"0".repeat(i)}1${"0".repeat(days - i - 1)}"/>`).join("")}</daysdefs>
<subjects><subject id="S1" name="Maths" short="M"/></subjects><teachers><teacher id="T1" name="T" short="T"/></teachers>
<classes><class id="C1" name="I A" short="IA"/></classes>
<lessons><lesson id="L1" classids="C1" subjectid="S1" teacherids="T1" periodspercard="1" periodsperweek="2"/></lessons>
<cards><card lessonid="L1" period="1" days="1${"0".repeat(days - 1)}"/><card lessonid="L1" period="2" days="${"0".repeat(days - 1)}1"/></cards>
<cx:settings xmlns:cx="urn:chronexa" transfertimeperiods="1" fromanewerversion="keepme"/></timetable>`;
  // Both export paths: editing the source file, and writing a new one.
  const trip = (data, sourceText) => parse(writeTimetableXml(data, sourceText));

  it("keeps Sunday cards on a seven-day week", () => {
    const data = parse(source(7));
    const where = (d) => d.cards.map(c => [c.day, c.period]);
    expect(where(data)).toEqual([[0, 1], [6, 2]]);
    expect(where(trip(data))).toEqual([[0, 1], [6, 2]]);
    expect(where(trip(data, source(7)))).toEqual([[0, 1], [6, 2]]);
    expect(data._idx.days).toHaveLength(7);
    expect(parse(source(6))._idx.days).toHaveLength(6);
  });

  it("keeps and clears a fixed day and period", () => {
    const data = parse(source(6));
    expect(data.lessons[0].fixedDay).toBeUndefined();
    Object.assign(data.lessons[0], { fixedDay: 0, fixedPeriod: 2 });
    for (const sourceText of [undefined, source(6)]) {
      const xml = writeTimetableXml(data, sourceText);
      const pinned = parse(xml);
      expect(pinned.lessons[0]).toMatchObject({ fixedDay: 0, fixedPeriod: 2 });
      Object.assign(pinned.lessons[0], { fixedDay: undefined, fixedPeriod: undefined });
      const cleared = trip(pinned, sourceText && xml).lessons[0];
      expect([cleared.fixedDay, cleared.fixedPeriod]).toEqual([undefined, undefined]);
    }
  });

  it("keeps settings it does not know when another one changes", () => {
    const data = parse(source(6));
    data.settings.transferTimePeriods = 3;
    const xml = writeTimetableXml(data, source(6));
    expect(xml).toContain('fromanewerversion="keepme"');
    expect(xml).toContain('transfertimeperiods="3"');
  });
});
