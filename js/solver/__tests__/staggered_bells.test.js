import { expect, test } from "vitest";
import { staggered } from "../../../tests/fixtures/staggered-bells.js";
import { checkPlacement } from "../constraints.js";
import { solve } from "../csp_solver.js";

for (const resource of ["room","teacher"]) for(const p of [1,2]) {
  test(resource+" early P"+p+" against late P1",()=>{
    const s=staggered(resource,p);
    s.cards=[{day:0,period:p,lessonId:"a",classroomId:resource==="room"?"r":null}];
    const issues=checkPlacement(s,"b",0,1,s.cards[0].classroomId).hard.join(" ");
    if (p===2) expect(issues).toMatch(/Late P1.*overlaps Early P2/);
    else expect(issues).toBe("");
    s.cards=[];
    const result=solve(s,{seed:1,timeLimitSec:.2});
    expect(result.assignment).toHaveLength(p===2?1:2);
  });
}
test("weekday override and a double's second period affect the result immediately",()=>{
  const s=staggered("teacher",1);
  const check=()=>checkPlacement(s,"b",0,1,null).hard.join(" ");
  s.cards=[{day:0,period:1,lessonId:"a",span:2}];
  expect(check()).toContain("Early P2");
  s.cards[0].span=1;
  expect(check()).toBe("");
  s.weekdayBellIds={0:"late"};
  expect(check()).toContain("overlaps");
  s.bells[0].periods[0].isTeaching=false;
  expect(check()).toContain("no teaching period");
});
import {reversePair} from "../../../tests/fixtures/staggered-bells.js";
import {relationLessonMatcher} from "../relation_enforcer.js";
test("follow rules distinguish whole and divided cards, order and arbitrary order",()=>{
  const s=reversePair("n_6",true);
  const matches=relationLessonMatcher(s.relations[0]);
  expect(s.lessons.filter(matches)).toHaveLength(0);
  expect(matches({...s.lessons[0],groupIds:["g"]})).toBe(true);
  expect(solve(s,{seed:1,timeLimitSec:.2}).assignment).toHaveLength(2);
  expect(solve(reversePair("n_5"),{seed:1,timeLimitSec:.2}).assignment).toHaveLength(2);
  expect(solve(reversePair("n_6"),{seed:1,timeLimitSec:.2}).assignment.length).toBeLessThan(2);
});
