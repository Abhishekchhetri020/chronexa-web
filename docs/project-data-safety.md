# Keeping an editable Chronexa timetable

Use **Save as → Download project** to move a timetable to another browser.
Open the resulting `.chronexa` file from the start screen or **Files → Open**.
This JSON file includes the current school, its source XML if imported, saved
views, student choices, seminar rosters, dated substitution confirmations and
the project's retained automatic versions. It includes personal data and past
edits. Keep it private. Use the publishing tools for a read-only timetable.

**Save** and **Save as → Save** keep named snapshots in this browser. Automatic
versions use the browser's rolling history (20 entries, about 50 MB). Older
versions saved before project tracking remain in local history. Chronexa
cannot safely associate them with a download by school name alone.
The undo stack, open tabs and browser preferences stay local.

If you reload during an edit that has just been committed, select **Restore**
on the previous-session prompt. Completed autosaves normally reopen
automatically. Save a form before reloading. The discard warning in entity
editors protects the draft when closing the form, but drafts are not part of
the timetable until saved.

## aSc XML interchange

An imported XML file serves as a template during XML export. Chronexa updates
the supported tables and retains opaque source rows and attributes. The XML
round-trip tests compare counts and fields including teacher availability,
groups, lesson durations, seminar group and capacity, locks, periods, room
assignments, and week and term masks. Chronexa also writes extensions for
relations and selected building settings. Another program may ignore them.

XML export does not transfer browser history, saved views, dated substitutions
and their confirmation records, or the full set of Chronexa editor settings.
It writes the primary bell schedule. Existing student, student-subject and
room-supervision XML tables can pass through unchanged. Chronexa's exporter
does not translate roster changes, solved seminar memberships, or new
supervision assignments back into those tables. Use the project file when
those edits matter. Tests cover reopening in Chronexa, not desktop aSc.
