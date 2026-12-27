/* What the School data pages show, worked out once from the timetable. */
import { cardPeriodReader, cardRooms } from "../../solver/card_patterns.js";
import { roomMaxConcurrentLessons } from "../../solver/constraints.js";
import { timeOffState } from "../../solver/time_off.js";
import { periodCount } from "../entities/school_grid.js";
import { subjectLabels, tidyName } from "../editor/card_labels.js";
import "../components/lessons_grid_matrix.js";

const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const KINDS = {
  teachers: { list: "teachers", one: "teacher", axis: "teacher", scope: "teacherId" },
  classes: { list: "classes", one: "class", axis: "class", scope: "classId" },
  subjects: { list: "subjects", one: "subject", axis: "subject", scope: "subjectId" },
  classrooms: { list: "classrooms", one: "classroom", axis: "room", scope: "classroomId" },
};
export const count = lesson => Math.max(0, Number(lesson?.periodsPerWeek) || 0);
export const nameOf = e => e?.name || e?.abbr || e?.short || "Unnamed";
export const subjectName = s => s ? tidyName(nameOf(s)) : "No subject";

/** The fullest name that sits in a week cell without cutting a word. */
export function cellName(school, subject) {
  if (!subject) return "?";
  const forms = subjectLabels(school.subjects, subject, []);
  const fits = f => f.length <= 18 && f.split(" ").every(w => w.length <= 8);
  return [subjectName(subject), ...forms].find(fits) || forms.at(-1) || subjectName(subject);
}

export function buildModel(S) {
  const nDays = Math.max(1, Math.min(7, Number(S.daysPerWeek) || S._idx?.days?.length || 6));
  const nPeriods = periodCount(S);
  const by = list => new Map((S[list] || []).map(e => [e.id, e]));
  const map = { teachers: by("teachers"), classes: by("classes"), subjects: by("subjects"), classrooms: by("classrooms"), groups: by("groups"), students: by("students") };
  const lessons = new Map((S.lessons || []).map(l => [l.id, l]));
  const placed = new Map(); // lesson → periods on the timetable
  const weeks = { teachers: new Map(), classes: new Map(), classrooms: new Map(), subjects: new Map() };
  const put = (kind, id, card, lesson, day, period) => {
    if (!map[kind].has(id)) return;
    let week = weeks[kind].get(id);
    if (!week) weeks[kind].set(id, week = Array.from({ length: nDays }, () => Array.from({ length: nPeriods }, () => [])));
    const slot = week[day]?.[period - 1];
    if (slot && !slot.some(x => x.card === card)) slot.push({ card, lesson });
  };
  const periodsOf = cardPeriodReader(S.cards);
  for (const card of S.cards || []) {
    const lesson = lessons.get(card.lessonId);
    if (!lesson || card.day == null || card.period == null) continue;
    const periods = periodsOf(lesson, card);
    placed.set(lesson.id, (placed.get(lesson.id) || 0) + periods.length);
    for (const p of periods) {
      if (lesson.subjectId) put("subjects", lesson.subjectId, card, lesson, card.day, p);
      for (const id of lesson.teacherIds || []) put("teachers", id, card, lesson, card.day, p);
      for (const id of lesson.classIds || []) put("classes", id, card, lesson, card.day, p);
      for (const id of cardRooms(card)) put("classrooms", id, card, lesson, card.day, p);
    }
  }
  const lessonsOf = { teachers: new Map(), classes: new Map(), subjects: new Map() };
  const add = (kind, id, lesson) => { if (!lessonsOf[kind].has(id)) lessonsOf[kind].set(id, []); lessonsOf[kind].get(id).push(lesson); };
  for (const l of S.lessons || []) {
    for (const id of l.teacherIds || []) add("teachers", id, l);
    for (const id of l.classIds || []) add("classes", id, l);
    if (l.subjectId) add("subjects", l.subjectId, l);
  }
  const grid = window.LessonsGridMatrix.__test;
  const metrics = new Map((S.classes || []).map(c => [c.id, grid.classMetrics(S, c.id, lessonsOf.classes.get(c.id) || [])]));
  const empty = Array.from({ length: nDays }, () => Array.from({ length: nPeriods }, () => []));
  const hues = new Map();
  const model = {
    S, nDays, nPeriods, map, lessons, placed, metrics,
    days: Array.from({ length: nDays }, (_, d) => DAY[d]),
    capacity: grid.requiredPeriods(S),
    week: (kind, id) => weeks[kind].get(id) || empty,
    lessonsOf: (kind, id) => kind === "classrooms"
      ? (S.lessons || []).filter(l => l.preferredRoomId === id || (l.classroomIdsByCard || []).some(a => a?.includes?.(id)) || (weeks.classrooms.get(id) || empty).some(r => r.some(s => s.some(x => x.lesson === l))))
      : lessonsOf[kind].get(id) || [],
    load: (kind, id) => (lessonsOf[kind].get(id) || []).reduce((n, l) => n + count(l), 0),
    filled: (kind, id) => (weeks[kind].get(id) || empty).reduce((n, r) => n + r.filter(s => s.length).length, 0),
    hue(lesson) {
      const k = lesson.subjectId;
      if (!hues.has(k)) hues.set(k, Math.round(window.Editor?.cardHue?.(S, {}, lesson, map.subjects.get(k)) ?? 170));
      return hues.get(k);
    },
    closed: (entity, d, p) => timeOffState(entity.timeOff ?? entity.timeoff, d, p + 1),
    groupsOf: (lesson, classId) => (lesson.groupIds || []).map(id => map.groups.get(id))
      .filter(g => g && (g.classId || g.classid) === classId && !(g.entireClass || g.entireclass)),
    clash,
  };

  /** Two lessons in one place are a clash only when the checker says so:
   *  alternate weeks, shared rooms and split groups are all fine. */
  const checked = new Map();
  function clash(kind, id, slot) {
    const limit = kind === "classrooms" ? roomMaxConcurrentLessons(map.classrooms.get(id)) : 1;
    if (new Set(slot.map(x => x.lesson.id)).size <= limit) return false;
    return slot.some(({ card }) => {
      const key = kind + card.id + card.day + card.period;
      if (!checked.has(key)) {
        const said = window.SolverConstraints?.checkPlacement(S, card.lessonId, card.day, card.period, card.classroomId, card);
        checked.set(key, (said?.hard || []).some(t => /already|is full/.test(t) && String(t).includes(nameOf(map[kind].get(id)))));
      }
      return checked.get(key);
    });
  }
  return model;
}

/** Lessons without a double period or a fixed pattern change by one. */
export const stepOf = lesson => lesson.cardPatterns?.length ? 0 : Math.max(1, Number(lesson.lessonLength) || (lesson.isLabDouble ? 2 : 1));

const changed = entity => {
  window.dispatchEvent(new CustomEvent("entity:changed", { detail: { entity, source: "page" } }));
  window.AutoSave?.save({ autoRestore: true });
};

/** Change how often a lesson is taught. Returns what to tell the user, if anything. */
export function setCount(lessonId, next) {
  const S = window.APP.school;
  const at = S.lessons.findIndex(l => l.id === lessonId);
  if (at < 0 || next < 1) return null;
  const { createDraft, cleanDraft } = window.LessonsGridMatrix.__test;
  const draft = createDraft(S);
  draft.lessons[at].periodsPerWeek = next;
  const keep = new Set(cleanDraft(draft).cards);
  const gone = draft.cards.map((c, i) => keep.has(c) || c.lessonId !== lessonId ? null : { c, i }).filter(Boolean);
  if (gone.some(({ c }) => c.locked)) return { refused: "Every placed period of this lesson is locked. Unlock one in the timetable first." };
  const drop = new Set(gone.map(x => x.i));
  window.APP.mutate("Change periods per week", school => {
    const l = school.lessons[at], before = l.periodsPerWeek;
    l.periodsPerWeek = next;
    if (drop.size) school.cards = school.cards.filter((_, i) => !drop.has(i));
    window.APP.audit?.append({ entity: "lessons", op: "update", id: l.id, before: { periodsPerWeek: before }, after: { periodsPerWeek: next } });
  });
  window.CreateNew?.refreshIndex?.();
  changed("lessons");
  return { removed: gone.filter(({ c }) => c.day != null).length };
}

export function addLessons(rows) {
  window.APP.mutate(rows.length === 1 ? "Add lesson" : "Add lessons", school => {
    for (const r of rows) {
      const lesson = { id: window.EntityDialog.uid("l"), subjectId: r.subjectId, classIds: [r.classId], teacherIds: r.teacherId ? [r.teacherId] : [],
        periodsPerWeek: r.count, lessonLength: 1, periodsPerCard: 1, groupIds: [] };
      school.lessons.push(lesson);
      window.APP.audit?.append({ entity: "lessons", op: "add", after: { ...lesson } });
    }
  });
  window.CreateNew?.refreshIndex?.();
  changed("lessons");
}

/** Close a free period, or open a closed one. */
export function toggleClosed(kind, id, day, period) {
  const S = window.APP.school, m = buildSize(S);
  window.APP.mutate("Edit time off", school => {
    const e = school[KINDS[kind].list].find(x => x.id === id);
    const before = e.timeOff ?? e.timeoff;
    const next = window.TimeOffMatrix.normalize(before, m.d, m.p).map(r => [...r]);
    next[day][period] = next[day][period] ? 0 : 2;
    e.timeOff = next;
    window.APP.audit?.append({ entity: kind, op: "timeoff", id, before, after: next });
  });
  changed(kind);
}
const buildSize = S => ({ d: Math.max(1, Math.min(7, Number(S.daysPerWeek) || S._idx?.days?.length || 6)), p: periodCount(S) });

/** Let a room take several classes at the same time. */
export function setRoomLimit(id, limit) {
  window.APP.mutate("Change room limit", school => {
    const r = school.classrooms.find(x => x.id === id), before = r.maxConcurrentLessons;
    r.maxConcurrentLessons = limit;
    window.APP.audit?.append({ entity: "classrooms", op: "update", id, before: { maxConcurrentLessons: before }, after: { maxConcurrentLessons: limit } });
  });
  changed("classrooms");
}

const plain = s => String(s || "").toLowerCase().replace(/^(mr|mrs|ms|miss|dr)\.?\s+/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** One name from a list: the same name first, then the only one it can mean. */
export function findByName(list, text) {
  const q = plain(text);
  if (!q) return { hit: null, several: [] };
  const names = e => [e.name, e.abbr, e.short, tidyName(e.name)].filter(Boolean).map(plain);
  const same = list.filter(e => names(e).includes(q));
  if (same.length === 1) return { hit: same[0], several: [] };
  if (same.length) return { hit: null, several: same };
  const near = list.filter(e => names(e).some(n => n.startsWith(q) || n.split(" ").some(w => w.startsWith(q))));
  return near.length === 1 ? { hit: near[0], several: [] } : { hit: null, several: near };
}

/** "Library, Ms. Tresha, 1" → a lesson for this class, or what is missing. */
export function readLesson(S, line, classId) {
  const parts = line.split(/[,;\t]/).map(p => p.trim()).filter(Boolean);
  if (!parts.length) return { empty: true };
  const last = parts.at(-1), n = /^\d{1,2}$/.test(last) ? Number(parts.pop()) : 1;
  if (!n) return { error: "Periods must be 1 or more." };
  const miss = (what, text, several) => ({ error: several.length > 1
    ? `“${text}” could be ${several.slice(0, 3).map(nameOf).join(", ")}. Type more of the name.` : `No ${what} called “${text}”.` });
  if (!parts[0]) return { error: "Start with the subject." };
  const subject = findByName(S.subjects || [], parts[0]);
  if (!subject.hit) return miss("subject", parts[0], subject.several);
  let teacher = null;
  if (parts[1]) {
    const t = findByName(S.teachers || [], parts[1]);
    if (!t.hit) return miss("teacher", parts[1], t.several);
    teacher = t.hit;
  }
  return { row: { subjectId: subject.hit.id, teacherId: teacher?.id, classId, count: n }, subject: subject.hit, teacher };
}
