# Substitution engine: functions for the screens

This file is the contract between the Substitution engine and the screens.
Every function named here is available on `window.Substitution` (the loaded
module also exports it from the file named in its heading). Nothing touches the
DOM. Dates are `YYYY-MM-DD`. Weekdays are `0` Monday to `6` Sunday. Periods are
1-based teaching periods. Reasons are short plain sentences.

Undo: every change to saved school data goes through `ctx.edit` / `ctx.change`
(one `APP.mutate` step), and every change to a day's plan goes through
`persistPlan` (also one step), so Undo and Redo cover every action below.
Two-tab protection is unchanged: saves go through `store.saveWorkspace`.

New saved fields are optional and bad values are ignored:
- `school.dayRuns = [{ date, day }]`
- `school.roomOut = [{ id, date, untilDate, roomId, periods, reason }]`
- `school.lessonChanges = [{ id, date, cardId, period?, classroomId?, subjectId?, teacherId?, note? }]`
- `school.extraLessons = [{ id, date, period, classIds, subjectId, teacherIds, classroomId?, note? }]`
- `school.classWork = [{ date, cardId, text }]`
- `coverRules.teachers[id].cannotAsk = [{ day, period }]`
- `coverRules.duty = [{ day, period, teacherIds }]`
- timetable entry `until` (last date it is used)
- substitution row `newRoomId`, `chain`, `chainFrom`, `chainTeacherId`, `chainTo`, `extra`, `lessonChange`

---

## F6 Dates, day runs and timetable ranges

### `dateToDay(date)`
- **Call:** `dateToDay("2026-09-12")` — file `js/ui/substitution/date_rules.js`,
  re-exported from `lifecycle_model.js` and `js/subs/core/kit.js`.
- **Result:** calendar weekday, `0` Monday to `6` Sunday.
- **Example:** `dateToDay("2026-09-12")` → `5` (Saturday).
- **Screen:** only for showing the real calendar day; anything that asks "which
  day of the timetable is this?" uses `dayOf`.

### `dayOf(school, date)`
- **Call:** `dayOf(school, date)` — the one helper that turns a date into a
  weekday. Used by `buildPlan`, the register, `coverDates`, `isSchoolDay` and
  `isDatedHoliday`-based checks.
- **Result:** weekday `0..6` the school runs on that date. If a valid
  `dayRuns` record has this date, its `day` is returned; otherwise the calendar
  weekday.
- **Example:** `school.dayRuns = [{ date: "2026-09-12", day: 0 }]`;
  `dayOf(school, "2026-09-12")` → `0`; `buildPlan(school, "2026-09-12").day`
  → `0` and the Saturday gets Monday's lessons.
- **Screen:** show "runs as Monday" on that date; use `dayOf` for anything that
  maps a date to lessons, never `dateToDay`.

### `recordDayRun(school, { date, day })`
- **Call:** inside `ctx.edit("Say this date runs as a weekday", s => recordDayRun(s, { date, day }))`.
- **Result:** the record `{ date, day }`, or `null` when `day` is the date's
  own calendar weekday (the record is then removed). Throws a plain sentence
  for a bad date or a day outside `0..6`.
- **Example:** `recordDayRun(school, { date: "2026-09-12", day: 0 })` → the
  Saturday runs as a Monday.
- **Screen:** in Staff and rules → Holidays/Calendar, a "Runs as" weekday
  picker per date, and a list of the dates set.

### `removeDayRun(school, { date })`
- **Call:** like `recordDayRun`; returns the number of records removed.
- **Example:** `removeDayRun(school, { date: "2026-09-12" })` → `1`.
- **Screen:** "Remove" beside a date that runs as another weekday.

### `listDayRuns(school)`
- **Call:** `listDayRuns(school)`.
- **Result:** valid records `[{ date, day }]`, oldest first; bad records are
  ignored.
- **Example:** `listDayRuns(school)` → `[{ date: "2026-09-12", day: 0 }]`.
- **Screen:** the list of special dates in Staff and rules.

### `timetableOn(ws, date)` and `setTimetableUntil(ws, from, until)`
- **Call:** `timetableOn(ws, date)` from `store.js` (used by `schoolOn`, the
  register and timetable update); `setTimetableUntil(ws, from, until)` to set
  or, with `until == null`, clear the last date a timetable is used.
- **Result:** `timetableOn` → the timetable entry `{ from, until?, school, ... }`
  in use on that date. An entry is in use from `from` until `until` inclusive;
  after `until` the earlier timetable returns. A bad `until` is ignored.
  `setTimetableUntil` → the entry; throws a plain sentence for a bad date, a
  last date before the first, or no timetable on that `from` date.
- **Example:** entries `from "2000-01-01"` and `from "2026-09-01" until
  "2026-09-30"`: `schoolOn(ws, "2026-09-20")` uses the second,
  `schoolOn(ws, "2026-10-05")` uses the first again.
- **Screen:** in Staff and rules → Timetable, a "Used until" date beside a
  timetable entry; the timetable list marks the one in use today.
