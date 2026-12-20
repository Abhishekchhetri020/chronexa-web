import { expect,test } from "vitest";
import { scopedMove } from "../scoped_moves.js";
import { staggered } from "../../../../tests/fixtures/staggered-bells.js";

function demo() {
  const school=staggered("teacher",1);
  for(const l of school.lessons) {delete l.fixedDay;delete l.fixedPeriod}
  school.daysPerWeek=2;
  school.cards=[{lessonId:"a",day:0,period:1},{lessonId:"b",day:0,period:1}];
  return school;
}
const options={mode:"shift",ids:new Set(["a"]),a:0,b:1,start:1,end:1,length:1,delta:1};
test("cross-bell teacher collision blocks a shift without editing the input",()=>{
  const s=demo();
  expect(scopedMove(s,options).errors.join(" ")).toContain("overlaps");
  expect(s.cards[0].period).toBe(1);
});
test("refuse a partial double, a locked day, joint scope and edge loss",()=>{
  const s=demo();
  s.cards[0].span=2;
  expect(scopedMove(s,{...options,mode:"slots"}).errors.join(" ")).toContain("split");
  expect(scopedMove(s,options).errors.join(" ")).toContain("leave");
  s.cards[0].locked=true;
  s.lessons[0].classIds.push("b");
  const issues=scopedMove(s,{...options,mode:"days"}).errors.join(" ");
  expect(issues).toMatch(/joined/);
  expect(issues).toMatch(/locked/);
});
test("move intact double across days and reverse",()=>{
  const s=demo();
  s.cards=[{lessonId:"a",day:0,period:1,span:2}];
  const op={...options,mode:"slots",length:2};
  const plan=scopedMove(s,op);
  expect(plan.errors).toEqual([]);
  expect(plan.cards[0]).toMatchObject({day:1,period:1,span:2});
  expect(scopedMove({...s,cards:plan.cards},op).cards).toEqual(s.cards);
});
