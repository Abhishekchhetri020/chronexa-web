// Seeded random small schools, for tests that try to break the app.
// Invented names only: no real people, no real schools.

export function rng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const api = {
    next,
    int: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p = 0.5) => next() < p,
    shuffle: (list) => {
      const a = list.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
  };
  return api;
}

const FIRST = ["Asha", "Bala", "Chetan", "Dolly", "Esha", "Farid", "Gita", "Hari", "Ila", "Jatin", "Kamal", "Lata", "Manu", "Neha", "Om", "Pari", "Qadir", "Ritu", "Sita", "Tara", "Uma", "Vikram", "Wila", "Yash", "Zoya"];
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const SUBJECTS = ["Maths", "English", "Science", "History", "Art", "Music", "Hindi", "Games", "Craft", "Civics"];

const pickSome = (r, list, lo, hi) => r.shuffle(list).slice(0, lo + r.int(Math.max(1, hi - lo + 1)));

/** A small, valid school object shaped like the app's SchoolData. */
export function makeRandomSchool(seed, opts = {}) {
  const r = rng(seed);
  const days = opts.days ?? (1 + r.int(6));
  const periodsPerDay = opts.periods ?? (1 + r.int(12));
  const nT = opts.teachers ?? (1 + r.int(5));
  const nC = opts.classes ?? (1 + r.int(4));
  const nS = opts.subjects ?? (1 + r.int(5));
  const nR = opts.rooms ?? r.int(4);

  const periods = Array.from({ length: periodsPerDay }, (_, i) => ({
    index: i + 1, label: "P" + (i + 1),
    startMin: 480 + i * 45, endMin: 480 + i * 45 + 40,
    isTeaching: !(periodsPerDay > 4 && i === 2 && r.chance(0.3)),
  }));

  const teachers = Array.from({ length: nT }, (_, i) => ({
    id: `t${i + 1}`, name: `${FIRST[(seed + i * 7) % FIRST.length]} ${LETTERS[(i + seed) % LETTERS.length]}${LETTERS[(i * 3 + seed) % LETTERS.length]}`,
    abbr: `${LETTERS[(i + seed) % LETTERS.length]}${LETTERS[(i * 3 + seed) % LETTERS.length]}`,
  }));
  const classes = Array.from({ length: nC }, (_, i) => ({ id: `c${i + 1}`, name: `${i + 1}${LETTERS[(i + seed) % LETTERS.length]}` }));
  const subjects = Array.from({ length: nS }, (_, i) => ({ id: `s${i + 1}`, name: SUBJECTS[(i + seed) % SUBJECTS.length] }));
  const classrooms = Array.from({ length: nR }, (_, i) => ({ id: `r${i + 1}`, name: "Room " + (i + 1) }));

  const groups = [];
  for (const c of classes) {
    if (r.chance(0.4)) groups.push({ id: `g_${c.id}`, classId: c.id, name: "Entire class", entireClass: true, divisionTag: 0 });
    if (r.chance(0.3)) groups.push({ id: `g_${c.id}_a`, classId: c.id, name: "Group A", entireClass: false, divisionTag: 1 });
  }

  const lessons = [];
  const nL = (!classes.length || !subjects.length || !teachers.length) ? 0 : (opts.lessons ?? (1 + r.int(6)));
  for (let i = 0; i < nL; i++) {
    const cls = [r.pick(classes).id];
    if (r.chance(0.15)) cls.push(r.pick(classes).id);
    const ts = r.chance(0.15) ? [r.pick(teachers).id, r.pick(teachers).id] : [r.pick(teachers).id];
    const ownGroups = groups.filter((g) => cls.includes(g.classId) && r.chance(0.3)).map((g) => g.id);
    const psw = 1 + r.int(Math.max(1, Math.min(days * periodsPerDay, 5)));
    const span = r.chance(0.25) && psw >= 2 ? 2 : 1;
    const lesson = {
      id: `l${i + 1}`,
      subjectId: r.pick(subjects).id,
      classIds: [...new Set(cls)],
      teacherIds: [...new Set(ts)],
      groupIds: ownGroups,
      periodsPerWeek: span === 2 ? psw + (psw % 2) : psw,
      periodsPerCard: span,
      lessonLength: span,
    };
    if (span > 1) lesson.isLabDouble = true;
    if (r.chance(0.2)) {
      // A pattern must add up to the weekly count, and says the card lengths.
      lesson.cardPatterns = [[1, 1, 2]];
      lesson.periodsPerWeek = 4;
      lesson.periodsPerCard = 1;
      lesson.lessonLength = 1;
      delete lesson.isLabDouble;
    }
    if (r.chance(0.2)) lesson.preferredRoomId = classrooms.length ? r.pick(classrooms).id : undefined;
    lessons.push(lesson);
  }

  const cards = [];
  const slots = [];
  for (let d = 0; d < days; d++) for (const p of periods) slots.push([d, p.index]);
  for (const l of lessons) {
    const span = l.periodsPerCard || 1;
    const blocks = l.cardPatterns ? l.cardPatterns[0] : Array.from({ length: Math.max(1, Math.round(l.periodsPerWeek / span)) }, () => span);
    for (const each of blocks) {
      const pick = r.pick(slots);
      if (!pick) break;
      const card = { lessonId: l.id, day: pick[0], period: pick[1] };
      if (each > 1) card.span = each;
      if (classrooms.length && r.chance(0.5)) card.classroomId = r.pick(classrooms).id;
      if (r.chance(0.15)) card.locked = true;
      cards.push(card);
    }
  }

  const school = {
    schoolName: "Seeded School " + seed,
    daysPerWeek: days,
    bell: { periods },
    teachers, classes, subjects, classrooms, groups, lessons, cards,
    daysDefs: Array.from({ length: days }, (_, i) => ({ id: `dd${i}`, name: "Day " + (i + 1), short: "D" + (i + 1), bits: Array.from({ length: days }, (_, k) => (k === i ? "1" : "0")).join("") })),
    weeksDefs: [{ id: "wdAll", name: "All weeks", short: "All", bits: "1" }],
    termsDefs: [{ id: "tdAll", name: "Whole year", short: "YR", bits: "1" }],
    holidays: r.chance(0.4) ? [{ startDate: "2026-09-07", endDate: "2026-09-07", name: "Founders Day" }] : [],
    relations: [],
    customFields: r.chance(0.3) ? [{ id: "cf1", name: "Code", entity: "teachers" }] : [],
  };
  return school;
}

/** Words that must survive a file round-trip exactly. */
export const TRICKY_NAMES = [
  "Ravi & Sons",
  "a < b > c",
  'She said "hi"',
  "ज़िन्दगी",
  "École Ångström",
  "Renée O'Brien",
  "1 + 2 = 3",
  "Lead, follow; or else",
];

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
