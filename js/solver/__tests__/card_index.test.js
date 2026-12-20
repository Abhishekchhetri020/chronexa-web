// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import "../../ui/substitution/candidate_ranker.js";
import "../../ui/wizard/create_new.js";
import { timetableCardId, timetableRows } from "../../ui/substitution/planner_model.js";

const open = () => parseTimetableXml.parseText(readFileSync("docs/demo_sample-school.xml", "utf8"), "t.xml");
/** The same timetable the way Generate stores it: a double is one row with a span. */
function generated() {
  const s = open(), gone = new Set(), at = new Map(s.cards.map((c) => [`${c.lessonId}|${c.day}|${c.period}`, c]));
  for (const c of [...s.cards].sort((a, b) => a.period - b.period)) {
    const next = at.get(`${c.lessonId}|${c.day}|${c.period + 1}`);
    if (gone.has(c) || !(s._idx.lessonById[c.lessonId].lessonLength > 1) || !next || gone.has(next)) continue;
    gone.add(next);
    c.span = 2;
  }
  s.cards = s.cards.filter((c) => !gone.has(c));
  window.APP.school = s;
  window.CreateNew.refreshIndex();
  return { s, doubles: gone.size };
}
const flat = (map) => Object.entries(map).flatMap(([id, list]) => list.map((e) =>
  [id, e.day, e.period, e.lessonId, e.subjectId, e.subjectAbbr, e.classes.join("+"), e.teachers.join("+"), e.classroom].join("|"))).sort();

describe("a double stored as one row", () => {
  let imported, made;
  beforeAll(() => {
    imported = open();
    made = generated();
  });

  it("is in the index for each of its periods, with the same names as an imported one", () => {
    expect(made.doubles).toBeGreaterThan(3);
    for (const key of ["cardsByTeacher", "cardsByClass", "cardsByRoom"]) expect(flat(made.s._idx[key]), key).toEqual(flat(imported._idx[key]));
  });

  it("needs cover in each period, and its teacher is never offered as free", () => {
    const rank = window.SubstitutionRanker.rankAll;
    for (const t of imported.teachers.slice(0, 25)) for (let day = 0; day < 6; day++) {
      const view = (s) => rank(s, [t.id], day, "2026-12-21").map((r) => [r.period, r.subjectId, r.classId, r.candidates.map((c) => `${c.teacherId}:${c.score}`)]);
      expect(view(made.s), `${t.name}, day ${day + 1}`).toEqual(view(imported));
    }
  });

  it("gives the planner one row per period, each with its own id", () => {
    const rows = (s) => timetableRows(s).map((r) => `${r.lesson.id}|${r.card.day}|${r.card.period}`).sort();
    expect(rows(made.s)).toEqual(rows(imported));
    made.s.cards.forEach((c, i) => { c.id = "c" + i; });
    const ids = timetableRows(made.s).map((r) => timetableCardId(r.card));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
