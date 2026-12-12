import { test, expect } from '@playwright/test';
import { advancedViolations } from '../js/solver/advanced_violations.js';
import { reserveSpaceViolations } from '../js/solver/relaxed_report.js';

// R3: Best mode (WASM CP-SAT) must honour the n_* basics it already encoded
// plus the newly encoded advanced types (a_0, a_7, a_10, a_22, a_32, a_36,
// a_71, a_72, a_81, a_84, a_85, n_19). Each fixture solves through the real
// worker and then verifies the placement with the JS verifier.

function baseSchool() {
  return {
    daysPerWeek: 3,
    bell: { periods: [1, 2, 3, 4, 5].map(index => ({ index, isTeaching: true })) },
    bells: [], teachers: [{ id: 'ta' }, { id: 'tb' }],
    classes: [{ id: 'ca' }, { id: 'cb' }],
    classrooms: [
      { id: 'r1', buildingId: 'b1' }, { id: 'r2', buildingId: 'b2' },
      { id: 'r3', buildingId: 'b1' },
    ],
    subjects: [{ id: 'a' }, { id: 'b' }],
    lessons: [
      { id: 'A', subjectId: 'a', teacherIds: ['ta'], classIds: ['ca'], periodsPerWeek: 3 },
      { id: 'B', subjectId: 'b', teacherIds: ['tb'], classIds: ['cb'], periodsPerWeek: 3 },
    ],
    relations: [], cards: [], settings: {},
  };
}

async function solveWasm(page, school, { soft = false, timeLimitSec = 8 } = {}) {
  return page.evaluate(({ school, opts }) => new Promise((resolve, reject) => {
    const worker = new Worker('/js/solver/wasm/cp_sat_worker.js', { type: 'module' });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('solver did not finish')); }, 90_000);
    const finish = () => { clearTimeout(timeout); worker.terminate(); };
    worker.onerror = e => { finish(); reject(new Error(e.message)); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'done') { finish(); resolve(data.result); }
      if (data.type === 'error') { finish(); reject(new Error(data.message)); }
    };
    worker.postMessage({ type: 'solve', school, options: { timeLimitSec: opts.timeLimitSec, soft: opts.soft, seed: 4242 } });
  }), { school, opts: { soft, timeLimitSec } });
}

function verifyNoViolations(school, result, typ) {
  school.cards = result.assignment;
  const vs = advancedViolations(school).filter(v => v.typ === typ);
  expect(vs, `${typ} violations: ${JSON.stringify(vs)}`).toHaveLength(0);
}

test('a_0 strict: class runs on at most param1 days', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.relations = [{ typ: 'a_0', subjectids: ['a'], classids: ['ca'], param1: 2, importance: 'strict' }];
  const result = await solveWasm(page, school);
  expect(result.assignment.filter(c => c.lessonId === 'A')).toHaveLength(3);
  verifyNoViolations(school, result, 'a_0');
});

test('a_10 strict: at most param1 periods per day', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.relations = [{ typ: 'a_10', subjectids: ['a'], classids: ['ca'], param1: 1, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_10');
});

test('a_7 strict: same period on at most param1 days', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.lessons[0].periodsPerWeek = 4;
  school.relations = [{ typ: 'a_7', subjectids: ['a'], classids: ['ca'], param1: 2, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_7');
});

test('a_22 strict: B does not immediately follow A (param1=0)', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.lessons[1].classIds = ['ca']; // same class bucket as A
  school.relations = [{ typ: 'a_22', subjectids: ['a', 'b'], classids: ['ca'], param1: 0, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_22');
});

test('a_32 strict: no starts on banned period 1', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.relations = [{ typ: 'a_32', subjectids: ['a'], classids: ['ca'], param1: 0, importance: 'strict', positions: [1] }];
  const result = await solveWasm(page, school);
  for (const c of result.assignment.filter(c => c.lessonId === 'A')) {
    expect(c.period).not.toBe(1);
  }
  verifyNoViolations(school, result, 'a_32');
});

test('a_36 weighted: at least 2 cards share one period', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.lessons[0].periodsPerWeek = 2;
  school.lessons[1].periodsPerWeek = 2;
  school.relations = [{ typ: 'a_36', param1: 2, importance: 'strict' }];
  const result = await solveWasm(page, school, { soft: true, timeLimitSec: 30 });
  expect(result.assignment).toHaveLength(4);
  verifyNoViolations(school, result, 'a_36');
});

test('a_84 strict: no run longer than param1 for the teacher', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.lessons[0].periodsPerWeek = 4;
  school.relations = [{ typ: 'a_84', subjectids: ['a'], classids: ['ca'], param1: 2, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_84');
});

test('a_81 strict: no classroom change within a day (param1=0)', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  Object.assign(school.lessons[0], { requiredRoomIds: ['r1', 'r2'] });
  school.relations = [{ typ: 'a_81', subjectids: ['a'], classids: ['ca'], param1: 0, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_81');
});

test('a_85 strict: no building change within a day (param1=0)', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  Object.assign(school.lessons[0], { requiredRoomIds: ['r1', 'r2'] });
  school.relations = [{ typ: 'a_85', subjectids: ['a'], classids: ['ca'], param1: 0, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_85');
});

test('a_71 strict: at most param1 emergency-room periods', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  Object.assign(school.lessons[0], {
    requiredRoomIds: ['r1', 'r2'],
    roomTiers: { r1: 'emergency', r2: 'normal' },
  });
  school.relations = [{ typ: 'a_71', subjectids: ['a'], classids: ['ca'], param1: 1, importance: 'strict' }];
  const result = await solveWasm(page, school);
  verifyNoViolations(school, result, 'a_71');
});

test('a_72 weighted: at least param1 optimal-room periods', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  Object.assign(school.lessons[0], {
    requiredRoomIds: ['r1', 'r2'],
    roomTiers: { r1: 'optimal', r2: 'normal' },
    periodsPerWeek: 3,
  });
  school.relations = [{ typ: 'a_72', subjectids: ['a'], classids: ['ca'], param1: 2, importance: 'strict' }];
  const result = await solveWasm(page, school, { soft: true, timeLimitSec: 30 });
  verifyNoViolations(school, result, 'a_72');
});

test('n_19 strict: reserve space keeps free slots for reserved demand', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.lessons[0].periodsPerWeek = 2;
  school.relations = [{ typ: 'n_19', subjectids: ['a'], classids: ['ca'], totalPeriods: 12, importance: 'strict' }];
  const result = await solveWasm(page, school, { soft: true, timeLimitSec: 30 });
  school.cards = result.assignment;
  expect(reserveSpaceViolations(school)).toHaveLength(0);
});

test('unsupported advanced type is reported, not silently ignored', async ({ page }) => {
  await page.goto('/');
  const school = baseSchool();
  school.relations = [{ typ: 'a_6', subjectids: ['a'], classids: ['ca'], param1: 2 }];
  const result = await solveWasm(page, school);
  expect(result.stats.unenforcedRelations).toContain('a_6');
  expect(result.stats.unenforcedNote).toContain('Not enforced by Best mode');
});
