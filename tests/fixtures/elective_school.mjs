// Shared elective-stream fixture (gap #16): 60 students, 6 electives, 2 sections.
const ELECTIVES = ["phy", "chem", "bio", "cs", "acc", "geo"];
const COMBOS = [
  ["phy", "cs", "geo"],
  ["chem", "bio", "acc"],
  ["phy", "bio", "acc"],
  ["chem", "cs", "geo"],
  ["phy", "chem", "geo"],
  ["bio", "cs", "acc"],
  ["phy", "bio", "geo"],
  ["chem", "cs", "acc"],
];

export function electiveSchool() {
  const subjects = [
    { id: "mat", name: "Maths" }, { id: "eng", name: "English" },
    ...ELECTIVES.map((id) => ({ id, name: id.toUpperCase() })),
  ];
  const teachers = [];
  for (let i = 1; i <= 4; i++) teachers.push({ id: `core${i}`, name: `Core ${i}`, subjects: ["mat", "eng"], timeOff: {} });
  ELECTIVES.forEach((sid, i) => {
    teachers.push({ id: `${sid}-a`, name: `${sid} A`, subjects: [sid], timeOff: {} });
    teachers.push({ id: `${sid}-b`, name: `${sid} B`, subjects: [sid], timeOff: {} });
  });
  const classes = [{ id: "c1", name: "XI A" }, { id: "c2", name: "XI B" }];
  const lessons = [];
  classes.forEach((cls, ci) => {
    lessons.push({ id: `${cls.id}-mat`, subjectId: "mat", teacherIds: [`core${ci * 2 + 1}`], classIds: [cls.id], periodsPerWeek: 4 });
    lessons.push({ id: `${cls.id}-eng`, subjectId: "eng", teacherIds: [`core${ci * 2 + 2}`], classIds: [cls.id], periodsPerWeek: 4 });
    for (const sid of ELECTIVES) {
      lessons.push({
        id: `${cls.id}-${sid}`, subjectId: sid,
        teacherIds: [`${sid}-${ci === 0 ? "a" : "b"}`],
        classIds: [cls.id], periodsPerWeek: 2,
      });
    }
  });
  const students = [];
  const studentSubjects = [];
  for (let ci = 0; ci < 2; ci++) {
    for (let i = 0; i < 30; i++) {
      const n = ci * 30 + i;
      const combo = COMBOS[n % COMBOS.length];
      const stu = { id: `s${n + 1}`, firstName: `Student${n + 1}`, lastName: "", classId: classes[ci].id };
      students.push(stu);
      for (const sid of combo) studentSubjects.push({ id: `e${n}-${sid}`, studentId: stu.id, subjectId: sid });
    }
  }
  return {
    schoolName: "Elective fixture",
    daysPerWeek: 5, periodsPerDay: 8,
    bell: { id: "b8", periods: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ index: i, isTeaching: true })) },
    bells: [{ id: "b8", periods: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ index: i, isTeaching: true })) }],
    subjects, teachers, classes,
    classrooms: [{ id: "r1", name: "R1" }],
    lessons, students, studentSubjects,
    relations: [], cards: [], settings: {},
  };
}

export { ELECTIVES };
