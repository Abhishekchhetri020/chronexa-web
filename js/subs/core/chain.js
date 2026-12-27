/* Chain cover: B takes A's lesson while C takes B's lesson.
 *
 * A chain is only offered when it is really better than the best direct choice:
 * B knows the class or the subject, B's own lesson at that period can be given
 * to a free C, and B's score for A's lesson beats the direct choice's score.
 * At most 5 options, best first. */
import {
  STATUS, absentIdsOf, effectiveDayRows, isFilled, policyFor, rankCandidates,
  teacherSubjectClassSets, timetableCardId, timetableRows,
} from "../../ui/substitution/planner_model.js";
import { absentAt } from "../../ui/substitution/lifecycle_model.js";

const teacherName = (school, id) => {
  const t = (school.teachers || []).find((x) => x && x.id === id);
  return t?.name || t?.abbr || id;
};
const classSectionOf = (school, row) =>
  (row.classIds || []).map((id) => (school.classes || []).find((c) => c && c.id === id)?.name || id).join(", ");

/** A plan view with one lesson cancelled, so its teacher looks free. */
function withoutLesson(plan, cardId, period) {
  return {
    ...plan,
    slots: (plan.slots || []).concat([{
      slotKey: `chain-trial::${cardId}`,
      cardId,
      period,
      absentTeacherId: null,
      status: STATUS.CANCELLED,
    }]),
  };
}

/** A slot for another teacher's lesson at that period, for ranking C. */
function coverSlot(school, row, plan, teacherId) {
  const idx = school._idx || {};
  const card = row.card;
  const cardId = timetableCardId(card);
  const classIds = row.classIds || [];
  return {
    slotKey: `${cardId}::${teacherId}`,
    cardId,
    day: card.day,
    period: card.period,
    classId: classIds[0] || "",
    classIds,
    classSection: classSectionOf(school, row),
    subjectId: row.subjectId || "",
    subject: idx.subjectById?.[row.subjectId]?.name || row.subjectId || "",
    teacherIds: row.teacherIds || [],
    absentTeacherId: teacherId,
    absentTeacher: teacherName(school, teacherId),
    classroomId: card.classroomId,
    lessonId: card.lessonId || "",
    status: STATUS.PENDING,
    type: "SUB",
    substituteTeacherId: null,
    substituteTeacher: "",
    mergedWithKey: null,
    movedFrom: null,
  };
}

/**
 * chainOptions(school, plan, slot) → at most 5 chain options, best first:
 *   [{ teacherId, teacher, otherTeacherId, otherTeacher, score, bScore,
 *      cScore, directScore, period, lesson: { cardId, period, classId,
 *      classIds, classSection, subjectId, subject }, why: [...] }]
 * `teacherId` is B (takes A's lesson), `otherTeacherId` is C (takes B's).
 */
const GOOD_MATCH = 30; // a chain asks two people, so both must suit their lesson well

export function chainOptions(school, plan, slot) {
  if (!school || !plan || !slot) return [];
  if (!slot.absentTeacherId || isFilled(slot) ||
      slot.status === STATUS.CANCELLED || slot.status === STATUS.SHIFTED ||
      slot.status === STATUS.RESCHEDULE) return [];
  const period = Number(slot.period);
  if (!Number.isInteger(period) || period <= 0) return [];
  const P = policyFor(school);
  const taught = teacherSubjectClassSets(school, timetableRows(school));
  const rows = effectiveDayRows(school, plan);

  const directList = rankCandidates(school, plan, slot, { forAuto: true })
    .filter((c) => c.score >= P.minimumScore);
  const direct = directList[0] || null;
  const directScore = direct ? direct.score : null;

  const slotClasses = (slot.classIds && slot.classIds.length ? slot.classIds : [slot.classId]).filter(Boolean);
  const options = [];

  for (const teacher of school.teachers || []) {
    if (!teacher || !teacher.id) continue;
    const B = teacher.id;
    if (B === slot.absentTeacherId) continue;
    if (absentAt(plan, B, period)) continue;
    const knowsClass = slotClasses.some((id) => taught.classes[B]?.has(id));
    const knowsSubject = !!(slot.subjectId && taught.subjects[B]?.has(slot.subjectId));
    if (!knowsClass && !knowsSubject) continue;

    // B must be teaching a lesson at this period; that is the lesson C takes.
    const bRow = rows.find((row) => Number(row.card.period) === period &&
      (row.teacherIds || []).includes(B) &&
      (row.card.cardId || timetableCardId(row.card)) !== slot.cardId);
    if (!bRow) continue;
    const bCardId = bRow.card.cardId || timetableCardId(bRow.card);

    // B's score for A's lesson as if B were free.
    const freed = withoutLesson(plan, bCardId, period);
    const bCandidate = rankCandidates(school, freed, slot, { forAuto: true })
      .find((c) => c.teacherId === B);
    if (!bCandidate || bCandidate.score < GOOD_MATCH) continue;
    if (directScore != null && !(bCandidate.score > directScore)) continue;

    // C takes B's lesson: rank C with B away for this period only.
    const bSlot = coverSlot(school, bRow, plan, B);
    const bAway = {
      ...plan,
      absent: [...new Set([...absentIdsOf(plan), B])],
      absentPeriods: { ...(plan.absentPeriods || {}), [B]: `${period}-${period}` },
      slots: (plan.slots || []).concat([bSlot]),
    };
    const cBest = rankCandidates(school, bAway, bSlot, { forAuto: true })
      .find((c) => c.teacherId !== B && c.score >= GOOD_MATCH);
    if (!cBest) continue;

    const why = [];
    why.push(knowsClass ? `${teacherName(school, B)} knows this class` : `${teacherName(school, B)} teaches this subject`);
    why.push(`${cBest.teacher} is free in period ${period}`);
    if (bCandidate.score > GOOD_MATCH) why.push("better than the direct choice");
    options.push({
      teacherId: B,
      teacher: teacherName(school, B),
      otherTeacherId: cBest.teacherId,
      otherTeacher: cBest.teacher,
      score: bCandidate.score + cBest.score,
      bScore: bCandidate.score,
      cScore: cBest.score,
      directScore,
      period,
      lesson: {
        cardId: bCardId,
        period,
        classId: bSlot.classId,
        classIds: bSlot.classIds,
        classSection: bSlot.classSection,
        subjectId: bSlot.subjectId,
        subject: bSlot.subject,
      },
      why,
    });
  }

  return options
    .sort((a, b) => b.score - a.score || b.bScore - a.bScore || b.cScore - a.cScore ||
      String(a.teacher).localeCompare(String(b.teacher)) ||
      String(a.otherTeacher).localeCompare(String(b.otherTeacher)))
    .slice(0, 5);
}
