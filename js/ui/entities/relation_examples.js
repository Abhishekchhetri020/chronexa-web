// Small allowed / not allowed timetables for the relation editor.
// Each cell is [row, period, mark]. Rows are days unless `rows` names classes or weeks.
// relation_examples.test.js runs every picture through the rule engine, so an
// example can never contradict what the timetable is actually checked against.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const WEEKS = ["Week 1", "Week 2", "Week 3", "Week 4", "Week 5"];
export const PERIODS = 6;
const run = (n, from = 1, mark = "A", row = 0) => Array.from({ length: n }, (_, i) => [row, from + i, mark]);
const days = n => Array.from({ length: n }, (_, i) => [i, 2, "A"]);
const fill = n => Array.from({ length: n }, (_, i) => [Math.floor(i / 5), i % 5 + 1, "A"]);
const classes = n => Array.from({ length: n }, (_, i) => `Class ${i + 1}`);
const two = (a, b) => [[0, a, "A"], [0, b, "A"]];
const s = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const distinctMarks = (n, prefix, byDay = false) =>
  Array.from({ length: n }, (_, i) => [byDay ? i : 0, byDay ? 2 : i + 1, prefix + (i + 1)]);
const altMarks = (changes, a, b) =>
  Array.from({ length: changes + 1 }, (_, i) => [0, i + 1, i % 2 === 0 ? a : b]);
const SUBJ_MARKS = ["A", "B", "C", "D", "E", "F"];

const FIXED = {
  n_0: [[[0, 1, "A"], [0, 3, "B"]], [[0, 1, "A"], [0, 2, "B"]], "A free or different period lies between them", "They touch"],
  n_1: [[[0, 2, "A"], [1, 2, "B"]], [[0, 2, "A"], [0, 5, "B"]], "Different days", "Same day"],
  n_5: [[[0, 1, "A"], [0, 2, "B"], [1, 3, "B"], [1, 4, "A"]], [[0, 1, "A"], [0, 3, "B"]], "Next to each other, either order", "Not next to each other"],
  n_6: [[[0, 1, "A"], [0, 2, "B"]], [[0, 1, "B"], [0, 2, "A"]], "B starts right after A", "Wrong order"],
  n_8: [[[0, 4, "B"], [0, 1, "A"]], [[0, 1, "A"], [1, 1, "B"]], "Same day, any order", "Different days"],
  n_9: [[[0, 1, "A"], [0, 4, "B"]], [[0, 1, "B"], [0, 4, "A"]], "Same day, A first", "A comes after B"],
  n_13: [[[0, 2, "A"], [1, 2, "A"]], [[0, 2, "A"], [1, 4, "A"]], "Same time in both classes", "Different times", ["Class 1", "Class 2"]],
  n_14: [[[0, 2, "A"], [1, 2, "A"]], [[0, 2, "A"], [1, 4, "A"]], "Same period each day", "Period changes"],
  a_21: [[[0, 2, "A"], [1, 3, "B"]], [[0, 2, "A"], [1, 2, "B"]], "Different periods", "Same period", ["Class 1", "Class 2"]],
  a_34: [[[0, 1, "A"], [0, 2, "A"], [0, 4, "B"]], [[0, 1, "A"], [0, 2, "B"], [0, 4, "A"]], "All A on one side of B", "A and B are mixed"],
  a_11: [[[0, 5, "A"], [2, 1, "B"]], [[0, 5, "A"], [1, 1, "B"]], "A day lies between them", "B comes the day after A"],
  a_30: [[[0, 1, "A"], [0, 3, "B"]], [[0, 1, "A"], [1, 3, "B"]], "B follows A that day", "No B after A that day"],
  a_40: [[[0, 1, "A"], [0, 2, "A"], [0, 4, "B"]], [[0, 1, "A"], [0, 2, "B"], [0, 4, "A"]], "Every A before B that day", "An A comes after B"],
  a_41: [[[0, 4, "A"], [2, 1, "B"]], [[0, 4, "B"], [2, 1, "A"]], "All A earlier in the week", "B comes first in the week"],
  a_42: [[[0, 4, "A"], [2, 1, "B"]], [[0, 4, "B"], [2, 1, "A"]], "A days before B days", "A B day comes first"],
  a_49: [[[0, 1, "A"], [0, 2, "B"], [0, 3, "A"]], [[0, 1, "A"], [0, 3, "A"], [0, 5, "B"]], "B fills the gap", "The gap is empty"],
  a_55: [run(3), run(4), "Three singles in a row", "Four singles in a row"],
  a_76: [[[0, 1, "A"], [0, 3, "B"]], [[0, 1, "A"], [0, 2, "B"]], "They do not touch", "They touch"],
};
const atMost = (make, max, text) => n => n > 0 && n < max && [make(n), make(n + 1), text(n), text(n + 1)];
const atLeast = (make, max, text) => n => n > 1 && n <= max && [make(n), make(n - 1), text(n), text(n - 1)];
const dayCount = n => `On ${s(n, "day")}`;
const perWeek = n => `${s(n, "period")} in the week`;
const gaps = n => n + 3 <= PERIODS && [two(1, n + 2), two(1, n + 3), `${n} free between`, `${n + 1} free between`];
const freeDaysMax = n => n + 2 < DAYS.length && [[[0, 2, "A"], [n + 1, 2, "A"]], [[0, 2, "A"], [n + 2, 2, "A"]], `${s(n, "free day")} between`, `${s(n + 1, "free day")} between`];
const lateStart = n => n + 2 <= PERIODS && [[[0, n + 1, "A"]], [[0, n + 2, "A"]], `Starts after ${s(n, "free period")}`, `Starts after ${s(n + 1, "free period")}`];
const earlyEnd = n => n + 2 <= PERIODS && [[[0, PERIODS - n, "A"]], [[0, PERIODS - n - 1, "A"]], `Ends with ${s(n, "free period")}`, `Ends with ${s(n + 1, "free period")}`];
const sameDay = n => Array.from({ length: n }, (_, i) => [[i, 1, "A"], [i, 4, "B"]]).flat();
const reversed = n => Array.from({ length: n }, (_, i) => [[i, 1, "B"], [i, 4, "A"]]).flat();
// "Allowed exceptions": the forbidden picture needs one more than allowed.
const orderedDay = n => n < DAYS.length && [[[0, 1, "A"], [0, 4, "B"]], reversed(n + 1), "A comes before B", n ? `B first on ${n + 1} days` : "B comes first"];
const together = n => n > 1 && n <= DAYS.length && [classes(n).map((_, i) => [i, 2, "A"]),
  classes(n).map((_, i) => [i, i < n - 1 ? 2 : 4, "A"]), `${n} at the same time`, n === 2 ? "Never at the same time" : `Only ${n - 1} at the same time`, classes(n)];
const weekRoomsMax = n => n > 0 && n < DAYS.length && [
  distinctMarks(n, "R", true), distinctMarks(n + 1, "R", true),
  `Uses ${s(n, "room")} in the week`, `Uses ${s(n + 1, "room")} in the week`,
];
const LIMIT = {
  a_1: n => n < DAYS.length && [n ? sameDay(n) : [[0, 1, "A"], [1, 4, "B"]], sameDay(n + 1), n ? `Share ${s(n, "day")}` : "Different days", `Share ${s(n + 1, "day")}`],
  a_16: together, a_36: together,
  // The engine asks for more than n empty periods between A and B.
  a_14: n => n >= 0 && n < DAYS.length && [
    [[0, 2, "A"], [0, 2, "B"]],
    Array.from({ length: n + 1 }, (_, i) => [[i, 2, "A"], [i, 4, "B"]]).flat(),
    "A and B share the same period", n ? `Differ on ${n + 1} days` : "Different periods",
  ],
  a_63: n => n >= 0 && n + 2 <= PERIODS && [
    [...run(n + 1, 1, "A", 0), [1, 1, "A"]],
    [...run(n + 2, 1, "A", 0), [1, 1, "A"]],
    n ? `Class 1 leads by ${n} at week end` : "Both classes even at week end",
    `Class 1 leads by ${n + 1} at week end`, ["Class 1", "Class 2"],
  ],
  a_64: n => n >= 0 && n + 2 <= PERIODS && [
    [...run(n + 1, 1, "A", 0), [1, 1, "A"]],
    [...run(n + 2, 1, "A", 0), [1, 1, "A"]],
    n ? `Class 1 leads by ${n} at day end` : "Both classes even at day end",
    `Class 1 leads by ${n + 1} at day end`, ["Class 1", "Class 2"],
  ],
  a_22: n => n + 3 <= PERIODS && [[[0, 1, "A"], [0, n + 3, "B"]], [[0, 1, "A"], [0, n + 2, "B"]],
    `${s(n + 1, "empty period")} between`, n ? `Only ${s(n, "empty period")} between` : "B comes straight after A"],
  a_24: n => n > 0 && n < PERIODS && [
    distinctMarks(n, "R"), distinctMarks(n + 1, "R"),
    `Uses ${s(n, "room")} in a day`, `Uses ${s(n + 1, "room")} in a day`,
  ],
  a_25: weekRoomsMax,
  a_80: weekRoomsMax,
  a_39: n => n > 0 && n < DAYS.length && [
    [...classes(n).map((_, i) => [i, 2, "R" + (i + 1)]), [n, 4, "R" + (n + 1)]],
    classes(n + 1).map((_, i) => [i, 2, "R" + (i + 1)]),
    `${s(n, "room")} at the same period`, `${s(n + 1, "room")} at the same period`, classes(n + 1),
  ],
  a_43: n => n > 0 && n < DAYS.length && [
    [...classes(n).map((_, i) => [i, 2, "A"]), [n, 4, "A"]],
    classes(n + 1).map((_, i) => [i, 2, "A"]),
    `${s(n, "teacher")} at the same period`, `${s(n + 1, "teacher")} at the same period`, classes(n + 1),
  ],
  a_48: n => n >= 0 && n + 2 < WEEKS.length && [
    [[0, 2, "A"], [n + 1, 2, "A"]], [[0, 2, "A"], [n + 2, 2, "A"]],
    `${s(n, "free week")} between`, `${s(n + 1, "free week")} between`, WEEKS,
  ],
  a_50: n => n >= 0 && n < PERIODS && [
    [...run(n, 1, "R1"), [0, n + 1, "R2"]], run(n + 1, 1, "R1"),
    `${s(n, "period")} in selected room`, `${s(n + 1, "period")} in selected room`,
  ],
  a_51: n => n > 0 && n <= PERIODS && [
    run(n, 1, "R1"), [...run(n - 1, 1, "R1"), [0, n, "R2"]],
    `${s(n, "period")} in selected room`, `Only ${s(n - 1, "period")} in selected room`,
  ],
  a_54: n => n > 0 && n < SUBJ_MARKS.length && [
    Array.from({ length: n }, (_, i) => [0, i + 1, SUBJ_MARKS[i]]),
    Array.from({ length: n + 1 }, (_, i) => [0, i + 1, SUBJ_MARKS[i]]),
    `${s(n, "subject")} in a day`, `${s(n + 1, "subject")} in a day`,
  ],
  a_56: n => n > 1 && n < SUBJ_MARKS.length && [
    Array.from({ length: n }, (_, i) => [0, i + 1, SUBJ_MARKS[i]]),
    Array.from({ length: n + 1 }, (_, i) => [0, i + 1, SUBJ_MARKS[i]]),
    `${n} different in a row`, `${n + 1} different in a row`,
  ],
  a_57: n => n > 0 && n < WEEKS.length && [
    [...Array.from({ length: n }, (_, i) => [i, 2, "A"]), [n, 4, "A"]],
    Array.from({ length: n + 1 }, (_, i) => [i, 2, "A"]),
    `Period 2 used in ${s(n, "week")}`, `Period 2 used in ${s(n + 1, "week")}`, WEEKS,
  ],
  a_58: n => n > 0 && n < PERIODS && [
    distinctMarks(n, "B"), distinctMarks(n + 1, "B"),
    `Uses ${s(n, "building")} in a day`, `Uses ${s(n + 1, "building")} in a day`,
  ],
  a_71: n => n >= 0 && n < PERIODS && [
    [...run(n, 1, "Emg"), [0, n + 1, "Opt"]], run(n + 1, 1, "Emg"),
    `${s(n, "period")} in emergency room`, `${s(n + 1, "period")} in emergency room`,
  ],
  a_72: n => n > 0 && n <= PERIODS && [
    run(n, 1, "Opt"), [...run(n - 1, 1, "Opt"), [0, n, "Emg"]],
    `${s(n, "period")} in optimal room`, `Only ${s(n - 1, "period")} in optimal room`,
  ],
  a_79: n => n > 0 && n < DAYS.length && [
    distinctMarks(n, "B", true), distinctMarks(n + 1, "B", true),
    `Uses ${s(n, "building")} in the week`, `Uses ${s(n + 1, "building")} in the week`,
  ],
  a_81: n => n >= 0 && n + 2 <= PERIODS && [
    altMarks(n, "R1", "R2"), altMarks(n + 1, "R1", "R2"),
    `${s(n, "room change")} in a day`, `${s(n + 1, "room change")} in a day`,
  ],
  a_85: n => n >= 0 && n + 2 <= PERIODS && [
    altMarks(n, "B1", "B2"), altMarks(n + 1, "B1", "B2"),
    `${s(n, "building change")} in a day`, `${s(n + 1, "building change")} in a day`,
  ],
  a_61: n => n > 0 && n < DAYS.length && [classes(n).map((_, i) => [i, i + 1, "A"]), classes(n + 1).map((_, i) => [i, i + 1, "A"]),
    `Taught in ${n} ${n === 1 ? "class" : "classes"}`, `Taught in ${n + 1} classes`, classes(n + 1)],
  a_82: orderedDay, a_83: orderedDay,
  a_3: atLeast(run, PERIODS, n => `${n} in the day`),
  a_5: gaps, a_28: gaps,
  a_7: atMost(days, DAYS.length, n => `Period 2 on ${s(n, "day")}`),
  a_8: atMost(days, DAYS.length, n => `Period 2 on ${s(n, "day")}`),
  a_12: atLeast(fill, 25, perWeek), a_38: atLeast(fill, 25, perWeek),
  a_13: atMost(fill, 25, perWeek), a_31: atMost(fill, 25, perWeek),
  a_15: n => n > 0 && n < DAYS.length && [
    [...classes(n).map((_, i) => [i, 2, "A"]), [n, 4, "A"]], classes(n + 1).map((_, i) => [i, 2, "A"]),
    `${n} at the same time`, `${n + 1} at the same time`, classes(n + 1)],
  a_17: atMost(run, PERIODS, n => `Uses ${s(n, "period number")}`),
  a_18: n => n > 2 && n <= PERIODS && [two(1, n), two(1, n - 1), `First to last: ${n}`, `First to last: ${n - 1}`],
  a_19: n => n > 1 && n < PERIODS && [two(1, n), two(1, n + 1), `First to last: ${n}`, `First to last: ${n + 1}`],
  a_20: freeDaysMax, a_73: freeDaysMax,
  a_23: atMost(days, DAYS.length, n => `${s(n, "day")} in a row`),
  a_26: n => n > 1 && n + 2 <= PERIODS && [two(1, n + 2), two(1, n + 1), `A gap of ${n}`, `A gap of ${n - 1}`],
  a_37: atMost(n => run(n).map(([r, p], i) => [r, p, i % 2 ? "B" : "A"]), PERIODS, n => `${n} in a row together`),
  a_67: lateStart, a_69: lateStart, a_68: earlyEnd, a_70: earlyEnd,
  a_74: atMost(days, DAYS.length, dayCount), a_78: atMost(days, DAYS.length, dayCount),
  a_75: n => n > 1 && n < PERIODS && [two(1, n + 1), two(1, n), `${n} periods apart`, `${s(n - 1, "period")} apart`],
  a_84: atMost(run, PERIODS, n => `${n} in a row`),
  a_4: n => n + 3 <= PERIODS && [[[0, 1, "A"], [0, n + 2, "A"]], [[0, 1, "A"], [0, n + 3, "A"]], `${n} free between`, `${n + 1} free between`],
  a_6: n => n < PERIODS && [run(n), run(n + 1), `${n} in a row`, `${n + 1} in a row`],
  a_10: n => n < PERIODS && [run(n), run(n + 1), `${n} in the day`, `${n + 1} in the day`],
  a_0: n => n < DAYS.length && [days(n), days(n + 1), `On ${n} ${n === 1 ? "day" : "days"}`, `On ${n + 1} days`],
  a_9: n => n > 1 && n <= DAYS.length && [days(n), days(n - 1), `On ${n} days`, `On ${n - 1} ${n === 2 ? "day" : "days"}`],
  a_27: n => n + 3 <= PERIODS && [[[0, 1, "A"], [0, n + 2, "A"]], [[0, 1, "A"], [0, n + 3, "A"]], `${n} free between`, `${n + 1} free between`],
  a_77: n => n > 0 && n + 1 < DAYS.length && [[[0, 2, "A"], [n + 1, 2, "A"]], [[0, 2, "A"], [n, 2, "A"]], `${n} free ${n === 1 ? "day" : "days"} between`, `${n - 1} free days between`],
};

LIMIT.a_86 = LIMIT.a_77;

export function relationExample({ typ, param1, positions }) {
  if (typ === "a_60") {
    const { from, to } = positions && typeof positions === "object" ? positions : {};
    const outside = from > 1 ? from - 1 : to + 1;
    if (!(from >= 1 && to >= from && to <= PERIODS && outside <= PERIODS)) return null;
    return { ok: [[0, from, "A"]], no: [[0, outside, "A"]], okText: `Starts in periods ${from} to ${to}`, noText: "Starts outside them", rows: DAYS };
  }
  if (typ === "n_16") {
    const last = positions === "last";
    return { ok: [[0, last ? PERIODS : 1, "A"]], no: [[0, 3, "A"]], okText: last ? "Last period" : "First period", noText: "Middle of the day", rows: DAYS };
  }
  const row = FIXED[typ] || (LIMIT[typ] && Number.isInteger(param1) && LIMIT[typ](param1));
  if (!row) return null;
  const [ok, no, okText, noText, rows = DAYS] = row;
  return { ok, no, okText, noText, rows };
}

export const EXAMPLE_TYPES = ["n_16", ...Object.keys(FIXED), ...Object.keys(LIMIT)];
