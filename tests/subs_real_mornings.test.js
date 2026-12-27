import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import "../js/ui/state.js";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { buildSmartPlan, buildSmartPlanOneByOne, isFilled } from "../js/ui/substitution/planner_model.js";
import { Substitution } from "../js/ui/substitution/main.js";

const random = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const DATES = ["2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12"];

test("random mornings at the sample school: nobody in two rooms, nobody away is asked, never worse than one by one", () => {
  const text = readFileSync("docs/demo_sample-school.xml", "utf8");
  const next = random(20261227), pick = n => Math.floor(next() * n);
  let covered = 0;
  const wrong = [], name = (s, id) => s.teachers.find(t => t.id === id)?.name, cls = (s, id) => s.classes.find(c => c.id === id)?.name;
  for (let i = 0; i < 24; i++) {
    const school = parseTimetableXml.parseText(text, "sample.xml");
    window.APP.school = school;
    const date = DATES[i % 6], day = i % 6;
    const away = new Set(Array.from({ length: 1 + pick(9) }, () => school.teachers[pick(school.teachers.length)].id));
    const plan = Substitution.buildPlan(school, date, { absentIds: [...away] });
    const result = buildSmartPlan(school, plan).plan;
    const oneByOne = buildSmartPlanOneByOne(school, plan).plan;
    const filled = result.slots.filter(isFilled);

    // Read the timetable itself, without the planner's own checks.
    const lessons = new Map(school.lessons.map(l => [l.id, l]));
    const teaching = new Set();
    for (const c of school.cards) if (c.day === day) for (const t of lessons.get(c.lessonId).teacherIds) teaching.add(`${t}|${c.period}`);
    const asked = new Map();
    for (const s of filled) {
      const t = s.substituteTeacherId, at = `${t}|${s.period}`;
      expect(away.has(t), `${date} ${t} is away`).toBe(false);
      // A teacher already in this very room with this class may take its other group too.
      const there = school.cards.filter(c => c.day === day && c.period === s.period && lessons.get(c.lessonId).teacherIds.includes(t));
      for (const c of there) {
        const l = lessons.get(c.lessonId), lost = lessons.get(s.lessonId);
        if (!l.classIds.some(id => lost.classIds.includes(id))) wrong.push(`${date} P${s.period} ${name(school, t)} has ${l.classIds.map(x => cls(school, x))}, asked for ${lost.classIds.map(x => cls(school, x))}`);
      }
      if (asked.has(at)) expect(asked.get(at), `${date} ${at} twice`).toBe(s.mergeGroup || s.mergeKey || s.lessonId);
      asked.set(at, s.mergeGroup || s.mergeKey || s.lessonId);
    }
    const before = oneByOne.slots.filter(isFilled).length;
    expect(filled.length).toBeGreaterThanOrEqual(before);
    covered += filled.length;
  }
  expect(wrong).toEqual([]);
  expect(covered).toBeGreaterThan(100);
});
