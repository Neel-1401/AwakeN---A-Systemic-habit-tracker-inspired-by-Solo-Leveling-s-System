import { useEffect, useState } from 'react';
import type { EventInput, EventOccurrenceDto } from '../../../shared/ipc';

export interface EventsData {
  /** Occurrences in the range, or null while the current range hasn't loaded yet. */
  occurrences: EventOccurrenceDto[] | null;
  create(input: EventInput): Promise<void>;
  /** Repeating items: every repeat. mayResetDays: you agreed to reset changed and deleted days. */
  update(id: string, input: EventInput, mayResetDays?: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  /** Repeating items: this day only. */
  updateDay(seriesId: string, originalStart: string, input: EventInput): Promise<void>;
  removeDay(seriesId: string, originalStart: string): Promise<void>;
  /** Repeating tasks need the occurrence's day; one-off tasks ignore it. */
  toggleTask(occurrence: EventOccurrenceDto): Promise<void>;
}

/**
 * Calendar items between two days (inclusive) plus the actions that change them.
 * They load again when `eventsVersion` (from the sync status) goes up: main raises it for every
 * change, made here or by a sync, and sends the new status straight away. null: not known yet.
 */
export function useEvents(fromDay: string, toDay: string, eventsVersion: number | null): EventsData {
  const key = `${fromDay}|${toDay}`;
  const [loaded, setLoaded] = useState<{ key: string; occurrences: EventOccurrenceDto[] } | null>(null);

  useEffect(() => {
    if (eventsVersion === null) return;
    let current = true;
    void window.api.calendar.listInRange(fromDay, toDay).then((occurrences) => {
      if (current) setLoaded({ key, occurrences });
    });
    return () => {
      current = false;
    };
  }, [fromDay, toDay, key, eventsVersion]);

  const { calendar } = window.api;
  return {
    occurrences: loaded?.key === key ? loaded.occurrences : null,
    create: async (input) => void (await calendar.create(input)),
    update: async (id, input, mayResetDays) => void (await calendar.update(id, input, mayResetDays)),
    remove: calendar.delete,
    updateDay: async (id, start, input) => void (await calendar.updateDay(id, start, input)),
    removeDay: calendar.deleteDay,
    toggleTask: async ({ event, day }) =>
      void (await calendar.toggleTaskDone(event.id, event.recurrenceRule ? day : undefined)),
  };
}
