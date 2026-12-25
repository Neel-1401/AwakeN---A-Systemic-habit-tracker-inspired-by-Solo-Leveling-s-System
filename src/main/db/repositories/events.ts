import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { addDays } from 'date-fns';
import { dayOf, occurrencesInRange, occursOn, seriesDaySpan } from '../../../core/calendar';
import { parseDay, toDay } from '../../../core/dates';
import { isRepeating, RECURRENCE_RULES, repeatChoice } from '../../../core/recurrence';
import type { CalendarEvent } from '../../../core/types';
import type { EventInput, EventOccurrenceDto } from '../../../shared/ipc';
import { prepare } from '../prepare';

export interface EventRow {
  id: string;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  allDay: number;
  kind: CalendarEvent['kind'];
  completedAt: string | null;
  reminderMinutes: string;
  recurrenceRule: string | null;
  googleEventId: string | null;
  googleEtag: string | null;
  syncState: CalendarEvent['syncState'];
  syncError: string | null;
  changeSeq: number;
  readOnly: number;
  seriesId: string | null;
  originalStart: string | null;
  skipped: number;
  syncedCopy: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** JSON null (Google's default reminders) stays null; anything unreadable counts as none. */
function parseMinutes(json: string): number[] | null {
  try {
    const value: unknown = JSON.parse(json);
    if (value === null) return null;
    return Array.isArray(value) ? value.filter((m): m is number => Number.isInteger(m)) : [];
  } catch {
    return [];
  }
}

/** changeSeq and syncedCopy are sync bookkeeping (see eventSync.ts), so they stay out of CalendarEvent. */
export function rowToEvent({ changeSeq: _changeSeq, syncedCopy: _syncedCopy, ...row }: EventRow): CalendarEvent {
  return {
    ...row,
    allDay: row.allDay === 1,
    readOnly: row.readOnly === 1,
    skipped: row.skipped === 1,
    reminderMinutes: parseMinutes(row.reminderMinutes),
  };
}

export const READ_ONLY_MESSAGE = 'Only the organizer can change this. Open it in Google Calendar instead.';

/**
 * A local edit clears a sync error (the new version is tried next) but keeps a conflict note,
 * which stays until it's dismissed. In SQL SET, syncState is still the value before the change.
 */
const SYNC_ERROR_AFTER_EDIT = `CASE WHEN syncState = 'error' THEN NULL ELSE syncError END`;

/**
 * The sync state a local change leaves behind. 'pending' (the push queue sends it) when syncing
 * is on, or when the event is already in Google, so an edit made while disconnected still goes
 * up after reconnecting. Otherwise it stays 'local' and never leaves this computer.
 */
function stateAfterChange(syncEnabled: boolean, googleEventId: string | null | undefined): CalendarEvent['syncState'] {
  return syncEnabled || googleEventId ? 'pending' : 'local';
}

/** recurrenceRule is decided by the caller, since 'custom' depends on what's stored. */
function inputToColumns(input: EventInput, recurrenceRule: string | null) {
  return {
    title: input.title,
    description: input.description,
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: input.allDay ? 1 : 0,
    kind: input.kind,
    reminderMinutes: JSON.stringify(input.reminderMinutes),
    recurrenceRule,
  };
}

/** An event that exists and isn't deleted. */
export function getEvent(db: Database.Database, id: string): CalendarEvent {
  const row = prepare(db, 'SELECT * FROM events WHERE id = ? AND deletedAt IS NULL').get(id) as
    | EventRow
    | undefined;
  if (!row) throw new Error('Event not found');
  return rowToEvent(row);
}

/** syncEnabled: Google is connected, so the new event is queued for upload ('pending'). */
export function createEvent(
  db: Database.Database,
  input: EventInput,
  now = new Date(),
  syncEnabled = false
): CalendarEvent {
  if (input.repeat === 'custom') throw new Error('A new event can’t keep a custom repeat');
  const recurrenceRule = input.repeat ? RECURRENCE_RULES[input.repeat] : null;
  const id = randomUUID();
  const timestamp = now.toISOString();
  prepare(
    db,
    `INSERT INTO events
       (id, title, description, startAt, endAt, allDay, kind, completedAt, reminderMinutes,
        recurrenceRule, googleEventId, googleEtag, syncState, createdAt, updatedAt, deletedAt)
     VALUES
       (@id, @title, @description, @startAt, @endAt, @allDay, @kind, NULL, @reminderMinutes,
        @recurrenceRule, NULL, NULL, @syncState, @timestamp, @timestamp, NULL)`
  ).run({ id, ...inputToColumns(input, recurrenceRule), syncState: stateAfterChange(syncEnabled, null), timestamp });
  return getEvent(db, id);
}

const ONE_DAY_ONLY = 'This is one day of a repeating event';

/** The rule an edit leaves the event with. */
function ruleAfter(existing: CalendarEvent, input: EventInput): string | null {
  if (input.repeat === 'custom') {
    if (repeatChoice(existing.recurrenceRule) !== 'custom') {
      throw new Error('This event has no custom repeat to keep');
    }
    return existing.recurrenceRule ?? null;
  }
  return input.repeat ? RECURRENCE_RULES[input.repeat] : null;
}

/** The changed and deleted days of a series. */
function dayRows(db: Database.Database, seriesId: string): CalendarEvent[] {
  return (
    prepare(db, 'SELECT * FROM events WHERE seriesId = ? AND deletedAt IS NULL').all(seriesId) as EventRow[]
  ).map(rowToEvent);
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => (a || null) === (b || null);

/**
 * A day that has its own row only because it was ticked (the tick goes to Google in that day's
 * title): everything else is as the series says. ignoreEnd: the series may have a new length since.
 */
export function isTickOnly(day: CalendarEvent, series: CalendarEvent, ignoreEnd = false): boolean {
  const originalStart = day.originalStart;
  if (!originalStart || day.skipped) return false;
  return (
    day.startAt === originalStart &&
    (ignoreEnd || day.endAt === seriesDaySpan(series, originalStart).endAt) &&
    day.allDay === series.allDay &&
    day.kind === series.kind &&
    day.title === series.title &&
    sameText(day.description, series.description) &&
    JSON.stringify(day.reminderMinutes) === JSON.stringify(series.reminderMinutes)
  );
}

/** Whether saving this changes the date, time or repeat of the whole series. */
function movesSeries(existing: CalendarEvent, input: EventInput): boolean {
  return (
    input.startAt !== existing.startAt ||
    input.endAt !== existing.endAt ||
    input.allDay !== existing.allDay ||
    ruleAfter(existing, input) !== (existing.recurrenceRule ?? null)
  );
}

/**
 * How many changed or deleted days saving this over the whole series would reset: all of them if
 * its date, time or repeat changes, otherwise none. Days that were only ticked don't count: they
 * keep their tick.
 */
export function countDaysToReset(db: Database.Database, id: string, input: EventInput): number {
  const existing = getEvent(db, id);
  if (!movesSeries(existing, input)) return 0;
  return dayRows(db, id).filter((day) => !isTickOnly(day, existing)).length;
}

/** Undoes every one-day change. Each row stays, deleted, until Google has that day back to normal. */
function resetDays(db: Database.Database, seriesId: string, state: CalendarEvent['syncState'], now: string): void {
  prepare(
    db,
    `UPDATE events
     SET deletedAt = @now, updatedAt = @now, syncState = @state, syncError = NULL, changeSeq = changeSeq + 1
     WHERE seriesId = @seriesId AND deletedAt IS NULL`
  ).run({ seriesId, now, state });
}

/**
 * After the series' title, description, reminders or kind changed: days that didn't have their own
 * follow it, the others keep theirs. (Google overwrites both, so once the series is sent,
 * requeueOwnDays sends the kept ones again.)
 */
function followSeries(db: Database.Database, before: CalendarEvent, after: CalendarEvent): void {
  const update = prepare(
    db,
    `UPDATE events
     SET title = @title, description = @description, kind = @kind, reminderMinutes = @reminderMinutes,
         changeSeq = changeSeq + 1
     WHERE id = @id`
  );
  const remindersOf = (event: CalendarEvent) => JSON.stringify(event.reminderMinutes);
  for (const day of dayRows(db, before.id)) {
    update.run({
      id: day.id,
      title: day.title === before.title ? after.title : day.title,
      description: day.description === before.description ? after.description : day.description,
      kind: day.kind === before.kind ? after.kind : day.kind,
      reminderMinutes: remindersOf(remindersOf(day) === remindersOf(before) ? after : day),
    });
  }
}

/**
 * Repeating events: changes the whole series. repeat 'custom' keeps the stored rule as it is;
 * null removes it. When countDaysToReset isn't 0, mayResetDays must be true (you were asked).
 */
export function updateEvent(
  db: Database.Database,
  id: string,
  input: EventInput,
  now = new Date(),
  syncEnabled = false,
  mayResetDays = false
): CalendarEvent {
  const existing = getEvent(db, id);
  if (existing.readOnly) throw new Error(READ_ONLY_MESSAGE);
  if (existing.seriesId) throw new Error(ONE_DAY_ONLY);
  const recurrenceRule = ruleAfter(existing, input);
  const toReset = countDaysToReset(db, id, input);
  if (toReset > 0 && !mayResetDays) {
    throw new Error('This would reset changed or deleted days, so nothing was saved. Try again.');
  }
  const syncState = stateAfterChange(syncEnabled, existing.googleEventId);
  const timestamp = now.toISOString();
  const save = prepare(
    db,
    `UPDATE events
     SET title = @title, description = @description, startAt = @startAt, endAt = @endAt,
         allDay = @allDay, kind = @kind, reminderMinutes = @reminderMinutes,
         recurrenceRule = @recurrenceRule, updatedAt = @timestamp,
         syncState = @syncState, syncError = ${SYNC_ERROR_AFTER_EDIT}, changeSeq = changeSeq + 1
     WHERE id = @id`
  );
  return db.transaction(() => {
    save.run({ id, ...inputToColumns(input, recurrenceRule), syncState, timestamp });
    const saved = getEvent(db, id);
    // Ticked days get a new row at the new time (queueTicks, before the next sync).
    if (movesSeries(existing, input)) resetDays(db, id, syncState, timestamp);
    else followSeries(db, existing, saved);
    return saved;
  })();
}

/** A series and one of its days: a real date of the repeat, or a day that already has a change. */
function findDay(db: Database.Database, seriesId: string, originalStart: string) {
  const series = getEvent(db, seriesId);
  if (series.readOnly) throw new Error(READ_ONLY_MESSAGE);
  const row = prepare(db, 'SELECT * FROM events WHERE seriesId = ? AND originalStart = ?')
    .get(seriesId, originalStart) as EventRow | undefined;
  const day = dayOf(originalStart);
  const planned = occurrencesInRange(series, day, day).find((o) => o.startAt === originalStart);
  const changed = row && !row.deletedAt ? rowToEvent(row) : null;
  if (!changed && !(planned && isRepeating(series.recurrenceRule))) {
    throw new Error('This event does not repeat on that day');
  }
  /** The day as it is now. */
  const current = changed ?? { ...series, startAt: planned!.startAt, endAt: planned!.endAt };
  return { series, row, current };
}

/** Saves one day's row (the one it already has, or a new one) as a change waiting to be sent. */
function saveDay(
  db: Database.Database,
  { series, row }: ReturnType<typeof findDay>,
  originalStart: string,
  columns: ReturnType<typeof inputToColumns>,
  skipped: boolean,
  now: Date,
  syncEnabled: boolean
): string {
  const id = row?.id ?? randomUUID();
  // A day of a series that's only in AwakeN stays here too, until the series is uploaded.
  const seriesIsLocal = series.syncState === 'local' && !series.googleEventId;
  prepare(
    db,
    row
      ? `UPDATE events
         SET title = @title, description = @description, startAt = @startAt, endAt = @endAt, allDay = @allDay,
             kind = @kind, reminderMinutes = @reminderMinutes, recurrenceRule = @recurrenceRule, skipped = @skipped,
             updatedAt = @timestamp, deletedAt = NULL, syncState = @syncState,
             syncError = ${SYNC_ERROR_AFTER_EDIT}, changeSeq = changeSeq + 1
         WHERE id = @id`
      : `INSERT INTO events
           (id, title, description, startAt, endAt, allDay, kind, completedAt, reminderMinutes, recurrenceRule,
            syncState, seriesId, originalStart, skipped, createdAt, updatedAt, deletedAt)
         VALUES
           (@id, @title, @description, @startAt, @endAt, @allDay, @kind, NULL, @reminderMinutes, @recurrenceRule,
            @syncState, @seriesId, @originalStart, @skipped, @timestamp, @timestamp, NULL)`
  ).run({
    ...columns,
    id,
    seriesId: series.id,
    originalStart,
    skipped: skipped ? 1 : 0,
    syncState: seriesIsLocal ? 'local' : stateAfterChange(syncEnabled, series.googleEventId),
    timestamp: now.toISOString(),
  });
  return id;
}

/** "This day only": changes one day of a repeating event. originalStart: when it was meant to be. */
export function updateDay(
  db: Database.Database,
  seriesId: string,
  originalStart: string,
  input: EventInput,
  now = new Date(),
  syncEnabled = false
): CalendarEvent {
  if (input.repeat !== null) throw new Error('One day of a repeating event can’t repeat');
  const day = findDay(db, seriesId, originalStart);
  const columns = inputToColumns(input, null);
  const planned = { ...day.current, description: day.current.description ?? null, repeat: null };
  const hasChange = day.row && !day.row.deletedAt;
  // Saved without changing anything: the day just keeps following its series.
  if (!hasChange && JSON.stringify(columns) === JSON.stringify(inputToColumns(planned, null))) return day.series;
  return getEvent(db, saveDay(db, day, originalStart, columns, false, now, syncEnabled));
}

/** "This day only": deletes one day of a repeating event. */
export function deleteDay(
  db: Database.Database,
  seriesId: string,
  originalStart: string,
  now = new Date(),
  syncEnabled = false
): void {
  const day = findDay(db, seriesId, originalStart);
  // The row keeps what the day had, for the conflict note if Google changed it too.
  const had = { ...day.current, description: day.current.description ?? null, repeat: null };
  saveDay(db, day, originalStart, inputToColumns(had, null), true, now, syncEnabled);
}

/** A series is gone, so its days have nothing left to report: clears their errors and notes. */
export function releaseDays(db: Database.Database, seriesId: string): void {
  prepare(
    db,
    `UPDATE events
     SET syncState = CASE WHEN syncState = 'error' THEN 'pending' ELSE syncState END, syncError = NULL
     WHERE seriesId = ? AND (syncState = 'error' OR syncError IS NOT NULL)`
  ).run(seriesId);
}

/**
 * Soft delete. Repeating events: the whole series, which hides its one-day changes too (Google
 * deletes them with it). Completions stay in the table but are hidden.
 * The row is kept either way; when it's 'pending', the push queue deletes it in Google and then
 * marks it 'synced' (still deleted here).
 */
export function deleteEvent(db: Database.Database, id: string, now = new Date(), syncEnabled = false): void {
  const existing = getEvent(db, id);
  if (existing.readOnly) throw new Error(READ_ONLY_MESSAGE);
  if (existing.seriesId) throw new Error(ONE_DAY_ONLY);
  const timestamp = now.toISOString();
  prepare(
    db,
    `UPDATE events
     SET deletedAt = ?, updatedAt = ?, syncState = ?, syncError = ${SYNC_ERROR_AFTER_EDIT}, changeSeq = changeSeq + 1
     WHERE id = ?`
  ).run(timestamp, timestamp, stateAfterChange(syncEnabled, existing.googleEventId), id);
  releaseDays(db, id);
}

/**
 * Every occurrence overlapping the local days fromDay..toDay (inclusive), with repeats expanded,
 * ordered by start (all-day first on the same day). A series leaves out the days that have their
 * own row: a changed day shows from that row, where it is now, and a deleted day not at all.
 *
 * SQL narrows the candidates loosely (a day of slack either side covers any time zone, since
 * timed events are stored in UTC and all-day ones as day keys); the exact check is done by
 * occurrencesInRange in local time.
 */
export function listEventsInRange(db: Database.Database, fromDay: string, toDayKey: string): EventOccurrenceDto[] {
  const lower = toDay(addDays(parseDay(fromDay), -1));
  const upper = toDay(addDays(parseDay(toDayKey), 2));
  const events = (
    prepare(
        db,
        `SELECT * FROM events
         WHERE deletedAt IS NULL AND skipped = 0
           AND (recurrenceRule IS NOT NULL OR (startAt < @upper AND endAt >= @lower))`
      )
      .all({ lower, upper }) as EventRow[]
  ).map(rowToEvent);
  const seriesById = new Map(events.filter((e) => e.recurrenceRule).map((e) => [e.id, e]));

  // Matched by local day, not exact time: a rule gives at most one occurrence a day.
  const changedDays = new Set(
    (
      prepare(db, 'SELECT seriesId, originalStart FROM events WHERE seriesId IS NOT NULL AND deletedAt IS NULL')
        .all() as { seriesId: string; originalStart: string }[]
    ).map((row) => `${row.seriesId}|${dayOf(row.originalStart)}`)
  );
  const doneDays = new Set(
    (
      prepare(db, 'SELECT eventId, day FROM event_completions WHERE deletedAt IS NULL').all() as {
        eventId: string;
        day: string;
      }[]
    ).map((row) => `${row.eventId}|${row.day}`)
  );

  return events
    // A changed day goes when its series does.
    .filter((event) => !event.seriesId || seriesById.has(event.seriesId))
    .flatMap((event) =>
      occurrencesInRange(event, fromDay, toDayKey)
        .filter((o) => !event.recurrenceRule || !changedDays.has(`${event.id}|${o.day}`))
        .map((occurrence) => ({ occurrence, event }))
    )
    .sort(
      (a, b) =>
        a.occurrence.start.getTime() - b.occurrence.start.getTime() ||
        Number(b.event.allDay) - Number(a.event.allDay) ||
        a.event.title.localeCompare(b.event.title)
    )
    .map(({ occurrence, event }) => {
      const repeats = isRepeating(event.recurrenceRule);
      const originalStart = event.originalStart ?? (repeats ? occurrence.startAt : null);
      const series = event.seriesId ? seriesById.get(event.seriesId)! : repeats ? event : null;
      const ticked =
        series && originalStart ? doneDays.has(`${series.id}|${dayOf(originalStart)}`) : event.completedAt !== null;
      return {
        event,
        day: occurrence.day,
        startAt: occurrence.startAt,
        endAt: occurrence.endAt,
        done: event.kind === 'task' && ticked,
        series,
        originalStart,
      };
    });
}

/** Whether a task (one-off, or one day of a series) is ticked, as far as Google should know. */
export function isTicked(db: Database.Database, event: CalendarEvent): boolean {
  if (event.kind !== 'task') return false;
  if (!event.seriesId) return !event.recurrenceRule && Boolean(event.completedAt);
  return Boolean(
    prepare(db, 'SELECT 1 FROM event_completions WHERE eventId = ? AND day = ? AND deletedAt IS NULL')
      .get(event.seriesId, dayOf(event.originalStart!))
  );
}

/** Ticks or unticks one day of a repeating task. Undo soft-deletes the row; redo brings it back. */
function setDayDone(db: Database.Database, seriesId: string, day: string, done: boolean, at: string): void {
  if (done) {
    prepare(
      db,
      `INSERT INTO event_completions (id, eventId, day, completedAt, createdAt, updatedAt, deletedAt)
       VALUES (@id, @seriesId, @day, @at, @at, @at, NULL)
       ON CONFLICT (eventId, day) DO UPDATE SET deletedAt = NULL, completedAt = @at, updatedAt = @at
       WHERE deletedAt IS NOT NULL`
    ).run({ id: randomUUID(), seriesId, day, at });
  } else {
    prepare(
      db,
      `UPDATE event_completions SET deletedAt = @at, updatedAt = @at
       WHERE eventId = @seriesId AND day = @day AND deletedAt IS NULL`
    ).run({ seriesId, day, at });
  }
}

/** Google's version of a task was taken over: its tick too. */
export function setTickFromGoogle(db: Database.Database, id: string, done: boolean, now: Date): void {
  const event = rowToEvent(prepare(db, 'SELECT * FROM events WHERE id = ?').get(id) as EventRow);
  if (event.kind !== 'task' || event.recurrenceRule || isTicked(db, event) === done) return;
  const at = now.toISOString();
  if (event.seriesId) setDayDone(db, event.seriesId, dayOf(event.originalStart!), done, at);
  else prepare(db, 'UPDATE events SET completedAt = ? WHERE id = ?').run(done ? at : null, id);
}

/**
 * Queues every tick Google doesn't have yet. Ticking queues its own, so this is for the others:
 * ticks from before they were synced, and ticked days whose series got a new time (Google then
 * drops their old version). seriesId: only that series.
 */
export function queueTicks(db: Database.Database, seriesId: string | null = null): void {
  db.transaction(() => {
    const oneOff = prepare(
        db,
        `SELECT id, syncedCopy FROM events
         WHERE @seriesId IS NULL AND kind = 'task' AND completedAt IS NOT NULL AND deletedAt IS NULL
           AND seriesId IS NULL AND recurrenceRule IS NULL AND syncState = 'synced' AND readOnly = 0`
      )
      .all({ seriesId }) as { id: string; syncedCopy: string | null }[];
    const queue = prepare(db, `UPDATE events SET syncState = 'pending', changeSeq = changeSeq + 1 WHERE id = ?`);
    for (const { id, syncedCopy } of oneOff) {
      if (!syncedCopy?.endsWith(',"done"]')) queue.run(id);
    }

    const ticks = prepare(
        db,
        `SELECT c.eventId, c.day, c.updatedAt FROM event_completions c JOIN events e ON e.id = c.eventId
         WHERE c.deletedAt IS NULL AND e.deletedAt IS NULL AND e.kind = 'task' AND e.readOnly = 0
           AND (e.googleEventId IS NOT NULL OR e.syncState = 'pending')
           AND (@seriesId IS NULL OR e.id = @seriesId)`
      )
      .all({ seriesId }) as { eventId: string; day: string; updatedAt: string }[];
    for (const id of new Set(ticks.map((tick) => tick.eventId))) {
      const series = getEvent(db, id);
      if (!isRepeating(series.recurrenceRule)) continue;
      const withRow = new Set(dayRows(db, id).map((row) => dayOf(row.originalStart!)));
      for (const { eventId, day, updatedAt } of ticks) {
        if (eventId !== id || withRow.has(day)) continue;
        const occurrence = occurrencesInRange(series, day, day).find((o) => o.day === day);
        if (!occurrence) continue;
        const found = findDay(db, id, occurrence.startAt);
        const planned = { ...found.current, description: found.current.description ?? null, repeat: null };
        saveDay(db, found, occurrence.startAt, inputToColumns(planned, null), false, new Date(updatedAt), true);
      }
    }
  })();
}

/**
 * Marks a task done, or undone if it already is. Returns whether it's done afterwards.
 * One-off tasks use events.completedAt. Repeating tasks need the occurrence day and keep one
 * row per day in event_completions (undo soft-deletes it; redo brings the same row back).
 * A changed day's tick is kept under its series and original day, so it follows the day around.
 * The tick is then queued for Google like any other change (syncEnabled: see createEvent).
 */
export function toggleTaskDone(
  db: Database.Database,
  id: string,
  occurrenceDay?: string,
  now = new Date(),
  syncEnabled = false
): boolean {
  const timestamp = now.toISOString();
  return db.transaction(() => {
    const event = getEvent(db, id);
    if (event.kind !== 'task') throw new Error('Only tasks can be marked done');

    const queue = prepare(
      db,
      `UPDATE events
       SET updatedAt = @timestamp, syncState = @syncState, syncError = ${SYNC_ERROR_AFTER_EDIT}, changeSeq = changeSeq + 1
       WHERE id = @id`
    );

    if (!event.seriesId && !isRepeating(event.recurrenceRule)) {
      const done = event.completedAt === null;
      prepare(db, 'UPDATE events SET completedAt = ?, updatedAt = ? WHERE id = ?').run(
        done ? timestamp : null,
        timestamp,
        id
      );
      // A repeat AwakeN can't show: a tick in Google would be on every date, so it stays here.
      if (!event.recurrenceRule && !event.readOnly) {
        queue.run({ id, timestamp, syncState: stateAfterChange(syncEnabled, event.googleEventId) });
      }
      return done;
    }

    const series = event.seriesId ? getEvent(db, event.seriesId) : event;
    const day = event.seriesId ? dayOf(event.originalStart!) : occurrenceDay;
    if (!day) throw new Error('A repeating task needs the day of the occurrence');
    if (!event.seriesId && !occursOn(event, day)) throw new Error('This task does not repeat on that day');

    const done = !prepare(db, 'SELECT 1 FROM event_completions WHERE eventId = ? AND day = ? AND deletedAt IS NULL')
      .get(series.id, day);
    setDayDone(db, series.id, day, done, timestamp);

    if (!series.readOnly) {
      const row = dayRows(db, series.id).find((r) => dayOf(r.originalStart!) === day);
      const seriesIsLocal = series.syncState === 'local' && !series.googleEventId;
      if (row) {
        const syncState = seriesIsLocal ? 'local' : stateAfterChange(syncEnabled, series.googleEventId);
        queue.run({ id: row.id, timestamp, syncState });
      } else if (done) {
        queueTicks(db, series.id);
      }
    }
    return done;
  })();
}
