import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../../..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

describe("p395 dialogs, relations TYPE badge, room plan & autosave pill", () => {
  it("relations.js labels single-class n_18 parallel subgroups as Subgroups instead of Multi-class", () => {
    const src = read("js/ui/entities/relations.js");
    expect(src).toContain('row.typ === "n_18"');
    expect(src).toContain('"Subgroups"');
    expect(src).not.toContain("folowed");
  });

  it("room_plan.js renders structured layout with footer bar and hides empty list", () => {
    const src = read("js/ui/editor/room_plan.js");
    expect(src).toContain('class:"chrx-room-plan"');
    expect(src).toContain('class:"chrx-ent-form__foot"');
    expect(src).toContain("list.hidden = changes.length === 0;");
  });

  it("all modal/sheet dialogs dismiss cleanly on app:close", () => {
    expect(read("js/ui/entities/dialog_shell.js")).toContain('addEventListener("app:close", forceCloseAll)');
    expect(read("js/ui/solver_ui/spec_check_dialog.js")).toContain('addEventListener("app:close", () => hide())');
    expect(read("js/ui/solver_ui/test_dialog.js")).toContain('addEventListener("app:close", () => cancel())');
    expect(read("js/ui/components/admin_hub.js")).toContain('addEventListener("app:close", () => close())');
  });

  it("lane-curtain.css positions autosave pill below topbar+ribbon without overlapping controls", () => {
    const css = read("css/lane-curtain.css");
    expect(css).toContain("body:has(#chrx-curtain) #chrx-autosave-pill { top: 108px; bottom: auto !important; }");
  });
});
