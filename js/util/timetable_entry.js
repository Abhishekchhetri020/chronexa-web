// The XML parser enriches viewer entries. The editor rebuilds its index with
// canonical cards after an edit or solve, so consumers must handle both.
export function timetableEntry(card, index) {
  const lesson = index?.lessonById?.[card.lessonId];
  if (!lesson || Array.isArray(card.teachers)) return card;
  const subject = index.subjectById?.[lesson.subjectId];
  const teacherIds = lesson.teacherIds || [];
  const classIds = lesson.classIds || [];
  return {
    ...card,
    subjectId: lesson.subjectId,
    subject: subject?.name || "",
    subjectAbbr: subject?.abbr || subject?.name || "",
    teacherIds,
    teachers: teacherIds.map(id => index.teacherById?.[id]?.name).filter(Boolean),
    classIds,
    classes: classIds.map(id => index.classById?.[id]?.name).filter(Boolean),
    classroom: index.classroomById?.[card.classroomId]?.name || "",
  };
}
