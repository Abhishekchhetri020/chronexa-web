import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";
async function solveInBrowser(page, school, options = {}) {
  return page.evaluate(({ school, options }) => new Promise((resolve, reject) => {
    const worker = new Worker("/js/solver/wasm/cp_sat_worker.js", { type: "module" });
    const timeout = setTimeout(() => finish(reject, new Error("CP-SAT timed out")), 30_000);
    function finish(callback, value) {
      clearTimeout(timeout);
      worker.terminate();
      callback(value);
    }
    worker.onerror = event => finish(reject, new Error(event.message));
    worker.onmessage = ({ data }) => {
      if (data.type === "done") finish(resolve, data.result);
      if (data.type === "error") finish(reject, new Error(data.message));
    };
    worker.postMessage({ type: "solve", school, options: { timeLimitSec: 10, soft: false, seed: 9881, ...options } });
  }), { school, options });
}

import { staggered } from "../tests/fixtures/staggered-bells.js";
for(const resource of ["teacher","room"]) for(const period of [1,2]) {
  test("browser "+resource+" early P"+period+" against late P1",async({page})=>{
    await page.goto("/");
    const s=staggered(resource,period);
    const result=await solveInBrowser(page,s);
    expect(result.assignment).toHaveLength(period===2?1:2);
  });
}
test("browser refinement with a daily marked-lesson limit",async({page})=>{
  await page.goto("/");
  const s=staggered("teacher",1);
  s.daysPerWeek=2;
  s.lessons[1].fixedDay=1;
  s.lessons.forEach(l=>l.conditional=true);
  s.globals={constraints:{teacherMaxGapsPerDay:0,teacherMaxGapsPerWeek:1}};
  s.teachers[0].constraints={maxOnConditional:1,conditionalScope:"day"};
  const result=await solveInBrowser(page,s,{soft:true});
  expect(result.assignment).toHaveLength(2);
});
import {reversePair} from "../tests/fixtures/staggered-bells.js";
test("reverse order works only for arbitrary order or excluded whole cards",async({page})=>{
  await page.goto("/");
  for (const [typ, dividedOnly, count] of [["n_6",true,2],["n_5",false,2],["n_6",false,1]]){
    const result=await solveInBrowser(page,reversePair(typ,dividedOnly));
    expect(result.assignment).toHaveLength(count);
  }
});
test("relation examples and scope preview change without saving",async({page})=>{
  await loadDemoSchool(page,{view:null});
  const before=await page.evaluate(()=>JSON.stringify(APP.school.relations));
  await page.evaluate(()=>EntityRelations.openWizard());
  const picker=page.locator('select[aria-label="Condition"]');
  await picker.selectOption("n_6");
  await expect(page.locator(".cx-follow-example")).toContainText("immediately before");
  const matches=page.locator(".cx-relation-review li");
  const all=await matches.count();
  await page.getByLabel(/Only divided cards/).check();
  expect(await matches.count()).toBeLessThan(all);
  await picker.selectOption("n_5");
  await expect(page.locator(".cx-follow-example")).toContainText("either order");
  await page.getByRole("button",{name:"Cancel",exact:true}).last().click();
  expect(await page.evaluate(()=>JSON.stringify(APP.school.relations))).toBe(before);
});
test("class teacher mornings follow reassignment and report an impossible requirement", async({page})=>{
  await page.goto("/");
  const s={daysPerWeek:2,periodsPerDay:2,bell:{periods:[{index:1,isTeaching:true},{index:2,isTeaching:true}]},
    teachers:["a","b","c"].map(id=>({id})),classes:[{id:"cls",name:"North",teacherId:"a",
      constraints:{teacherPositionMode:"mandatory",classTeacherPos:[[["10","10"]]]}}],
    subjects:[{id:"s"}],classrooms:[],cards:[],groups:[],relations:[],bells:[],
    lessons:["a","b"].map(id=>({id,subjectId:"s",classIds:["cls"],teacherIds:[id],periodsPerWeek:2,periodsPerCard:1}))};
  for(const teacher of ["a","b"]){
    s.classes[0].teacherId=teacher;
    const result=await solveInBrowser(page,s);
    expect(result.assignment.filter(c=>c.period===1).map(c=>c.lessonId)).toEqual([teacher,teacher]);
  }
  s.classes[0].teacherId="c";
  await expect(solveInBrowser(page,s)).rejects.toThrow(/North needs its class teacher/);
  for(const mode of ["disabled","preferred"]){
    s.classes[0].constraints.teacherPositionMode=mode;
    expect((await solveInBrowser(page,s,{soft:true})).assignment).toHaveLength(4);
  }
});
test("refinement scores a weekly internal gap but a teacher override removes the extra cost",async({page})=>{
  await page.goto("/");
  const s=staggered("teacher",1);
  delete s.classes[1].bellId;
  s.periodsPerDay=4;
  s.bell.periods=[1,2,3,4].map(index=>({index,isTeaching:true}));
  s.lessons[0].fixedPeriod=2;
  s.lessons[1].fixedPeriod=4;
  s.globals={constraints:{teacherMaxGapsPerWeek:0}};
  const score=async()=>{
    const r=await solveInBrowser(page,s,{soft:true,extSoft:true});
    expect(r.assignment).toHaveLength(2);
    return r.stats.softScore;
  };
  const capped=await score();
  s.teachers[0].constraints={teachers_maxgapsweek:1};
  expect(await score()).toBeGreaterThan(capped);
});
