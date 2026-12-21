import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { solve } from "../csp_solver.js";
import { classEducationViolations } from "../constraints.js";
import { isEnforced, enforcedBy, findRow } from "../constraint_keys.js";
import { parallelBreakBoundaries } from "../parallel_subgroups.js";

function makeBell(n) {
  const periods = [];
  let t = 8 * 60;
  for (let i = 1; i <= n; i++) {
    const start = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
    t += 40;
    const end = `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
    periods.push({ index: i, name: `P${i}`, starttime: start, endtime: end, isTeaching: true });
    if (i === 2) t += 20; // 20-minute break between P2 (09:20) and P3 (09:40)
  }
  return { periods };
}

describe("p401 — canBeOverLunch, doubleLessonsSpanBreaks, and Verification guard", () => {
  it("exempts subjects with canBeOverLunch from class lunch-window penalties and verification violations", () => {
    // 1 day, 3 periods; lunch window is P2..P2. Class has 3 lessons:
    // Math (no lunch), Science (no lunch), and Club (canBeOverLunch = true).
    // All 3 slots must be filled, so Club MUST take P2 while Math & Science take P1/P3.
    for (const seed of [1, 7, 19, 42, 99]) {
      const school = {
        daysPerWeek: 1,
        periodsPerDay: 3,
        bell: makeBell(3),
        classes: [{ id: "c1", name: "6A", timeOff: {}, constraints: { lunch_periodfrom: 2, lunch_periodto: 2 } }],
        teachers: [
          { id: "t1", name: "T1", timeOff: {} },
          { id: "t2", name: "T2", timeOff: {} },
          { id: "t3", name: "T3", timeOff: {} },
        ],
        subjects: [
          { id: "s_math", name: "Math", constraints: { canBeOverLunch: false } },
          { id: "s_sci", name: "Science", constraints: { canBeOverLunch: false } },
          { id: "s_club", name: "Club", constraints: { canBeOverLunch: true } },
        ],
        classrooms: [{ id: "r1", name: "R1" }],
        groups: [],
        lessons: [
          { id: "l_math", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s_math", periodsPerWeek: 1, periodsPerCard: 1, roomIds: ["r1"] },
          { id: "l_sci", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s_sci", periodsPerWeek: 1, periodsPerCard: 1, roomIds: ["r1"] },
          { id: "l_club", classIds: ["c1"], teacherIds: ["t3"], subjectId: "s_club", periodsPerWeek: 1, periodsPerCard: 1, roomIds: ["r1"] },
        ],
        relations: [],
        breaks: [],
        cards: [],
      };
      const res = solve(school, { mode: "generate", seed, timeBudgetMs: 2500 });
      expect(res.stats.unplaced).toBe(0);
      const clubCard = res.assignment.find((c) => c.lessonId === "l_club");
      expect(clubCard.period, `seed=${seed} should place canBeOverLunch subject on P2`).toBe(2);

      // Verification Pro (classEducationViolations) reports 0 lunch violations for Club on P2
      const solvedSchool = { ...school, cards: res.assignment };
      const lunchViolations = classEducationViolations(solvedSchool).filter((v) => v.typ === "lunch");
      expect(lunchViolations).toEqual([]);

      // Conversely, putting Math (canBeOverLunch: false) on P2 MUST trigger a lunch violation
      const badSchool = {
        ...school,
        cards: [
          { lessonId: "l_math", day: 0, period: 2, roomId: "r1" },
          { lessonId: "l_club", day: 0, period: 1, roomId: "r1" },
        ],
      };
      const badLunch = classEducationViolations(badSchool).filter((v) => v.typ === "lunch");
      expect(badLunch.length).toBe(1);
    }
  });

  it("blocks double lessons from spanning breaks by default and allows them when doubleLessonsSpanBreaks is true", () => {
    // 1 day, 4 periods; break between P2 and P3 (index: 3).
    // Teacher t1 is unavailable on P1 and P4, so the ONLY contiguous 2-period slot is P2-P3 (spanning the break).
    const baseSchool = (allowSpanBreak, breaks) => ({
      daysPerWeek: 1,
      periodsPerDay: 4,
      bell: makeBell(4),
      classes: [{ id: "c1", name: "7A", timeOff: {} }],
      teachers: [{ id: "t1", name: "T1", timeOff: { "0_1": "unavailable", "0_4": "unavailable" } }], // only P2, P3 available
      subjects: [{ id: "s_lab", name: "Lab", constraints: { doubleLessonsSpanBreaks: allowSpanBreak } }],
      classrooms: [{ id: "r1", name: "Lab 1" }],
      groups: [],
      lessons: [
        { id: "l_lab", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s_lab", periodsPerWeek: 2, periodsPerCard: 2, roomIds: ["r1"] },
      ],
      relations: [],
      breaks,
      cards: [],
    });

    // Case A: aSc index-based break (index: 3 => break before P3)
    const ascBreak = [{ name: "Recess", index: 3 }];
    const blockedA = solve(baseSchool(false, ascBreak), { mode: "generate", seed: 1, timeBudgetMs: 1500 });
    expect(blockedA.assignment.length).toBe(0);
    expect(blockedA.stats.unplaced).toBe(1);

    const allowedA = solve(baseSchool(true, ascBreak), { mode: "generate", seed: 1, timeBudgetMs: 1500 });
    expect(allowedA.stats.unplaced).toBe(0);
    expect(allowedA.assignment.length).toBe(1);
    expect(allowedA.assignment[0].period).toBe(2);

    // Case B: UI time-based break (starttime/endtime without index)
    const timedBreak = [{ name: "Recess", starttime: "09:20", endtime: "09:40" }];
    expect(parallelBreakBoundaries(baseSchool(false, timedBreak))).toEqual([3]);
    const blockedB = solve(baseSchool(false, timedBreak), { mode: "generate", seed: 1, timeBudgetMs: 1500 });
    expect(blockedB.assignment.length).toBe(0);

    const allowedB = solve(baseSchool(true, timedBreak), { mode: "generate", seed: 1, timeBudgetMs: 1500 });
    expect(allowedB.stats.unplaced).toBe(0);
    expect(allowedB.assignment[0].period).toBe(2);
  });

  it("marks both subject constraints as enforced in constraint_keys.js", () => {
    expect(isEnforced("subject", "canBeOverLunch")).toBe(true);
    expect(isEnforced("subject", "doubleLessonsSpanBreaks")).toBe(true);
    expect(enforcedBy(findRow("subject", "canBeOverLunch"))).toEqual(["js", "wasm"]);
    expect(enforcedBy(findRow("subject", "doubleLessonsSpanBreaks"))).toEqual(["js", "wasm"]);
  });

  it("guards VerificationPro.open when landing screen is active and closes on step:changed to step 1", () => {
    const src = readFileSync(
      resolve(import.meta.dirname, "../../ui/components/verification_panel_pro.js"),
      "utf8"
    );
    expect(src).toContain('document.body.classList.contains("chrx-landing-active")');
    expect(src).toContain('document.addEventListener("step:changed", onStepChanged)');
    expect(src).toContain('document.removeEventListener("step:changed", onStepChanged)');
  });
});
