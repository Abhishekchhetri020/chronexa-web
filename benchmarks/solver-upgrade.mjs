// Synthetic inputs only. Run against a previous checkout by copying this file.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { launchSchoolXml } from '../tests/fixtures/launch-school.js';
import { solve } from '../js/solver/csp_solver.js';
import { checkPlacement } from '../js/solver/constraints.js';
globalThis.DOMParser = new JSDOM().window.DOMParser;
const { parseTimetableXml } = await import('../js/xml/parse_timetable_xml.js');
const read = name => JSON.parse(readFileSync(new URL(name+'.json', import.meta.url)));
for (const [name, make] of Object.entries({
  large: () => parseTimetableXml.parseText(launchSchoolXml(), 'synthetic.xml'),
  overload: () => read('large_school'),
  realistic: () => read('large_school_realistic'),
  medium: () => read('medium_school'),
})) {
  if (process.argv[2] && !process.argv.slice(2).includes(name)) continue;
  const school = make();
  school.cards = [];
  const result = solve(school, { seed: 7, timeLimitSec: 15, mode:'generate', generatorMode:'rebuild', optimizeQuality:true });
  school.cards = result.assignment;
  const hard = school.cards.flatMap(c => checkPlacement(school,c.lessonId,c.day,c.period,c.classroomId,c).hard);
  const stats = result.stats;
  console.log(JSON.stringify({ name, status:result.status, ...stats, verifiedHard:hard.length, example:hard[0], reason:result.capacityIssues?.[0] }));
  if (hard.length || (name === 'overload' ? !stats.unplaced : stats.unplaced || !stats.placed)) process.exitCode = 1;
}
