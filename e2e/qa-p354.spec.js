import { test, expect } from "@playwright/test";

// Reproduce the four-class editor data shape without real staff or school data.
function fixture() {
  const entities = (prefix, n) => Array.from({ length:n }, (_,i) => ({ id:prefix+i, name:prefix+i }));
  const teachers = entities("T",8), classes = entities("C",4), classrooms = entities("R",6);
  const subjects = ["Maths","English","Science","Hindi","Social","Sanskrit","Urdu","IT","Games","Lab"]
    .map((name,i) => ({ id:"S"+i, name }));
  const lessons = [];
  classes.forEach((c,i) => {
    c.teacherId = teachers[i].id;
    c.constraints = { teacherPositionMode:"mandatory", classTeacherPos:[[Array(6).fill("1000000")]] };
    c.divisions = [{ id:"d_full", groups:[{ id:"g_full", name:"Entire class" }] },
      { id:"languages"+i, groups:[5,6].map(j => ({ id:c.id+j, name:subjects[j].name })) }];
    subjects.forEach(({id},j) => {
      const length = j === 9 ? 2 : 1;
      lessons.push({ id:c.id+id, classIds:[c.id], teacherIds:[teachers[[0,1,2,3,4,5,6,7,7,2][j]].id],
        subjectId:id, periodsPerWeek:[6,6,5,i===3?6:5,5,3,3,3,2,1][j], lessonLength:length, periodsPerCard:length,
        isLabDouble:j===9, preferredRoomId:j===9?"R4":j===7?"R5":undefined,
        classGroupMap:j===5||j===6 ? { [c.id]: c.id+j } : undefined });
    });
  });
  return { schoolName:"QA", teachers, classes, classrooms, subjects, lessons, cards:[], settings:{classesNoGaps:true},
    daysPerWeek:6, periodsPerDay:7, bell:{ periods:Array.from({length:7},(_,i)=>({ index:i+1,isTeaching:true })) },
    relations:[
      {id:"languages",typ:"n_12",subjectids:["S5","S6"],classids:[],importance:"strict",perClass:true},
      {id:"sports",typ:"n_1",subjectids:["S8","S9"],classids:[],importance:"high"},
      {id:"maths",typ:"a_6",subjectids:["S0"],param1:2,applyto:"classes",classids:[]}
    ] };
}

test("production solver pairs twelve groups and covers every required morning", async ({page}) => {
  test.setTimeout(155000);
  await page.goto("/");
  const school = fixture();
  const result = await page.evaluate(s => new Promise(resolve => {
    const source = window.SolverUI.run({algorithm:"auto",school:s,options:{mode:"generate",timeLimitSec:90}});
    source.subscribe(data => {
      if (data.type === "error") resolve({error:data.message});
      if (data.type === "done") resolve(data.result);
    });
  }), school);
  expect(result.error).toBeUndefined();
  expect(result.assignment).toHaveLength(157);
  school.cards = result.assignment;
  for (const c of school.classes) {
    const slots = subject => school.cards.filter(card=>card.lessonId===c.id+subject).map(card=>card.day+":"+card.period).sort();
    expect(slots("S5")).toHaveLength(3);
    expect(slots("S5")).toEqual(slots("S6"));
    for (let d=0;d<6;d++) expect(school.cards.some(card=>card.day===d && card.period===1 &&
      school.lessons.some(l=>l.id===card.lessonId && l.classIds.includes(c.id) && l.teacherIds.includes(c.teacherId)))).toBe(true);
  }
  expect(await page.evaluate(s=>window.VerificationPro.collectViolations(s).filter(v=>v.severity==="hard").map(v=>v.message),school)).toEqual([]);
});

test("empty grid, seven-period mask, and closed result remain reviewable",async ({page})=>{
  await page.setViewportSize({width:1280,height:640});
  await page.goto("/");
  await page.evaluate(s=>{
    window.APP.school=s;
    window.CreateNew.refreshIndex();
    window.dispatchEvent(new CustomEvent("app:verify"));
  },fixture());
  await expect(page.locator('#chrx-page[data-page="check"]')).toContainText("Not placed yet");
  await page.keyboard.press("Escape");
  await page.evaluate(()=>{
    window.EntityClasses.open();
    window.ClassConstraintsDialog.open(window.APP.school.classes[0]);
  });
  await expect(page.locator(".chrx-ent-ctpos__c")).toHaveCount(42);
  await expect(page.locator(".chrx-ent-form__foot").last()).toBeInViewport();
  await page.evaluate(()=>{
    window.EntityDialog.closeSheet();
    window.SolverUI.Result.open({school:window.APP.school,result:{stats:{placed:1,unplaced:156},assignment:[{lessonId:"C0S0",day:0,period:1}]}});
  });
  await expect(page.locator("#csu-result-title")).toBeInViewport();
  await page.locator("#csu-result-close").click();
  await page.locator("#csu-resume-draft").click();
  await expect(page.locator("#csu-result-apply")).toBeVisible();
  expect(await page.evaluate(()=>window.APP.school.cards.length)).toBe(0);
});

test("Verification includes the class gap shown under relaxed conditions", async ({page})=>{
  await page.goto("/");
  const messages = await page.evaluate(s=>{
    s.cards = [{lessonId:"C0S0",day:0,period:1},{lessonId:"C0S1",day:0,period:3}];
    const issue = window.SolverUI.Relaxed.report(s,s.cards).items.find(i=>i.typ==="education-block");
    return [issue.examples[0].message, window.VerificationPro.collectViolations(s)
      .filter(v=>v.severity==="soft").map(v=>v.message)];
  },fixture());
  expect(messages[1]).toContain(messages[0]);
});

test("changing the condition retains metadata and sets per-class scope", async ({page})=>{
  await page.goto("/");
  await page.evaluate(s=>{
    window.APP.school=s;
    window.CreateNew.refreshIndex();
    window.EntityRelations.open();
  },fixture());
  await page.locator('[data-entity="relations"]').getByRole("button",{name:/^New\b/}).click();
  const form = page.getByRole("dialog",{name:"New relation"});
  await form.getByLabel("Condition",{exact:true}).selectOption("n_12");
  await expect(form.getByRole("checkbox",{name:/Parallel within/})).toBeChecked();
  await expect(form.getByText("Importance",{exact:true})).toBeVisible();
  await expect(form.getByPlaceholder("Optional note")).toBeVisible();
  await expect(form.getByText("Disabled",{exact:true})).toBeVisible();
});

test("lesson changes survive immediate reload and missing information is visible", async ({page})=>{
  await page.goto("/");
  await page.evaluate(s=>{
    window.APP.school=s;
    window.CreateNew.refreshIndex();
    window.EntityLessons.open({focusLessonId:"C3S6"});
  },fixture());
  const form=page.locator(".chrx-ent-form").last();
  const day=form.locator(".chrx-ent-field").filter({hasText:"Fixed day"}).locator("select");
  await day.selectOption({label:"Friday"});
  await form.getByRole("button",{name:"Save",exact:true}).click();
  await page.reload();
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem("chronexa.autosave.v1")).payload);
  expect(saved.lessons).toHaveLength(40);
  expect(saved.lessons.find(l=>l.id==="C3S6").fixedDay).toBe(4);
  await page.evaluate(()=>window.EntityLessons.open({create:true}));
  await form.getByRole("button",{name:"Save",exact:true}).click();
  await expect(form.getByRole("alert")).toBeVisible();
});

test("non-isolated pages use the browser solver without starting a pthread worker", async ({page})=>{
  await page.route("/", async route=>{
    const response=await route.fetch();
    const headers=response.headers();
    delete headers["cross-origin-opener-policy"];
    delete headers["cross-origin-embedder-policy"];
    await route.fulfill({response, headers});
  });
  await page.goto("/");
  const workers=[];
  page.on("worker",w=>workers.push(w.url()));
  const mode=await page.evaluate(s=>{
    if (self.crossOriginIsolated) return "isolated";
    const run=window.SolverUI.run({school:s,algorithm:"wasm",options:{deterministic:true}});
    run.cancel();
    return run.mode;
  },fixture());
  expect(mode).toBe("browser");
  expect(workers.some(url=>url.includes("cp_sat_worker"))).toBe(false);
});

test("a new browser session can review and apply a saved draft exactly once", async ({page,browser,baseURL})=>{
  await page.goto("/");
  await page.evaluate(s=>{
    window.APP.school=s;
    window.CreateNew.refreshIndex();
    window.AutoSave.save({autoRestore:true});
    window.SolverUI.Result.open({school:s,result:{stats:{placed:1,unplaced:156},assignment:[{lessonId:"C0S0",day:0,period:1}]}});
  },fixture());
  await page.locator("#csu-result-close").click();
  const storageState=await page.context().storageState();
  await page.close();
  const context=await browser.newContext({storageState,baseURL,serviceWorkers:"block"});
  try {
    const next=await context.newPage();
    await next.goto("/");
    await next.locator("#csu-resume-draft").click({timeout:8000});
    expect(await next.evaluate(()=>window.APP.school.cards.length)).toBe(0);
    await next.locator("#csu-result-apply").click();
    expect(await next.evaluate(()=>window.APP.school.cards.length)).toBe(1);
    await next.reload();
    await next.waitForFunction(()=>window.APP?.school?.cards?.length===1);
    await expect(next.locator("#csu-resume-draft")).toHaveCount(0);
  } finally { await context.close(); }
});
