import { expect, test } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

async function openRelations(page) {
  await loadDemoSchool(page);
  const fixture = await page.evaluate(() => {
    const school = window.APP.school;
    const lesson = school.lessons.find(l => l.id === "90952CB914D045DC"); // Demo General Knowledge, VII A.
    const peer = school.lessons.find(l => l.id === "AF6EF60ADDDE7FFF"); // Same teacher, VII B.
    const subjectids = [lesson.subjectId];
    const classids = lesson.classIds;
    const rows = [
      { id:"demo-first", typ:"n_16", subjectids, classids, positions:"first", note:"First edge" },
      { id:"demo-last", typ:"n_16", subjectids, classids, positions:"last", note:"Last edge" },
      { id:"demo-simultaneous", typ:"n_13", subjectids, classids:[...classids, ...peer.classIds], note:"One teacher at the same time" },
      { id:"demo-advanced", typ:"a_6", subjectids, classids, param1:2, note:"Advanced example" },
    ];
    school.relations.push(...rows);
    return JSON.stringify({ cards:school.cards, relations:school.relations });
  });
  const nav = page.getByRole("complementary", { name:"Navigation sidebar" });
  if (!(await nav.isVisible())) await page.getByRole("button", { name:"Toggle sidebar" }).click();
  const relations = nav.getByRole("link", { name:"Relations", exact:true });
  if (!(await relations.isVisible())) await nav.getByText("Advanced", { exact:true }).click();
  await relations.click();
  const list = page.locator('[data-entity="relations"]');
  await expect(list.getByRole("heading", { name:"Card relationships", exact:true })).toBeVisible();
  return { list, fixture };
}

test("right-click Test uses the selected demo relationships, and one-by-one finds only individual failures", async ({ page }) => {
  const { list, fixture } = await openRelations(page);
  const first = list.getByRole("row").filter({ hasText:"First edge" });
  const last = list.getByRole("row").filter({ hasText:"Last edge" });
  const toolbarTest = list.locator(".chrx-ent-aside").getByRole("button", { name:"Test", exact:true });
  await expect(toolbarTest).toBeDisabled();
  await first.click();
  await last.click({ modifiers:["Shift"] });
  await expect(list.getByText("2 selected", { exact:true })).toBeVisible();
  await first.click({ button:"right" });
  await list.locator(".chrx-ent-context").getByRole("button", { name:"Test", exact:true }).click();

  const combined = page.getByRole("dialog", { name:"Test selected relationships", exact:true });
  await expect(combined.getByRole("status")).toHaveText("The selected relationships cannot be satisfied together.");
  await expect(combined.getByText(/Subject must be first.*First edge/)).toBeVisible();
  await expect(combined.getByText(/Subject must be last.*Last edge/)).toBeVisible();
  await expect(combined.getByText("GENERAL KNOWLEDGE · VII A", { exact:false }).first()).toBeVisible();
  await combined.getByRole("button", { name:"Done" }).click();

  await list.getByRole("button", { name:"Test all relations one by one" }).click();
  const individual = page.getByRole("dialog", { name:"Test relations one by one", exact:true });
  await expect(individual.getByRole("status")).toHaveText("2 passed · 1 cannot be satisfied alone · 1 inconclusive");
  await expect(individual.getByText(/One teacher at the same time/)).toBeVisible();
  await expect(individual.getByText(/Advanced example/)).toBeVisible();
  await expect(individual.getByText(/First edge|Last edge/)).toHaveCount(0);
  await individual.getByRole("button", { name:"Done" }).click();
  const after = await page.evaluate(() => JSON.stringify({
    cards:window.APP.school.cards, relations:window.APP.school.relations,
  }));
  expect(after).toBe(fixture);
});

test.describe("phone", () => {
  test.use({ hasTouch:true, reducedMotion:"reduce" });

  for (const [width, height] of [[320, 700], [390, 844]]) {
    test(`touch selection and test results fit a ${width}px viewport`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const { list } = await openRelations(page);
      const first = list.getByRole("checkbox", { name:/First edge/ });
      const last = list.getByRole("checkbox", { name:/Last edge/ });
      await first.tap();
      await last.tap();
      await expect(first).toBeChecked();
      await expect(last).toBeChecked();
      await expect(list.getByText("2 selected", { exact:true })).toBeVisible();
      const listClose = list.getByRole("button", { name:"Close", exact:true });
      await expect(listClose).toBeInViewport({ ratio:1 });
      await list.getByRole("button", { name:"Test", exact:true }).tap();
      const result = page.getByRole("dialog", { name:"Test selected relationships", exact:true });
      await expect(result.getByRole("status")).toHaveText("The selected relationships cannot be satisfied together.");
      for (const locator of [result, result.getByRole("button", { name:"Done" })]) {
        await expect(locator).toBeInViewport();
        const bounds = await locator.boundingBox();
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      }
    });
  }
});
