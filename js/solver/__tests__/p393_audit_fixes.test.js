import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseTimetableXml } from "../../xml/parse_timetable_xml.js";
import { checkPlacement, roomCapacityViolations } from "../constraints.js";

describe("p393 SW & Verification regression guards", () => {
  it("sw.template.js treats GitHub Pages subpath navigations (/chronexa-web/) as network-first", () => {
    const swSrc = readFileSync("sw.template.js", "utf8");
    expect(swSrc).toContain('request.mode === "navigate"');
    expect(swSrc).toContain('path.endsWith("/")');
    expect(swSrc).toContain('cache: "no-cache"');
  });

  it("index.html auto-recovers once from stale SW/cache boot crashes", () => {
    const html = readFileSync("index.html", "utf8");
    expect(html).toContain("chrx_boot_recover_v1");
    expect(html).toContain("serviceWorker.getRegistrations");
    expect(html).toContain("caches.delete");
  });

  it("demo_sample-school.xml has a conflict-free 2-card swap that resolves Indoor Sports Room conflict", () => {
    const demoXml = readFileSync("docs/demo_sample-school.xml", "utf8");
    const school = parseTimetableXml.parseText(demoXml, "demo_sample-school.xml");
    const before = roomCapacityViolations(school);
    expect(before.length).toBe(2);

    const v0 = before[0];
    const card = school.cards.find(c =>
      (c.classroomIds || (c.classroomId ? [c.classroomId] : [])).includes(v0.id) &&
      c.day === v0.where &&
      (c.period === v0.period || c.period === v0.period + 1)
    );
    expect(card).toBeTruthy();
    const les = school.lessons.find(l => l.id === card.lessonId);
    const myClasses = (les.classIds || []).slice().sort().join(",");
    const origD = card.day, origP = card.period;

    let foundSwap = null;
    for (const other of school.cards) {
      if (other === card || (other.day === origD && other.period === origP)) continue;
      const ol = school.lessons.find(l => l.id === other.lessonId);
      if (!ol || (ol.classIds || []).slice().sort().join(",") !== myClasses) continue;
      const oD = other.day, oP = other.period;
      card.day = null; card.period = null;
      other.day = null; other.period = null;
      const p1 = checkPlacement(school, les.id, oD, oP, card.classroomId);
      let p2 = { hard: ["skip"] };
      if (!p1.hard?.length) {
        card.day = oD; card.period = oP;
        p2 = checkPlacement(school, ol.id, origD, origP, other.classroomId);
      }
      card.day = origD; card.period = origP;
      other.day = oD; other.period = oP;
      if (!p1.hard?.length && !p2.hard?.length) { foundSwap = other; break; }
    }
    expect(foundSwap).toBeTruthy();

    // Apply swap and confirm room capacity violations drop from 2 to 1
    card.day = foundSwap.day; card.period = foundSwap.period;
    foundSwap.day = origD; foundSwap.period = origP;
    expect(roomCapacityViolations(school).length).toBe(1);
  });
});
