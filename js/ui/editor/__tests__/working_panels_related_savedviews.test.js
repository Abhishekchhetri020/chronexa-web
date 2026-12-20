// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import "../../entities/dialog_shell.js";
import "../../components/time_off_matrix.js";
import "../../components/saved_views.js";
import { resolveDisplayRowIds } from "../../components/view_display.js";
import { effectiveCompareColumns } from "../related.js";

describe("Batch 11: Time off placed indications & mixed bulk merge", () => {
  it("marks all spanned periods, joint classes, and multi-room cards as placed", () => {
    const school = {
      lessons: [
        { id: "l1", subjectId: "s1", classIds: ["c1", "c2"], teacherIds: ["t1"], duration: 2 },
      ],
      cards: [
        { lessonId: "l1", day: 1, period: 3, span: 2, classroomIds: ["r1", "r2"] },
      ],
    };
    const tPlaced = window.TimeOffMatrix.getPlacedSlots({ id: "t1" }, "teachers", 6, 8, school);
    expect(tPlaced[1][2]).toBe(true); // P3 (0-indexed 2)
    expect(tPlaced[1][3]).toBe(true); // P4 (0-indexed 3)
    expect(tPlaced[1][1]).toBe(false);

    const c2Placed = window.TimeOffMatrix.getPlacedSlots({ id: "c2" }, "classes", 6, 8, school);
    expect(c2Placed[1][2]).toBe(true);
    expect(c2Placed[1][3]).toBe(true);

    const r2Placed = window.TimeOffMatrix.getPlacedSlots({ id: "r2" }, "classrooms", 6, 8, school);
    expect(r2Placed[1][2]).toBe(true);
    expect(r2Placed[1][3]).toBe(true);

    const s1Placed = window.TimeOffMatrix.getPlacedSlots({ id: "s1" }, "subjects", 6, 8, school);
    expect(s1Placed[1][2]).toBe(true);
    expect(s1Placed[1][3]).toBe(true);
  });

  it("merges blocked and conditional slots without wiping target's existing blocks", () => {
    const existing = [
      [2, 0, 1],
      [0, 2, 0],
    ];
    const overlay = [
      [0, 2, 0],
      [1, 1, 2],
    ];
    const merged = window.TimeOffMatrix.mergeMatrix(existing, overlay, 2, 3);
    expect(merged).toEqual([
      [2, 2, 1],
      [1, 2, 2],
    ]);
  });
});

describe("Batch 11: Comparison small-screen column clamping", () => {
  it("clamps requested columns to 1 on narrow phone viewports and respects desktop widths", () => {
    expect(effectiveCompareColumns("3", 375)).toBe(1);
    expect(effectiveCompareColumns("2", 375)).toBe(1);
    expect(effectiveCompareColumns("4", 667)).toBe(2);
    expect(effectiveCompareColumns("3", 1280)).toBe(3);
    expect(effectiveCompareColumns("Auto", 375)).toBeNull();
  });
});

describe("Batch 11: Saved views cross-file resolution & JSON transfer", () => {
  beforeEach(() => {
    window.APP = {
      school: {
        classes: [
          { id: "fileB_c1", name: "VI-A", abbr: "VIA" },
          { id: "fileB_c2", name: "VI-B", abbr: "VIB" },
        ],
        teachers: [{ id: "fileB_t1", name: "Ms. Anita" }],
        classrooms: [{ id: "fileB_r1", name: "Lab 1" }],
        subjects: [{ id: "fileB_s1", name: "Science", abbr: "SCI" }],
        savedViews: [],
      },
      editor: { perspective: "class", viewMode: "overview", zoom: "far", gridZoom: 0.5 },
      mutate(_label, fn) { return fn(this.school); },
    };
  });

  it("resolves saved view row subsets by entity name when IDs change across files", () => {
    const display = {
      rows: { class: ["fileA_old_id"] },
      rowNames: { class: ["VI-B"] },
      fields: ["subject", "teacher", "room"],
      colors: ["subject"],
    };
    expect(resolveDisplayRowIds(window.APP.school, display, "class")).toEqual(["fileB_c2"]);
  });

  it("exports and imports saved views JSON cleanly across files and restores gridZoom", () => {
    const saved = window.SavedViews.save("Compact Science", {
      perspective: "class",
      viewMode: "overview",
      zoom: "far",
      ribbonZoom: 50,
      gridZoom: 0.5,
      selectedEntityId: "fileA_old_id",
      selectedEntityName: "VI-B",
      display: { rows: { class: ["fileA_old_id"] }, rowNames: { class: ["VI-B"] }, fields: ["subject", "teacher", ""], colors: ["subject", ""] },
    });
    expect(saved.name).toBe("Compact Science");
    const json = window.SavedViews.exportJSON();

    // Simulate opening a brand-new school file on another device
    window.APP.school.savedViews = [];
    window.APP.editor = { perspective: "teacher", zoom: "near", gridZoom: 1 };
    const res = window.SavedViews.importJSON(json);
    expect(res).toEqual({ ok: true, imported: 1 });
    expect(window.SavedViews.list()).toHaveLength(1);

    const applied = window.SavedViews.apply("Compact Science");
    expect(applied).toBe(true);
    expect(window.APP.editor.zoom).toBe("far");
    expect(window.APP.editor.gridZoom).toBe(0.5);
    expect(window.APP.editor.selectedClassId).toBe("fileB_c2");
  });
});
