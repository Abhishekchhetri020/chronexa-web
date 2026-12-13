// Six days, 48 available periods per class. The first 20 classes leave
// two holes, the other 40 leave one. Each teacher serves four classes
// at distinct periods, giving a known collision-free 2,800-card solution.
export function launchSchoolXml() {
  const rows = (n, make) => Array.from({ length: n }, (_, i) => make(i)).join("");
  const days = d => "000000".split("").map((_, i) => Number(i === d)).join("");
  const lessons = [], cards = [];
  for (let c = 0; c < 60; c++) {
    for (let p = 0; p < 8; p++) {
      const count = p === 7 ? (c < 20 ? 4 : 5) : 6;
      const teacher = 2 * ((c + Math.floor(p / 2)) % 60) + p % 2;
      const id = `l${c}-${p}`;
      lessons.push(`<lesson id="${id}" subjectid="s${p}" classids="c${c}" teacherids="t${teacher}" periodsperweek="${count}" periodspercard="1"/>`);
      for (let d = 0; d < count; d++) {
        cards.push(`<card lessonid="${id}" days="${days(d)}" period="${p + 1}"/>`);
      }
    }
  }
  return `<timetable importtype="database">
    <globals><global name="Synthetic launch benchmark"/></globals>
    <periods>${rows(8, i => `<period period="${i + 1}" name="P${i + 1}" starttime="${i + 8}:00" endtime="${i + 8}:45"/>`)}</periods>
    <daysdefs>${rows(6, i => `<daysdef id="d${i}" name="Day ${i + 1}" days="${days(i)}"/>`)}</daysdefs>
    <classes>${rows(60, i => `<class id="c${i}" name="Class ${i + 1}"/>`)}</classes>
    <teachers>${rows(120, i => `<teacher id="t${i}" name="Teacher ${i + 1}" short="T${i + 1}"/>`)}</teachers>
    <subjects>${rows(8, i => `<subject id="s${i}" name="Subject ${i + 1}" short="S${i + 1}"/>`)}</subjects>
    <lessons>${lessons.join("")}</lessons><cards>${cards.join("")}</cards>
  </timetable>`;
}
