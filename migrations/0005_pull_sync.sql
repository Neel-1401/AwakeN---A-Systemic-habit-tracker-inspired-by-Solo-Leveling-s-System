-- Phase 7: pulling events from Google Calendar.
-- readOnly: only someone else can change it in Google (an invitation, or a special event such as
-- a birthday). The dialog shows it read-only, and it's never pushed.
-- No schema change for these two, just new meanings:
-- - syncError also holds a conflict note ("changed in both places; this version lost") while
--   syncState isn't 'error'.
-- - reminderMinutes may be JSON null: the event uses Google's default reminders.
ALTER TABLE events ADD COLUMN readOnly INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_events_googleEventId ON events(googleEventId);
