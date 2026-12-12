// Post-placement solver. One marked lesson (all its occurrences) is one
// section. Keep the roster separate from imported explicit studentIds.
import { cardsByLesson, occurrenceSpan, unplacedCardCount } from "./card_patterns.js";

export const seminarRules = {
  a_2: "Same seminar group",
  a_35: "Same seminar teacher",
  a_44: "Seminar A in an earlier term than B",
  a_45: "Seminar A in the same or an earlier term than B",
  a_46: "Seminars in the same term",
  a_47: "Seminars in different terms",
  a_52: "Minimum seminars per student",
  a_53: "Maximum seminars per student",
  a_62: "Different seminar teachers",
  a_65: "Require one of the selected seminar teachers",
  a_66: "Exclude selected seminar teachers",
};

export function sectionCapacity(l) {
  const value = Number(l.maxstudents ?? l.maxStudents ?? l._capacityRaw);
  return Number.isInteger(value) && value > 0 ? value : Infinity;
}

const intersects = (a, b) => a.some(x => b.includes(x));
const eligible = (l, s) => !s.classId || !l.classIds?.length || l.classIds.includes(s.classId);
export const studentName = s => [s.firstName, s.lastName].filter(Boolean).join(" ") || s.name || s.id;

// Empty bit fields mean every week/term. Expand only the slices present
// in the file so that gaps are counted separately for each teaching day.
function slices(school, key) {
  const defs = new Map((school[key + "Defs"] || []).map(d => [d.id, d.bits ?? d[key]]));
  const raw = (l, c) => c[key] || defs.get(l[key + "DefId"]) || l[key] || "";
  const indices = bits => [...new Set(String(bits).split(",").flatMap(mask =>
    [...mask].flatMap((b, i) => b === "1" ? [i] : [])))];
  let n = 1;
  for (const bits of [...defs.values(), ...(school.cards || []).map(c => c[key]), ...(school.lessons || []).map(l => l[key])]) {
    if (bits) n = Math.max(n, ...indices(bits).map(i => i + 1));
  }
  const all = Array.from({ length: n }, (_, i) => i);
  return (l, c) => {
    const active = indices(raw(l, c));
    return active.length ? active : all;
  };
}

function model(school) {
  const weeks = slices(school, "weeks"), terms = slices(school, "terms");
  const cards = cardsByLesson(school.cards);
  const groups = new Map((school.groups || []).map(g => [g.id, g]));
  const breaks = new Set((school.bell?.periods || []).filter(p => p.isTeaching === false).map(p => p.index));
  const sections = [], regular = [];
  for (const l of school.lessons || []) {
    const placed = (cards.get(l.id) || []).filter(c => c.day != null && c.period != null);
    const slots = [], active = new Set();
    for (const c of placed) {
      for (const t of terms(l, c)) {
        active.add(t);
        for (const w of weeks(l, c)) {
          for (let i = 0; i < occurrenceSpan(l, c); i++) slots.push([`${t}/${w}/${c.day}`, Number(c.period) + i]);
        }
      }
    }
    const row = { l, slots, terms: [...active], capacity: sectionCapacity(l), count: 0,
      ready: placed.length > 0 && !unplacedCardCount(l, placed) };
    (l.seminarGroup ? sections : regular).push(row);
  }
  const choices = new Map();
  for (const e of school.studentSubjects || []) {
    if (!choices.has(e.studentId)) choices.set(e.studentId, new Set());
    choices.get(e.studentId).add(e.subjectId);
  }
  const rules = (school.relations || []).filter(r => r && !r.disabled && Object.hasOwn(seminarRules, r.typ));
  const people = (school.students || []).map(s => {
    const subjects = [...(choices.get(s.id) || [])];
    const base = regular.filter(({ l }) => {
      if (l.studentIds?.length) return l.studentIds.includes(s.id);
      const gs = (l.groupIds || []).map(id => groups.get(id)).filter(Boolean);
      if (gs.some(g => g.studentIds?.includes(s.id))) return true;
      if (!eligible(l, s)) return false;
      if (s.classId && l.classIds?.includes(s.classId) && (!l.groupIds?.length ||
        gs.some(g => g.entireClass || g.divisionTag === 0))) return true;
      return subjects.includes(l.subjectId) && !gs.some(g => g.studentIds?.length);
    });
    return { s, subjects, base, rules: rules.filter(r => !r.classids?.length || r.classids.includes(s.classId)) };
  });
  return { people, sections, breaks, maxGaps: school.seminarMaxGaps };
}

function violates(r, plan, partial) {
  const a = plan.filter(x => !r.subjectids?.length || r.subjectids.includes(x.l.subjectId));
  const teachers = a.map(x => x.l.teacherIds || []);
  const pairs = fn => a.some((x, i) => a.slice(i + 1).some(y => fn(x, y)));
  switch (r.typ) {
    case "a_2": return new Set(a.map(x => String(x.l.seminarGroup))).size > 1;
    case "a_35": return a.length > 1 && !teachers[0].some(id => teachers.every(ids => ids.includes(id)));
    case "a_44": case "a_45":
      return a.some(x => plan.some(y => r.subject2ids?.includes(y.l.subjectId) &&
        Math.max(...x.terms) + (r.typ === "a_44" ? 1 : 0) > Math.min(...y.terms)));
    case "a_46": return a.length > 1 && !a[0].terms.some(t => a.every(x => x.terms.includes(t)));
    case "a_47": return pairs((x, y) => intersects(x.terms, y.terms));
    case "a_52": return !partial && a.length < Number(r.param1);
    case "a_53": return a.length > Number(r.param1);
    case "a_62": return pairs((x, y) => intersects(x.l.teacherIds || [], y.l.teacherIds || []));
    case "a_65": return teachers.some(ids => !intersects(ids, r.teacherids || []));
    case "a_66": return teachers.some(ids => intersects(ids, r.teacherids || []));
  }
}

// Called both during search and on saved rosters after card/rule edits.
// A later course can fill a gap or satisfy a minimum, so defer those checks.
function problems(m, p, plan, partial = false) {
  const errors = [];
  const days = new Map();
  for (const x of [...p.base, ...plan]) {
    for (const [day, period] of x.slots) {
      if (!days.has(day)) days.set(day, new Set());
      const occupied = days.get(day);
      if (occupied.has(period) && x.l.seminarGroup) errors.push("clash");
      occupied.add(period);
    }
  }
  if (!partial && m.maxGaps != null && m.maxGaps !== "") {
    for (const periods of days.values()) {
      let gaps = 0;
      for (let i = Math.min(...periods); i < Math.max(...periods); i++) {
        if (!periods.has(i) && !m.breaks.has(i)) gaps++;
      }
      if (gaps > m.maxGaps) errors.push("gaps");
    }
  }
  for (const r of p.rules) if (violates(r, plan, partial)) errors.push(r.typ);
  return [...new Set(errors)];
}

const labels = { ...seminarRules, clash: "Timetable clash", gaps: "Daily gap limit exceeded",
  full: "Section capacity exceeded", missing: "No assigned section", duplicate: "Multiple sections",
  invalid: "Ineligible or unplaced section", stale: "Student or choice removed" };

function plansFor(m, p) {
  const options = p.subjects.map(id => m.sections.filter(x =>
    x.l.subjectId === id && x.ready && eligible(x.l, p.s) && !problems(m, p, [x], true).length))
    .filter(rows => rows.length).sort((a, b) => a.length - b.length);
  const plans = [];
  let budget = 4096;
  // Enumerate complete plans before partial ones. If every seat is
  // unlimited, smaller plans cannot help another student.
  function visit(i, plan, skips) {
    if (--budget < 0) return;
    if (i + skips === options.length) {
      if (!problems(m, p, plan).length) plans.push(plan);
      return;
    }
    for (const x of options[i]) {
      const next = [...plan, x];
      if (!problems(m, p, next, true).length) visit(i + 1, next, skips);
      if (budget < 0) return;
    }
    if (skips) visit(i + 1, plan, skips - 1);
  }
  const unlimited = options.every(rows => rows.every(x => x.capacity === Infinity));
  for (let skips = 0; skips <= options.length && budget > 0; skips++) {
    visit(0, [], skips);
    if (unlimited && plans.length) break;
  }
  return { ...p, plans, limited: budget < 0, plan: [] };
}

function setPlan(p, plan) {
  for (const x of p.plan) x.count--;
  p.plan = plan;
  for (const x of plan) x.count++;
}

const load = plan => plan.reduce((n, x) => n + x.count, 0);
function ranked(p) {
  return p.plans.filter(plan => plan.every(x => x.count < x.capacity))
    .sort((a, b) => b.length - a.length || load(a) - load(b));
}

function reason(m, p, id) {
  const options = m.sections.filter(x => x.l.subjectId === id && eligible(x.l, p.s));
  if (!options.length) return "No eligible section";
  if (!options.some(x => x.ready)) return "Section not fully scheduled";
  const reasons = new Set();
  for (const x of options.filter(x => x.ready)) {
    if (x.count >= x.capacity) reasons.add("Section full");
    for (const key of problems(m, p, [...p.plan, x])) reasons.add(labels[key]);
  }
  if (p.limited) reasons.add("Search limit reached");
  if (!reasons.size) reasons.add("Available now, run assignment again");
  return [...reasons].join(" / ");
}

export function assignSeminars(school) {
  const m = model(school);
  const people = m.people.filter(p => p.subjects.length).map(p => plansFor(m, p));
  // Place the least flexible students first. Prefer the smallest sections
  // among equally complete plans (minimum increase in sum of squares).
  people.sort((a, b) => a.plans.length - b.plans.length);
  for (const p of people) setPlan(p, ranked(p)[0] || []);

  // Repair capacity bottlenecks by moving an earlier student to another
  // equally complete plan. Never give up an existing student's seat count.
  for (const p of people) {
    if (!p.plans.some(plan => plan.length > p.plan.length)) continue;
    const old = p.plan;
    setPlan(p, []);
    let best = ranked(p)[0] || old;
    let attempts = 0;
    const wanted = new Set(p.plans.filter(plan => plan.length > best.length).flat());
    for (const q of people) {
      if (q === p || !q.plan.some(x => wanted.has(x))) continue;
      if (++attempts > 128) { p.limited = true; break; }
      const prev = q.plan;
      setPlan(q, []);
      const candidate = ranked(p).find(plan => plan.length > best.length);
      if (candidate) {
        setPlan(p, candidate);
        const other = ranked(q).find(plan => plan.length >= prev.length);
        setPlan(p, []);
        if (other) { setPlan(q, other); best = candidate; break; }
      }
      setPlan(q, prev);
    }
    setPlan(p, best);
  }
  for (const p of people) {
    const old = p.plan;
    setPlan(p, []);
    const next = ranked(p)[0];
    setPlan(p, next && (next.length > old.length || (next.length === old.length && load(next) < load(old))) ? next : old);
  }
  const rosters = new Map(m.sections.map(x => [x.l.id, []]));
  const unassigned = [];
  for (const p of people) {
    for (const x of p.plan) rosters.get(x.l.id).push(p.s.id);
    for (const id of p.subjects) {
      if (!p.plan.some(x => x.l.subjectId === id)) {
        unassigned.push({ studentId: p.s.id, subjectId: id, reason: reason(m, p, id) });
      }
    }
  }
  return { rosters, unassigned, limited: people.some(p => p.limited) };
}

// A balance suggestion is advisory: the main Verification panel treats
// every advanced violation as hard, so only the roster review requests it.
export function seminarViolations(school, { reviewBalance = false } = {}) {
  if (!school?.lessons?.some(l => l.seminarGroup) || !school.students?.length) return [];
  const m = model(school), out = [];
  function add(typ, sections, who) {
    out.push({ typ, label: labels[typ], message: who + " — " + labels[typ],
      lessonIds: sections.map(x => x.l.id), importance: "strict" });
  }
  const students = new Map(m.people.map(p => [p.s.id, p]));
  for (const x of m.sections) {
    const ids = x.l.seminarStudentIds || [];
    x.count = ids.length;
    if (ids.length > x.capacity) add("full", [x], x.l.id);
    for (const id of ids) {
      if (!students.get(id)?.subjects.includes(x.l.subjectId)) add("stale", [x], id);
    }
  }
  for (const p of m.people) {
    const plan = m.sections.filter(x => x.l.seminarStudentIds?.includes(p.s.id));
    if (!plan.length && !p.subjects.length) continue;
    const name = studentName(p.s);
    for (const id of p.subjects) {
      const all = m.sections.filter(x => x.l.subjectId === id);
      const chosen = plan.filter(x => x.l.subjectId === id);
      if (chosen.length !== 1) {
        add(chosen.length ? "duplicate" : "missing", all, name + " · " + id);
        if (!chosen.length) out.at(-1).message += " (" + reason(m, { ...p, plan }, id) + ")";
      }
    }
    for (const x of plan) if (!eligible(x.l, p.s) || !x.ready) add("invalid", [x], name);
    for (const key of problems(m, p, plan)) add(key, plan.length ? plan : m.sections, name);
    if (reviewBalance) {
      for (const x of plan) {
        const target = m.sections.find(y => y.l.subjectId === x.l.subjectId && y.ready &&
          y.count < y.capacity && x.count > y.count + 1 && eligible(y.l, p.s) &&
          !problems(m, p, plan.map(row => row === x ? y : row)).length);
        if (target) out.push({ typ: "balance", message: name + " could move from " + x.l.id + " to " + target.l.id + " to balance sizes." });
      }
    }
  }
  return out;
}
