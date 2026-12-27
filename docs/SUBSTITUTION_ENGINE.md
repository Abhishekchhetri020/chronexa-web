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

---

## F2 Change a lesson, or add an extra lesson, for one date

The timetable itself never changes. Records live with the workspace:
- `school.lessonChanges = [{ id, date, cardId, period?, roomId?, subjectId?, teacherId?, note? }]`
- `school.extraLessons = [{ id, date, period, classIds, subjectId, teacherIds, classroomId?, note? }]`

They are written from the day's plan by `persistPlan` (one Undo step) and
read back by `buildPlan`, which adds them as plan slots:
- a changed lesson slot has `lessonChange: true`, `changed` (only the keys
  asked for), `original` (the timetable values), `changeText`, and its
  `period`, `subjectId`, `classroomId`, `teacherIds`, `note` hold the new
  values; `absentTeacherId` is `null` (or the absent teacher when the lesson
  also needs cover, still one slot).
- an extra lesson slot has `extra: true`, `extraId`, `cardId` and `slotKey`
  `"extra::<id>"`, `type: "EXTRA"`, `teacherIds`/`teacherId`/`teacher`, `note`.
- `projectAssignments` rows carry `changes` / `changeText` / `original` for a
  change and `extra` / `extraId` / `teacher` for an extra lesson. `uncovered`
  is only true when a lesson of an absent teacher still has no one.

### `changeLesson(school, plan, slotOrKey, changes)`
- **Call:** inside `ctx.change("Change a lesson", plan => { const done = changeLesson(ctx.school, plan, key, { teacherId, roomId, subjectId, period, note }); if (!done.ok) { ctx.toast(done.reason, { tone: "bad" }); return false; } })`.
  `slotOrKey` is a slot, a slotKey or a cardId (a lesson with no slot yet is
  taken from `lessonOptions`). Only the keys given change; `null` or `""`
  clears that change; a value equal to the timetable's is cleared too.
- **Result:** `{ ok: true, slot }` (or `{ ok: true, slot: null, reverted: true }`
  when every change was cleared and the lesson is back as the timetable has
  it), or `{ ok: false, reason }` with one plain sentence.
- **Example:** `changeLesson(school, plan, "card1", { period: 4, note: "Bring the worksheet" })`
  → `ok: true`, the slot is at period 4 and `changeText` is
  `"Moved to period 4, Note: Bring the worksheet"`. After `persistPlan`,
  `buildPlan` shows the same slot and `school.cards` is untouched.
- **Screen:** on a lesson with nobody away, "Change this lesson" with teacher,
  room, subject, period and note fields; show `done.reason` beside the form.

### `takeBackLessonChange(school, plan, slotOrKey)`
- **Call:** inside `ctx.change("Take back the lesson change", ...)`.
- **Result:** `true` when the lesson was changed; the slot's fields go back to
  `original` and its change flags are removed (a slot created only for the
  change is removed from the plan; a cover slot stays). `false` otherwise.
- **Example:** `takeBackLessonChange(school, plan, "card1")` → `true`; after
  `persistPlan` the date has no change records again.
- **Screen:** "Take it back" on a changed lesson slot and in the change list.

### `addExtraLesson(school, plan, { classIds | classId, subjectId, teacherId, roomId?, period, note? })`
- **Call:** inside `ctx.change("Add an extra lesson", ...)`; returns
  `{ ok: true, slot }` or `{ ok: false, reason }` with one plain sentence.
- **Result:** a new extra lesson slot for `plan.date`, with id
  `extra_<date>_<n>` and `slotKey` `"extra::<id>"`.
- **Example:** `addExtraLesson(school, plan, { classIds: ["c1", "c2"],
  subjectId: "s2", teacherId: "t3", roomId: "r3", period: 4 })` → `ok: true`;
  after `persistPlan` `school.extraLessons` has the record and `buildPlan`
  shows the slot.
- **Screen:** "Add an extra lesson" on the day screen: one or more classes,
  subject, teacher, room, period and a note.

### `takeBackExtraLesson(plan, slotOrKey)`
- **Call:** inside `ctx.change("Take back the extra lesson", ...)`.
- **Result:** `true` when an extra lesson slot was removed from the plan;
  after `persistPlan` its record is gone. `false` otherwise.
- **Example:** `takeBackExtraLesson(plan, "extra::extra_2026-09-07_1")` → `true`.
- **Screen:** "Take it back" on an extra lesson slot.

### `lessonChangeProblem(school, plan, slot, changes)` and `extraLessonProblem(school, plan, input)`
- **Call:** before saving, from the same inputs as above; also called inside
  `changeLesson` / `addExtraLesson`.
- **Result:** `null` when clear, else one short plain sentence:
  `"VI A already has a lesson in period 4."`, `"Bala Iyer already teaches in
  period 4."`, `"Room 102 is already in use in period 4."`, `"Lab 1 is out of
  use in period 4."`, `"Chetan Das is absent in period 4."`, `"Choose a
  teaching period."` and so on. Every class of a joined extra lesson and every
  class/teacher/room clash is checked, including changes and extra lessons
  already on the plan for that day.
- **Example:** `extraLessonProblem(school, plan, { classIds: ["c1"], subjectId:
  "s2", teacherId: "t2", period: 3 })` → `"Bala Iyer already teaches in period 3."`.
- **Screen:** show the reason beside the form; fields can be chosen before the
  clash clears.

`describeAssignment(row)` says `"Extra lesson: Chetan Das"` for an extra and
`changeText` (e.g. `"Teacher changed to Chetan Das, Moved to period 4"`) for a
changed lesson.

---

## F3 Chain cover: B takes A's lesson while C takes B's lesson

Rows: a chain is saved as two substitution rows. A's row (the absent teacher)
has `chain: true` and `chainTo: "<B slotKey>"`. B's row has
`absentTeacherId: B`, `substituteTeacherId: C`, `chain: true`,
`chainFrom: "<A slotKey>"`, `chainTeacherId: A`. B is not marked away. After
`persistPlan`, `buildPlan` shows both slots; `effectiveDayRows` shows B in
front of A's class and C in front of B's class. `removeAbsence` for A drops
both rows (and their slots after the reload).

### `chainOptions(school, plan, slot)`
- **Call:** `chainOptions(school, plan, slot)` for a slot of an absent teacher
  that is still open.
- **Result:** at most 5 options, best first:
  `[{ teacherId, teacher, otherTeacherId, otherTeacher, score, bScore, cScore,
  directScore, period, lesson: { cardId, period, classId, classIds,
  classSection, subjectId, subject }, why }]`.
  `teacherId` is B (takes A's lesson), `otherTeacherId` is C (takes B's
  lesson). `score` is `bScore + cScore`, sorted high to low.
  Offered only when B knows the class or the subject, B teaches a lesson at
  that period, C is free then and may take B's lesson, and B's score for A's
  lesson is strictly above the best direct choice (`directScore`, or the
  minimum score when nobody direct qualifies). `why` is short plain sentences.
- **Example:** `chainOptions(school, plan, slot)[0]` → `{ teacherId: "t2",
  teacher: "Bala Iyer", otherTeacherId: "t3", otherTeacher: "Chetan Das",
  score: 300, bScore: 155, cScore: 145, directScore: 130, period: 1, lesson:
  { cardId: "cardB", ... }, why: ["Bala Iyer knows this class", "Chetan Das is
  free in period 1", "better than the direct choice"] }`.
- **Screen:** in the slot's chooser, a "Chain cover" section showing B and C
  with `why`; each option is one button. Show nothing when the list is empty.

### `applyChain(school, plan, slotOrKey, option)`
- **Call:** inside `ctx.change("Chain cover", plan => { const done =
  applyChain(ctx.school, plan, slotKey, option); if (!done.ok) { ...; return
  false; } })`. It checks the option still fits, fills A's slot with B and
  adds B's lesson slot filled with C, both `chain: true` (one step, one Undo).
- **Result:** `{ ok: true, slot, chained }` (A's slot and B's lesson slot) or
  `{ ok: false, reason }` with one plain sentence.
- **Example:** `applyChain(school, plan, aSlot.slotKey, option)` → A's
  `substituteTeacherId` is `"t2"`, `chainTo` is `"cardB::t2"`; the new slot for
  `cardB` has `absentTeacherId: "t2"`, `substituteTeacherId: "t3"`,
  `chainFrom` A's slotKey.
- **Screen:** "Give them the chain" button on a chain option, then save the
  plan.

### `undoChain(plan, slotOrKey)`
- **Call:** inside `ctx.change("Take back the chain", ...)`; `slotOrKey` may be
  either half.
- **Result:** `true` when the slot was part of a chain: A's substitute is
  cleared, B's lesson slot is removed and both chain links are cleared. `false`
  otherwise.
- **Example:** `undoChain(plan, aSlot.slotKey)` → `true`; after `persistPlan`
  A's lesson is open again and B's lesson is back with its own teacher.
- **Screen:** "Take back the chain" on either half and on the notice/days
  where a chain is shown.

---

## F4 Lessons that need no cover: moving a later lesson, or the edge of the day

### `moveIdeas(school, plan, slot)`
- **Call:** `moveIdeas(school, plan, slot)` for an open slot of an absent
  teacher (filled, cancelled and shifted slots return `[]`).
- **Result:** ideas, best first:
  - bring: `{ kind: "bring", cardId, period, fromPeriod, classId, classIds,
    classSection, subjectId, subject, teacherIds, teacher, classroomId, room,
    why }` — a later lesson of the same class (same day) can come to the gap
    period; its teacher is free then, its room is free and not out of use, and
    every class of a joined lesson is free in the gap. `period` is the gap,
    `fromPeriod` the lesson's own later period.
  - edge: `{ kind: "end" | "start", period, classIds, classSection, why }` —
    every class of the gap lesson has no lessons after the gap (`end`: finish
    early) or none before it (`start`: start late). A first-period gap offers
    `start`; a last-period gap offers `end`.
  Bring ideas come first (nearest later period first), then the edge idea.
  `why` is short plain sentences. The gap lesson itself is replaced, so its
  room and class never count as a clash.
- **Example:** `moveIdeas(school, plan, gapSlot)[0]` → `{ kind: "bring",
  cardId: "cardE", period: 1, fromPeriod: 3, teacher: "Bala Iyer", room:
  "Room 102", why: ["Bala Iyer is free in period 1", "Room 102 is free in
  period 1"] }`.
- **Screen:** the slot's chooser shows "No one needed" ideas: "Bring English
  from period 3" with `why`, "Let IX A finish early" / "Let IX A start late".

### `applyMove(school, plan, slotOrKey, idea)`
- **Call:** inside `ctx.change("No cover needed", ...)` with one idea from
  `moveIdeas`.
- **Result:** `{ ok: true, moved?, cancelled, idea }` or `{ ok: false, reason }`
  with one plain sentence ("This move no longer fits." or a clash reason).
  - bring: the gap lesson is cancelled (`cancellationReason: "Lesson moved from
    period 4"`) and the later lesson is moved to the gap with the existing
    SHIFTED way (`movedFrom`, `period`, `status: "SHIFTED"`), after a
    `shiftConflict` check. If the check fails, the cancellation is undone and
    nothing changes.
  - end / start: the gap lesson is cancelled with `cancellationReason: "The
    class finishes early"` or `"The class starts late"`.
- **Example:** `applyMove(school, plan, gapSlot.slotKey, idea)` → gap slot
  `CANCELLED`, the lesson from period 3 has `period: 1`, `movedFrom: 3`,
  `status: "SHIFTED"`; after `persistPlan` and `buildPlan` both are back and
  `school.cards` is unchanged.
- **Screen:** "Use this" on each idea; the plan saves as one Undo step.

---

## F5 Times a teacher cannot be asked, and standing duty times

Saved with the staff rules (`school.coverRules`, a cover record):
- `coverRules.teachers[teacherId].cannotAsk = [{ day, period }]`
- `coverRules.duty = [{ day, period, teacherIds }]`

`day` is 0 Monday to 6 Sunday, `period` is a teaching period (up to the
school's periods per day). Bad records are ignored; other cover rules are kept.

### `cannotAskAt(school, teacherId, day, period)`
- **Call:** `cannotAskAt(school, "t2", 0, 1)` — used by the ranking engine.
- **Result:** `true` when that teacher cannot be asked at that weekday and
  period.
- **Example:** after `recordCannotAsk(school, { teacherId: "t2", day: 0, period: 1 })`,
  `cannotAskAt(school, "t2", 0, 1)` → `true`, `cannotAskAt(school, "t2", 0, 2)` → `false`.
- **Screen:** Staff and rules → Who can be asked: a small weekday-by-period
  grid (or list) per teacher "Cannot be asked".

### `standingDutyAt(school, day, period)`
- **Call:** `standingDutyAt(school, 0, 2)` — used by the ranking engine.
- **Result:** teacher ids on standing duty at that weekday and period, in the
  order saved.
- **Example:** `standingDutyAt(school, 0, 2)` → `["t4"]`.
- **Screen:** Staff and rules → Who can be asked: standing duty times (weekday,
  period, teachers).

### `listCannotAsk(school, teacherId?)`, `recordCannotAsk(school, { teacherId, day, period })`, `removeCannotAsk(school, { teacherId, day, period })`
- **Call:** inside `ctx.edit("Times a teacher cannot be asked", s => ...)`.
- **Result:** list → valid `[{ teacherId, day, period }]` sorted by day and
  period; record → the record (the same time twice stays once) and throws a
  plain sentence for a bad teacher, weekday or period; remove → how many were
  removed.
- **Example:** `recordCannotAsk(school, { teacherId: "t2", day: 0, period: 1 })`
  → `{ teacherId: "t2", day: 0, period: 1 }`.
- **Screen:** the cannot-ask grid; remove a time with one click.

### `listStandingDuty(school)`, `recordStandingDuty(school, { day, period, teacherIds })`, `removeStandingDuty(school, { day, period })`
- **Call:** inside `ctx.edit("Standing duty times", s => ...)`.
- **Result:** list → valid `[{ day, period, teacherIds }]` sorted by day and
  period (records with the same day and period merged); record → sets that
  time's teachers (empty `teacherIds` clears the time), throws a plain
  sentence for a bad weekday or period; remove → how many records were
  removed.
- **Example:** `recordStandingDuty(school, { day: 0, period: 2, teacherIds: ["t4"] })`
  → `{ day: 0, period: 2, teacherIds: ["t4"] }`.
- **Screen:** the standing duty list in Staff and rules and on the day screen's
  "On duty" part for the periods that have a standing duty.

### How the ranking uses them
- `rankCandidates` / `rankCandidatesForGroup` / `buildSmartPlan`:
  - A teacher marked cannot-ask at that weekday and period is **never chosen
    automatically** (`forAuto: true` skips them; the same is true for a group
    and for the whole-day fill).
  - By hand (`rankCandidates` without `forAuto`) they still appear, with
    `cannotAsk: true`, warning `"cannot be asked at this time"` and the
    penalty in their breakdown, so the chooser can show the reason.
  - A teacher on standing duty at that weekday and period gets the "on duty"
    bonus, `isOnDuty: true` and `"on duty"` in `why`, so duty teachers are
    chosen first at those times.
- **Example:** Monday P1 with t2 unable to be asked: `byId(rankCandidates(...))`
  has t2 with `cannotAsk: true`; `{ forAuto: true }` has no t2;
  `buildSmartPlan` leaves Monday P1 open and fills Monday P2.
- **Screen:** the chooser lists cannot-ask teachers last with the warning; the
  auto-fill count excludes them.

---

## F7 Fill the day as one assignment

`buildSmartPlan(school, plan)` (also `fillDay`) fills every open slot as ONE
assignment for the whole day instead of one period after another:
1. as many lessons covered as possible (a merged pair counts as two lessons),
2. then the best total points, where each further cover in a day costs the same
   teacher more (`extraCoverCost`), so nobody is asked again and again,
3. then fair share: a bounded pass (at most 4 rounds, 200 moves) moves an
   equal-score cover from a more loaded teacher to a less loaded one.

It never goes over a teacher's day or week limit (a cover at a period already
counted today for that teacher, such as a saved substitution, does not add to
the count), never picks `never`, cannot-ask, absent, unavailable, busy, early
years or a teacher below `minimumScore` (-100: only somebody badly overloaded;
points decide the order, they are not a reason to leave a class alone), and leaves names chosen by hand alone.
`buildSmartPlanOneByOne` is the old one-period-after-another fill, kept as the
floor: when the whole-day fill leaves a lesson open, the better of the two
results is returned, so the fill never covers fewer lessons and, at the same
coverage, never takes fewer points.

The same input always gives the same result (edges and rooms are walked in a
fixed order; the flow is a deterministic min-cost max-flow).

- **Call:** `buildSmartPlan(school, plan)` — used by `planSmartFill` / `ctx.fill`.
- **Result:** `{ plan, assignments, gaps, actingAssignments }`, the same shape as
  before. `plan` is a new object; the input plan is untouched.
- **Example:** a Monday with two open Maths lessons and four free teachers:
  `buildSmartPlan(school, plan).plan.slots` has both filled, with the highest
  total points, inside limits; a merged pair is filled with the same teacher.
- **Screen:** "Fill the day" just calls it and saves the plan (one Undo step);
  the "Fill the rest" button does the same.
- **Proof (tests/subs_fill_day.test.js):** 300 seeded random schools: never
  fewer lessons covered, and at equal coverage never fewer points; the same
  input gives the same result; 30 absent teachers in a 100 teacher school
  well under 150 ms (about 70 ms in the check).

Files: `js/ui/substitution/min_cost_flow.js` holds the small deterministic
min-cost max-flow.

### `buildSmartPlanOneByOne(school, plan)`
- **Call:** only in tests and as the fill's floor.
- **Result:** the old result shape, one period after another.
- **Example:** same inputs as above; its result is compared with the whole-day
  fill.

---

## F8 Register patterns

Pure functions in `js/subs/core/register.js`; each takes the workspace and two
dates (YYYY-MM-DD) like the other register functions. Over a month they are
quick (the register cache is shared).

### `absencePatterns(ws, from, to)`
- **Call:** `absencePatterns(ws, "2026-09-01", "2026-10-31")`.
- **Result:** `{ total, weekdays: [{ day, name, days } x7], months: [{ month,
  days }] }`. Days are counted like `absenceRegister`: a full day is 1, a part
  day is the fraction of that teacher's own lessons it covers; only school
  days count. Weekdays are all seven (0 = Monday to 6 = Sunday); months are
  every month the range touches, oldest first.
- **Example:** `absencePatterns(ws, "2026-09-07", "2026-09-08")` →
  `{ total: 1.5, weekdays: [{ day: 0, name: "Monday", days: 1 }, { day: 1,
  name: "Tuesday", days: 0.5 }, ...], months: [{ month: "2026-09", days: 1.5 }] }`.
- **Screen:** Register → Patterns: a weekday bar list ("Mondays are the most
  missed") and a month list.

### `lostLessonPatterns(ws, from, to)`
- **Call:** `lostLessonPatterns(ws, from, to)`.
- **Result:** `{ total, byClass: [{ classId, className, lessons, open,
  cancelled }], bySubject: [{ subjectId, subject, lessons, open, cancelled }] }`,
  sorted by lessons (most first, then name). `open` is a lesson of an absent
  teacher that ended with nobody; `cancelled` is a cancelled lesson (including
  a class out or a lesson cancelled by hand). A joined lesson counts once in
  `total` and once in each of its classes. Shifted and changed lessons are not
  lost.
- **Example:** `lostLessonPatterns(ws, "2026-09-07", "2026-09-08")` → `{ total:
  4, byClass: [{ classId: "c1", className: "VI A", lessons: 3, open: 2,
  cancelled: 1 }, ...], bySubject: [...] }`.
- **Screen:** Register → Patterns: "Lessons lost" two small tables, by class and
  by subject, with nobody and cancelled shown.

### `coverSharePattern(ws, from, to)`
- **Call:** `coverSharePattern(ws, from, to)`.
- **Result:** `{ totalCovers, totalFreePeriods, teachers: [{ teacherId, name,
  covered, freePeriods, expected, difference, never? }] }`. `covered` comes
  from `coverRegister` (a merged pair counts once; supervised included). A
  free period is a teaching period on a school day when the teacher has no
  lesson after that day's cancellations and shifts, is not away then, and is
  not marked never or cannot-ask. `expected` is
  `totalCovers * freePeriods / totalFreePeriods` over the teachers who may be
  asked, rounded to three decimals; `difference` is `covered - expected`.
- **Example:** one cover on a day where t2 has 3 free periods, t3 has 2 and t4
  has 3: `totalFreePeriods: 8`, t2 `expected: 0.375`, t3 `expected: 0.25`
  (covered 1, difference 0.75).
- **Screen:** Register → Patterns: each teacher's covers, free periods, expected
  share and difference (over/under), with never teachers marked and left out
  of the share.

---

## F9 Work for the class

One text per lesson and date, saved with the plan:
`school.classWork = [{ date, cardId, text }]` (a cover record; bad records are
ignored).

### `setClassWork(school, { date, cardId, text })`
- **Call:** inside `ctx.edit("Work for the class", s => setClassWork(s, { date,
  cardId, text }))`; a day screen can also save it together with the plan.
  `cardId` is the lesson's card id, or the extra lesson's `"extra::<id>"`.
- **Result:** the record `{ date, cardId, text }` (text trimmed), or `null`
  when the text is empty (the work is removed). Throws a plain sentence for a
  bad date or a missing lesson id.
- **Example:** `setClassWork(school, { date: "2026-09-07", cardId: "card1",
  text: "Do exercises 5 to 10" })` → `{ date: "2026-09-07", cardId: "card1",
  text: "Do exercises 5 to 10" }`.
- **Screen:** a "Work for the class" text box on each lesson of the day; a
  text per lesson and date, saved with the plan (one Undo step).

### `classWorkFor(school, date, cardId)` and `listClassWork(school, date?)`
- **Call:** `classWorkFor(school, date, cardId)` for one lesson;
  `listClassWork(school)` or `listClassWork(school, date)` for all valid work.
- **Result:** `classWorkFor` → the text or `""`; `listClassWork` →
  `[{ date, cardId, text }]`, oldest date first.
- **Example:** `classWorkFor(school, "2026-09-07", "card1")` → `"Do exercises 5
  to 10"`.
- **Screen:** the lesson's saved text; a list of work per day if needed.

### Where the text appears
- **Plan slots:** `buildPlan(school, date)` sets `slot.classWork` on every slot
  of that lesson and date (also on room-change, change, extra and chain slots).
- **Plan rows:** `projectAssignments(school, plan)` rows carry
  `classWork: "Do exercises 5 to 10"` (or `""`).
- **Notice data:** `publicationContent(school, plan).rows[i].classWork` carries
  the same text.
- **Messages data:** `messageData(school, plan)` (in
  `js/ui/substitution/lifecycle_model.js`) →
  `[{ teacherId, teacher, rows: [{ period, movedFrom, classSection, subject,
  originalTeacher, action, classWork, own }] }]`, one entry per teacher who is
  asked or whose own lesson moved, sorted by teacher name, with `classWork` in
  every row.
- **Example:** with Asha Rao away, Bala Iyer covering P1 VI A Maths and the
  work `"Do exercises 5 to 10"`: the plan row, the notice row and Bala's
  message row all have that text.
- **Screen:** show the work under the lesson on the day board, on the notice
  sheet and in each teacher's message (WhatsApp/copy).
