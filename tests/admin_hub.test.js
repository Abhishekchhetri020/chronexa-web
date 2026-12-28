// Saved timetables must never be lost or overwritten by accident, and an
// opened file must not be able to put code into the Admin Hub preview.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../js/ui/multi_doc_tabs.js";
import "../js/ui/components/admin_hub.js";

const school = (name) => ({
  schoolName: name, daysPerWeek: 1, bell: { periods: [{ index: 1 }] },
  classes: [{ id: "c", name: "I A" }], teachers: [], subjects: [{ id: "s", name: "Maths" }], classrooms: [],
  lessons: [{ id: "l", subjectId: "s", classIds: ["c"], teacherIds: [], periodsPerWeek: 1 }],
  cards: [{ lessonId: "l", day: 0, period: 1 }],
});
const saved = () => window.MultiDocTabs.list().map(tab =>
  [tab.name, JSON.parse(localStorage.getItem("chronexa.tab." + tab.id))?.schoolName]);
const pin = (name) => { window.APP.school = school(name); return window.MultiDocTabs.openCurrent(name); };
const button = (text) => [...document.querySelectorAll(".chrx-ahub-dlg button")].filter(b => b.textContent === text);

let notices;
beforeEach(() => {
  for (const tab of window.MultiDocTabs.list()) window.MultiDocTabs.close(tab.id, { keepSchool: true });
  localStorage.clear();
  notices = [];
  window._chrxNotify = (text) => notices.push(text);
});
afterEach(() => { window.AdminHub.close(); vi.restoreAllMocks(); });

describe("saved timetables", () => {
  it("closing the open tab does not overwrite the next one", () => {
    pin("A");
    const b = pin("B");
    window.MultiDocTabs.close(b);
    expect(saved()).toEqual([["A", "A"]]);
    expect(window.APP.school.schoolName).toBe("A");
  });

  it("removing from the hub asks first and keeps the open timetable", async () => {
    pin("A");
    pin("B");
    window.AdminHub.open();
    button("Remove")[1].click();
    const ask1 = document.querySelector(".chrx-ask");
    expect(ask1).toBeTruthy();
    expect(ask1.textContent).toContain("B");
    ask1.querySelector('[data-ask="no"]').click();
    await vi.waitFor(() => expect(document.querySelector(".chrx-ask")).toBeNull());
    expect(saved()).toHaveLength(2);
    button("Remove")[1].click();
    const ask2 = document.querySelector(".chrx-ask");
    expect(ask2).toBeTruthy();
    ask2.querySelector('[data-ask="yes"]').click();
    await vi.waitFor(() => expect(saved()).toEqual([["A", "A"]]));
    expect(window.APP.school.schoolName).toBe("B");
  });

  it("opening another warns only when the open timetable is not pinned", async () => {
    pin("A");
    pin("B");
    window.AdminHub.open();
    button("Open")[0].click();
    expect(document.querySelector(".chrx-ask")).toBeNull();
    expect(window.APP.school.schoolName).toBe("A");

    window.MultiDocTabs.close(window.MultiDocTabs.list()[0].id, { keepSchool: true });
    window.AdminHub.open();
    button("Open")[0].click();
    const ask = document.querySelector(".chrx-ask");
    expect(ask).toBeTruthy();
    ask.querySelector('[data-ask="no"]').click();
    await vi.waitFor(() => expect(document.querySelector(".chrx-ask")).toBeNull());
    expect(window.APP.school.schoolName).toBe("A");
  });

  it("says so when the browser storage is full, and loses nothing", () => {
    pin("A");
    const b = pin("B");
    window.APP.school.cards = [];
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("exceeded the quota", "QuotaExceededError");
    });
    expect(window.MultiDocTabs.openCurrent("C")).toBeNull();
    window.AdminHub.open();
    button("Pin to Hub")[0].click();
    expect(window.MultiDocTabs.switchTo(window.MultiDocTabs.list()[0].id)).toBe(false);
    expect(window.APP.school.schoolName).toBe("B");
    expect(saved().map(([name]) => name)).toEqual(["A", "B"]);
    expect(b).toBeTruthy();
    expect(notices).toHaveLength(3);
    expect(notices.every(text => text.includes("storage is full"))).toBe(true);
  });
});

it("shows only real colours in the preview", () => {
  const draw = (color) => {
    const data = school("A");
    data.subjects[0].color = color;
    return window.AdminHub.renderMiniTimetableSvg(data);
  };
  expect(draw('red"/><image href="x" onerror="alert(1)"/>')).not.toMatch(/onerror|<image/);
  for (const color of ["#a1b2c3", "teal", "rgb(1, 2, 3)", "hsla(10 20% 30% / 0.5)"]) {
    expect(draw(color)).toContain(`fill="${color}"`);
  }
});
