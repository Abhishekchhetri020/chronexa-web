import { expect, it, afterEach, vi } from "vitest";
import { solve, __test_internals as engine } from "../js/solver/csp_solver.js";
import { preferDraft, scheduleCost } from "../js/ui/solver_ui/result_checks.js";
import { SolverUI } from "../js/ui/solver_ui/backend_client.js";
import "../js/ui/solver_ui/multi_branch.js";
import "../js/ui/solver_ui/result_panel.js";
import { parseTimetableXml } from "../js/xml/parse_timetable_xml.js";
import { launchSchoolXml } from "./fixtures/launch-school.js";

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
function fixture() {
  const ids = [0, 1, 2, 3, 4];
  return {
    daysPerWeek: 1, periodsPerDay: 3, bell: { periods: [1,2,3].map(index => ({index})) },
    teachers: ids.map(i => ({id:"t"+i})), classes: ids.map(i => ({id:"c"+i})),
    classrooms: [], subjects: [{id:"s"}], cards: [], relations: [],
    lessons: ids.map(i => ({ id:"l"+i, teacherIds:["t"+i], classIds:["c"+i],
      subjectId:"s", periodsPerWeek:1 })),
  };
}

it("uses a complete recurring timetable for the 2800-card cold start", () => {
  const school = parseTimetableXml.parseText(launchSchoolXml(), "synthetic.xml");
  school.cards = [];
  const result = solve(school, { timeLimitSec:15, seed:7, mode:"generate", optimizeQuality:true });
  expect(result.stats).toMatchObject({ strategy:"recurring", placed:2800, unplaced:0, hardConflicts:0 });
  const lessons = new Map(school.lessons.map(l => [l.id, l]));
  for (const axis of ["classIds", "teacherIds"]) {
    const slots = result.assignment.map(c => [lessons.get(c.lessonId)[axis][0],c.day,c.period].join("|"));
    expect(new Set(slots).size).toBe(2800);
  }
}, 30000);

it("proves an overloaded teacher, shows the shortage and leaves the live timetable alone", () => {
  const school = fixture();
  school.teachers[0].name = "Teacher A";
  for (const l of school.lessons) l.teacherIds = ["t0"];
  const result = solve(school, { maxNodes:300, timeLimitSec:1 });
  expect(result.status).toBe("INFEASIBLE");
  expect(result.capacityIssues[0]).toMatchObject({ teacherId:"t0", required:5, available:3, shortage:2 });
  SolverUI.Result.open({ school, result });
  expect(document.querySelector("#csu-result-title").textContent).toContain("workload cannot fit");
  expect(document.querySelector("#csu-result-diag").textContent).toContain("Reassign at least 2 periods");
  document.querySelector("#csu-result-close").click();
  expect(school.cards).toEqual([]);
});

it("counts multiple rooms once, and never treats alternate weeks as one overloaded week", () => {
  const school = fixture();
  school.classrooms = [{id:"r1"},{id:"r2"}];
  for (const l of school.lessons) { l.teacherIds = ["t0"]; l.requiredRoomIds = ["r1","r2"]; }
  const m = engine.buildModel(school);
  expect(engine.searchProfile(m,school).issues[0].available).toBe(3);
  expect(engine.searchProfile({ ...m, multiSlice:true },school).issues).toEqual([]);
});

function blocked() {
  const school = fixture();
  school.lessons.push({ id:"joint", teacherIds:["t0","t1","t2","t3"], classIds:[],
    periodsPerWeek:1, subjectId:"s", fixedDay:0, fixedPeriod:1 });
  const m = engine.buildModel(school);
  const s = engine.makeState(m);
  s.teacherSlotOccupant = new Int32Array(m.teacherCount * m.totalSlots).fill(-1);
  s.classSlotOccupant = new Int32Array(m.classCount * m.totalSlots).fill(-1);
  s.roomSlotOccupant = new Int32Array(m.roomCount * m.totalSlots).fill(-1);
  for (let i=0; i<5; i++) engine.applyPlacement(m,s,i,0,-1,null);
  return {m,s};
}

it("rehomes four blockers together, preserving unrelated lessons", () => {
  const {m,s} = blocked();
  expect(engine.repairNeighborhood(m,s,5,performance.now()+500)).toBe(true);
  expect(s.assignedLessonCount).toBe(6);
  expect(s.lessonAssignedSlot[5]).toBe(0);
  expect(s.lessonAssignedSlot[4]).toBe(0);
  expect(s.lessonAssignedSlot.slice(0,4).every(slot => slot > 0)).toBe(true);
});

it.each(["lock", "exhausted", "deadline"])("failed local search rolls back every move (%s)", kind => {
  const {m,s} = blocked();
  const fields = ["lessonAssignedSlot","lessonAssignedRoom","teacherOcc","classOcc","teacherSlotOccupant","classSlotOccupant","slotLoad"];
  const before = fields.map(k => [...s[k]]);
  if (kind === "lock") m.lessonHardLock[1] = 1;
  if (kind === "exhausted") m.lessonCandidateCount[3] = 1;
  expect(engine.repairNeighborhood(m,s,5,performance.now()+(kind === "deadline" ? -1 : 500))).toBe(false);
  expect(fields.map(k => [...s[k]])).toEqual(before);
  expect(s.assignedLessonCount).toBe(5);
});

it("uses a common gap metric and rejects a skipped rule regardless of backend score", () => {
  const school = fixture();
  school.lessons = school.lessons.slice(0,2);
  school.lessons[1].teacherIds = ["t0"];
  const result = p => ({ status:"OK", stats:{ placed:2, unplaced:0, hardConflicts:0 },
    assignment:[{lessonId:"l0",day:0,period:1},{lessonId:"l1",day:0,period:p}] });
  const draft = result(3), polished = result(2);
  const verifier = { collectViolations: () => [] };
  expect(scheduleCost(school,polished.assignment)).toBeLessThan(scheduleCost(school,draft.assignment));
  expect(preferDraft(school,draft,polished,verifier)).toBe(false);
  polished.stats.unenforcedRelations = ["a_64"];
  expect(preferDraft(school,draft,polished,verifier)).toBe(true);
});

it("reuses only a verified strategy, without saving school records", () => {
  const workers = [];
  vi.stubGlobal("Worker", class {
    constructor() { workers.push(this); }
    postMessage(message) { this.options = message.options; }
    terminate() {}
  });
  vi.stubGlobal("VerificationPro", { collectViolations: () => [] });
  const school = fixture();
  school.lessons[0].id = "private-lesson-id";
  const options = {mode:"generate",generatorMode:"rebuild",timeLimitSec:30};
  SolverUI.runMultiBranch(school,options,2);
  expect(workers[1].options.strategy).toBe("pressure");
  workers[1].onmessage({data:{type:"done",result:{status:"FEASIBLE",
    assignment:school.lessons.map(l => ({lessonId:l.id,day:0,period:1})),
    stats:{placed:5,unplaced:0,hardConflicts:0,strategy:"pressure"}}}});
  expect(JSON.stringify(localStorage)).not.toContain("private-lesson-id");
  SolverUI.runMultiBranch(school,options,2).cancel();
  expect(workers[2].options.strategy).toBe("pressure");
});

it("selects contiguous class days even when teachers have identical costs", () => {
  const school = fixture();
  school.settings = { classesNoGaps:true };
  school.lessons = school.lessons.slice(0,2);
  school.lessons[1].classIds = ["c0"];
  const result = p => ({ status:"OK", stats:{ placed:2, unplaced:0, hardConflicts:0 },
    assignment:[{lessonId:"l0",day:0,period:1},{lessonId:"l1",day:0,period:p}] });
  const verifier = { collectViolations: () => [] };
  expect(preferDraft(school,result(3),result(2),verifier)).toBe(false);
  expect(preferDraft(school,result(2),result(3),verifier)).toBe(true);
  school.classes[0].constraints = { m_nManualnyBlok:"0" };
  expect(preferDraft(school,result(3),result(2),verifier)).toBe(true);
});

it("closes an internal class gap while preserving a fixed first lesson", () => {
  const school = fixture();
  school.settings = { classesNoGaps:true };
  school.lessons = school.lessons.slice(0,2);
  school.subjects.push({id:"other"});
  Object.assign(school.lessons[0], {fixedDay:0, fixedPeriod:1});
  Object.assign(school.lessons[1], {classIds:["c0"], teacherIds:["t0"], subjectId:"other"});
  const m = engine.buildModel(school);
  const s = engine.makeState(m);
  engine.applyPlacement(m,s,0,0,-1,null);
  engine.applyPlacement(m,s,1,2,-1,null);
  s.bestLessonAssigned.set(s.lessonAssigned);
  s.bestLessonAssignedSlot.set(s.lessonAssignedSlot);
  s.bestLessonAssignedRoom.set(s.lessonAssignedRoom);
  s.bestAssignedEntries = 2;
  engine.improveComplete(m,s,performance.now()+500,1);
  expect([...s.bestLessonAssignedSlot]).toEqual([0,1]);
  expect(s.totalTeacherGap).toBe(0);
  expect(s.totalClassGap).toBe(0);
});

it("reserves a double for a required morning when every occurrence is needed", () => {
  const school = fixture();
  school.daysPerWeek = 2;
  school.lessons = school.lessons.slice(0,2);
  Object.assign(school.classes[0], { teacherId:"t0", constraints:{
    teacherPositionMode:"mandatory", classTeacherPos:[[["100","100"]]] } });
  Object.assign(school.lessons[1], { teacherIds:["t0"], classIds:["c0"], lessonLength:2, periodsPerCard:2 });
  const m = engine.buildModel(school);
  for (let i=0; i<2; i++) {
    const start = m.lessonCandidateStart[i];
    expect([...m.candidateSlot.slice(start,start+m.lessonCandidateCount[i])]).toEqual([0,3]);
  }
});
