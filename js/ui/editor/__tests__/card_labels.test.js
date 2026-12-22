import { describe, expect, it } from "vitest";
import { classLabels } from "../card_labels.js";

describe("short class names", () => {
  const all = ["Pre Nursery", "Nursery", "KG", "I A", "1st Floor", "2nd Floor"];
  it("shortens a class that is not a Roman grade", () => {
    expect(classLabels(["1st Floor"], all).at(-1)).toBe("1st");
    expect(classLabels(["Nursery"], all).at(-1)).toBe("Nur");
    expect(classLabels(["Pre Nursery"], all).at(-1)).toBe("Pre");
  });
  it("never uses a short form another class could have", () => {
    expect(classLabels(["1st Floor"], ["1st Floor", "1st Year"])).not.toContain("1st");
    expect(classLabels(["Class 1"], ["Class 1", "Class 2"]).at(-1)).toBe("C 1");
  });
});
