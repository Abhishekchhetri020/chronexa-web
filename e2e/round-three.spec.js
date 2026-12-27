import { test, expect } from "@playwright/test";

// Faults found by doing whole jobs as a school would.
const blankSchool = async (page) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-build-new").click();
  await page.getByRole("button", { name: /^Blank/ }).click();
  await page.waitForFunction(() => window.APP.school?.bell);
};

test("a generated class day starts at the first period, not in the middle of the morning", async ({ page }) => {
  await blankSchool(page);
  await page.evaluate(() => window.APP.mutate("seed", (s) => {
    s.subjects = [{ id: "s1", name: "Maths", short: "Ma" }, { id: "s2", name: "Science", short: "Sc" }];
    s.teachers = [{ id: "t1", name: "Asha Rao", short: "AR" }, { id: "t2", name: "Bimal Sen", short: "BS" }];
    s.classes = [{ id: "c1", name: "VI A", short: "VI A" }, { id: "c2", name: "VI B", short: "VI B" }];
    s.lessons = ["c1", "c2"].flatMap((c) => [["s1", "t1"], ["s2", "t2"]].map(([sub, t]) =>
      ({ id: c + sub, subjectId: sub, teacherIds: [t], classIds: [c], periodsPerWeek: 6 })));
  }));
  await page.getByRole("button", { name: "Generate", exact: true }).first().click();
  await page.locator("#csu-prelaunch-start").click();
  await page.locator("#csu-result-apply").click({ timeout: 60_000 });
  const late = await page.evaluate(() => {
    const S = window.APP.school, first = S.bell.periods.find((p) => p.isTeaching !== false).index, start = {};
    for (const card of S.cards) {
      const key = card.lessonId.slice(0, 2) + " day " + card.day;
      start[key] = Math.min(start[key] ?? 99, card.period);
    }
    return { placed: S.cards.length, late: Object.entries(start).filter(([, p]) => p !== first) };
  });
  expect(late).toEqual({ placed: 24, late: [] });
});

test("a day left starting late is refilled from the top around busy teachers", async ({ page }) => {
  await blankSchool(page);
  const periods = await page.evaluate(() => {
    const S = window.APP.school, p = S.bell.periods.filter((x) => x.isTeaching !== false).map((x) => x.index);
    window.APP.mutate("seed", (s) => {
      s.subjects = [{ id: "s1", name: "Maths" }, { id: "s2", name: "Science" }];
      s.teachers = [{ id: "t1", name: "Asha Rao" }, { id: "t2", name: "Bimal Sen" }];
      s.classes = [{ id: "c1", name: "VI A" }, { id: "c2", name: "VI B" }];
      s.lessons = [["a", "s1", "t1", "c1"], ["b", "s2", "t2", "c1"], ["c", "s1", "t1", "c2"]].map(([id, subjectId, t, c]) =>
        ({ id, subjectId, teacherIds: [t], classIds: [c], periodsPerWeek: 1 }));
    });
    // Asha Rao teaches VI B first, so VI A has to open with the other lesson.
    const rows = [["a", 2], ["b", 3], ["c", 0]].map(([lessonId, i]) => ({ lessonId, day: 0, period: p[i] }));
    return { p, got: window.SolverUI.startDaysOnTime(window.APP.school, rows).map((r) => r.lessonId + r.period) };
  });
  const { p, got } = periods;
  expect(got).toEqual(["a" + p[1], "b" + p[0], "c" + p[0]]);
});

test("a new message replaces the one before it and never blocks a button", async ({ page }) => {
  await blankSchool(page);
  await page.evaluate(() => { window._chrxNotify("Timetable applied."); window._chrxNotify("Saved."); });
  await expect(page.locator(".chrx-toast")).toHaveText("Saved.");
  await expect(page.locator(".chrx-toast")).toHaveCSS("pointer-events", "none");
});

test("in dark, a lesson in a subject's own colour stays readable", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("chronexa.theme", "dark"));
  await blankSchool(page);
  await page.evaluate(() => {
    const s = window.APP.school, period = s.bell.periods.find((p) => p.isTeaching !== false).index;
    window.APP.io.importJson(JSON.stringify({ ...s, _idx: undefined,
      subjects: [{ id: "s1", name: "Robotics", short: "Rob", color: "#3ca2dd" }],
      teachers: [{ id: "t1", name: "Asha Rao", short: "AR" }],
      classes: [{ id: "c1", name: "VI A", short: "VI A" }],
      lessons: [{ id: "l1", subjectId: "s1", teacherIds: ["t1"], classIds: ["c1"], periodsPerWeek: 1 }],
      cards: [{ lessonId: "l1", day: 0, period }] }));
  });
  const card = page.locator("#editor-root .chrx-vkarta").first();
  await card.waitFor();
  const [ink, paper] = await card.evaluate((el) => {
    const light = (css) => {
      const c = document.createElement("canvas").getContext("2d");
      c.fillStyle = css; c.fillRect(0, 0, 1, 1);
      const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
      return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    };
    return [light(getComputedStyle(el.querySelector(".chrx-vk-line1")).color), light(getComputedStyle(el).backgroundColor)];
  });
  expect(ink - paper).toBeGreaterThan(0.4);
});

test("a cut-off project file says so in plain words, and a good file opens after it", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  const open = async (name, text) => {
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#start-open-card").click();
    await (await chooser).setFiles({ name, mimeType: "text/plain", buffer: Buffer.from(text) });
  };
  await open("broken.chronexa", '{"format":"chron');
  await expect(page.locator(".chrx-toast")).toHaveText(/This project file is damaged or cut off/);
  await open("good.xml", '<?xml version="1.0"?><timetable><teachers><teacher id="t1" name="Asha Rao"/></teachers></timetable>');
  await page.waitForFunction(() => window.APP.school?.teachers.length === 1);
});

test("opening a file from inside the editor lands on its timetable, not an old info page", async ({ page }) => {
  await blankSchool(page);
  const chooser = page.waitForEvent("filechooser");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("app:open-file")));
  await (await chooser).setFiles({ name: "good.xml", mimeType: "text/xml",
    buffer: Buffer.from('<?xml version="1.0"?><timetable><teachers><teacher id="t1" name="Asha Rao"/></teachers></timetable>') });
  await page.waitForFunction(() => window.APP.school?.teachers.length === 1);
  await expect(page.locator("#editor-root")).toBeVisible();
  await expect(page.locator("#step-2")).toBeHidden();
  await expect(page.locator("#chrx-tray-stats > *")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });
  test("the More menu under a class stays on the screen", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => window.APP && window.Editor);
    await page.locator("#cta-landing-demo").tap();
    await page.locator("#editor-root .chrx-vkarta").first().waitFor();
    await page.evaluate(() => window.ChrxPages.open("classes"));
    await page.locator(".pg-side details.pg-more summary").tap();
    const list = page.locator(".pg-side .pg-more-list");
    await expect(list).toBeVisible();
    const box = await list.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  });
});

test("a new lesson started from a class's page is for that class", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  await page.evaluate(() => window.ChrxPages.open("lessons"));
  await page.locator(".pg-names button", { hasText: /^VI A$/ }).click();
  await page.locator("details.pg-more summary:visible").first().click();
  await page.getByRole("button", { name: "New lesson with every option" }).click();
  const dialog = page.locator("[role=dialog]:visible").last();
  await expect(dialog.getByRole("checkbox", { name: "VI A", exact: true })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "I A", exact: true })).not.toBeChecked();
});

test("one class at a time is counted as 1 class", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  await page.locator("button:visible", { hasText: "One at a time" }).first().click();
  await expect(page.locator("#chrx-tray-stats .chrx-ob-stat").first()).toHaveText("1class");
});

test.describe("holding a lesson on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test("the tray heading is not cut in half", async ({ page }) => {
    await page.goto("/");
    await page.waitForFunction(() => window.APP && window.Editor);
    await page.locator("#cta-landing-demo").tap();
    await page.locator("#editor-root .chrx-vkarta:visible").first().tap();
    await expect(page.locator("#chrx-held-tile")).toBeVisible();
    await expect(page.locator("#chrx-curtain #pending-count")).toBeHidden();
  });
});

test("Back and Esc put away the Generate box and the assistant, and stay on the timetable", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  const tool = async (name) => {
    await page.locator("#chrx-menu-button").click();
    await page.locator("#chrx-palette").getByRole("button", { name, exact: true }).click();
  };
  await tool("Generate");
  await expect(page.locator(".csu-prelaunch")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".csu-prelaunch")).toBeHidden();
  await tool("Assistant");
  await page.keyboard.press("Escape");
  await expect(page.locator(".chrx-copilot-drawer")).toHaveCount(0);
  await tool("Assistant");
  await page.goBack();
  await expect(page.locator(".chrx-copilot-drawer")).toHaveCount(0);
  await expect(page.locator("#editor-root .chrx-vkarta").first()).toBeVisible();
});

test("a subject's lesson list has no bar that is only \"+23 more\"", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  await page.evaluate(() => window.ChrxPages.open("rules"));
  await page.getByRole("button", { name: /^Change: Maths Lab/ }).first().click();
  await expect(page.locator(".pg-table.is-lessons")).toBeVisible();
  await expect(page.locator(".pg-stack")).toHaveCount(0);
});

test("the week being built shows the draft as soon as improving starts, and finished steps show only a tick", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => window.APP && window.Editor);
  await page.locator("#cta-landing-demo").click();
  await page.locator("#editor-root .chrx-vkarta").first().waitFor();
  await page.evaluate(() => {
    const school = window.APP.school;
    window.SolverUI.Progress.open({ school, mode: "generate", source: {
      subscribe: (fn) => { window.emitSolver = fn; return () => {}; },
      getPartial: () => ({ assignment: school.cards }), cancel() {},
    } });
    window.emitSolver({ type: "phase", phase: "polishing" });
  });
  await expect.poll(() => page.evaluate(() => {
    const canvas = document.querySelector(".csu-live canvas");
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let solid = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255 && Math.abs(data[i] - data[i + 2]) > 40) solid++;
    return solid;
  })).toBeGreaterThan(5000);
  await expect(page.locator("#csu-phase-validating svg")).toBeHidden();
});
