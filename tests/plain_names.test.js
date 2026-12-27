import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

// What visitors read names no other product and links to no code page.
// Lines that only recognise such a name inside an opened file are fine.
const files = ["index.html", "substitution.html", "manifest.json"];
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (!/__tests__|wasm/.test(f.name)) walk(p); }
    else if (p.endsWith(".js")) files.push(p);
  }
})("js");
const comment = /^\s*(\/\/|\*|\/\*)/;
const recognises = /\.test\(|const (bad|isPh|isPlaceholder)|0x61/;

describe("plain names", () => {
  it("shows no other timetable product and no code page", () => {
    const found = [];
    for (const f of files) fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      const text = line.replace(/(^|\s)\/\/ .*$/, "").replace(/\/\*.*?\*\//g, "");
      if (comment.test(line) || recognises.test(line)) return;
      if (/\baSc\b|EduPage|github\.com/.test(text)) found.push(`${f}:${i + 1} ${line.trim().slice(0, 100)}`);
    });
    expect(found).toEqual([]);
  });
});
