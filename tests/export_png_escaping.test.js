import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "../js/ui/state.js";
import { exportPng } from "../js/ui/io/export_png.js";

const EVIL = '<img src=x onerror="alert(1)">';

let seenSrc = "";
class FakeImage {
  set src(value) { seenSrc = value; this.onerror && this.onerror(new Error("no image")); }
}

const stubCtx = new Proxy({}, {
  get: (_, key) => {
    if (key === "measureText") return () => ({ width: 10 });
    return () => {};
  },
  set: () => true,
});

describe("the PNG fallback title is text, not markup", () => {
  beforeEach(() => {
    vi.stubGlobal("Image", FakeImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(stubCtx);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (cb) { cb(new Blob(["x"], { type: "image/png" })); });
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("the school name in the exported page header is escaped", async () => {
    window.APP = window.APP || {};
    window.APP.school = { schoolName: EVIL, bell: { periods: [] }, classes: [], teachers: [] };
    window.APP.printPreview = undefined;
    await exportPng({ type: "all" });
    expect(seenSrc).not.toBe("");
    const svg = decodeURIComponent(seenSrc.split(",").slice(1).join(","));
    expect(svg).not.toContain("<img");
    expect(svg).toContain("&lt;img");
  });
});
