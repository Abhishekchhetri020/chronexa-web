export const oneDouble = [1, 1, 1, 2];
export const twoDoubles = [1, 2, 2];

export function patternSchool(kind) {
  const needsTwoDoubles = kind === "two-doubles";
  const needsOneDouble = kind === "one-double";
  return {
    schoolName: "Pattern test", daysPerWeek: 3,
    bell: { periods: [1, 2, 3].map(index => ({ index, isTeaching: true })) },
    teachers: [{ id: "t", ...(needsOneDouble ? {
      timeOff: { "1_2": "unavailable", "2_2": "unavailable", "0_3": "unavailable" },
    } : {}) }],
    classes: [{ id: "c", name: "IX A" }], classrooms: [],
    subjects: [{ id: "s", name: "Math" }], groups: [],
    lessons: [{
      id: "l", subjectId: "s", teacherIds: ["t"], classIds: ["c"], periodsPerWeek: 5,
      cardPatterns: needsTwoDoubles ? [oneDouble, twoDoubles] : needsOneDouble ? [twoDoubles, oneDouble] : [twoDoubles],
    }],
    cards: [], settings: {}, importProvenance: "asc-xml",
    relations: needsTwoDoubles ? [{ typ: "a_60", subjectids: ["s"], optionsA: { lengths: [1] }, positions: "100000000" }] : [],
  };
}

export function parallelPatternSchool() {
  const school = patternSchool("fixed");
  school.teachers.push({ id: "t2" });
  school.subjects.push({ id: "s2", name: "English" });
  school.groups.push(
    { id: "g1", classId: "c", divisionTag: 2 },
    { id: "g2", classId: "c", divisionTag: 2 },
  );
  school.lessons[0].groupIds = ["g1"];
  school.lessons.push({
    ...school.lessons[0], id: "l2", subjectId: "s2", teacherIds: ["t2"], groupIds: ["g2"],
    cardPatterns: [oneDouble, twoDoubles],
  });
  school.relations.push({ typ: "n_18", classids: ["c"], lessonids: ["l", "l2"] });
  return school;
}

export function infeasiblePatternLockSchool(conflict) {
  const school = patternSchool("fixed");
  const lock = { lessonId: "l", day: 0, period: 1, span: 2, locked: true };
  school.cards = conflict === "overlap"
    ? [lock, { ...lock, period: 2 }]
    : [lock, { ...lock, period: 3 }];
  school.teachers.push({ id: "t2" });
  school.classes.push({ id: "c2" });
  school.lessons.push({ id: "independent", subjectId: "s", teacherIds: ["t2"], classIds: ["c2"], periodsPerWeek: 1 });
  return school;
}

export function alternatePatternWarmStart() {
  const school = patternSchool("fixed");
  school.lessons[0].cardPatterns = [twoDoubles, oneDouble];
  school.cards = [
    { lessonId: "l", day: 0, period: 3, span: 1 },
    { lessonId: "l", day: 1, period: 3, span: 1 },
  ];
  return school;
}
