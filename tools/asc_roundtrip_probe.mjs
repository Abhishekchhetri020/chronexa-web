// Run with one or more unmodified aSc Classic exports. Prints counts only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const { window } = new JSDOM();
globalThis.window = window;
globalThis.DOMParser = window.DOMParser;
const { parseTimetableXml } = await import("../js/xml/parse_timetable_xml.js");
const { writeTimetableXml } = await import("../js/xml/write_timetable_xml.js");

function xmlStructure(node) {
  return [
    node.tagName,
    Object.fromEntries(Array.from(node.attributes, (attr) => [attr.name, attr.value])),
    Array.from(node.childNodes).flatMap((child) => {
      if (child.nodeType === 1) return [xmlStructure(child)];
      if (child.textContent.trim()) return [child.textContent];
      return [];
    }),
  ];
}

function timetableRoot(source) {
  const root = new DOMParser().parseFromString(source, "application/xml").documentElement;
  assert.equal(root.tagName, "timetable");
  return root;
}

const files = process.argv.slice(2);
for (const file of files.length ? files : ["docs/demo_sample-school.xml"]) {
  const source = readFileSync(file, "utf8");
  const imported = parseTimetableXml.parseText(source, file);
  const output = writeTimetableXml(imported, imported._meta.sourceText);
  const reimported = parseTimetableXml.parseText(output, file);

  const { _idx: sourceIndex, _meta: sourceMeta, ...before } = imported;
  const { _idx: outputIndex, _meta: outputMeta, ...after } = reimported;
  const beforeRoot = timetableRoot(source);
  const afterRoot = timetableRoot(output);
  assert.ok(JSON.stringify(xmlStructure(beforeRoot)) === JSON.stringify(xmlStructure(afterRoot)),
    "XML row, attribute or child data changed");
  assert.ok(JSON.stringify(before) === JSON.stringify(after), "The re-imported school model changed");

  const entityRows = [...beforeRoot.children].reduce((count, table) =>
    count + (table.tagName === "cards" ? 0 : table.children.length), 0);
  const timeOffRows = beforeRoot.querySelectorAll("[timeoff], timeoff").length;
  console.log(`${file}: ${before.cards.length} → ${after.cards.length} placements, ${entityRows} entity rows, ${timeOffRows} time-off rows; XML and model match`);
}
