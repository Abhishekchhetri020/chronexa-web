import { describe, it, expect, beforeEach } from "vitest";
import "../constraints.js";
import "../relation_enforcer.js";
import "../improve_mode.js";

function makeScaledSchoolWithGaps() {
  const daysPerWeek = 5;
  const periods = Array.from({ length: 6 }, (_, i) => ({
    index: i + 1,
    label: `P${i + 1}`,
    startMin: 480 + i * 45,
    endMin: 525 + i * 45,
    isTeaching: true,
  }));
  const subjects = [
    { id: "S1", name: "Maths", short: "MAT" },
    { id: "S2", name: "English", short: "ENG" },
    { id: "S3", name: "Science", short: "SCI" },
    { id: "S4", name: "History", short: "HIS" },
  ];
  const teachers = Array.from({ length: 12 }, (_, i) => ({
    id: `T${i + 1}`,
    name: `Teacher ${i + 1}`,
    short: `T${i + 1}`,
  }));
  const classes = Array.from({ length: 8 }, (_, i) => ({
    id: `C${i + 1}`,
    name: `Class ${i + 1}`,
    short: `C${i + 1}`,
  }));

  const lessons = [];
  const cards = [];
  let lid = 1;
  let cid = 1;

  // Give each class 4 subjects × 4 periods/week, placed with deliberate teacher gaps
  // (periods 1, 2, 5, 6 used, leaving 3 & 4 open so ImproveMode can close gaps cleanly).
  const slotPairs = [
    [0, 1], [0, 5], [1, 1], [1, 5],
    [2, 1], [2, 5], [3, 1], [3, 5],
    [4, 1], [4, 5], [0, 2], [0, 6],
    [1, 2], [1, 6], [2, 2], [2, 6],
  ];

  for (let cIdx = 0; cIdx < classes.length; cIdx++) {
    const cls = classes[cIdx];
    for (let sIdx = 0; sIdx < subjects.length; sIdx++) {
      const subj = subjects[sIdx];
      const teacher = teachers[(cIdx + sIdx) % teachers.length];
      const lessonId = `L${lid++}`;
      lessons.push({
        id: lessonId,
        subjectId: subj.id,
        classIds: [cls.id],
        teacherIds: [teacher.id],
        periodsPerWeek: 4,
      });
      for (let k = 0; k < 4; k++) {
        const [d, p] = slotPairs[sIdx * 4 + k];
        cards.push({
          id: `K${cid++}`,
          lessonId,
          day: (d + cIdx) % daysPerWeek,
          period: p,
        });
      }
    }
  }

  return {
    schoolName: "Scaled Gap School",
    daysPerWeek,
    bell: { periods },
    subjects,
    teachers,
    classes,
    classrooms: [],
    lessons,
    cards,
  };
}

describe("Batch 9 — ImproveMode.runAsync at scale & cancellation", () => {
  beforeEach(() => {
    if (typeof window !== "undefined") {
      window.APP = { school: null };
    }
  });

  it("runAsync produces a nonempty improvement with gaps and stacking metrics at scale", async () => {
    const school = makeScaledSchoolWithGaps();
    expect(school.cards.length).toBe(128);
    const gapsBefore = window.ImproveMode.countTeacherGaps(school);
    expect(gapsBefore).toBeGreaterThan(0);

    const res = await window.ImproveMode.runAsync(school, {
      preview: true,
      timeLimitSec: 3,
      maxSwapsTried: 1500,
      yieldEvery: 16,
    });

    expect(res.status).toBe("IMPROVED");
    expect(res.improved).toBeGreaterThan(0);
    expect(res.swaps + res.relocations).toBeGreaterThan(0);
    expect(res.gapsAfter).toBeLessThan(res.gapsBefore);
    expect(typeof res.stackBefore).toBe("number");
    expect(typeof res.stackAfter).toBe("number");
  });

  it("runAsync respects AbortController cancellation and restores exact card snapshot", async () => {
    const school = makeScaledSchoolWithGaps();
    const before = school.cards.map(c => ({ id: c.id, day: c.day, period: c.period }));
    const controller = new AbortController();

    // Abort on the very first macrotask yield
    setTimeout(() => controller.abort(), 0);

    const res = await window.ImproveMode.runAsync(school, {
      preview: true,
      timeLimitSec: 4,
      maxSwapsTried: 3000,
      yieldEvery: 2,
      signal: controller.signal,
    });

    expect(res.status).toBe("CANCELLED");
    expect(res.improved).toBe(0);
    expect(res.swaps).toBe(0);
    expect(res.relocations).toBe(0);
    const after = school.cards.map(c => ({ id: c.id, day: c.day, period: c.period }));
    expect(after).toEqual(before);
  });
});
