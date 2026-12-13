import { expect, test } from "vitest";
import { __test_internals as engine, solve } from "../csp_solver.js";
import { checkPlacement } from "../constraints.js";
import { weekdayClosed, weekdayTime } from "../weekday_bells.js";

function fixture() {
  return {
    daysPerWeek: 2, bell: { periods: [1,2,3,4].map(index => ({index})) },
    bells: [{ id:"half", periods:[{index:1, starttime:"08:00", endtime:"08:45"},
      {index:2, isTeaching:false}, {index:3, startMin:690, endMin:750}] }],
    weekdayBellIds: {1:"half"},
    teachers:[{id:"t"}], classes:[{id:"c"}], subjects:[{id:"s"}],
    lessons:[{id:"L", subjectId:"s", teacherIds:["t"], classIds:["c"],
      periodsPerWeek:2, periodsPerCard:2}],
    classrooms:[], cards:[], relations:[], groups:[],
  };
}

test("profiles preserve period numbers and distinguish missing bells from empty days", () => {
  const s = fixture();
  expect(weekdayTime(s,1,1)).toBe("08:00–08:45");
  expect(weekdayTime(s,1,3)).toBe("11:30–12:30");
  expect([1,2,3,4].map(p => weekdayClosed(s,1,p))).toEqual([false,true,false,true]);
  s.bells[0].periods = [];
  expect(weekdayClosed(s,1,1)).toBe(true);
  s.bells = [];
  expect(weekdayClosed(s,1,1)).toBe(false);
});

test("candidate generation, direct placement, verification and solve reject a dropped second period", () => {
  const s = fixture();
  const m = engine.buildModel(s);
  expect([...m.candidateSlot]).toEqual([0,1,2]);
  expect(engine.canPlace(m, engine.makeState(m), 0, 6, -1)).toBeTruthy();
  expect(checkPlacement(s,"L",1,3,null,{span:2}).hard.join(" ")).toMatch(/teaching period 4/);
  const result = solve(s,{maxNodes:20000, seed:42});
  expect(result.assignment.length).toBeGreaterThan(0);
  expect(result.assignment.every(c => c.day === 0)).toBe(true);
  delete s.weekdayBellIds;
  expect([...engine.buildModel(s).candidateSlot]).toEqual([0,1,2,4,5,6]);
});
