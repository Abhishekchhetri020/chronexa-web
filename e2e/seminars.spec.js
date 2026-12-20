import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";
import { electiveSchool } from "../tests/fixtures/elective_school.mjs";

for (const viaCsv of [false,true]) test((viaCsv ? "CSV to enrollment to sections · " : "")+"assign seminar choices and print only each student's section", async ({ page }) => {
  await loadDemoSchool(page);
  const school = electiveSchool();
  school.students = school.students.slice(0, 3);
  school.studentSubjects = school.students.map(s => ({ studentId: s.id, subjectId: "phy" }));
  school.lessons = school.lessons.filter(l => l.subjectId === "phy");
  school.lessons.forEach((l, i) => {
    l.classIds = [];
    l.periodsPerWeek = 1;
    school.cards.push({ lessonId: l.id, day: i, period: 2 });
  });
  const csv=["id,name,class,subjects",...school.students.map(s=>[s.id,s.firstName,s.classId,"phy"].join(","))].join("\n");
  if(viaCsv) {
    school.students=[];
    school.studentSubjects=[];
  }
  await page.evaluate(s => {
    window.APP.school = s;
    window.CreateNew.refreshIndex();
  }, school);
  if(viaCsv) {
    await page.evaluate(()=>{void APP.io.importStudentsCsv();});
    await page.locator('input[type="file"][accept*="csv"]').first().setInputFiles({
      name:"students.csv",mimeType:"text/csv",buffer:Buffer.from(csv)
    });
    await expect.poll(()=>page.evaluate(()=>APP.school.studentSubjects.map(e=>[e.studentId,e.subjectId]))).toEqual([["s1","phy"],["s2","phy"],["s3","phy"]]);
    await page.evaluate(()=>EntityStudentSubjects.open());
    await expect(page.locator(".chrx-ent-tr")).toHaveCount(3);
    await page.keyboard.press("Escape");
  }
  await page.evaluate(()=>EntityStudents.open());
  await page.getByRole("button", { name: /Seminar sections/ }).click();
  const form = page.getByRole("dialog", { name: "Seminar sections" });
  for (const [i, l] of school.lessons.entries()) {
    await form.getByLabel("Group " + l.id).fill(String(i + 1));
    await form.getByLabel("Capacity " + l.id).fill("1");
  }
  await form.getByLabel("Max gaps per day").fill("0");
  await form.getByRole("button", { name: "Assign sections" }).click();
  await expect(form).toContainText("Student3 · PHY · Section full");
  await expect(form).toContainText("PHY · 1 (1/1) — Student1");
  await expect(form).toContainText("Student2 — PHY · 2");
  await form.getByRole("button", { name: "Close" }).click();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:print-preview")));
  const template = page.getByRole("combobox", { name: "Report template" });
  await template.selectOption("student_timetable");
  const pages = page.locator(".chrx-preview-page");
  await expect(pages.first()).toContainText("PHY · 1");
  await expect(pages.first()).not.toContainText("PHY · 2");
  const next = page.getByRole("button", { name: "Next", exact: true });
  await next.click();
  await expect(pages).toContainText("PHY · 2");
  await next.click();
  await expect(pages).toContainText("Student3");
  await expect(pages).not.toContainText("PHY");
});

test("seminar conditions hide time maps and persist the per-student limit", async ({ page }) => {
  await loadDemoSchool(page);
  await page.evaluate(() => window.EntityRelations.open());
  await page.locator('[data-entity="relations"]').getByRole("button", { name: /^New\b/ }).click();
  const form = page.getByRole("dialog", { name: "New relation" });
  const condition = form.getByLabel("Condition", { exact: true });
  await condition.selectOption("a_65");
  await expect(form).toContainText("Teachers");
  await expect(form).not.toContainText("Time map A");
  await condition.selectOption("a_53");
  await form.getByRole("spinbutton").fill("3");
  await form.getByRole("button", { name: "Save" }).click();
  expect(await page.evaluate(() => window.APP.school.relations.at(-1))).toMatchObject({ typ: "a_53", param1: 3 });
});
