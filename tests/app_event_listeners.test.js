// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";

const appEvent = /["'`](app:[\w-]+)["'`]/.source;
// UI actions use direct DOM events, dispatch helpers, or event names in
// declarative control definitions (e.g. SchoolToolbar and ShellV3).
const dispatcher = new RegExp(
  String.raw`(?:\b(?:CustomEvent|Event|fire\w*|dispatch)\(\s*|\b(?:event|fire):\s*)` + appEvent,
  "g",
);
const listener = new RegExp(String.raw`\.addEventListener\(\s*` + appEvent, "g");

test("every app:* event dispatched by the UI has a listener", () => {
  const sources = ["index.html", ...["js", "src"].flatMap(directory =>
    readdirSync(directory, { recursive: true })
      .filter(file => /\.[cm]?[jt]sx?$/.test(file) && !file.includes("__tests__/"))
      .map(file => `${directory}/${file}`),
  )];
  const dispatches = new Map();
  const listeners = new Set();

  for (const file of sources) {
    const source = readFileSync(file, "utf8")
      .replace(/^[ \t]*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gm, "");
    for (const [, event] of source.matchAll(dispatcher)) {
      if (!dispatches.has(event)) dispatches.set(event, new Set());
      dispatches.get(event).add(file);
    }
    for (const [, event] of source.matchAll(listener)) listeners.add(event);
  }

  const unhandled = [...dispatches]
    .filter(([event]) => !listeners.has(event))
    .map(([event, files]) => `${event} in ${[...files].join(", ")}`)
    .sort();
  expect(dispatches.size).toBeGreaterThan(0);
  expect(unhandled).toEqual([]);
});
