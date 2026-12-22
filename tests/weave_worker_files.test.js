// Weave's worker is copied into the site unbundled, from a fixed list. A solver
// file missing from it stops Weave from starting, and "Best" quietly returns
// its two-second draft instead.
import { expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

it("copies every file the Weave worker imports", () => {
  const listed = new Set(fs.readFileSync("vite.config.js", "utf8").match(/js\/solver\/[\w./-]+\.m?js/g));
  const seen = new Set(), queue = ["js/solver/wasm/cp_sat_worker.js"], missing = [];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!file.startsWith("js/solver/wasm/") && !listed.has(file)) missing.push(file);
    if (!fs.existsSync(file)) continue;
    for (const [, spec] of fs.readFileSync(file, "utf8").matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g))
      if (!spec.includes("/dist/")) queue.push(path.posix.join(path.posix.dirname(file), spec.split("?")[0]));
  }
  expect(seen.size).toBeGreaterThan(10);
  expect(missing).toEqual([]);
});
