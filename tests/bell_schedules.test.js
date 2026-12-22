// The one bell editor: what it reads from a file and what it writes back.
import { it, expect } from "vitest";
import { defaultSchedule, newBreak, problemIn, readSchedules, usedBy, writeSchedules } from "../js/ui/entities/bell_schedules.js";
import { transferBreakPositions } from "../js/solver/constraints.js";
import { weekdayClosed } from "../js/solver/weekday_bells.js";

let n = 0;
const uid = p => p + "_new" + ++n;
const named = (id, name, times) => ({ id, name, periods: times.map(([starttime, endtime], i) =>
  ({ index: i + 1, label: "P" + (i + 1), starttime, endtime, isTeaching: true })) });
const DAY = [["08:00", "08:40"], ["08:40", "09:20"], ["09:40", "10:20"]];
const school = () => ({
  daysPerWeek: 6, classes: [{ id: "c1" }, { id: "c2", bellId: "early" }],
  bell: { id: "main", periods: [[480, 520], [520, 560], [580, 620]].map(([startMin, endMin], i) =>
    ({ index: i + 1, label: "P" + (i + 1), startMin, endMin, isTeaching: true, note: "keep" })) },
  bells: [named("early", "Early", DAY.slice(0, 2)), named("main", "Main", DAY)],
  weekdayBellIds: { 5: "early" },
  breaks: [{ id: "b1", name: "Lunch", index: "2/3", starttime: "09:20", endtime: "09:40", sufficientForBuildingTransfer: true, custom: 7 }],
});

it("saving without a change keeps every time, link and unknown field", () => {
  const s = school(), before = structuredClone(s);
  writeSchedules(s, readSchedules(s, uid), uid);
  expect(s.bell).toEqual(before.bell);
  expect(s.weekdayBellIds).toEqual(before.weekdayBellIds);
  expect(s.bells.map(b => [b.id, b.name, b.periods.map(p => [p.starttime, p.endtime])]))
    .toEqual(before.bells.map(b => [b.id, b.name, b.periods.map(p => [p.starttime, p.endtime])]));
  expect(s.breaks).toEqual([{ ...before.breaks[0], printtext: undefined }]);
});

it("an edit of the usual day reaches the solver's bell and the named copy", () => {
  const s = school(), d = readSchedules(s, uid);
  d.schedules[0].periods[2].start = 590;
  d.schedules[0].periods[2].teaching = false;
  writeSchedules(s, d, uid);
  expect(s.bell.periods[2]).toMatchObject({ startMin: 590, isTeaching: false });
  expect(s.bells.find(b => b.id === "main").periods[2]).toMatchObject({ starttime: "09:50", isTeaching: false });
  expect(s.bells.find(b => b.id === "early").periods).toHaveLength(2);
});

it("a new schedule on a weekday closes the periods it leaves out", () => {
  const s = school(), d = readSchedules(s, uid);
  const short = { src: null, id: uid("bell"), isDefault: false, name: "Short", short: "", periods: d.schedules[0].periods.slice(0, 1) };
  d.schedules.push(short);
  d.weekdays[4] = short.id;
  writeSchedules(s, d, uid);
  expect([weekdayClosed(s, 4, 1), weekdayClosed(s, 4, 2), weekdayClosed(s, 3, 2)]).toEqual([false, true, false]);
});

it("a deleted schedule leaves no weekday pointing at it", () => {
  const s = school(), d = readSchedules(s, uid);
  d.schedules = d.schedules.filter(x => x.id !== "early");
  writeSchedules(s, d, uid);
  expect(s.bells.map(b => b.id)).toEqual(["main"]);
  expect(s.weekdayBellIds).toEqual({});
});

it("finds the usual day in files that do not link it", () => {
  const s = school();
  delete s.bell.id;
  expect(defaultSchedule(s).id).toBe("main"); // same times, though not first
  s.bells.pop();
  expect(defaultSchedule(s)).toBe(null); // the short Saturday is not the usual day
  const d = readSchedules(s, uid);
  writeSchedules(s, d, uid);
  expect(s.bells).toHaveLength(2);
  expect(s.bells.some(b => b.id === s.bell.id)).toBe(true);
});

it("a file with no schedules gets one, and breaks can be added", () => {
  const s = { ...school(), bells: undefined, breaks: undefined, weekdayBellIds: undefined };
  const d = readSchedules(s, uid);
  d.breaks.push(newBreak(560, 580));
  writeSchedules(s, d, uid);
  expect(s.bells).toHaveLength(1);
  expect(s.breaks[0]).toMatchObject({ name: "Break", starttime: "09:20", endtime: "09:40" });
});

it("a moved or new break tells the solver where it now is", () => {
  const s = school(), d = readSchedules(s, uid);
  d.breaks[0].start = 520; d.breaks[0].end = 540;
  d.breaks.push({ ...newBreak(560, 580), transfer: true });
  d.schedules[0].periods[1].start = 540;
  writeSchedules(s, d, uid);
  expect(s.breaks.map(b => b.index)).toEqual(["1/2", "2/3"]);
  expect([...transferBreakPositions(s)].sort()).toEqual([1, 2]);
});

it("says what is wrong before saving", () => {
  const s = school(), d = readSchedules(s, uid);
  expect(problemIn(d)).toBe(null);
  d.schedules[1].name = "main";
  expect(problemIn(d).text).toMatch(/Two schedules/);
  d.schedules[1].name = "Early";
  d.schedules[1].periods[0].end = 470;
  expect(problemIn(d).text).toMatch(/later end time/);
});

it("knows who follows a schedule", () => {
  const s = school(), d = readSchedules(s, uid);
  const [main, early] = d.schedules;
  expect([usedBy(s, main, d.weekdays).classes.length, usedBy(s, early, d.weekdays)]).toMatchObject([1, { days: [5], others: 0 }]);
});
