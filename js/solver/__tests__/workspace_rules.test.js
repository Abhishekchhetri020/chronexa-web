import { expect, test } from "vitest";
import { solve, __test_internals as engine } from "../csp_solver.js";
import { classDivisions, saveDivisions } from "../../ui/entities/division_model.js";
import { placementSummary } from "../../ui/editor/unplaced_counts.js";

function school(mode,teacherId) {
  return {
    daysPerWeek:2, bell:{periods:[{index:1},{index:2}]},
    teachers:["a","b","c"].map(id=>({id})),
    classes:[{id:"cls", teacherId, constraints:{teacherPositionMode:mode,classTeacherPos:[[["10","10"]]]}}],
    subjects:[{id:"s"}],
    lessons:["a","b"].map(id=>({id,subjectId:"s",classIds:["cls"],teacherIds:[id],periodsPerWeek:2,periodsPerCard:1})),
    classrooms:[],cards:[],groups:[],relations:[]
  };
}

test("mandatory mornings track the assignment and cannot be filled by a substitute",()=>{
  for(const teacher of ["a","b","c"]) {
    const s=JSON.parse(JSON.stringify(school("mandatory",teacher)));
    const result=solve(s,{timeLimitSec:1,seed:42,maxNodes:20000});
    const first=result.assignment.filter(c=>c.period===1);
    if(teacher==="c") {
      expect(result.status).toBe("PARTIAL");
      expect(first).toHaveLength(0);
    } else {
      expect(first.map(c=>c.lessonId)).toEqual([teacher,teacher]);
      expect(new Set(first.map(c=>c.day)).size).toBe(2);
    }
  }
});

test("preferred adds a penalty for the wrong teacher while disabled has no effect",()=>{
  function score(mode,teacher) {
    const s=school(mode,teacher);
    s.cards=[0,1].flatMap(day=>["a","b"].map((lessonId,i)=>({day,lessonId,period:i+1})));
    const result=engine.scorePlacement(engine.buildModel(s),s);
    expect(result.placedCount).toBe(4);
    return result.penalty;
  }
  expect(score("preferred","b")).toBeGreaterThan(score("preferred","a"));
  expect(score("disabled","a")).toBe(score("disabled","b"));
});

test("an imported group keeps its solver ID and lesson link through a division edit",()=>{
  const s=school("disabled","a");
  s.groups=[{id:"g",classId:"cls",name:"Boys",divisionTag:2}];
  s.lessons[0].groupIds=["g"];
  const draft=classDivisions(s,s.classes[0]);
  draft[0].groups[0].name="Group A";
  expect(s.groups[0].name).toBe("Boys");
  saveDivisions(s,s.classes[0],draft);
  const restored=JSON.parse(JSON.stringify(s));
  expect(classDivisions(restored,restored.classes[0])).toHaveLength(1);
  expect(restored.groups).toHaveLength(1);
  expect(restored.groups[0]).toMatchObject({id:restored.lessons[0].groupIds[0],name:"Group A"});
});

test("a shared double counts once and excess cards never mask another lesson's shortfall",()=>{
  const s=school("disabled","a");
  s.lessons[0].periodsPerCard=2;
  s.lessons[0].classIds.push("second");
  s.cards=[0,1].map(day=>({day,period:1,lessonId:"a",span:2}));
  expect(placementSummary(s)).toEqual({placed:1,expected:3});
});

test("two marked cards on separate days incur only a weekly excess",()=>{
  const s=school("disabled","a");
  s.lessons[0].conditional=true;
  s.cards=[0,1].map(day=>({lessonId:"a",day,period:1}));
  function penalty(conditionalScope) {
    s.teachers[0].constraints={maxOnConditional:1,conditionalScope};
    const m=engine.buildModel(JSON.parse(JSON.stringify(s)));
    return engine.scorePlacement(m,s).penalty;
  }
  expect(penalty(undefined)).toBe(penalty("week"));
  expect(penalty("day")).toBeLessThan(penalty("week"));
});

import {teacherLimitIssues} from "../teacher_limits.js";
test("teacher overrides precede school targets and gaps exclude time before the first class",()=>{
  const s=school("disabled","a");
  s.bell.periods=[1,2,3,4].map(index=>({index}));
  s.globals={constraints:{teacherMaxGapsPerDay:0,teacherMaxGapsPerWeek:0,teacherMaxConsecutive:1}};
  s.teachers[1].constraints={teachers_maxgapsday:1,teachers_maxgapsweek:1,teachers_maxconsecutiveperiods:2};
  const model=engine.buildModel(s);
  expect(Array.from(model.teacherMaxGapsPerDay)).toEqual([0,1,0]);
  expect(Array.from(model.teacherMaxGapsPerWeek)).toEqual([0,1,0]);
  expect(Array.from(model.teacherMaxConsec)).toEqual([1,2,1]);
  function inspect(lessonId,periods){
    return teacherLimitIssues(s,periods.map(period=>({day:0,period,lessonId})),
      Object.fromEntries(s.lessons.map(l=>[l.id,l])),(_,c)=>[c.period],()=>true);
  }
  expect(inspect("a",[3])).toHaveLength(0);
  expect(inspect("a",[2,4]).map(i=>i.message)).toEqual([expect.stringContaining("daily"),expect.stringContaining("weekly")]);
  expect(inspect("a",[2,3])[0].message).toContain("consecutive");
  expect(inspect("b",[2,4])).toHaveLength(0);
});

test("removing an unused split removes its stored groups and leaves the others alone",()=>{
  const s=school("disabled","a");
  s.groups=[["g1",1],["g2",1],["k1",2],["k2",2]].map(([id,divisionTag])=>({id,classId:"cls",name:id,divisionTag}));
  s.groups.push({id:"other",classId:"elsewhere",name:"Other",divisionTag:1});
  s.divisions=[{id:"d1",classid:"cls",divisionTag:"1",groupids:["g1","g2"]},{id:"d2",classid:"cls",divisionTag:"2",groupids:["k1","k2"]}];
  const draft=classDivisions(s,s.classes[0]).filter(d=>!d.groups.some(g=>g.id==="g1"));
  saveDivisions(s,s.classes[0],draft);
  expect(s.groups.map(g=>g.id)).toEqual(["k1","k2","other"]);
  expect(s.divisions.map(d=>d.id)).toEqual(["d2"]);
  expect(classDivisions(s,s.classes[0])).toHaveLength(1);
});

test("an unfinished ordered follow rule restricts nothing, a finished one does",()=>{
  const s=school("disabled","a");
  s.subjects.push({id:"s2"});
  s.lessons[1].subjectId="s2";
  const follows=rel=>{
    const m=engine.buildModel(JSON.parse(JSON.stringify({...s,relations:[{typ:"n_6",importance:"strict",classids:[],...rel}]})));
    return [m.lessonMustFollowBefore,m.lessonMustFollowAfter].map(list=>list.filter(Boolean).length);
  };
  expect(follows({subjectids:["s"],subject2ids:[]})).toEqual([0,0]);
  expect(follows({subjectids:[],subject2ids:["s2"]})).toEqual([0,0]);
  for(const n of follows({subjectids:["s"],subject2ids:["s2"]})) expect(n).toBeGreaterThan(0);
});
