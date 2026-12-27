import { test, expect } from "@playwright/test";
import { loadDemoSchool } from "./helpers.js";

// The Print page: sheet styles, the page strip, the share panel and the paper.

const SHEET = ".chrx-preview-doc .chrx-preview-page";

async function openPrint(page) {
  await loadDemoSchool(page);
  await page.evaluate(() => {
    document.getElementById("chrx-pwa-banner")?.remove();
    window.dispatchEvent(new CustomEvent("app:print-preview"));
  });
  await expect(page.locator(SHEET)).toBeVisible();
}
const pick = (page, name) => page.getByRole("group", { name: "Sheet style" }).getByRole("button", { name, exact: true }).click();

/** Words on the sheet in view that do not fit their box. */
const cutWords = (page) => page.locator(SHEET).evaluate((sheet) => [...sheet.querySelectorAll("[data-chrx-el]")].filter((e) => {
  const box = e.closest("td").getBoundingClientRect(), r = e.getBoundingClientRect();
  return e.scrollWidth > e.clientWidth + 2 || e.scrollHeight > e.clientHeight + 2 || r.top < box.top - 1.5 || r.bottom > box.bottom + 1.5;
}).map((e) => e.textContent));

test("sheet styles: Colour first, four to choose from, remembered and saved with layouts", async ({ page }) => {
  await openPrint(page);
  const sheet = page.locator(SHEET);
  await expect(sheet).toHaveAttribute("data-sheet", "colour");
  const lesson = sheet.locator("td.pp-lesson").first();
  expect(await lesson.evaluate((td) => getComputedStyle(td).backgroundImage)).toContain("gradient");

  // Colours off takes the tints away.
  const colours = page.getByRole("group", { name: "Show in each box" }).getByRole("button", { name: "Colours" });
  await expect(colours).toHaveAttribute("aria-pressed", "true");
  await colours.click();
  expect(await lesson.evaluate((td) => getComputedStyle(td).backgroundImage)).toBe("none");
  await colours.click();

  for (const [name, id] of [["Ink saver", "saver"], ["Notice board", "notice"], ["Classic", "classic"]]) {
    await pick(page, name);
    await expect(sheet).toHaveAttribute("data-sheet", id);
    await expect(page.locator(".chrx-pp-fit")).toHaveText("fits on one page");
    expect(await cutWords(page), name).toEqual([]);
  }
  // Classic is the plain black-ruled sheet.
  await expect(sheet).not.toHaveClass(/pp-sheet/);
  expect(await sheet.locator("td.chrx-pivot-datacell").first().evaluate((td) => getComputedStyle(td).borderTopColor)).toBe("rgb(17, 17, 17)");

  await pick(page, "Notice board");
  const kept = await page.evaluate(() => [
    JSON.parse(localStorage.getItem("chronexa.printSettings")).sheetStyle,
    window.SavedReports.save("Wall set")?.settings?.sheetStyle,
  ]);
  expect(kept).toEqual(["notice", "notice"]);
});

test("every page can be reached by name, and Save or share opens as a panel", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openPrint(page);
  const print = page.locator(".chrx-preview-controls [data-print]");
  await expect(print).toHaveText("Print 23 pages");
  await expect(print).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Save as PDF" })).toBeInViewport({ ratio: 1 });

  await page.getByRole("button", { name: "Go to II A, page 3" }).click();
  await expect(page.locator(".chrx-pp-indicator")).toHaveText("Page 3 of 23");
  await expect(page.locator(".chrx-pp-name")).toHaveText("II A");
  await expect(page.locator(".chrx-pp-tile[aria-current=page]")).toHaveText("II A");

  const share = page.getByRole("complementary", { name: "Save or share" });
  await expect(share).toBeHidden();
  await page.getByRole("button", { name: "Save or share" }).click();
  await expect(share.getByRole("button", { name: "Make the file" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(share).toBeHidden();
  await expect(page.locator(".chrx-preview-overlay.is-open")).toBeVisible();

  await page.setViewportSize({ width: 1680, height: 1000 });
  await expect(share).toBeVisible();
});

test("paper stays light in the dark app and prints one sheet per page, on A3 too", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem("chronexa.theme", "dark"); } catch {} });
  await openPrint(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await page.getByRole("group", { name: "Paper" }).getByRole("button", { name: "A3 wide" }).click();
  const sheet = page.locator(SHEET);
  expect(await sheet.evaluate((el) => [getComputedStyle(el).backgroundColor, el.style.width])).toEqual(["rgb(255, 255, 255)", "420mm"]);
  await page.evaluate(() => { window.print = () => {}; window.dispatchEvent(new Event("beforeprint")); });
  await page.emulateMedia({ media: "print" });
  const pdf = await page.pdf({ preferCSSPageSize: true });
  expect((pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length).toBe(23);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("the sheet comes first and Print stays in reach", async ({ page }) => {
    await openPrint(page);
    const sheet = await page.locator(SHEET).boundingBox();
    const what = await page.getByRole("group", { name: "What" }).boundingBox();
    expect(sheet.y).toBeLessThan(what.y);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(391);
    await expect(page.locator(".chrx-preview-controls [data-print]")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
});
