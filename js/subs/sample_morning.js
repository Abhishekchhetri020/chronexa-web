/* The sample opens on a real morning: three teachers away with the day part
 * filled, and two earlier weeks on record, so the notice and the register have
 * something to show. Made-up data, only ever written into the sample school. */
import { addDays, nextSchoolDay } from "./core/kit.js";

const WHY = ["Sick", "Leave", "Training", "Official duty", "Personal"];

/** Teachers who teach on a weekday, those with the most lessons first. */
function teaching(school, day) {
  const load = new Map();
  for (const row of window.SmartPlanner.timetableRows(school)) if (row.card.day === day) for (const id of row.teacherIds) load.set(id, (load.get(id) || 0) + 1);
  return [...load].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).map(x => x[0]);
}
function markOff(school, date, teacherId, type, periods = "all") {
  school.absences = [...school.absences || [], { id: `abs_${date}_${teacherId}`, date, teacherId, type, periods, reason: "" }];
}
/** One day: mark, fill, and leave the last few lessons without a name. */
function record(ctx, school, date, people, leave) {
  const Sub = window.Substitution;
  for (const [id, type, periods] of people) markOff(school, date, id, type, periods);
  const plan = ctx.plan(date), next = Sub.planSmartFill(school, plan).plan || plan;
  for (const slot of next.slots.filter(window.SmartPlanner.isFilled).slice(-leave || next.slots.length)) if (leave) Sub.setSubstitute(next, slot.slotKey, null);
  Sub.persistPlan(school, next, "Sample morning");
}

export function sampleMorning(ctx) {
  const today = ctx.date;
  ctx.edit("Sample morning", school => {
    const earlier = [];
    for (let date = today, i = 0; i < 12; i++) {
      date = nextSchoolDay(school, addDays(date, -1), -1);
      if (!date) break;
      earlier.unshift(date);
    }
    // Oldest first, so that each day's choice knows who has covered lately.
    earlier.forEach((date, i) => {
      const list = teaching(school, ctx.plan(date).day);
      if (!list.length) return;
      // Some teachers are away more than others, as in any school.
      const people = [[list[(i * 3) % list.length], WHY[i % WHY.length], "all"]];
      if (i % 3 === 0) people.push([list[1 % list.length], "Sick", "all"]);
      record(ctx, school, date, people, i % 4 === 0 ? 1 : 0);
    });
    const list = teaching(school, ctx.plan(today).day);
    record(ctx, school, today, [[list[2], "Sick", "all"], [list[5], "Training", "all"], [list[9], "Leave", "all"]].filter(p => p[0]), 3);
  });
}
