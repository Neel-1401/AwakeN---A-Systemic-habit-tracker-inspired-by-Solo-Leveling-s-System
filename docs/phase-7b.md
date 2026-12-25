# Phase 7b: one-day changes to repeating events

Design approved by the user; saved here on 2026-12-25. Built on branch `phase-7b`.

## Design

1. **Storage:** a change to one day of a repeating event is its own event row, linked to its series,
   that remembers the date and time it was meant to be. A deleted day is the same kind of row, marked
   as skipped. This is migration 0007.
2. **Calendar:** draw the series as usual, minus days that have a change. A moved or edited day shows
   in its new place with its own title and time. A skipped day shows nothing.
3. **From Google:** pull imports changed and deleted days (7a skips them). Reset the sync token once,
   so one full sync picks up the ones already in Google. Each day follows the same conflict rules as a
   whole event.
4. **In AwakeN:** editing or deleting a repeating item asks "This day only" or "Every repeat".
   "This day only" changes just that day in Google too.
5. **Every repeat:** changing the title, description or reminders keeps one-day changes. Changing the
   date, time or repeat warns first, then removes them here and in Google. Deleting a series deletes
   its one-day changes. Invitations stay read-only, single days included.
6. **Google repeat rules:** a small rule reader in `src/core`, no new dependencies. Show every date
   for: every N days, weeks, months or years; chosen weekdays; monthly by date or by "2nd Tuesday" /
   "last Friday"; end dates; "ends after N times"; and dates Google removed. They keep the locked
   "Custom (set in Google Calendar)" picker. For any other rule, show the first date and say on the
   event: "This repeat can't be shown in AwakeN. Only the first date appears. See Google Calendar for
   the rest."

## Additions

- **a.** Before migration 0007 and before resetting the sync token, save a copy of the database file
  next to it and say where it is.
- **b.** The warning in point 5 counts deleted days too, because they would come back: "N changed or
  deleted days will be reset". Cancel is the default button. If cancelled, nothing changes.
- **c.** Check in Google's documentation, or with a test event, what Google really does to one-day
  changes when a series' time changes. If it differs from point 5, say so before building that part.
- **d.** The full sync must not create duplicates or overwrite local changes that haven't been pushed
  yet. Add tests for both.
- **e.** If a one-day change is made offline on a new series, push the series first, then the day.
- **f.** Ticks on a repeating task stay with their day when that day is moved.

## Out of scope

"This and following days".

## When it's built

Run the checks, commit, push `phase-7b`, and stop with a list of what to test in real Google Calendar.
Don't merge into main yet.
