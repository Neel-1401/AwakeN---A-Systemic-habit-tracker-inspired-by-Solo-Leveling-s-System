-- Phase 7b: one-day changes to repeating events. db/index.ts saves a copy of the database first.
-- A changed or deleted day is its own row:
-- - seriesId: the repeating event it belongs to. NULL for every other event.
-- - originalStart: when that day was meant to start (UTC ISO, or a day key for an all-day series).
-- - skipped: 1 = that day is deleted; the rest of the row is what it had before.
-- deletedAt on such a row means the change itself was undone: the day follows its series again.
ALTER TABLE events ADD COLUMN seriesId TEXT REFERENCES events(id);
ALTER TABLE events ADD COLUMN originalStart TEXT;
ALTER TABLE events ADD COLUMN skipped INTEGER NOT NULL DEFAULT 0;
-- One row per day, so nothing can store the same day twice.
CREATE UNIQUE INDEX idx_events_series_day ON events(seriesId, originalStart) WHERE seriesId IS NOT NULL;

-- What Google had when AwakeN last saw the event. Google gives a day a new etag when its series
-- changes, so this is what tells a real change there from a knock-on one.
-- '*': AwakeN's own change to the series just rewrote it, so whatever Google has isn't news.
ALTER TABLE events ADD COLUMN syncedCopy TEXT;

-- The next sync is a full one, to fetch the one-day changes earlier syncs skipped.
DELETE FROM settings WHERE key = 'googleSyncToken:v1';

-- Tasks whose Google rule AwakeN couldn't show until now were ticked as a single task. Their tick
-- moves to the first day; from now on each day has its own.
INSERT INTO event_completions (id, eventId, day, completedAt, createdAt, updatedAt, deletedAt)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' ||
             substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
       id, CASE WHEN allDay = 1 THEN startAt ELSE date(startAt, 'localtime') END,
       completedAt, completedAt, completedAt, NULL
FROM events
WHERE kind = 'task' AND completedAt IS NOT NULL AND recurrenceRule IS NOT NULL
  AND recurrenceRule NOT IN ('RRULE:FREQ=DAILY', 'RRULE:FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')
ON CONFLICT (eventId, day) DO NOTHING;
