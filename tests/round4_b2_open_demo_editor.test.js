import { describe, it, expect, beforeEach, vi } from "vitest";
import "../js/ui/io/import_timetable_xml.js";

describe("B2: openDemoFile / app:open-demo opens Editor (step 6)", () => {
  beforeEach(() => {
    document.body.innerHTML = `<button class="needs-school" disabled>Edit</button>`;
    window.APP = window.APP || {};
    window.APP.school = null;
    window.APP.step = 2;
    window.APP.notify = vi.fn();
    window.showStep = vi.fn((n) => {
      window.APP.step = n;
    });
    window.parseTimetableXml = {
      parseText: vi.fn(() => ({
        schoolName: "Sample school",
        _meta: { counts: { classes: 2, teachers: 3, lessons: 4 } },
      })),
    };
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => "<timetable/>",
    }));
  });

  it("dispatches app:school-loaded on document and navigates to step 6", async () => {
    const docEvents = [];
    const onDoc = (e) => docEvents.push(e.detail);
    document.addEventListener("app:school-loaded", onDoc);

    await window.APP.io.openDemoFile();

    document.removeEventListener("app:school-loaded", onDoc);
    expect(window.showStep).toHaveBeenCalledWith(6);
    expect(window.APP.step).toBe(6);
    expect(docEvents.length).toBeGreaterThan(0);
    expect(docEvents[0]?.source).toBe("demo-xml");
  });
});
