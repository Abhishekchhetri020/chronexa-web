import { expect, test } from "vitest";
import { indexable } from "../css-index.postcss.js";

test("a list at the end of a selector becomes one selector for each part", () => {
  expect(indexable(".a :is(.b, .c)").replace(/\s*([(,])\s*/g, "$1")).toBe(".a :is(.b),.a :is(.c)");
  expect(indexable(":where(h1, #x, .y:hover) ").split(",").length).toBe(3);
});

test("anything whose weight or meaning could change is left alone", () => {
  for (const same of [
    ".a :is(.b, h2)",           // the parts weigh differently
    ".a :is(.b, .c .d)",
    ".a :is(.b:not(.c), .d)",
    ".a.b:is(.c, .d)",          // already filed under .a
    ":is(.a, .b) .c",           // the list is not at the end
    ".a:not(.b, .c)",
  ]) expect(indexable(same)).toBe(same);
});
