/**
 * Lane L2 — status truthfulness (B1, B9, B17).
 *
 * B1: the topbar chip must not read "all good" while hard conflicts exist.
 * B9: the Check page puts a clash right and recounts.
 * B17: the bottom-right toast must hide while any modal is open.
 *
 * Run: npx vitest run js/ui/editor/__tests__/lane2_status_truthfulness.test.js
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { checkPlacement } from "../../../solver/constraints.js";
import "../../components/verification_panel_pro.js";

const VPro = () => window.VerificationPro;

// Minimal school with ONE real teacher clash (L1 vs L2 share Ms. Ashmita at
// D1P2), verified through the real SolverConstraints.checkPlacement — the
// same verifier the panel reuses, not a stubbed count.
function clashSchool() {
  const periods = Array.from({ length: 8 }, (_, i) => ({ index: i, label: `P${i + 1}` }));
  return {
    bell: { periods },
    teachers: [{ id: "t1", name: "Ms. Ashmita" }],
    classes: [{ id: "c1", name: "VII A" }, { id: "c2", name: "VII B" }],
    subjects: [{ id: "s1", name: "Maths" }, { id: "s2", name: "Science" }],
    lessons: [
      { id: "L1", classIds: ["c1"], teacherIds: ["t1"], subjectId: "s1" },
      { id: "L2", classIds: ["c2"], teacherIds: ["t1"], subjectId: "s2" },
    ],
    cards: [
      { id: "k1", lessonId: "L1", day: 0, period: 1 },
      { id: "k2", lessonId: "L2", day: 0, period: 1 },
    ],
  };
}

beforeEach(() => {
  // Wire the real verifier behind the panel's seam (production does this via
  // js/entry/solver_shims.js). No RelationEnforcer: single-source, deterministic.
  window.SolverConstraints = { checkPlacement };
  delete window.RelationEnforcer;
  window._chrxNotify = () => {};
  if (typeof window.matchMedia !== "function") {
    window.matchMedia = () => ({
      matches: false, media: "",
      addEventListener() {}, removeEventListener() {},
      addListener() {}, removeListener() {},
    });
  }
});

afterEach(() => {
  document.querySelector("#chrx-pwa-banner")?.remove();
});

describe("B1 — truthful status chip", () => {
  it("countHardConflicts reuses the verifier: finds the teacher clash", () => {
    expect(VPro().countHardConflicts(clashSchool())).toBe(2);
    expect(VPro().countHardConflicts(null)).toBe(0);
  });

  it("chip copy never looks all-good while hard conflicts exist", () => {
    expect(VPro().statusChipText(0, 102).text).toBe("All placed · 102 clashes");
    expect(VPro().statusChipText(0, 102)).toMatchObject({ warn: true, conflict: true });
    expect(VPro().statusChipText(0, 1).text).toBe("All placed · 1 clash");
    expect(VPro().statusChipText(0, 0)).toMatchObject({ text: "All placed", warn: false, conflict: false });
    expect(VPro().statusChipText(3, 0).text).toBe("3 unplaced");
    expect(VPro().statusChipText(1, 2).text).toBe("1 unplaced · 2 clashes");
  });
});

describe("B9 — the Check page puts a clash right and recounts", () => {
  const open = async school => {
    await import("../../pages/page.js");
    window.APP = Object.assign(window.APP || {}, { school });
    window.ChrxPages.open("check");
    await vi.waitFor(() => { if (/Checking every lesson/.test(document.getElementById("chrx-page").textContent)) throw new Error("still checking"); });
    return document.getElementById("chrx-page");
  };
  afterEach(() => window.ChrxPages?.close());

  it("shows where the lesson would go, moves it, and the clash is gone", async () => {
    const page = await open(clashSchool());
    expect(page.textContent).toMatch(/Ms\. Ashmita/);
    const fix = page.querySelector('[data-go="fix"]');
    expect(fix).toBeTruthy();
    fix.click();
    expect(VPro().countHardConflicts(window.APP.school)).toBe(0);
    expect(document.getElementById("chrx-page").textContent).toMatch(/Nothing to put right|Every lesson has a place/);
  });

  it("offers no move when every period clashes", async () => {
    const school = clashSchool();
    for (let d = 0; d < 6; d++) for (let p = 0; p < 8; p++) school.cards.push({ id: `w${d}_${p}`, lessonId: "L2", day: d, period: p });
    const page = await open(school);
    expect(page.querySelector('[data-go="fix"]')).toBeNull();
  });
});

describe("B17 — toast hidden under modals", () => {
  it("toast hides while a modal is open and restores after it closes", async () => {
    const { PWA } = await import("../../pwa_install.js");
    const banner = document.createElement("div");
    banner.id = "chrx-pwa-banner";
    document.body.appendChild(banner);

    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    document.body.appendChild(dlg);

    expect(PWA.isModalOpen()).toBe(true);
    PWA.syncBannerWithModals();
    expect(banner.style.display).toBe("none");

    dlg.remove();
    PWA.syncBannerWithModals();
    expect(banner.style.display).toBe("");
    expect(PWA.isModalOpen()).toBe(false);
  });
});
