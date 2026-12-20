// Small allowed / not allowed timetables for the relation editor.
// Each cell is [row, period, mark]. Rows are days unless `rows` names classes.
// workspace_rules.test.js runs every picture through the rule engine, so an
// example can never contradict what the timetable is actually checked against.
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
export const PERIODS = 6;
const run = (n, from = 1, mark = "A", row = 0) => Array.from({ length: n }, (_, i) => [row, from + i, mark]);
const days = n => Array.from({ length: n }, (_, i) => [i, 2, "A"]);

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
  a_76: [[[0, 1, "A"], [0, 3, "B"]], [[0, 1, "A"], [0, 2, "B"]], "They do not touch", "They touch"],
};
const LIMIT = {
  a_4: n => n + 3 <= PERIODS && [[[0, 1, "A"], [0, n + 2, "A"]], [[0, 1, "A"], [0, n + 3, "A"]], `${n} free between`, `${n + 1} free between`],
  a_6: n => n < PERIODS && [run(n), run(n + 1), `${n} in a row`, `${n + 1} in a row`],
  a_10: n => n < PERIODS && [run(n), run(n + 1), `${n} in the day`, `${n + 1} in the day`],
  a_0: n => n < DAYS.length && [days(n), days(n + 1), `On ${n} ${n === 1 ? "day" : "days"}`, `On ${n + 1} days`],
  a_9: n => n > 1 && n <= DAYS.length && [days(n), days(n - 1), `On ${n} days`, `On ${n - 1} ${n === 2 ? "day" : "days"}`],
  a_27: n => n + 3 <= PERIODS && [[[0, 1, "A"], [0, n + 2, "A"]], [[0, 1, "A"], [0, n + 3, "A"]], `${n} free between`, `${n + 1} free between`],
  a_77: n => n > 0 && n + 1 < DAYS.length && [[[0, 2, "A"], [n + 1, 2, "A"]], [[0, 2, "A"], [n, 2, "A"]], `${n} free ${n === 1 ? "day" : "days"} between`, `${n - 1} free days between`],
};

export function relationExample({ typ, param1, positions }) {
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
