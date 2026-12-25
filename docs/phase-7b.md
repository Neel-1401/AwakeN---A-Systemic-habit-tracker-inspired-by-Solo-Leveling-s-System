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

## What Google really does (tested 2026-12-25 with temporary events)

Google's documentation doesn't say, so this was checked with test events, since deleted.

| "Every repeat" change | Moved and deleted days | A day's own title, description, reminders |
|---|---|---|
| Start time | Reset by Google; deleted days come back | Reset |
| Repeat that drops those days | Reset by Google | Reset |
| Repeat that still includes them, or end time only | Kept | Title and description kept |
| Title or description | Kept | Replaced by the series' new value for that field |
| Reminders (any patch that includes them) | Kept | Replaced |

Decisions:

- Title, description and reminders: a day keeps its own, as in point 5. After changing the series,
  AwakeN sends each day's own values again.
- Any date, time or repeat change warns, then resets, as in point 5. Where Google would have kept a
  one-day change, AwakeN puts that day back to normal in Google.

Also learned: a changed day's Google ID is the series ID plus its original start; a deleted day can be
restored; a day's etag changes when its series or another day changes, so an etag alone doesn't prove
that somebody edited that day. A day Google has reset comes back as cancelled with no link to its series.

## How it's built (2026-12-25)

All six points and additions a-f are built. Waiting for a try-out with real Google Calendar.

- **Storage:** migration 0007 adds `seriesId`, `originalStart`, `skipped` and `syncedCopy` to events,
  with one row per series and original start. `openDatabase` first saves
  `awaken-backup-before-7b.db` next to the database, and stops if that fails. The sync token key goes
  from v1 to v2, so the next sync is a full one.
- **Repository** (`events.ts`): `updateDay`, `deleteDay`, `countDaysToReset`. `updateEvent` refuses to
  reset days unless told it may. Ticks stay under the series ID and the original day.
- **Pull** (`pullSync.ts`, `applyRemote.ts`): one-day changes from every page are applied after the
  series. Cancelled with a series link = that day is deleted; without one = Google reset it.
  `syncedCopy` holds what Google last had, because etags change without a real edit.
- **Push** (`syncQueue.ts`): series first, then its days; a day waits while its series is pending or
  failed. The day is fetched before it's patched. A cancelled day with no series link is never
  patched: it could come back as a separate event. After a series is sent, the days with their own
  title, description or reminders are sent again.
- **A series deleted in Google** while one of its days was changed here and not sent yet: kept and
  marked failed, like any event edited here and deleted there.
- **Dialog** (`EventDialog.tsx`): the "This day only" / "Every repeat" question, the reset warning with
  Cancel focused, and the "can't be shown" message.
- **Tests:** `eventDays.test.ts` runs the real sync queue against a stand-in that behaves like the
  table above; `backup.test.ts` covers the copy and the migration.
