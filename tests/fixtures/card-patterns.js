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
