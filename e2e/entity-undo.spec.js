// Undo and Redo inside a list window must show on the list straight away.
import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

for (const [tool, name] of [["Buildings", "Zed block"], ["Holidays", "Zed day"], ["Terms", "Zed term"], ["Weeks", "Zed week"]]) {
  test(`${tool}: a deleted row comes back on Undo and leaves again on Redo`, async ({ page }) => {
    await loadDemoSchool(page);
    await page.locator("#chrx-menu-button").click();
    await page.locator("#chrx-palette").getByRole("button", { name: tool, exact: true }).first().click();
    const list = page.locator(".chrx-ent-dialog");
    await list.getByRole("button", { name: /^New/ }).click();
    await page.locator(".chrx-ent-sheet input[type=text]").first().fill(name);
    await page.locator(".chrx-ent-sheet").getByRole("button", { name: "Save" }).click();
    const row = list.locator("tbody tr", { hasText: name });
    await row.click();
    await list.getByRole("button", { name: "Delete" }).first().click();
    await page.locator('.chrx-ask [data-ask="yes"]').click();
    await expect(row).toHaveCount(0);
    await list.getByRole("button", { name: /Undo/ }).click();
    await expect(row).toHaveCount(1);
    await list.getByRole("button", { name: /Redo/ }).click();
    await expect(row).toHaveCount(0);
  });
}
