import { expect,test } from "@playwright/test";
import { loadDemoSchool, runTool, pickView } from "./helpers.js";
test.use({viewport:{width:1440,height:900}});
test.beforeEach(async ({page})=>loadDemoSchool(page,{view:null}));
test("comparison tiles stay read-only and follow layout controls",async({page})=>{
  const before=await page.evaluate(()=>JSON.stringify(APP.school.cards));
  await page.locator('[data-menu="view"]').first().click();
  await page.getByText("Compare timetables…",{exact:true}).click();
  const root=page.locator(".cx-comparison");
  for(const term of ["Class ·","Teacher ·","Room ·"]){
    await root.getByRole("searchbox").fill(term);
    await root.getByText("Add schedule").click();
  }
  await expect(root.locator("table")).toHaveCount(3);
  await root.getByLabel("Columns").selectOption("2");
  await root.getByLabel("Rows").selectOption("1");
  const caption=root.locator("caption").first();
  const first=await caption.textContent();
  await root.getByText("Next").first().click();
  await expect(caption).not.toHaveText(first);
  await root.getByText("Previous").first().click();
  await expect(caption).toHaveText(first);
  await root.getByText("Remove").last().click();
  await expect(root.locator("table")).toHaveCount(2);
  await root.getByText("Done").click();
  expect(await page.evaluate(()=>JSON.stringify(APP.school.cards))).toBe(before);
});
test("tray add opens the full form directly and cancel preserves cards",async({page})=>{
  const before=await page.evaluate(()=>JSON.stringify([APP.school.lessons,APP.school.cards]));
  await page.locator(".cx-add-lesson").click();
  await expect(page.locator(".chrx-ent-sheet").getByText("More teachers",{exact:true})).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.locator(".chrx-ent-panel,.chrx-ent-sheet")).toHaveCount(0);
  expect(await page.evaluate(()=>JSON.stringify([APP.school.lessons,APP.school.cards]))).toBe(before);
  await pickView(page,"Zoom in");
  expect(await page.evaluate(()=>APP.ribbon.getZoom())).toBe(125);
  await pickView(page,"100%");
  expect(await page.evaluate(()=>APP.ribbon.getZoom())).toBe(100);
});

test("scoped shift stages a preview, cancels, applies and undoes",async({page})=>{
  const before=await page.evaluate(()=>{
    const s=APP.school;
    s.relations=[];
    s.lessons=[{id:"draft",teacherIds:[],subjectId:s.subjects[0].id,classIds:[s.classes[0].id],periodsPerWeek:1,periodsPerCard:1}];
    s.cards=[{lessonId:"draft",day:0,period:1}];
    CreateNew.refreshIndex();
    Editor.render(document.getElementById("editor-root"));
    APP.history.clear();
    return JSON.stringify(s.cards);
  });
  const sheet=page.locator(".chrx-ent-sheet");
  for(const action of ["Cancel","Apply moves"]){
    await runTool(page,"Move lessons by class");
    await sheet.locator("input[type=checkbox]").first().check();
    await sheet.getByText("Preview moves").click();
    await expect(sheet).toContainText("1 blocks · 0 blockers");
    await sheet.getByText(action,{exact:true}).click();
    if(action==="Cancel") expect(await page.evaluate(()=>JSON.stringify(APP.school.cards))).toBe(before);
  }
  expect(await page.evaluate(()=>APP.school.cards[0].period)).toBe(2);
  await page.locator("#editor-undo").click();
  expect(await page.evaluate(()=>JSON.stringify(APP.school.cards))).toBe(before);
});

test("assistant gap inspection and proposed improvements leave placements alone",async({page})=>{
  const cards=()=>page.evaluate(()=>APP.school.cards.map(({day,period,lessonId})=>[day,period,lessonId]));
  const before=await cards();
  await page.locator("#chrx-menu-button").click();
  await page.locator("#chrx-palette").getByRole("button",{name:"Assistant"}).click();
  await page.locator('[data-copilot-cmd="gaps"]').click();
  await page.locator(".chrx-copilot-msg-list button").first().click();
  await expect(page.locator(".cx-gap-target")).toBeFocused();
  await page.getByText("Return to previous grid").click();
  expect(await page.evaluate(()=>APP.editor.perspective)).toBe("class");
  await page.locator('[data-copilot-cmd="improve"]').click();
  await expect(page.locator(".chrx-copilot-feed")).toContainText(/Quality improved in preview|No better arrangement/,{timeout:15000});
  expect(await cards()).toEqual(before);
  const cancel=page.locator(".chrx-copilot-feed").getByText("Cancel",{exact:true});
  if(await cancel.count()) await cancel.click();
  expect(await cards()).toEqual(before);
});
test("saved display filters rows and restores the unfiltered layout", async({page})=>{
  const before=await page.evaluate(()=>{
    APP.editor.perspective="class";
    APP.editor.viewMode="overview";
    SavedViews.openManager();
    return JSON.stringify(APP.school.cards);
  });
  const manager=page.locator(".chrx-saved-views-manager");
  await manager.locator("summary").click();
  await manager.locator(".cx-view-rows input").first().check();
  await manager.getByLabel("Text 1").selectOption("class");
  await manager.getByLabel("Color 1").selectOption("subject");
  await manager.getByLabel("Color 2").selectOption("teacher");
  await manager.locator("#chrx-sv-name-input").fill("One class");
  await manager.locator("#chrx-sv-save-btn").click();
  await manager.getByText("Edit display",{exact:true}).click();
  await expect(manager.locator(".cx-view-rows input:checked")).toHaveCount(1);
  await manager.getByText("Apply",{exact:true}).click();
  const rows=page.locator("#editor-root .chrx-row[data-row]:not(.chrx-row-head)");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator(".chrx-vk-line1").first()).toHaveText(await page.evaluate(()=>APP.school.classes[0].abbr || APP.school.classes[0].name));
  await page.evaluate(()=>SavedViews.apply({...SavedViews.capture(),display:undefined}));
  await expect.poll(()=>rows.count()).toBeGreaterThan(1);
  expect(await page.evaluate(()=>JSON.stringify(APP.school.cards))).toBe(before);
});
test("matrix stays behind the class list and regains the originating cell",async({page})=>{
  await page.getByRole("button",{name:"Lesson grid",exact:true}).click();
  const index=await page.locator(".chrx-matrix-cell input").evaluateAll(nodes=>nodes.findIndex(n=>Number(n.value)>0));
  expect(index).toBeGreaterThanOrEqual(0);
  const cell=page.locator(".chrx-matrix-cell input").nth(index);
  const id=await cell.evaluate(n=>{
    const {class:c,subject:s}=n.closest("td").dataset;
    return APP.school.lessons.find(l=>l.classIds.includes(c)&&l.subjectId===s).id;
  });
  await cell.click({button:"right"});
  await page.getByRole("menuitem",{name:/^Lessons/}).click();
  await expect(page.locator(".chrx-matrix-root[inert]")).toBeVisible();
  await expect(page.locator(".chrx-ent-tr.is-selected")).toHaveAttribute("data-id",id);
  await page.locator('[data-act="return-grid"]').click();
  await expect(cell).toBeFocused();
  await expect(page.locator(".chrx-matrix-root")).toHaveCount(1);
});test("weight edits and reset remain staged until Save",async({page})=>{
  const snapshot=()=>page.evaluate(()=>JSON.stringify([APP.solverParams,APP.school.settings,localStorage.getItem("chronexa.solverParams")]));
  await page.evaluate(()=>SolverParametersDialog.open());
  const before=await snapshot();
  await page.getByLabel("Teacher gaps",{exact:true}).fill("95");
  expect(await snapshot()).toBe(before);
  await page.getByText("Reset to defaults",{exact:true}).click();
  await expect(page.getByLabel("Teacher gaps",{exact:true})).toHaveValue("50");
  await page.locator(".chrx-ent-sheet").getByText("Cancel",{exact:true}).click();
  expect(await snapshot()).toBe(before);
});
test("mixed bells require a reference length and never round a weekly count",async({page})=>{
  const before=await page.evaluate(()=>{
    APP.school.bell={periods:[{index:1,startMin:480,endMin:520},{index:2,startMin:530,endMin:575}]};
    APP.school.weekdayBellIds={};
    EntityLessons.createDirect();
    return JSON.stringify(APP.school.lessons);
  });
  const summary=page.getByText("Calculate from weekly minutes",{exact:true});
  await summary.click();
  const form=summary.locator("..");
  await expect(form).toContainText("40, 45 min");
  await form.getByLabel("Minutes per week").fill("180");
  const length=form.getByLabel("Minutes per period");
  await expect(length).toHaveValue("");
  await length.fill("40");
  const apply=form.getByText("Use period count");
  await expect(apply).toBeDisabled();
  await length.fill("45");
  await apply.click();
  await expect(page.getByLabel("Weekly teaching periods")).toHaveValue("4");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(()=>JSON.stringify(APP.school.lessons))).toBe(before);
});
test("school teacher targets persist separately from search weights",async({page})=>{
  await page.evaluate(()=>SolverParametersDialog.open());
  await page.getByLabel("Max gaps per week",{exact:true}).fill("2");
  await page.locator(".chrx-ent-sheet").getByText("Save",{exact:true}).click();
  expect(await page.evaluate(()=>APP.school.globals.constraints.teacherMaxGapsPerWeek)).toBe(2);
  await page.evaluate(()=>SolverParametersDialog.open());
  await expect(page.getByLabel("Max gaps per week",{exact:true})).toHaveValue("2");
  await page.getByLabel("Max gaps per week",{exact:true}).fill("4");
  await page.locator(".chrx-ent-sheet").getByText("Cancel",{exact:true}).click();
  expect(await page.evaluate(()=>APP.school.globals.constraints.teacherMaxGapsPerWeek)).toBe(2);
});
