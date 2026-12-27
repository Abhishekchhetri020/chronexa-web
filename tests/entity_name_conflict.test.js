import { describe, it, expect } from "vitest";
import { nameTaken } from "../js/util/entity_names.js";

describe("entity names: one duplicate rule for adding and renaming", () => {
  const list = [
    { id: "t1", name: "Ms. Asha Rao" },
    { id: "t2", name: "Mathematics" },
  ];

  it("matches without case or extra spaces", () => {
    expect(nameTaken(list, "  ms.  asha   rao ")).toBe(true);
    expect(nameTaken(list, "MATHEMATICS")).toBe(true);
    expect(nameTaken(list, "Science")).toBe(false);
  });

  it("allows a record's own name in another case", () => {
    expect(nameTaken(list, "MATHEMATICS", "t2")).toBe(false);
    expect(nameTaken(list, "  Ms. Asha Rao ", "t1")).toBe(false);
  });

  it("still blocks another record's name when renaming", () => {
    expect(nameTaken(list, "Mathematics", "t1")).toBe(true);
    expect(nameTaken(list, "Ms. Asha Rao", "t2")).toBe(true);
  });
});
