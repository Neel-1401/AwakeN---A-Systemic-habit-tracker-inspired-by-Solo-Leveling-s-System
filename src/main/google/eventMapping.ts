import type { CalendarEvent } from '../../core/types';

/**
 * The time zone timed events are sent with. Google needs one for repeating events (to expand
 * them across daylight saving changes); India has none, so this is simply where I live.
 */
export const GOOGLE_TIME_ZONE = 'Asia/Kolkata';

/** Google allows at most 5 reminder overrides per event. */
export const MAX_GOOGLE_REMINDERS = 5;
const MAX_REMINDER_MINUTES = 40320;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Our own small slice of the Calendar API's Event resource. */
export interface GoogleEventTime {
  date?: string | null;
  dateTime?: string | null;
  timeZone?: string | null;
}

export interface GoogleReminders {
  useDefault: boolean;
  overrides?: { method: 'popup'; minutes: number }[];
}

export interface GoogleEventBody {
  /** Only on insert: we choose the ID, so a retried insert can't make a duplicate. */
  id?: string;
  /** Only on patch: 'confirmed' brings back an event that was deleted in Google. */
  status?: 'confirmed';
  summary: string;
  description?: string | null;
  start: GoogleEventTime;
  end: GoogleEventTime;
  recurrence?: string[] | null;
  reminders: GoogleReminders;
  extendedProperties?: { private: Record<string, string> };
}

/**
 * What we read back from Google. Every field is optional: a cancelled event in a sync may carry
 * little more than its ID and status.
 */
export interface GoogleEventResource {
  id: string;
  etag?: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  /** RFC 3339: when it last changed in Google. */
  updated?: string;
  summary?: string;
  description?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
  recurrence?: string[];
  reminders?: { useDefault?: boolean; overrides?: { method?: string; minutes?: number }[] };
  extendedProperties?: { private?: Record<string, string> };
  organizer?: { email?: string; self?: boolean };
  /** Set on one changed or cancelled occurrence of a repeating event (an "exception"). */
  recurringEventId?: string;
  originalStartTime?: GoogleEventTime;
  /** 'default' for normal events; also 'birthday', 'focusTime', 'workingLocation', … */
  eventType?: string;
}

export type MappableEvent = Pick<
  CalendarEvent,
  'id' | 'title' | 'description' | 'startAt' | 'endAt' | 'allDay' | 'kind' | 'reminderMinutes' | 'recurrenceRule'
> & {
  /** A ticked task (one-off, or one day of a repeating one). */
  done?: boolean;
};

/**
 * Google events have no "done", so a ticked task has a tick in front of its title there. That
 * shows on the phone too, and adding or removing it in Google ticks or unticks the task.
 */
const TICK = '✓ ';
const TICKED_TITLE = /^\s*[✓✔☑✅]\uFE0F?\s*/u;

const googleTitle = (event: MappableEvent): string =>
  event.done && event.kind === 'task' && !event.recurrenceRule ? TICK + event.title : event.title;

/** A Google event as AwakeN stores it (everything but the IDs and sync bookkeeping). */
export interface ImportedEvent {
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  kind: CalendarEvent['kind'];
  reminderMinutes: number[] | null;
  recurrenceRule: string | null;
  readOnly: boolean;
  /** Ticked in Google. Always false for events, and for a repeating task as a whole. */
  done: boolean;
}

/**
 * The Google event ID for a local event. Google accepts IDs we choose if they use only 0-9 and
 * a-v (base32hex) and are 5–1024 long; a UUID without dashes is lowercase hex, so it fits.
 */
export function googleIdFor(localId: string): string {
  return localId.replace(/-/g, '').toLowerCase();
}

/** The other way: the local ID an AwakeN-made Google event came from, or null if it isn't one. */
export function localIdFor(googleEventId: string): string | null {
  const m = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(googleEventId);
  return m ? m.slice(1).join('-') : null;
}

/** Timed: UTC ISO plus the time zone. All-day: day keys, end exclusive (as we store them). */
function eventTime(value: string, allDay: boolean, timeZone: string): GoogleEventTime {
  return allDay ? { date: value } : { dateTime: new Date(value).toISOString(), timeZone };
}

/** The stored rule, one Google recurrence line per line of text. Custom rules go as they are. */
export function toRecurrence(rule: string | null | undefined): string[] | null {
  const lines = (rule ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines : null;
}

function validMinutes(minutes: number[]): number[] {
  return [...new Set(minutes)]
    .filter((m) => Number.isInteger(m) && m >= 0 && m <= MAX_REMINDER_MINUTES)
    .sort((a, b) => a - b)
    .slice(0, MAX_GOOGLE_REMINDERS);
}

/**
 * Each reminder as a popup, nearest first, at most 5. null (the event came from Google with its
 * default reminders) keeps Google's defaults.
 */
export function toReminders(minutes: number[] | null): GoogleReminders {
  if (minutes === null) return { useDefault: true };
  return { useDefault: false, overrides: validMinutes(minutes).map((m) => ({ method: 'popup', minutes: m })) };
}

/** The body for events.insert. Tasks are normal Google events tagged awakenKind = 'task'. */
export function toGoogleInsert(event: MappableEvent, timeZone = GOOGLE_TIME_ZONE): GoogleEventBody {
  const body: GoogleEventBody = {
    id: googleIdFor(event.id),
    summary: googleTitle(event),
    start: eventTime(event.startAt, event.allDay, timeZone),
    end: eventTime(event.endAt, event.allDay, timeZone),
    reminders: toReminders(event.reminderMinutes),
  };
  if (event.description) body.description = event.description;
  const recurrence = toRecurrence(event.recurrenceRule);
  if (recurrence) body.recurrence = recurrence;
  if (event.kind === 'task') body.extendedProperties = { private: { awakenKind: 'task' } };
  return body;
}

/**
 * The body for events.patch. A patch only changes the fields it names and merges nested objects,
 * so anything we no longer have is sent as null, which tells Google to remove it: the other kind
 * of start/end (all-day ↔ timed), the description, the repeat. The kind tag is always sent as a
 * value: Google answers 400 "Required" to a null tag. Fields we don't
 * manage (location, colour, attendees set in Google) are left alone.
 * status 'confirmed' changes nothing for a normal event, and restores one deleted in Google
 * (only sent then on Retry, after AwakeN said it was deleted there but edited here).
 */
export function toGooglePatch(event: MappableEvent, timeZone = GOOGLE_TIME_ZONE): GoogleEventBody {
  const time = (value: string): GoogleEventTime =>
    event.allDay
      ? { date: value, dateTime: null, timeZone: null }
      : { date: null, dateTime: new Date(value).toISOString(), timeZone };
  return {
    status: 'confirmed',
    summary: googleTitle(event),
    description: event.description || null,
    start: time(event.startAt),
    end: time(event.endAt),
    recurrence: toRecurrence(event.recurrenceRule),
    reminders: toReminders(event.reminderMinutes),
    extendedProperties: { private: { awakenKind: event.kind } },
  };
}

/** The body for changing one day of a series: a day has no repeat of its own. */
export function toGoogleDayPatch(day: MappableEvent, timeZone = GOOGLE_TIME_ZONE): GoogleEventBody {
  const { recurrence: _recurrence, ...body } = toGooglePatch(day, timeZone);
  return body;
}

/**
 * Google's ID for one day of a series: the series' ID plus when that day was meant to start,
 * e.g. abc_20261124T033000Z, or abc_20261124 for an all-day series.
 */
export function instanceIdFor(seriesGoogleId: string, originalStart: string): string {
  return `${seriesGoogleId}_${originalStart.replace(/[-:]|\.\d+/g, '')}`;
}

/** When a changed or deleted day was meant to start, as stored. */
export function originalStartOf(resource: GoogleEventResource): string | null {
  const { date, dateTime } = resource.originalStartTime ?? {};
  return date ? (DAY_KEY.test(date) ? date : null) : utcIso(dateTime);
}

/** Working-location entries ("Home", "Office") aren't events; everything else is shown. */
export function isImportable(resource: GoogleEventResource): boolean {
  return resource.eventType !== 'workingLocation';
}

/** What contentOf gives for an event that's deleted in Google. */
export const DELETED_CONTENT = 'deleted';

/** The parts of an event AwakeN syncs, as one string to compare. "done" is only there when it is. */
export function contentOfEvent(event: Omit<ImportedEvent, 'readOnly'> | MappableEvent): string {
  return JSON.stringify([
    event.title,
    event.description || null,
    event.startAt,
    event.endAt,
    event.allDay,
    event.kind,
    event.reminderMinutes,
    event.recurrenceRule || null,
    ...(event.done && event.kind === 'task' && !event.recurrenceRule ? ['done'] : []),
  ]);
}

/** The same for Google's version. null when Google's reply doesn't say enough. */
export function contentOf(resource: GoogleEventResource): string | null {
  if (resource.status === 'cancelled') return DELETED_CONTENT;
  const event = fromGoogle(resource);
  return event && contentOfEvent(event);
}

function utcIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * A Google event the way Phase 6 would have sent it, read back: all-day as day keys (end
 * exclusive, like Google's), timed as UTC ISO, the recurrence lines joined by newlines,
 * Google's default reminders as null, and an awakenKind tag of 'task' as a task.
 * Override reminders of any method count as reminders (they go back as popups).
 * null when it has no usable start and end (Google never sends that for a live event).
 */
export function fromGoogle(resource: GoogleEventResource): ImportedEvent | null {
  const { start, end } = resource;
  const allDay = Boolean(start?.date);
  let startAt: string | null;
  let endAt: string | null;
  if (allDay) {
    startAt = start?.date && DAY_KEY.test(start.date) ? start.date : null;
    endAt = end?.date && DAY_KEY.test(end.date) ? end.date : null;
  } else {
    startAt = utcIso(start?.dateTime);
    endAt = utcIso(end?.dateTime);
  }
  if (!startAt || !endAt || endAt < startAt) return null;

  const reminders = resource.reminders;
  const reminderMinutes =
    !reminders || reminders.useDefault
      ? null
      : validMinutes(
          (reminders.overrides ?? []).map((o) => o.minutes).filter((m): m is number => typeof m === 'number'),
        );

  const kind = resource.extendedProperties?.private?.awakenKind === 'task' ? 'task' : 'event';
  const summary = resource.summary?.trim() ?? '';
  const done = kind === 'task' && !resource.recurrence?.length && TICKED_TITLE.test(summary);

  return {
    title: (done ? summary.replace(TICKED_TITLE, '') : summary) || '(No title)',
    description: resource.description || null,
    startAt,
    endAt,
    allDay,
    kind,
    done,
    reminderMinutes,
    recurrenceRule: resource.recurrence?.length ? resource.recurrence.join('\n') : null,
    // Someone else's invitation, or a special kind of event (birthday, out of office, from Gmail).
    readOnly: resource.organizer?.self !== true || (resource.eventType ?? 'default') !== 'default',
  };
}
