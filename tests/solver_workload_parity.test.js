import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { solve } from "../js/solver/csp_solver.js";
import { workloadMetrics, scheduleCost, classGapCount, preferDraft } from "../js/ui/solver_ui/result_checks.js";

function makeBell(n, breakAfter = null) {
  const periods = [];
  let idx = 1;
  for (let i = 1; i <= n; i++) {
    periods.push({ index: idx++, name: String(i), isTeaching: true });
    if (breakAfter === i) {
      periods.push({ index: idx++, name: "Break", isTeaching: false, isBreak: true });
    }
  }
  return { periods };
}

function makeBenchmarkSchool() {
  const makeDivs = (cid) => [
    { id: `d_full_${cid}`, name: "Entire class", groups: [{ id: `g_full_${cid}`, name: "Entire class" }] },
    { id: `div_lang_${cid}`, name: "Sanskrit/Urdu", groups: [{ id: `g_skt_${cid}`, name: "Sanskrit" }, { id: `g_urd_${cid}`, name: "Urdu" }] },
  ];
  const ctCons = {
    teacherPositionMode: "mandatory",
    m_nManualnyBlok: "2",
    classTeacherPos: [[["1000000", "1000000", "1000000", "1000000", "1000000", "1000000"]]],
  };
  const classes = [
    { id: "c1", name: "VI A", short: "VI A", teacherId: "t1", divisions: makeDivs("c1"), constraints: ctCons },
    { id: "c2", name: "VI B", short: "VI B", teacherId: "t2", divisions: makeDivs("c2"), constraints: ctCons },
    { id: "c3", name: "VII A", short: "VII A", teacherId: "t3", divisions: makeDivs("c3"), constraints: ctCons },
    { id: "c4", name: "VII B", short: "VII B", teacherId: "t4", divisions: makeDivs("c4"), constraints: ctCons },
  ];
  const t8Off = [
    [0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 2, 2],
  ];
  const teachers = [
    { id: "t1", name: "T1", short: "T1" },
    { id: "t2", name: "T2", short: "T2" },
    { id: "t3", name: "T3", short: "T3" },
    { id: "t4", name: "T4", short: "T4" },
    { id: "t5", name: "T5", short: "T5" },
    { id: "t6", name: "T6", short: "T6" },
    { id: "t7", name: "T7", short: "T7" },
    { id: "t8", name: "T8", short: "T8", timeOff: t8Off },
  ];
  const subjects = [
    { id: "eng", name: "English", short: "ENG" },
    { id: "mat", name: "Maths", short: "MAT" },
    { id: "sci", name: "Science", short: "SCI" },
    { id: "sst", name: "Social Science", short: "SST" },
    { id: "hin", name: "Hindi", short: "HIN" },
    { id: "skt", name: "Sanskrit", short: "SKT" },
    { id: "urd", name: "Urdu", short: "URD" },
    { id: "lab", name: "Science Lab", short: "LAB" },
    { id: "gam", name: "Games", short: "GAM" },
    { id: "com", name: "Computer", short: "COM" },
  ];
  const classrooms = [
    { id: "r1", name: "Room 1" },
    { id: "r2", name: "Room 2" },
    { id: "r3", name: "Room 3" },
    { id: "r4", name: "Room 4" },
    { id: "rlab", name: "Sci Lab" },
  ];
  const lessons = [];
  const relations = [];
  let seq = 1;
  const addL = (cid, sid, tid, ppw, span = 1, extra = {}) => {
    const id = `l${seq++}`;
    lessons.push({
      id,
      classIds: [cid],
      subjectId: sid,
      teacherIds: [tid],
      periodsPerWeek: ppw,
      ...(span > 1 ? { periodsPerCard: span } : {}),
      classroomIds: [sid === "lab" ? "rlab" : `r${cid.slice(1)}`],
      ...extra,
    });
    return id;
  };
  const ctSubj = { c1: ["t1", "eng"], c2: ["t2", "mat"], c3: ["t3", "sci"], c4: ["t4", "sst"] };
  for (const c of classes) {
    const [ctId, ctS] = ctSubj[c.id];
    addL(c.id, ctS, ctId, 6, 1);
    if (ctS !== "eng") addL(c.id, "eng", "t1", 6, 1);
    if (ctS !== "mat") addL(c.id, "mat", "t2", 6, 1);
    if (ctS !== "sci") addL(c.id, "sci", "t3", 5, 1);
    if (ctS !== "sst") addL(c.id, "sst", "t4", 5, 1);
    addL(c.id, "hin", "t5", 5, 1);
    const skt = addL(c.id, "skt", "t6", 3, 1, { groupIds: [`g_skt_${c.id}`], classGroupMap: { [c.id]: `g_skt_${c.id}` } });
    const urd = addL(c.id, "urd", "t7", 3, 1, { groupIds: [`g_urd_${c.id}`], classGroupMap: { [c.id]: `g_urd_${c.id}` } });
    relations.push({ id: `rel_sim_${c.id}`, typ: "n_18", subjectids: ["skt", "urd"], classids: [c.id], lessonids: [skt, urd], perClass: true, importance: "strict" });
    addL(c.id, "lab", "t3", 2, 2);
    addL(c.id, "gam", "t8", 2, 1);
    addL(c.id, "com", "t8", 3, 1);
  }
  relations.push({ id: "rel_lab_gam", typ: "n_1", subjectids: ["lab", "gam"], perClass: true, importance: "strict" });
  relations.push({ id: "rel_mat_consec", typ: "a_6", subjectids: ["mat"], maxConsecutive: 2, perClass: true, importance: "strict" });
  return {
    daysPerWeek: 6,
    periodsPerDay: 7,
    bell: makeBell(7),
    settings: { classesNoGaps: true },
    classes,
    teachers,
    subjects,
    classrooms,
    lessons,
    relations,
    cards: [],
  };
}

describe("workloadMetrics and scheduleCost parity", () => {
  const baseSchool = {
    daysPerWeek: 6,
    periodsPerDay: 7,
    bell: makeBell(7),
    teachers: [{ id: "t1" }, { id: "t2" }],
    classes: [{ id: "c1" }, { id: "c2" }],
    subjects: [{ id: "s1" }],
    lessons: [
      { id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 7 },
      { id: "l2", teacherIds: ["t2"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 4 },
    ],
    cards: [],
  };

  it("1. strictly prefers maxConsec=4 with 2 idle gaps over maxConsec=7 with 0 idle gaps", () => {
    const sevenConsec = [1, 2, 3, 4, 5, 6, 7].map((p) => ({ lessonId: "l1", day: 0, period: p }));
    const fourPlusGaps = [
      { lessonId: "l1", day: 0, period: 1 },
      { lessonId: "l1", day: 0, period: 2 },
      { lessonId: "l1", day: 0, period: 4 },
      { lessonId: "l1", day: 0, period: 5 },
      { lessonId: "l1", day: 1, period: 1 },
      { lessonId: "l1", day: 1, period: 3 },
      { lessonId: "l1", day: 1, period: 4 },
    ];
    const m7 = workloadMetrics(baseSchool, sevenConsec);
    const m4 = workloadMetrics(baseSchool, fourPlusGaps);
    expect(m7.maxConsecutive).toBe(7);
    expect(m7.overLimitDays).toBe(1);
    expect(m4.maxConsecutive).toBe(2);
    expect(m4.overLimitDays).toBe(0);
    expect(scheduleCost(baseSchool, fourPlusGaps)).toBeLessThan(scheduleCost(baseSchool, sevenConsec));
  });

  it("2. strictly prefers 2 teachers with 1 gap each over 1 teacher with 2 gaps on one day", () => {
    const twoGapsOneTeacher = [
      { lessonId: "l1", day: 0, period: 1 },
      { lessonId: "l1", day: 0, period: 3 },
      { lessonId: "l1", day: 0, period: 5 },
      { lessonId: "l2", day: 0, period: 1 },
      { lessonId: "l2", day: 0, period: 2 },
    ];
    const oneGapEach = [
      { lessonId: "l1", day: 0, period: 1 },
      { lessonId: "l1", day: 0, period: 3 },
      { lessonId: "l1", day: 0, period: 4 },
      { lessonId: "l2", day: 0, period: 1 },
      { lessonId: "l2", day: 0, period: 3 },
    ];
    expect(workloadMetrics(baseSchool, twoGapsOneTeacher).teachersWithMultiGaps).toBe(1);
    expect(workloadMetrics(baseSchool, oneGapEach).teachersWithMultiGaps).toBe(0);
    expect(scheduleCost(baseSchool, oneGapEach)).toBeLessThan(scheduleCost(baseSchool, twoGapsOneTeacher));
  });

  it("3. resets consecutive runs and excludes idle gaps across non-teaching breaks", () => {
    const breakBell = makeBell(6, 3);
    const breakSchool = { ...baseSchool, periodsPerDay: breakBell.periods.length, bell: breakBell };
    // Teaching periods are indices 1,2,3 (before break at 4) and 5,6,7 (after break)
    const rows = [1, 2, 3, 5, 6, 7].map((p) => ({ lessonId: "l1", day: 0, period: p }));
    const m = workloadMetrics(breakSchool, rows);
    expect(m.maxConsecutive).toBe(3);
    expect(m.overLimitDays).toBe(0);
    expect(m.teacherIdle).toBe(0);
  });

  it("4. honors explicit per-teacher maxConsecutivePeriods limit", () => {
    const strictSchool = {
      ...baseSchool,
      teachers: [{ id: "t1", maxConsecutivePeriods: 3 }, { id: "t2" }],
    };
    const rows = [1, 2, 3, 4].map((p) => ({ lessonId: "l1", day: 0, period: p }));
    const m = workloadMetrics(strictSchool, rows);
    expect(m.maxConsecutive).toBe(4);
    expect(m.overLimitDays).toBe(1);
    expect(m.overLimitExcess).toBe(1);
  });

  it("5. accounts for double lessons (span=2) in consecutive runs and daily load", () => {
    const dblSchool = {
      ...baseSchool,
      lessons: [
        { id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 3 },
        { id: "ld", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2, periodsPerCard: 2 },
      ],
    };
    const rows = [
      { lessonId: "l1", day: 0, period: 1 },
      { lessonId: "l1", day: 0, period: 2 },
      { lessonId: "l1", day: 0, period: 3 },
      { lessonId: "ld", day: 0, period: 4 },
    ];
    const m = workloadMetrics(dblSchool, rows);
    expect(m.maxConsecutive).toBe(5);
    expect(m.overLimitDays).toBe(1);
  });

  it("5b. counts a teacher's available days from both time-off formats", () => {
    const rows = [1, 2, 3].map((p) => ({ lessonId: "l1", day: 0, period: p }))
      .concat([1, 2, 3].map((p) => ({ lessonId: "l1", day: 1, period: p })));
    const excess = (timeOff) =>
      workloadMetrics({ ...baseSchool, teachers: [{ id: "t1", timeOff }, { id: "t2" }] }, rows).loadExcess;
    // Six lessons: one a day when every day is free, three a day when two are.
    const free = Array.from({ length: 6 }, () => Array(7).fill(0));
    expect(excess(free)).toBe(4);
    expect(excess(free.map((row, d) => (d < 2 ? row : Array(7).fill(2))))).toBe(0);
    const blocked = {};
    for (let d = 2; d < 6; d++) for (let p = 1; p <= 7; p++) blocked[`${d}_${p}`] = "unavailable";
    expect(excess(blocked)).toBe(0);
  });

  it("6. does not double-count parallel lessons occupying the same teacher slot", () => {
    const parSchool = {
      ...baseSchool,
      lessons: [
        { id: "la", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 1 },
        { id: "lb", teacherIds: ["t1"], classIds: ["c2"], subjectId: "s1", periodsPerWeek: 1 },
      ],
    };
    const rows = [
      { lessonId: "la", day: 0, period: 1 },
      { lessonId: "lb", day: 0, period: 1 },
    ];
    const m = workloadMetrics(parSchool, rows);
    expect(m.maxConsecutive).toBe(1);
    expect(m.teacherIdle).toBe(0);
  });

  it("7. preferDraft protects gap-free class days over teacher idle gains", () => {
    const gapSchool = {
      daysPerWeek: 2,
      periodsPerDay: 4,
      bell: makeBell(4),
      settings: { classesNoGaps: true },
      teachers: [{ id: "t1" }],
      classes: [{ id: "c1" }],
      subjects: [{ id: "s1" }],
      lessons: [{ id: "l1", teacherIds: ["t1"], classIds: ["c1"], subjectId: "s1", periodsPerWeek: 2 }],
      cards: [],
    };
    const draft = {
      status: "OK",
      stats: { placed: 2, unplaced: 0, hardConflicts: 0 },
      assignment: [
        { lessonId: "l1", day: 0, period: 1 },
        { lessonId: "l1", day: 0, period: 2 },
      ],
    };
    const gappyPolished = {
      status: "OK",
      stats: { placed: 2, unplaced: 0, hardConflicts: 0 },
      assignment: [
        { lessonId: "l1", day: 0, period: 1 },
        { lessonId: "l1", day: 0, period: 3 },
      ],
    };
    const verifier = { collectViolations: () => [] };
    expect(preferDraft(gapSchool, draft, gappyPolished, verifier)).toBe(true);
  });
});

describe("browser JS solver workload parity and generalization", () => {
  // Real double labs. The search is limited by time, so a slow machine may
  // leave one five-period run; the code before this had runs of seven.
  it("8. 4-class benchmark school places 100% with 0 class gaps and maxConsec <= 5", () => {
    const school = makeBenchmarkSchool();
    const res = solve(school, { timeLimitSec: 6, seed: 9881, mode: "generate", optimizeQuality: true });
    expect(res.stats.unplaced).toBe(0);
    expect(res.stats.hardConflicts).toBe(0);
    expect(classGapCount(school, res.assignment)).toBe(0);
    const m = workloadMetrics(school, res.assignment);
    expect(m.maxConsecutive).toBeLessThanOrEqual(5);
    expect(m.overLimitDays).toBeLessThanOrEqual(1);
  }, 20000);

  it("9. 4-class benchmark stays maxConsec <= 5 across a second independent seed", () => {
    const school = makeBenchmarkSchool();
    const res = solve(school, { timeLimitSec: 6, seed: 17800, mode: "generate", optimizeQuality: true });
    expect(res.stats.unplaced).toBe(0);
    expect(classGapCount(school, res.assignment)).toBe(0);
    const m = workloadMetrics(school, res.assignment);
    expect(m.maxConsecutive).toBeLessThanOrEqual(5);
    expect(m.overLimitDays).toBeLessThanOrEqual(1);
  }, 20000);

  it("10. preserves Sanskrit-Urdu simultaneous sessions and Class Teacher Period 1", () => {
    const school = makeBenchmarkSchool();
    const res = solve(school, { timeLimitSec: 6, seed: 25719, mode: "generate", optimizeQuality: true });
    expect(res.stats.unplaced).toBe(0);
    const byLesson = new Map();
    for (const c of res.assignment) {
      if (!byLesson.has(c.lessonId)) byLesson.set(c.lessonId, []);
      byLesson.get(c.lessonId).push(`${c.day},${c.period}`);
    }
    for (const rel of school.relations.filter((r) => r.typ === "n_18")) {
      const a = new Set(byLesson.get(rel.lessonids[0]) || []);
      const b = new Set(byLesson.get(rel.lessonids[1]) || []);
      expect([...a].sort()).toEqual([...b].sort());
    }
    const lessonById = new Map(school.lessons.map((l) => [l.id, l]));
    for (const cls of school.classes) {
      for (let d = 0; d < 6; d++) {
        const p1 = res.assignment.filter((c) => c.day === d && c.period === 1 && lessonById.get(c.lessonId).classIds.includes(cls.id));
        expect(p1.some((c) => lessonById.get(c.lessonId).teacherIds.includes(cls.teacherId))).toBe(true);
      }
    }
  }, 20000);

  it("11. fast preset also runs workload balance on <=500-card complete timetables", () => {
    const school = makeBenchmarkSchool();
    const res = solve(school, { timeLimitSec: 5, preset: "fast", seed: 42, mode: "generate" });
    expect(res.stats.unplaced).toBe(0);
    expect(workloadMetrics(school, res.assignment).maxConsecutive).toBeLessThanOrEqual(5);
  }, 20000);

  it("12. generalizes to a 5-day school with mid-day break", () => {
    const bell = makeBell(6, 3);
    const school = {
      daysPerWeek: 5,
      periodsPerDay: bell.periods.length,
      bell,
      settings: { classesNoGaps: true },
      classes: [{ id: "c1" }, { id: "c2" }],
      teachers: [{ id: "t1" }, { id: "t2" }, { id: "t3" }],
      subjects: [{ id: "s1" }, { id: "s2" }, { id: "s3" }, { id: "s4" }, { id: "s5" }, { id: "s6" }],
      classrooms: [],
      relations: [],
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 5 },
        { id: "l2", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s2", periodsPerWeek: 5 },
        { id: "l3", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s3", periodsPerWeek: 5 },
        { id: "l4", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s4", periodsPerWeek: 5 },
        { id: "l5", classIds: ["c1"], teacherIds: ["t3"], subjectId: "s5", periodsPerWeek: 5 },
        { id: "l6", classIds: ["c1"], teacherIds: ["t3"], subjectId: "s6", periodsPerWeek: 3 },
        { id: "l7", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s1", periodsPerWeek: 5 },
        { id: "l8", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s2", periodsPerWeek: 5 },
        { id: "l9", classIds: ["c2"], teacherIds: ["t3"], subjectId: "s3", periodsPerWeek: 5 },
        { id: "l10", classIds: ["c2"], teacherIds: ["t3"], subjectId: "s4", periodsPerWeek: 5 },
        { id: "l11", classIds: ["c2"], teacherIds: ["t1"], subjectId: "s5", periodsPerWeek: 5 },
        { id: "l12", classIds: ["c2"], teacherIds: ["t1"], subjectId: "s6", periodsPerWeek: 3 },
      ],
      cards: [],
    };
    const res = solve(school, { timeLimitSec: 4, seed: 7, mode: "generate", optimizeQuality: true });
    expect(res.stats.unplaced).toBe(0);
    expect(workloadMetrics(school, res.assignment).maxConsecutive).toBeLessThanOrEqual(3);
  }, 15000);

  it("13. generalizes to a part-time teacher with 3 blocked days", () => {
    const ptOff = [
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [0, 0, 0, 0, 0, 0],
      [2, 2, 2, 2, 2, 2],
      [2, 2, 2, 2, 2, 2],
      [2, 2, 2, 2, 2, 2],
    ];
    const school = {
      daysPerWeek: 6,
      periodsPerDay: 6,
      bell: makeBell(6),
      settings: { classesNoGaps: true },
      classes: [{ id: "c1" }, { id: "c2" }],
      teachers: [{ id: "t_pt", timeOff: ptOff }, { id: "t2" }, { id: "t3" }],
      subjects: [{ id: "s1" }, { id: "s2" }, { id: "s3" }, { id: "s4" }, { id: "s5" }, { id: "s6" }],
      classrooms: [],
      relations: [],
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t_pt"], subjectId: "s1", periodsPerWeek: 3 },
        { id: "l1b", classIds: ["c1"], teacherIds: ["t_pt"], subjectId: "s2", periodsPerWeek: 3 },
        { id: "l2", classIds: ["c2"], teacherIds: ["t_pt"], subjectId: "s1", periodsPerWeek: 3 },
        { id: "l2b", classIds: ["c2"], teacherIds: ["t_pt"], subjectId: "s2", periodsPerWeek: 3 },
        { id: "l3", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s3", periodsPerWeek: 6 },
        { id: "l3b", classIds: ["c1"], teacherIds: ["t2"], subjectId: "s4", periodsPerWeek: 6 },
        { id: "l4", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s3", periodsPerWeek: 6 },
        { id: "l4b", classIds: ["c2"], teacherIds: ["t2"], subjectId: "s4", periodsPerWeek: 6 },
        { id: "l5", classIds: ["c1"], teacherIds: ["t3"], subjectId: "s5", periodsPerWeek: 6 },
        { id: "l5b", classIds: ["c1"], teacherIds: ["t3"], subjectId: "s6", periodsPerWeek: 6 },
        { id: "l6", classIds: ["c2"], teacherIds: ["t3"], subjectId: "s5", periodsPerWeek: 6 },
        { id: "l6b", classIds: ["c2"], teacherIds: ["t3"], subjectId: "s6", periodsPerWeek: 6 },
      ],
      cards: [],
    };
    const res = solve(school, { timeLimitSec: 4, seed: 11, mode: "generate", optimizeQuality: true });
    expect(res.stats.unplaced).toBe(0);
    expect(res.assignment.filter((c) => (c.lessonId === "l1" || c.lessonId === "l2") && c.day >= 3)).toHaveLength(0);
    expect(workloadMetrics(school, res.assignment).maxConsecutive).toBeLessThanOrEqual(4);
  }, 15000);

  it("14. reports capacity shortage cleanly on impossible over-booked teacher", () => {
    const school = {
      daysPerWeek: 2,
      periodsPerDay: 3,
      bell: makeBell(3),
      classes: [{ id: "c1" }, { id: "c2" }],
      teachers: [{ id: "t1", name: "Overbooked" }],
      subjects: [{ id: "s1" }],
      classrooms: [],
      relations: [],
      lessons: [
        { id: "l1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 4 },
        { id: "l2", classIds: ["c2"], teacherIds: ["t1"], subjectId: "s1", periodsPerWeek: 4 },
      ],
      cards: [],
    };
    const res = solve(school, { timeLimitSec: 1, maxNodes: 200 });
    expect(res.status).toBe("INFEASIBLE");
    expect(res.capacityIssues?.[0]?.shortage).toBe(2);
  });

  it("15. WASM CP-SAT Phase 2 merges slice-keyed tOcc/clsAt and wires exact workload terms", () => {
    const src = fs.readFileSync(path.resolve("js/solver/wasm/cp_sat_solver.mjs"), "utf8");
    expect(src).toContain("const tMerged = new Map();");
    expect(src).toContain("const clsMerged = new Map();");
    expect(src).toContain("const wTeacherIdle =");
    expect(src).toContain("const wMultiGap =");
    expect(src).toContain("const wConsecPrimary =");
    expect(src).toContain("const wConsecSevere =");
  });
});
