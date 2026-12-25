import type { AreaId } from './areas';
import type { HabitColor } from './palette';

export interface Habit {
  id: string;
  name: string;
  frequency: 'daily' | 'weekdays' | 'weekly';
  weekdays?: number[]; // 0 = Sunday ... 6 = Saturday. Only set when frequency is 'weekdays'.
  color: HabitColor;
  /** The part of the hexagon it belongs to. null: not sorted into one yet. */
  area: AreaId | null;
  reminderTime: string | null; // HH:mm, local time
  startDate: string; // YYYY-MM-DD, the local day the habit was created
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface HabitLog {
  id: string;
  habitId: string;
  date: string;
  completedAt: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface CalendarEvent {
  id: string;
  title: string;
  description?: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  kind: 'event' | 'task';
  completedAt?: string | null;
  /** Minutes before the start. null: Google Calendar's default reminders (set in Google). */
  reminderMinutes: number[] | null;
  recurrenceRule?: string | null;
  googleEventId?: string | null;
  googleEtag?: string | null;
  syncState: 'local' | 'synced' | 'pending' | 'error';
  /**
   * While syncState is 'error': why the last sync failed. Otherwise, if set: a conflict note
   * saying which version was overwritten when it changed in both places (until dismissed).
   */
  syncError?: string | null;
  /** Only the organizer can change it (an invitation from Google). Never pushed. */
  readOnly?: boolean;
  /** Set on a one-day change: the repeating event it belongs to. */
  seriesId?: string | null;
  /** One-day change: when that day was meant to start (UTC ISO, or a day key if the series is all-day). */
  originalStart?: string | null;
  /** One-day change: that day is deleted. */
  skipped?: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Setting {
  key: string;
  value: string;
  updatedAt: string;
}
