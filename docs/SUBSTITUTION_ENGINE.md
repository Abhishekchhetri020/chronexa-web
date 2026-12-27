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

---

## F1 Room out of use

Data: `school.roomOut = [{ id, date, untilDate, roomId, periods, reason }]`
(a cover record, saved with the workspace). `untilDate` defaults to `date`,
`periods` is `"all"`, a number, or `"3-5"`. Bad records are ignored.

### `recordRoomOut(school, { date, untilDate?, roomId, periods?, reason? })`
- **Call:** inside `ctx.edit("Room out of use", s => recordRoomOut(s, input))`.
- **Result:** the record `{ id, date, untilDate, roomId, room, periods, reason }`.
  Same room and start date and periods replaces the old record. Throws a plain
  sentence for a bad date, no room, a last date before the first, or bad
  periods.
- **Example:** `recordRoomOut(school, { date: "2026-09-07", roomId: "r1",
  reason: "repair" })` → Room 101 is out of use all day on 7 September.
- **Screen:** Staff and rules (or the day screen): "Room out of use" with room,
  first and last day, periods and a reason; list the records with Remove.

### `removeRoomOut(school, { id?, date?, roomId? })`
- **Call:** `removeRoomOut(school, { id })` or `{ date, roomId }` or `{ date }`.
- **Result:** number of records removed.
- **Example:** `removeRoomOut(school, { date: "2026-09-07", roomId: "r1" })` → `1`.
- **Screen:** "Remove" beside a room-out record; a click on the room-out slot
  can clear it for that date.

### `listRoomOut(school, date?)`
- **Call:** `listRoomOut(school)` for all, `listRoomOut(school, date)` for the
  records in use on that date.
- **Result:** `[{ id, date, untilDate, roomId, room, periods, reason }]`, oldest
  first. `room` is the room name when the timetable has it.
- **Example:** `listRoomOut(school, "2026-09-07")[0].room` → `"Room 101"`.
- **Screen:** the list of rooms out of use; the day screen marks those rooms.

### `buildPlan` room-change slots
`buildPlan(school, date)` adds or marks one slot per affected lesson (a card in
a room that is out of use at that period):
- `roomChange: true`
- `roomReason`: `"Room 101 is out of use: repair"` (plain sentence)
- `classroomId`: the original room
- `newRoomId`: chosen room or `null`
- `newRoom`: chosen room name or `""`
- `absentTeacherId`: the absent teacher when there is one, else `null`.

A lesson can need both a teacher and a room: it is still ONE slot with
`absentTeacherId` and `roomChange`. Cancelled lessons are not room-change slots.

### `roomCandidates(school, plan, slot)`
- **Call:** `roomCandidates(school, plan, slot)` for a slot with `roomChange`.
- **Result:** free rooms only (not used by another lesson that period, not out
  of use), best first:
  `[{ roomId, room, score, why, warnings }]`.
  Points in order: seats the class +40, allowed for this subject +30, same
  kind of room +20, same building +10. A room that fails one gets a warning
  instead. `why` and `warnings` are short plain sentences. The lesson's own
  row is ignored (it is leaving its room).
- **Example:** `roomCandidates(school, plan, slot)[0]` →
  `{ roomId: "r3", room: "Lab 1", score: 70, why: ["seats 30 students",
  "allowed for this subject"], warnings: ["a different kind of room", "in
  another building"] }`.
- **Screen:** the room chooser lists `room`, `why` and `warnings`; picking one
  calls `setRoom` and saves with `ctx.change`.

### `setRoom(school, plan, slotKey, roomId)`
- **Call:** inside `ctx.change("Move the room", plan => setRoom(ctx.school, plan, slotKey, roomId))`.
- **Result:** the slot with `newRoomId` and `newRoom` set (or null if the slot
  or room is unknown; `roomId = null` clears it). It never touches the
  substitute, status, score or type: who teaches is unchanged.
- **Example:** `setRoom(school, plan, slot.slotKey, "r3")` → `slot.newRoomId
  === "r3"`, all teaching fields the same.
- **Screen:** the "Choose another room" list on a room-change slot and on a
  lesson that also needs a teacher.

`describeAssignment(row)` says `"Another room needed"` or `"Room changed to
Lab 1"` for a room-change row without a teacher, and appends `", room Lab 1"`
to a teacher when both are set.
