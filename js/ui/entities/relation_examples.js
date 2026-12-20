// Small allowed / not allowed timetables for the relation editor.
// Each cell is [row, period, mark]. Rows are days unless `rows` names classes.
// workspace_rules.test.js runs every picture through the rule engine, so an
// example can never contradict what the timetable is actually checked against.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
export const PERIODS = 6;
const run = (n, from = 1, mark = "A", row = 0) => Array.from({ length: n }, (_, i) => [row, from + i, mark]);
const days = n => Array.from({ length: n }, (_, i) => [i, 2, "A"]);
const fill = n => Array.from({ length: n }, (_, i) => [Math.floor(i / 5), i % 5 + 1, "A"]);
const classes = n => Array.from({ length: n }, (_, i) => `Class ${i + 1}`);
const two = (a, b) => [[0, a, "A"], [0, b, "A"]];
const s = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
const LIMIT = {
  a_1: n => n < DAYS.length && [n ? sameDay(n) : [[0, 1, "A"], [1, 4, "B"]], sameDay(n + 1), n ? `Share ${s(n, "day")}` : "Different days", `Share ${s(n + 1, "day")}`],
  a_16: together, a_36: together,
  // The engine asks for more than n empty periods between A and B.
  a_22: n => n + 3 <= PERIODS && [[[0, 1, "A"], [0, n + 3, "B"]], [[0, 1, "A"], [0, n + 2, "B"]],
    `${s(n + 1, "empty period")} between`, n ? `Only ${s(n, "empty period")} between` : "B comes straight after A"],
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
