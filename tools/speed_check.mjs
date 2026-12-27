// Measures how long the main actions take on the built app (npm run build first).
// Usage: node tools/speed_check.mjs [dist folder] [runs]
// "ready" = click until the new screen is drawn. Counts matter as much as
// times: they stay the same on a busy computer.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const root = path.resolve(process.argv[2] || "dist");
const runs = Number(process.argv[3] || 3);
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html", ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml" };
const server = http.createServer((req, res) => {
  let file = path.join(root, decodeURIComponent(req.url.split("?")[0]));
  if (file.endsWith("/")) file += "index.html";
  fs.readFile(file, (err, data) => {
    res.writeHead(err ? 404 : 200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;

const rail = name => `[...document.querySelectorAll("#woven-rail button")].find(b => b.textContent.trim() === "${name}").click()`;
const ACTIONS = [
  ["Open the sample", `[...document.querySelectorAll("button,a")].find(b => /sample/i.test(b.textContent)).click()`, "#editor-root .chrx-row:not(.chrx-row-head)"],
  ["School", rail("School")], ["Teachers", rail("Teachers")], ["Classes", rail("Classes")],
  ["Lessons", rail("Lessons")], ["Rules", rail("Rules")], ["Reports", rail("Reports")],
  ["Print", rail("Print")], ["Back to timetable", rail("Timetable")],
  ["Light or dark", `document.documentElement.dataset.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"`],
];
const results = Object.fromEntries(ACTIONS.map(([name]) => [name, []]));
const browser = await chromium.launch();
for (let run = 0; run < runs; run++) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForTimeout(1200);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  const read = async () => Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(m => [m.name, m.value]));
  for (const [name, action, waitFor] of ACTIONS) {
    const before = await read();
    const ready = await page.evaluate(async ([code, sel]) => {
      const start = performance.now();
      (0, eval)(code);
      while (sel && !document.querySelector(sel) && performance.now() - start < 15000) await new Promise(r => setTimeout(r, 5));
      await new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
      return performance.now() - start;
    }, [action, waitFor]);
    await page.waitForTimeout(waitFor ? 1500 : 400);
    const after = await read();
    const ms = key => (after[key] - before[key]) * 1000;
    results[name].push([ready, ms("TaskDuration"), ms("ScriptDuration"), ms("RecalcStyleDuration"), ms("LayoutDuration"),
      after.RecalcStyleCount - before.RecalcStyleCount, after.LayoutCount - before.LayoutCount]);
  }
  await context.close();
}
await browser.close();
server.close();
const middle = list => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
console.log("action               ready  work  script  style  layout  (style passes, layout passes)");
for (const [name, rows] of Object.entries(results)) {
  const m = rows[0].map((_, i) => Math.round(middle(rows.map(r => r[i]))));
  console.log(name.padEnd(19), ...m.slice(0, 5).map(n => String(n).padStart(6)), `  ${m[5]}, ${m[6]}`);
}
