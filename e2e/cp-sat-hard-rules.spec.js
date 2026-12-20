// The in-browser CP-SAT solver must apply the same hard rules as the browser
// solver and the cloud one. Tiny schools with a known number of placeable
// blocks; backend/test_hard_rule_parity.py runs the same cases in the cloud model.
import { test, expect } from "@playwright/test";

test("in-browser CP-SAT applies limits, rooms, buildings, bells and neighbour rules", async ({ page }) => {
  await page.goto("/");
  const results = await page.evaluate(async () => {
    const { buildAndSolve } = await import("/js/solver/wasm/cp_sat_solver.mjs");
    const L = (n, ppw = 1, span = 1, x = {}) => ({
      id: `L${n}`,
      subjectId: `S${n}`,
      classIds: [`C${n}`],
      teacherIds: [`T${n}`],
      periodsPerWeek: ppw,
      periodsPerCard: span,
      lessonLength: span,
      isLabDouble: span > 1 || undefined,
      ...x,
    });
    const sch = (lessons, x = {}, periods = 3) => {
      const ids = (k) => [...new Set(lessons.flatMap((l) => l[k]))].map((id) => ({ id, name: id }));
      return {
        daysPerWeek: 1,
        bell: { periods: Array.from({ length: periods }, (_, i) => ({ index: i + 1 })) },
        teachers: ids("teacherIds"),
        classes: ids("classIds"),
        subjects: [...new Set(lessons.map((l) => l.subjectId))].map((id) => ({ id, name: id })),
        classrooms: [],
        groups: [],
        relations: [],
        cards: [],
        lessons,
        settings: { autoSubjectSpread: false },
        ...x,
      };
    };
    const run = async (s, o = {}) => {
      const r = await buildAndSolve(s, { timeLimitSec: 5, numWorkers: 1, soft: false, ...o });
      return { n: r.stats.placed, a: r.assignment, st: r.stats.cpStatus };
    };
    const out = [];
    const t = async (name, want, s, o) => {
      try {
        const r = await run(s, o);
        out.push([name, want, r.n]);
      } catch (e) {
        out.push([name, want, String(e.stack).slice(0, 300)]);
      }
    };
    const dd = sch([L(1, 4, 2)], {}, 6);
    await t("2 doubles no cap", 2, dd);
    for (const k of ["teachers", "classes"]) {
      const s = structuredClone(dd);
      s[k][0].maxPerDay = 2;
      await t(k + " cap2", 1, s);
      s[k][0].maxPerDay = 4;
      await t(k + " cap4", 2, s);
    }
    await t("subject cap2", 1, { ...structuredClone(dd), subjectDailyLimit: { C1: { S1: 2 } } });
    await t("subject global1", 1, { ...structuredClone(dd), constraints: { subjectDailyLimit: 1 } });
    const lk = sch([L(1, 3), L(2)], { cards: [1, 2, 3].map((period) => ({ lessonId: "L1", day: 0, period, locked: true })) }, 4);
    lk.teachers[0].maxPerDay = 2;
    await t("locks over cap", 4, lk);
    const im = structuredClone(lk);
    im.cards.forEach((c) => delete c.locked);
    await t(
      "improve over cap keeps",
      4,
      { ...im, cards: [...im.cards, { lessonId: "L2", day: 0, period: 1 }] },
      { mode: "improve" },
    );
    const hall = (sizes, room) => {
      const s = sch(
        sizes.map((_, i) => L(i + 1, 1, 1, { requiredRoomIds: ["R"] })),
        { classrooms: [{ id: "R", name: "R", ...room }] },
        1,
      );
      s.classes.forEach((c, i) => (c.studentCount = sizes[i]));
      return s;
    };
    await t("too small", 0, hall([30], { capacity: 20 }));
    await t("star cap", 1, hall([30], { capacity: "*" }));
    await t("one at a time", 1, hall([30, 30], {}));
    await t("hall 2", 2, hall([30, 30], { maxConcurrentLessons: 2 }));
    await t("hall 2 of 3", 2, hall([30, 30, 30], { maxConcurrentLessons: 2 }));
    await t("hall seats", 1, hall([30, 30], { maxConcurrentLessons: 2, capacity: 50 }));
    const rooms = [
      { id: "R1", name: "R1", roomType: "Class", buildingId: "A" },
      { id: "R2", name: "R2", roomType: "Lab", buildingId: "B" },
    ];
    await t("type mismatch", 0, sch([L(1, 1, 1, { requiredRoomIds: ["R1"], requiredRoomType: "Lab" })], { classrooms: rooms }));
    const lab = await run(sch([L(1, 1, 1, { requiredRoomType: "Lab" })], { classrooms: rooms }));
    out.push(["type only", "R2", lab.a[0]?.classroomId]);
    await t(
      "same preferred",
      1,
      sch([L(1, 1, 1, { preferredRoomId: "R1" }), L(2, 1, 1, { preferredRoomId: "R1" })], { classrooms: rooms }, 1),
    );
    const bl = (x) =>
      sch([L(1, 1, 1, { requiredRoomIds: ["R1"] }), L(2, 1, 1, { requiredRoomIds: ["R2"], classIds: ["C1"] })], {
        classrooms: rooms,
        settings: x,
      });
    await t("building off", 2, bl({}));
    await t("building on", 1, bl({ classInOneBuildingPerDay: true }));
    const be = sch([L(1, 3), L(2, 3)], {
      bells: [{ id: "short", periods: [{ index: 1 }, { index: 2 }, { index: 3, isTeaching: false }] }],
    });
    be.classes[0].bellId = "short";
    await t("class bell", 5, be);
    const pair = (typ, a, b, x = {}) =>
      sch(
        [L(1, 2, 2, { fixedDay: 0, fixedPeriod: a }), L(2, 1, 1, { fixedDay: 0, fixedPeriod: b })],
        { relations: [{ typ, subjectids: ["S1", "S2"], ...x }] },
        5,
      );
    for (const [typ, c, x] of [
      [
        "n_5",
        [
          [1, 3, 2],
          [2, 1, 2],
          [1, 4, 0],
        ],
      ],
      [
        "n_0",
        [
          [1, 3, 1],
          [2, 1, 1],
          [1, 4, 2],
        ],
      ],
      [
        "n_6",
        [
          [1, 3, 2],
          [2, 1, 1],
          [1, 4, 1],
        ],
        { subjectids: ["S1"], subject2ids: ["S2"] },
      ],
    ])
      for (const [a, b2, w] of c) await t(`${typ} ${a},${b2}`, w, pair(typ, a, b2, x));
    // Each side has its own filters: two A subjects need not touch each other,
    // and one subject can stand on both sides with different teachers.
    const shared = { subjectId: "S1", classIds: ["C1"] };
    await t("n_5 two A subjects", 3,
      sch([L(1), L(2), L(3)], { relations: [{ typ: "n_5", subjectids: ["S1", "S3"], subject2ids: ["S2"] }] }));
    for (const typ of ["n_5", "n_6"]) for (const [b2, want] of [[2, 2], [3, typ === "n_5" ? 0 : 1]]) {
      await t(`${typ} same subject, other teacher, P${b2}`, want,
        sch([L(1, 1, 1, { ...shared, fixedDay: 0, fixedPeriod: 1 }), L(2, 1, 1, { ...shared, fixedDay: 0, fixedPeriod: b2 })],
          { relations: [{ typ, subjectids: ["S1"], teacherids: ["T1"], subject2ids: ["S1"], teacher2ids: ["T2"] }] }));
    }
    const own = sch([L(1, 2, 1, { classroomIdsByCard: [["R1"], ["R2"]] }), L(2, 1, 1, { requiredRoomIds: ["R1"], fixedDay: 0, fixedPeriod: 1 })],
      { classrooms: ["R1", "R2"].map((id) => ({ id, name: id })) }, 2);
    const placed = await run(own);
    out.push(["rooms per card", "1:R2 2:R1", placed.a.filter((c) => c.lessonId === "L1").map((c) => `${c.period}:${c.classroomId}`).sort().join(" ")]);
    return out;
  });
  expect(results.length).toBeGreaterThan(25);
  expect(results.map(([name, , got]) => [name, got])).toEqual(results.map(([name, want]) => [name, want]));
});
