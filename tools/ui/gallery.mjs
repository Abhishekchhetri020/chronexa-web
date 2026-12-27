// Screenshots of every main screen. node tools/ui/gallery.mjs PORT OUTDIR [name,name] [WIDTHxHEIGHT] [light|dark]
import { chromium } from "@playwright/test";
import fs from "node:fs";
const [port, out, only = "", size = "1440x900", theme = "light"] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
fs.mkdirSync(out, { recursive: true });
const pg = (k, d) => p => p.evaluate(([k, d]) => window.ChrxPages.open(k, d), [k, d]);
const ev = (n, d) => p => p.evaluate(([n, d]) => window.dispatchEvent(new CustomEvent(n, { detail: d || {} })), [n, d]);
const ent = k => p => p.evaluate(k => window["Entity" + k].open(), k);
const S = {
  week: async () => {}, picked: p => p.locator("#editor-root .chrx-vkarta").nth(40).click(),
  teachersview: p => p.evaluate(() => [...document.querySelectorAll("button")].find(b => b.innerText.trim() === "Teachers" && b.offsetParent)?.click()),
  start: pg("start"), classes: pg("classes"), teachers: pg("teachers"), subjects: pg("subjects"), classrooms: pg("classrooms"), lessons: pg("lessons"),
  bells: pg("bells"), rules: pg("rules"), check: pg("check"), cover: pg("substitutions"), reports: pg("reports"), help: pg("help"), print: pg("print"),
  generate: ev("app:generate"), stats: ev("app:statistics"), advisor: ev("app:advisor"), export: ev("app:export-dialog"), publish: ev("app:publish-timetable"),
  history: ev("app:open-version-history"), params: ev("app:solver-params"), palette: p => p.keyboard.press("Control+k"),
  dteachers: ent("Teachers"), dclasses: ent("Classes"), dsubjects: ent("Subjects"), dlessons: ent("Lessons"), drelations: ent("Relations"),
};
const want = only ? only.split(",") : ["landing", ...Object.keys(S)];
const b = await chromium.launch();
const fresh = async () => {
  const p = await b.newPage({ viewport: { width, height }, serviceWorkers: "block", hasTouch: width < 600 }); p.setDefaultTimeout(8000); p.on("pageerror", e => console.log("PAGEERROR", e.message));
  await p.addInitScript(t => { try { localStorage.setItem("chronexa.theme", t); } catch {} addEventListener("DOMContentLoaded", () => document.documentElement.dataset.theme = t); }, theme);
  await p.goto(`http://localhost:${port}/`); await p.waitForFunction(() => window.APP && window.SolverUI && window.Editor); return p;
};
for (const n of want) {
  const p = await fresh();
  try {
    if (n === "landing") { await p.waitForTimeout(1500); await p.screenshot({ path: `${out}/landing-full.png`, fullPage: true }); }
    else { await p.locator("#cta-landing-demo").click(); await p.locator("#editor-root .chrx-vkarta").first().waitFor(); await p.waitForTimeout(600); await S[n](p); await p.waitForTimeout(1300); }
    await p.screenshot({ path: `${out}/${n}.png` });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 1) console.log(n, "SIDEWAYS SCROLL", over);
  } catch (e) { console.log("FAIL", n, e.message.split("\n")[0]); }
  await p.close();
}
await b.close();
