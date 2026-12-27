/* Lessons that need no cover: bring a later lesson of the same class forward
 * into the gap, or let the class start late or finish early when the gap is at
 * the edge of the day.
 *
 * Every idea is clash free for the teacher, the room and every class of a
 * joined lesson (the gap lesson itself is the one being replaced). */
import {
  effectiveDayRows, isFilled, teacherOffAt, timetableCardId,
} from "../../ui/substitution/planner_model.js";
import { absentAt, teachingPeriods } from "../../ui/substitution/lifecycle_model.js";
import { roomOutAt } from "./rooms.js";

const teacherName = (school, id) => {
  const t = (school.teachers || []).find((x) => x && x.id === id);
  return t?.name || t?.abbr || id;
};
const roomName = (school, id) => {
  const r = (school.classrooms || []).find((x) => x && x.id === id);
  return r?.name || r?.short || id;
};
const subjectName = (school, id) => {
  const sub = (school.subjects || []).find((x) => x && x.id === id);
  return sub?.name || sub?.abbr || id || "";
};
const classNames = (school, ids) =>
  ids.map((id) => (school.classes || []).find((c) => c && c.id === id)?.name || id).join(", ");
const cardIdOf = (row) => row.card.cardId || timetableCardId(row.card);

/**
 * moveIdeas(school, plan, slot) → best first:
 *   bring ideas: { kind: "bring", cardId, period, fromPeriod, classIds,
 *                  classSection, subjectId, subject, teacherIds, teacher,
 *                  classroomId, room, why }
 *   edge ideas:  { kind: "end" | "start", period, classIds, classSection, why }
 */
export function moveIdeas(school, plan, slot) {
  if (!school || !plan || !slot) return [];
  if (!slot.absentTeacherId || isFilled(slot) ||
      slot.status === "CANCELLED" || slot.status === "SHIFTED") return [];
  const gap = Number(slot.period);
  if (!Number.isInteger(gap) || !teachingPeriods(school).includes(gap)) return [];
  const day = plan.day;
  const rows = effectiveDayRows(school, plan);
  const gapCardId = slot.cardId;
  const gapClasses = (slot.classIds && slot.classIds.length ? slot.classIds : [slot.classId]).filter(Boolean);
  const others = rows.filter((row) => cardIdOf(row) !== gapCardId);
  const atGap = others.filter((row) => Number(row.card.period) === gap);

  const ideas = [];
  for (const later of rows) {
    const cardId = cardIdOf(later);
    if (cardId === gapCardId) continue;
    const fromPeriod = Number(later.card.period);
    if (!(fromPeriod > gap)) continue;
    if (!later.classIds.some((id) => gapClasses.includes(id))) continue;

    // Teacher: present, not off, and free in the gap.
    const teacherId = (later.teacherIds || []).find((id) =>
      absentAt(plan, id, gap) ||
      teacherOffAt((school.teachers || []).find((t) => t && t.id === id), day, gap) ||
      atGap.some((row) => (row.teacherIds || []).includes(id)));
    if (teacherId) continue;

    // The room they would use is free in the gap and not out of use.
    const roomId = later.card.classroomId || "";
    if (roomId) {
      if (roomOutAt(school, plan.date, gap, roomId)) continue;
      if (atGap.some((row) => row.card.classroomId === roomId)) continue;
    }

    // Every class of the later lesson is free in the gap (a joined lesson too).
    const joinedBusy = (later.classIds || []).some((classId) =>
      atGap.some((row) => (row.classIds || []).includes(classId)));
    if (joinedBusy) continue;

    const teacher = teacherName(school, later.teacherIds[0] || "");
    const room = roomId ? roomName(school, roomId) : "";
    const why = [`${teacher} is free in period ${gap}`];
    if (room) why.push(`${room} is free in period ${gap}`);
    ideas.push({
      kind: "bring",
      cardId,
      period: gap,
      fromPeriod,
      classId: later.classIds[0] || "",
      classIds: later.classIds.slice(),
      classSection: classNames(school, later.classIds),
      subjectId: later.subjectId || "",
      subject: subjectName(school, later.subjectId),
      teacherIds: later.teacherIds.slice(),
      teacher,
      classroomId: roomId || null,
      room,
      why,
    });
  }
  ideas.sort((a, b) => a.fromPeriod - b.fromPeriod ||
    String(a.classSection).localeCompare(String(b.classSection)) ||
    String(a.subject).localeCompare(String(b.subject)));

  // Edge of the day: every class of the gap lesson has no lessons after the
  // gap (finish early) or none before it (start late).
  if (gapClasses.length) {
    const hasAfter = gapClasses.map((classId) =>
      others.some((row) => (row.classIds || []).includes(classId) && Number(row.card.period) > gap));
    const hasBefore = gapClasses.map((classId) =>
      others.some((row) => (row.classIds || []).includes(classId) && Number(row.card.period) < gap));
    const names = classNames(school, gapClasses);
    if (!hasAfter.some(Boolean)) {
      ideas.push({
        kind: "end", period: gap, classIds: gapClasses.slice(), classSection: names,
        why: [`${names} has no lessons after period ${gap}`],
      });
    } else if (!hasBefore.some(Boolean)) {
      ideas.push({
        kind: "start", period: gap, classIds: gapClasses.slice(), classSection: names,
        why: [`${names} has no lessons before period ${gap}`],
      });
    }
  }
  return ideas;
}
