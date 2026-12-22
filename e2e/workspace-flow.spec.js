import {test,expect} from "@playwright/test";
import { loadDemoSchool, openMenuSheet } from "./helpers.js";

test.use({viewport:{width:1440,height:850}});
test.beforeEach(async ({page})=>{
  // Striped co-teaching cards belong to the school's own colours.
  await page.addInitScript(()=>localStorage.setItem("chronexa.editor.cardColours","school"));
  await loadDemoSchool(page,{view:null});
});

test("grip near miss, last class and stripe inspection",async({page})=>{
  const curtain=page.locator("#chrx-curtain");
  const card=page.locator(".chrx-vkarta--striped").first();
  await expect(card).toHaveCSS("background-image",/gradient/);
  await card.hover();
  await expect(page.locator("#chrx-compact-preview .chrx-preview-tile")).toHaveCSS("background-image",/gradient/);
  for(const distance of [210,-100]){
    const {x,y,width,height}=await curtain.boundingBox();
    await page.mouse.move(x+width/2,y+5);
    await page.mouse.down();
    await page.mouse.move(x+width/2,y+5-distance,{steps:10});
    await page.mouse.up();
    await expect.poll(async()=>Math.abs((await curtain.boundingBox()).height-height-distance)).toBeLessThan(5);
  }
  await page.evaluate(()=>{for(const el of document.querySelectorAll(".chrx-grid-scroll,#chrx-main")) el.scrollTop=el.scrollHeight});
  const row=await page.locator("#editor-root .chrx-row[data-row]").last().boundingBox();
  expect(row.y+row.height).toBeLessThanOrEqual((await curtain.boundingBox()).y+2);
  expect(await page.evaluate(()=>String(getSelection()))).toBe("");
});
test("count clear and retype keeps the whole school",async({page})=>{
  const snapshot=()=>page.evaluate(()=>JSON.stringify([APP.school.lessons,APP.school.cards]));
  const before=await snapshot();
  await page.getByRole("button",{name:"Lesson grid",exact:true}).click();
  const filled=await page.locator(".chrx-matrix-cell input").evaluateAll(nodes=>nodes.findIndex(n=>!n.readOnly && Number(n.value)>0));
  expect(filled).toBeGreaterThanOrEqual(0);
  const cell=page.locator(".chrx-matrix-cell input").nth(filled);
  await cell.click();
  const count=await cell.inputValue();
  await cell.fill("");
  await cell.fill(String(+count+1));
  await expect(page.getByLabel("Selected weekly count")).toHaveValue(String(+count+1));
  await cell.fill(count);
  await cell.click({button:"right"});
  await expect(page.getByRole("menu").getByRole("menuitem",{name:"Help"})).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".chrx-matrix-save").click();
  await expect(page.locator(".chrx-matrix-root")).toHaveCount(0);
  expect(await snapshot()).toBe(before);
});
test("print settings are foreground and cancel restores options",async({page})=>{
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent("app:print-preview")));
  const global=page.locator(".chrx-preview-overlay button").filter({hasText:"Global"}).first();
  // What prints (times, teachers, rooms) is kept in the school file, the rest per computer.
  const settings=()=>page.evaluate(()=>JSON.stringify([APP.printSettings,APP.school.settings]));
  const before=await settings();
  await global.click();
  const sheet=page.locator(".chrx-ent-sheet");
  await expect(sheet).toBeFocused();
  const first=sheet.locator('input[type="checkbox"]').first();
  await first.click();
  await page.keyboard.press("Escape");
  await expect(global).toBeFocused();
  expect(await settings()).toBe(before);
  await global.click();
  await first.click();
  await sheet.getByText("Save",{exact:true}).click();
  await expect(global).toBeFocused();
  expect(await settings()).not.toBe(before);
  expect(await page.evaluate(()=>APP.school.settings.printShowBellTimes)).toBe(false);
  const cells=page.locator(".chrx-pivot-datacell");
  const subjects=await cells.evaluateAll(nodes=>nodes.map(c=>c._cards?.[0]?.subjectId));
  const ids=[...new Set(subjects.filter(Boolean))].slice(0,2);
  expect(ids).toHaveLength(2);
  const seen=[];
  for(const id of ids){
    await cells.nth(subjects.indexOf(id)).click();
    const dialog=page.locator(".chrx-cellstyle-scrim");
    await expect(dialog).toBeVisible();
    seen.push(await dialog.getByText("Live preview",{exact:true}).evaluate(e=>e.parentElement.innerText));
    await dialog.getByText("Cancel",{exact:true}).click();
  }
  expect(seen[0]).not.toBe(seen[1]);
});
test("find resolves a teacher, lesson opens and chooser cancels",async({page})=>{
  const card=page.locator(".chrx-vkarta--striped").first();
  const lessonId=await card.getAttribute("data-lesson-id");
  await card.click({button:"right"});
  const menu=page.locator("#chrx-card-ctx");
  await menu.getByText("Find",{exact:true}).click();
  await menu.getByText(/^teacher ·/).first().click();
  expect(await page.evaluate(()=>APP.editor.perspective)).toBe("teacher");
  await page.evaluate(id=>EntityLessons.open({focusLessonId:id}),lessonId);
  const more=page.getByRole("button",{name:"More teachers",exact:true});
  await more.click();
  const sub=page.locator(".chrx-ent-subsheet-scrim");
  await sub.getByPlaceholder("Search teachers").fill("zzz");
  await sub.getByText("Cancel",{exact:true}).click();
  await expect(more).toBeVisible();
  const handle=page.locator(".chrx-ent-sheet .cx-window-control");
  const box=await handle.boundingBox();
  await handle.press("ArrowRight");
  expect((await handle.boundingBox()).x).toBeGreaterThan(box.x);
  await handle.press("Shift+ArrowRight");
  await handle.press("Enter");
});
test("all solvers are offered together and manual policy stays selected",async({page})=>{
  const fire=name=>page.evaluate(name=>window.dispatchEvent(new CustomEvent(name)),name);
  await fire("app:generate");
  await page.locator("#csu-advanced summary").click();
  await page.locator("#csu-conditions-draft").check();
  await page.locator("#csu-conditions-strict").check();
  await page.locator('.chrx-preset-card[data-preset="fast"]').click();
  await expect(page.locator("#csu-conditions-strict")).toBeChecked();
  await page.keyboard.press("Escape");
  await fire("app:generate-cloud");
  await expect(page.locator("#csu-algorithm-cloud")).toBeChecked();
  await expect(page.locator("#csu-prelaunch-title")).toHaveText("Generate in cloud");
  // The two solvers on this device stay one click away, and back again.
  for (const id of ["auto", "browser", "wasm", "cloud"]) {
    await page.locator("#csu-algorithm-" + id).check();
    await expect(page.locator("#csu-run-location")).toContainText(id === "cloud" ? "online solver" : "on your device");
  }
});

test("manager drag, resize, imported divisions and mixed class teacher slots",async({page,browserName})=>{
  await page.evaluate(()=>EntityClasses.open({selectId:APP.school.classes[0].id}));
  const panel=page.locator(".chrx-ent-panel");
  const head=panel.locator(".chrx-ent-head");
  await expect(head).toBeVisible();
  await panel.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  const start=await panel.boundingBox();
  const drag=async(x,y,dx,dy)=>{
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:8});
    await page.mouse.up();
  };
  await drag(start.x+76,start.y+18,58,0);
  await expect.poll(async()=>(await panel.boundingBox()).x).toBeGreaterThan(start.x+25);
  const moved=await panel.boundingBox();
  // Safari's engine on Linux cannot resize any box by its corner, so use the keys there.
  if (browserName==="webkit" && process.platform==="linux") {
    await head.locator(".cx-window-control").focus();
    for (let i=0;i<5;i++) await page.keyboard.press("Shift+ArrowLeft");
  } else await drag(moved.x+moved.width-5,moved.y+moved.height-5,-95,-80);
  await expect.poll(async()=>(await panel.boundingBox()).width).toBeLessThan(moved.width-45);
  await head.locator(".cx-window-control").click();
  await panel.locator('[data-act="divisions"]').click();
  await expect(page.locator('.chrx-divtree-group input[value="Boys"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await panel.locator('[data-act="constraints"]').click();
  const matrix=page.locator(".chrx-ent-ctpos");
  const p1=matrix.getByRole("button",{name:"P1",exact:true});
  await p1.press("Space");
  if(await p1.getAttribute("aria-pressed")==="false") await p1.press("Space");
  await expect(p1).toHaveAttribute("aria-pressed","true");
  await matrix.locator(".chrx-ent-ctpos__c").first().click();
  await expect(p1).toHaveAttribute("aria-pressed","mixed");
  await p1.press("Enter");
  await expect(p1).toHaveAttribute("aria-pressed","true");
  await page.locator(".chrx-ent-sheet").getByText("Save",{exact:true}).click();
  const bits=await page.evaluate(()=>APP.school.classes[0].constraints.classTeacherPos.flat(2));
  expect(bits.every(d=>d.startsWith("1"))).toBe(true);
});

test("the four managers open and return from their scoped lesson list",async({page})=>{
  for(const [entity,kind] of [["Classes","classes"],["Teachers","teachers"],["Subjects","subjects"],["Classrooms","classrooms"]]){
    const id=await page.evaluate(([entity,kind])=>{
      const item=APP.school[kind][0];
      window["Entity"+entity].open({selectId:item.id});
      return item.id;
    },[entity,kind]);
    const list=page.locator(".chrx-ent-dialog");
    await list.locator('[data-act="lessons"]').click();
    await expect(list).toHaveAttribute("data-entity","lessons");
    expect(await list.locator(".chrx-ent-filter-select").evaluateAll(nodes=>nodes.map(n=>n.value))).toContain(id);
    await list.locator('[data-act="return"]').click();
    await expect(list).toHaveAttribute("data-entity",kind);
    await expect(list.locator(".chrx-ent-tr.is-selected")).toHaveAttribute("data-id",id);
  }
});

test("contract fit axes and record counts respond independently",async({page})=>{
  const result=await page.evaluate(()=>{
    const schema=APP.PrintReportSchema;
    const report=schema.create({context:"summary"});
    schema.applyPreset(report,APP.PrintPresets.get("contract_overview"));
    report._presetId="contract_overview";
    APP.activePrintReport=report;
    const render=()=>APP.printTemplates.get("contract_overview").render(APP.school);
    const tiles=render().length;
    report.fitWidth=true;
    const vertical=render().length;
    report.fitHeight=true;
    report.cells="count-lessons";
    const full=render();
    report.fitWidth=false;
    return [tiles,vertical,render().length,full.length,
      [...full[0].querySelectorAll("tbody td")].reduce((n,cell)=>n+Number(cell.textContent),0),
      APP.school.lessons.reduce((n,l)=>n+l.teacherIds.length,0)];
  });
  const [tiles,vertical,horizontal,full,actual,expected]=result;
  expect(tiles).toBe(vertical*horizontal);
  expect(tiles).toBeGreaterThan(1);
  expect(full).toBe(1);
  expect(actual).toBe(expected);
});

test("comparison decodes a compressed snapshot locally without replacing the school",async({page})=>{
  expect(await page.evaluate(async()=>{
    const school=APP.school;
    const stream=new Blob([JSON.stringify({lessons:[{id:"previous"}]})]).stream().pipeThrough(new CompressionStream("gzip"));
    const payload="gz:"+btoa(String.fromCharCode(...new Uint8Array(await new Response(stream).arrayBuffer())));
    localStorage.setItem("chronexa.snapshots",JSON.stringify([{id:1,payload}]));
    window.pako=undefined;
    let previous;
    APP.io.compareSchools=s=>previous=s;
    await APP.snapshot.compareWithLast();
    return previous?.lessons[0].id==="previous" && school===APP.school;
  })).toBe(true);
});

test("room plans respect locks and wait for confirmation",async({page})=>{
  const before=await page.evaluate(()=>{
    const s=APP.school;
    const l={id:"roomcheck",subjectId:s.subjects[0].id,classIds:[],teacherIds:[],periodsPerWeek:2,periodsPerCard:1}; s.lessons.push(l); s._idx.lessonById[l.id]=l;
    s.cards=[{lessonId:l.id,day:0,period:1},{lessonId:l.id,day:1,period:1,locked:true}];
    s.classrooms.push({id:"previewroom",name:"Preview room"});
    s._idx.classroomById.previewroom=s.classrooms.at(-1);
    Object.assign(l,{requiredRoomIds:["previewroom"],requiredRoomType:null,classroomIdsByCard:null});
    APP.ai.assignClassroomsBulk();
    return JSON.stringify(s.cards);
  });
  const dialog=page.getByRole("dialog",{name:"Review classroom assignments"});
  await expect(dialog.locator("li")).toHaveCount(1);
  await dialog.getByText("Cancel").click();
  expect(await page.evaluate(()=>JSON.stringify(APP.school.cards))).toBe(before);
  await page.evaluate(()=>APP.ai.assignClassroomsBulk());
  await dialog.getByText("Apply assignments").click();
  expect(await page.evaluate(()=>APP.school.cards.map(c=>c.classroomId||null))).toEqual(["previewroom",null]);
});

test("explicit cloud failure has no local retry",async({page})=>{
  const result=await page.evaluate(async()=>{
    const sent=[], local=[];
    window.CHRONEXA_BACKEND_URL="https://offline.invalid";
    window.fetch=async url=>{sent.push(String(url));throw new Error("Failed to fetch")};
    window.Worker=class {constructor(url){local.push(String(url));throw Error("Unexpected local worker")}};
    const job=window.SolverUI.run({school:APP.school,options:{cloudOnly:true,mode:"generate"},algorithm:"cloud"});
    return new Promise(resolve=>job.subscribe(e=>{
      if(e.type==="error" || e.type==="done") resolve({type:e.type,sent,local});
    }));
  });
  expect(result).toEqual({type:"error",sent:["https://offline.invalid/solve/start"],local:[]});
});

test("Files lies open on a wide screen and the arrow keys walk through its groups",async({page})=>{
  await openMenuSheet(page);
  await page.locator('[data-menu="files"]').first().click();
  const group=page.locator(".chrx-menu-group").filter({has:page.locator(".chrx-menu-section",{hasText:/^Import$/})});
  const items=group.getByRole("menuitem");
  await items.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await items.last().focus();
  await page.keyboard.press("ArrowDown");
  await expect(group.locator("xpath=following-sibling::*[1]").getByRole("menuitem").first()).toBeFocused();
});

test("coverage opens the affected class and the verification toolbar toggles closed",async({page})=>{
  const id=await page.evaluate(()=>{
    const s=APP.school;
    const l=s.lessons.findLast(l=>l.classIds.length===1 && l.periodsPerWeek && s.cards.some(c=>c.lessonId===l.id));
    const cls=s._idx.classById[l.classIds[0]];
    s.cards=s.cards.filter(c=>c.lessonId!==l.id);
    VerificationPro.open(s,{perspective:"class",rowId:cls.id});
    return cls.id;
  });
  const issue=page.locator(".chrx-vpro-row").filter({hasText:/sessions scheduled|weekly pattern/}).first();
  await issue.getByText("Show class").click();
  await expect(page.locator('#editor-root .chrx-row[data-row="'+id+'"]')).toBeFocused();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent("app:verify")));
  await expect(page.locator(".chrx-vpro-root")).toHaveCount(0);
});

test("strict review asks before applying a worse result, and never blocks it",async({page})=>{
  await page.evaluate(()=>{
    const school=APP.school;
    window.openStrict=(priorConflicts,priorUnplaced=0)=>SolverUI.Result.open({school,priorConflicts,priorUnplaced,result:{reviewPolicy:"strict",status:"PARTIAL",
      assignment:school.cards.map(c=>({...c})),violations:[],stats:{placed:946,unplaced:0}}});
    // The sample keeps four room clashes; a clean timetable would gain them.
    openStrict(0);
  });
  const status=page.locator("#csu-result-status"), confirm=page.locator("#chrx-apply-confirm");
  await expect(page.locator("#csu-result-reasons")).toContainText(/Conflicts to fix:\s*4 Room problem/);
  await expect(status).toContainText("More problems than your current timetable");
  await page.locator("#csu-result-apply").click();
  await expect(confirm).toContainText("4 conflicts");
  await confirm.getByRole("button",{name:"Cancel"}).click();
  await expect(page.locator("#csu-result-apply")).toBeEnabled();
  // A lesson left in the tray is a problem too, so 0 conflicts + 4 unplaced is no better.
  await page.evaluate(()=>openStrict(0,4));
  await expect(status).not.toContainText("More problems");
  await page.evaluate(()=>openStrict(4));
  await expect(status).not.toContainText("More problems");
  await page.locator("#csu-result-apply").click();
  await expect(page.locator("#csu-result-status")).toBeHidden();
  await expect(confirm).toHaveCount(0);
});
