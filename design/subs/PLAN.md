# Substitution: a module of its own

Chronexa has two products on one site: **Timetable** (index.html, exists) and **Substitution** (substitution.html, new). A school that never made its timetable here can still upload its aSc or Untis XML and run substitutions every morning. Read `design/woven/RULES.md` first: its look, wording and "must hold" rules apply here too (plum, coral, peach, Anek Latin, plain short English, no blue, no patterns, no boxes in boxes). Unlike the editor, this page loads none of the old CSS: only `css/subs/*.css`. Keep selectors flat. No `!important`.

**The user:** a coordinator at 7:40 in the morning. Three teachers have called in sick, the first bell is at 8:00. They need every lesson covered, fairly, a notice on the wall and each teacher told, in under two minutes. On a laptop, often on a phone.

## Screens
1. **Start** (`#start`): bring a timetable (file, the one open in Chronexa, or the sample), or continue a school.
2. **Today** (`#day?date=`): who is away, and the day board where every lesson gets someone.
3. **Notice** (`#notice?date=`): the sheet for the wall and the messages for each teacher.
4. **Register** (`#register`): the month: who was away and why, who covered how much, is it fair. Excel and print.
5. **Staff and rules** (`#staff`): who may cover and how much, lessons never to be covered by just anyone, holidays, changing the timetable, backup.

## The frame (js/subs/app.js, coordinator owns it)
A view is `{ render(host, ctx, params), leave?() }`. `render` runs on open and after every change: keep it fast, keep focus and typed text (update in place, or save and restore the focused element). Attach listeners to things inside `host` only; `host` is emptied when the screen changes, not between renders, so attach delegated listeners to an element you create once.

`ctx`: `ws` (workspace), `school` (timetable in use on the date, with `_idx`), `date`, `plan(date?)`, `setDate(ymd, view?)`, `away(ids, {type, periods, reason, fill})`, `back(teacherId)`, `fill()` returns how many were filled, `change(label, plan => {...})` for any edit to a day, `edit(label, school => {...})` for rules and holidays, `undo()`, `toast(text, {undo})`, `go(view, params)`, `open(workspace)`, `store`, `render()`.
Every change saves itself and is one Undo step. Never write to `ws.cover` or the school directly.

`plan` = `{ date, day, absent:[ids], absentTypes, absentPeriods ("all" or "3-5"), absentReasons, dutyPool:[ids], actingCT:{classId: teacherId}, slots:[slot] }`.
`slot` = `{ slotKey, period, classId, classIds, classSection, subjectId, subject, absentTeacherId, absentTeacher, cardId, classroomId, status, type, substituteTeacherId, substituteTeacher, mergedWithKey, movedFrom, note, cancellationReason }`, status PENDING, FILLED, SUPERVISED, CANCELLED, RESCHEDULE or SHIFTED.
Engine calls, all on `window.Substitution`: `setSubstitute(plan, key, teacherId, {supervision?})` (read its code for options), `setCancelled(plan, key, bool, why)`, `movePeriod(school, plan, slot, period)`, `shiftConflict(school, plan, slot, period)`, `mergeSlots`, `unmergeSlots`, `lessonOptions(school, plan)`. On `window.SmartPlanner`: `rankCandidates(school, plan, slot)` best first with `{teacherId, teacher, score, why[], warnings[], today, week, prospectiveStreak, isOnDuty}`, `rankCandidates(..., {allowSwap:true})` adds teachers already covering that period, `isFilled(slot)`, `teacherLoad`, `classTeacherMap`, `eligibleActingCTs`, `timetableRows(school)`. The old screen `js/ui/pages/substitutions_page.js` shows every one of these in use: nothing it can do may be missing here.
Helpers are in `js/subs/core/kit.js` (names, dates, `fam()` subject colours, `clock()`, `icon()`). Shared classes (`sb-btn`, `sb-input`, `sb-page`, `sb-link`, `sb-toast`) are in `css/subs/base.css`. Need an icon or a helper that is missing? Put it in your own file and say so.

## School rules kept with the cover records
`school.coverRules = { teachers: { [id]: { never: true, maxDay: 2, maxWeek: 6 } }, keep: [{ teacherId?, classId?, subjectId?, why }] }`. `never`: is not asked. `maxDay`, `maxWeek`: hard limits for the automatic choice, a warning by hand. `keep`: do not give this lesson to just anyone, move it instead (status RESCHEDULE, never filled automatically). `school.holidays = [{ startDate, endDate, name }]`.

## See your work
`npx vite build` then `npx vite preview --port PORT --strictPort &`. Open `/substitution.html?demo` (a fictional sample school). In the console `Subs` is `ctx`. The sample has no absences: add some with `Subs.away(Subs.school.teachers.slice(3,6).map(t => t.id))`.
