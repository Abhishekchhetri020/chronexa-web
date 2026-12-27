import { describe, it, expect } from "vitest";
import { SchoolTemplates } from "../js/ui/onboarding/school_templates.js";

describe("the blank school choice", () => {
  it("says Blank: I will set up everything", () => {
    const blank = SchoolTemplates.CHOICES.find(c => c.id === "blank");
    expect(blank.label).toBe("Blank: I will set up everything");
    expect(blank.label).not.toContain("—");
  });
});
