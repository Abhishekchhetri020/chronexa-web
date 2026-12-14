import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { solve } from '../js/solver/csp_solver.js';
import { advancedViolations } from '../js/solver/advanced_violations.js';
import { checkPlacement } from '../js/solver/constraints.js';

// Cross-solver parity benchmark (R-parity): fixture tests/fixtures/parity-school.json
// (synthetic: 10 classes, 20 teachers, 6x8, divisions, doubles, tiered rooms,
// buildings, 31 relations). Gates: every solver places >=95% and has ZERO
// violations on Strict-importance relations. Normal-importance violations are
// reported per solver/relation (weighted disagreement surface).

const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/parity-school.json', import.meta.url), 'utf8'));
const totalCards = fixture.lessons.reduce(
  (acc, L) => acc + Math.max(1, Math.round((Number(L.periodsPerWeek) || 0) / (Number(L.periodsPerCard) || 1))), 0);
const strictTyps = [...new Set(fixture.relations.filter(r => r.importance === 'strict').map(r => r.typ))];
const normalTyps = [...new Set(fixture.relations.filter(r => r.importance !== 'strict').map(r => r.typ))];

function verify(school, assignment) {
  const s = structuredClone(school);
  s.cards = assignment;
  const byTyp = {};
  for (const v of advancedViolations(s)) byTyp[v.typ] = (byTyp[v.typ] || 0) + 1;
  // hard n_* check via checkPlacement (covers n_0 strict)
  let hardN = 0;
  for (const c of assignment) {
    if (checkPlacement(s, c.lessonId, c.day, c.period, c.classroomId).hard.length) hardN++;
  }
  return { byTyp, hardN };
}

function report(name, placed, ms, byTyp, hardN) {
  const strictBad = strictTyps.filter(t => (byTyp[t] || 0) > 0);
  console.log(`[parity] ${name}: placed=${placed}/${totalCards} (${(100 * placed / totalCards).toFixed(1)}%) time=${(ms / 1000).toFixed(1)}s hardN=${hardN}`);
  for (const t of [...strictTyps, ...normalTyps]) {
    const n = byTyp[t] || 0;
    console.log(`[parity]   ${t} (${strictTyps.includes(t) ? 'strict' : 'normal'}): ${n}`);
  }
  return strictBad;
}

async function solveWasm(page, school) {
  return page.evaluate(school => new Promise((resolve, reject) => {
    const worker = new Worker('/js/solver/wasm/cp_sat_worker.js', { type: 'module' });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('wasm solver did not finish')); }, 180_000);
    const finish = () => { clearTimeout(timeout); worker.terminate(); };
    worker.onerror = e => { finish(); reject(new Error(e.message)); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'done') { finish(); resolve(data.result); }
      if (data.type === 'error') { finish(); reject(new Error(data.message)); }
    };
    worker.postMessage({ type: 'solve', school, options: { timeLimitSec: 45, soft: true, seed: 99 } });
  }), school);
}

test('cross-solver parity: JS CSP vs WASM CP-SAT on synthetic fixture', async ({ page }) => {
  test.setTimeout(420_000);
  await page.goto('/');

  // JS CSP (in-process)
  const t0 = Date.now();
  const jsSchool = structuredClone(fixture);
  const jsResult = solve(jsSchool, { timeLimitSec: 60, seed: 7 });
  const jsMs = Date.now() - t0;
  const jsPlaced = jsResult.assignment.length;
  const jsV = verify(fixture, jsResult.assignment);
  const jsBad = report('JS-CSP', jsPlaced, jsMs, jsV.byTyp, jsV.hardN);
  expect(jsPlaced / totalCards).toBeGreaterThanOrEqual(0.95);
  expect(jsBad, `JS strict violations in: ${jsBad.join(', ')}`).toHaveLength(0);
  expect(jsV.hardN).toBe(0);

  // WASM CP-SAT (worker)
  const t1 = Date.now();
  const wasmResult = await solveWasm(page, structuredClone(fixture));
  expect(wasmResult.stats.unenforcedRelations || []).not.toContain('a_64');
  const wasmMs = Date.now() - t1;
  const wasmPlaced = wasmResult.assignment.length;
  const wasmV = verify(fixture, wasmResult.assignment);
  const wasmBad = report('WASM', wasmPlaced, wasmMs, wasmV.byTyp, wasmV.hardN);
  expect(wasmPlaced / totalCards).toBeGreaterThanOrEqual(0.95);
  expect(wasmBad, `WASM strict violations in: ${wasmBad.join(', ')}`).toHaveLength(0);
  expect(wasmV.hardN).toBe(0);
});
