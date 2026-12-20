import { expect, test } from "vitest";
import { check } from "../relation_enforcer.js";
import { advancedViolations } from "../advanced_violations.js";
import { EXAMPLE_TYPES, PERIODS, relationExample } from "../../ui/entities/relation_examples.js";

function broken(rel, cells, byClass) {
  const school = {
    daysPerWeek: 5, bell: { periods: Array.from({ length: PERIODS }, (_, i) => ({ index: i + 1 })) },
    subjects: [{ id: "A" }, { id: "B" }], classes: [{ id: "c0" }, { id: "c1" }], teachers: [], classrooms: [], groups: [],
    lessons: cells.map(([row, , mark], i) => ({ id: "l" + i, subjectId: mark, classIds: [byClass ? "c" + row : "c0"], teacherIds: [], periodsPerWeek: 1, periodsPerCard: 1 })),
    cards: cells.map(([row, period], i) => ({ lessonId: "l" + i, day: byClass ? 0 : row, period })),
    relations: [rel],
  };
  if (rel.typ.startsWith("a_")) return advancedViolations(school).length > 0;
  return school.cards.some(c => {
    const r = check(school, c.lessonId, c.day, c.period, c);
    return r.hard.length + r.soft.length > 0;
  });
}

for (const typ of EXAMPLE_TYPES) test("the pictures for " + typ + " match the rule engine", () => {
  let seen = 0;
  for (const param1 of [undefined, 0, 1, 2, 3, 4, 5, 8]) for (const positions of typ === "n_16" ? ["first", "last"] : [undefined]) {
    const ex = relationExample({ typ, param1, positions });
    if (!ex) continue;
    seen++;
    const pair = /^(n_[5689]|a_(1|11|21|22|30|34|37|40|41|42|49|76|82|83))$/.test(typ);
    const rel = { typ, param1: param1 ?? 0, positions, importance: "strict", classids: [],
      subjectids: pair ? ["A"] : ["n_0", "n_1"].includes(typ) ? ["A", "B"] : ["A"], subject2ids: pair ? ["B"] : [],
      applyto: ["a_21", "a_15", "a_16", "a_36"].includes(typ) ? "global" : typ.startsWith("a_") ? "classes" : undefined };
    const byClass = ex.rows[0] === "Class 1";
    expect(broken(rel, ex.ok, byClass), "allowed picture, limit " + param1).toBe(false);
    expect(broken(rel, ex.no, byClass), "forbidden picture, limit " + param1).toBe(true);
  }
  expect(seen).toBeGreaterThan(0);
});
