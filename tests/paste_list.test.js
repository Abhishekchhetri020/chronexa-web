// What the paste box makes of a list copied from a spreadsheet.
import { describe, it, expect } from "vitest";
import "../js/ui/onboarding/bulk_add_wizard.js";
import { teacherAbbr, subjectAbbr } from "../js/ui/entities/auto_abbr.js";

const { analyse, plan } = window.BulkAddWizard;
const names = (text, kind = "teachers", opts) => analyse(text, kind, opts).names;

describe("reading a pasted list", () => {
  it("skips the heading and the serial numbers", () => {
    expect(names("S.No\tName\n1\tAnita Rao\n2\tArun Roy")).toEqual(["Anita Rao", "Arun Roy"]);
    expect(names("1\tAnita Rao\n2\tArun Roy")).toEqual(["Anita Rao", "Arun Roy"]);
    expect(names("1. Anita Rao\n2. Arun Roy")).toEqual(["Anita Rao", "Arun Roy"]);
    expect(names("Teachers\nAnita Rao")).toEqual(["Anita Rao"]);
    expect(names("S.No,Teacher Name\n1,Anita Rao")).toEqual(["Anita Rao"]);
  });
  it("keeps plain lists, one line with commas, and class names that are numbers", () => {
    expect(names("I A, I B, II A", "classes")).toEqual(["I A", "I B", "II A"]);
    expect(names("5\n6\n7", "classes")).toEqual(["5", "6", "7"]);
    expect(names("Class 5A\nClass 5B", "classes")).toEqual(["Class 5A", "Class 5B"]);
  });
  it("lets the person pick the column", () => {
    const text = "Subject\tTeacher\nEnglish\tAnita Rao";
    expect(names(text)).toEqual(["Anita Rao"]);
    expect(names(text, "subjects")).toEqual(["English"]);
    expect(names(text, "teachers", { column: 0 })).toEqual(["English"]);
  });
});

describe("what will be added", () => {
  it("marks names that are already there or repeated", () => {
    const rows = plan(["Anita Rao", "anita  rao", "Arun Roy", "Arun Roy"], "teachers", [{ name: "Anita Rao", abbr: "AR" }]);
    expect(rows.map(r => r.status)).toEqual(["there", "there", "new", "twice"]);
  });
  it("uses the full name for a class and the forms' short names for the rest, all different", () => {
    expect(plan(["Class 10 Blue", "Class 10 Black"], "classes", []).map(r => r.abbr)).toEqual(["Class 10 Blue", "Class 10 Black"]);
    const t = plan(["Mr. Arun Roy", "Anita Rao", "Asha Rai"], "teachers", []).map(r => r.abbr);
    expect(new Set(t).size).toBe(3);
    expect(t[0]).toBe(teacherAbbr("Arun", "Roy"));
    expect(plan(["Social Science", "Sanskrit Sahitya", "Mathematics"], "subjects", []).map(r => r.abbr))
      .toEqual(["SS", "SSa", subjectAbbr("Mathematics")]);
  });
});
