import { format, parseISO } from 'date-fns';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { describeReminder, formToEvent, type EventForm } from '../../../core/eventForm';
import { isRepeating, type RepeatChoice } from '../../../core/recurrence';
import type { CalendarEvent } from '../../../core/types';
import type { EventInput, EventOccurrenceDto } from '../../../shared/ipc';
import { errorMessage } from '../lib/format';
import { clockTime } from './CalendarItem';
import { Icon } from './Icon';
import { SegmentedControl } from './SegmentedControl';
import { WarningIcon } from './SyncStatus';
import './HabitDialog.css';
import './EventDialog.css';

interface EventDialogProps {
  initial: EventForm;
  /** The stored event when editing (the whole series for a repeating one), undefined when new. */
  event?: CalendarEvent;
  /** "This day only": saving and deleting change just one day of a repeating item. */
  oneDay: boolean;
  onClose(): void;
  /** mayResetDays: you agreed to reset the changed and deleted days of a repeating item. */
  onSave(input: EventInput, mayResetDays: boolean): Promise<void>;
  onDelete(id: string): Promise<void>;
}

const KIND_OPTIONS = [
  { value: 'event', label: 'Event' },
  { value: 'task', label: 'Task' },
] as const satisfies readonly { value: CalendarEvent['kind']; label: string }[];

const REPEAT_LABELS: Record<RepeatChoice | 'none', string> = {
  none: 'Doesn’t repeat',
  daily: 'Every day',
  weekly: 'Every week',
  weekdays: 'Every weekday (Mon–Fri)',
  custom: 'Custom (set in Google Calendar)',
};

/** Same limit as main's validation. */
const MAX_REMINDERS = 5;
const REMINDER_PRESETS = [0, 10, 30, 60, 1440];

const longDay = (startAt: string) => format(parseISO(startAt), 'EEEE d MMMM');

interface RepeatScopeDialogProps {
  occurrence: EventOccurrenceDto;
  onPick(scope: 'day' | 'series'): void;
  onClose(): void;
}

/** Asked when a repeating item is opened. Editing and deleting then follow the answer. */
export function RepeatScopeDialog({ occurrence, onPick, onClose }: RepeatScopeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dayRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    dialogRef.current?.showModal();
    dayRef.current?.focus();
  }, []);
  const { event, startAt } = occurrence;
  return (
    <dialog
      ref={dialogRef}
      className="habit-dialog"
      aria-labelledby="repeat-scope-title"
      aria-describedby="repeat-scope-text"
      onCancel={(cancelEvent) => {
        cancelEvent.preventDefault();
        onClose();
      }}
    >
      <h2 id="repeat-scope-title" className="habit-dialog__title">
        {event.title}
      </h2>
      <p id="repeat-scope-text" className="note repeat-scope__text">
        {longDay(startAt)}
        {event.allDay ? '' : `, ${clockTime(startAt)}`}. This {event.kind} repeats. What do you want to edit or delete?
      </p>
      <div className="habit-dialog__footer">
        <button type="button" className="button" onClick={onClose}>
          Cancel
        </button>
        <div className="habit-dialog__buttons habit-dialog__buttons--end">
          <button type="button" className="button" onClick={() => onPick('series')}>
            Every repeat
          </button>
          <button ref={dayRef} type="button" className="button button--primary" onClick={() => onPick('day')}>
            This day only
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function EventDialog({ initial, event, oneDay, onClose, onSave, onDelete }: EventDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<EventForm>(initial);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /** Saving would reset changed or deleted days: how many, and what to save if you agree. */
  const [resetting, setResetting] = useState<{ input: EventInput; count: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    dialogRef.current?.showModal();
    titleRef.current?.focus();
  }, []);

  /** Updates some fields. The spread keeps the rest of the form as it was. */
  const set = (changes: Partial<EventForm>) => setForm((current) => ({ ...current, ...changes }));

  const isTask = form.kind === 'task';
  const noun = isTask ? 'task' : 'event';
  // "Custom" only appears for an event that already has a rule the app can't edit. The picker is
  // then locked, so saving always keeps that rule; it can only be changed in Google Calendar.
  const customRepeat = initial.repeat === 'custom';
  const repeatChoices: (RepeatChoice | 'none')[] = customRepeat
    ? ['custom']
    : ['none', 'daily', 'weekly', 'weekdays'];
  // An invitation (or other event only its organizer can change): shown, but nothing is editable.
  const readOnly = Boolean(event?.readOnly);
  // "Google default" is only offered for events that came from Google with its default reminders.
  const offersGoogleDefault = initial.reminderMinutes === null;
  const usesGoogleDefault = form.reminderMinutes === null;
  const minutesOn = form.reminderMinutes ?? [];
  const reminderChoices = [...new Set([...REMINDER_PRESETS, ...minutesOn])].sort((a, b) => a - b);
  const conflictNote = event?.syncState !== 'error' ? event?.syncError : null;

  // The whole series is being edited, as opposed to one day of it or an item that doesn't repeat.
  const everyRepeat = !oneDay && Boolean(event?.recurrenceRule);
  const cantShowRepeat = everyRepeat && !isRepeating(event?.recurrenceRule);

  /** Closes the dialog when the action worked, unless it returns false. */
  async function run(action: () => Promise<void | false>) {
    setBusy(true);
    setError(null);
    try {
      if ((await action()) === false) setBusy(false);
      else onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  function submit(submitEvent: FormEvent) {
    submitEvent.preventDefault();
    if (readOnly) return;
    const result = formToEvent(form);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const input = result.value;
    void run(async () => {
      const count = event && everyRepeat ? await window.api.calendar.countDaysToReset(event.id, input) : 0;
      if (count === 0) return onSave(input, false);
      setResetting({ input, count });
      return false;
    });
  }

  /** Picking a time leaves Google's default reminders for your own. */
  function toggleReminder(minutes: number) {
    set({
      reminderMinutes: minutesOn.includes(minutes) ? minutesOn.filter((m) => m !== minutes) : [...minutesOn, minutes],
    });
  }

  return (
    <dialog
      ref={dialogRef}
      className="habit-dialog event-dialog"
      aria-labelledby="event-dialog-title"
      onCancel={(cancelEvent) => {
        cancelEvent.preventDefault();
        if (busy) return;
        // Escape on the warning only takes back the save.
        if (resetting) setResetting(null);
        else onClose();
      }}
    >
      <form onSubmit={submit} noValidate>
        <h2 id="event-dialog-title" className="habit-dialog__title">
          {readOnly ? (isTask ? 'Task' : 'Event') : event ? `Edit ${noun}` : `New ${noun}`}
        </h2>

        {readOnly && (
          <p className="event-dialog__notice">
            Only the organizer can change this. Open it in Google Calendar to reply or make changes.
          </p>
        )}

        {oneDay && event && (
          <p className="event-dialog__notice">
            Only {longDay(initial.startDay)} changes. The other days stay as they are.
          </p>
        )}

        {cantShowRepeat && (
          <p className="event-dialog__notice">
            This repeat can’t be shown in AwakeN. Only the first date appears. See Google Calendar for the rest.
          </p>
        )}

        {event?.syncState === 'error' && (
          <p className="event-dialog__sync-error">
            <WarningIcon />
            <span>Didn’t sync to Google Calendar. {event.syncError} Saving tries again.</span>
          </p>
        )}

        {conflictNote && <p className="event-dialog__notice">{conflictNote}</p>}

        <fieldset className="event-dialog__fields" disabled={readOnly || resetting !== null}>
          <label className="field">
            <span className="field__label">Title</span>
            <input
              ref={titleRef}
              className="input"
              value={form.title}
              maxLength={200}
              placeholder={isTask ? 'e.g. Submit lab report' : 'e.g. Algorithms lecture'}
              onChange={(e) => set({ title: e.target.value })}
            />
          </label>

          <div className="field">
            <SegmentedControl<CalendarEvent['kind']>
              legend="Type"
              fill
              name="event-kind"
              value={form.kind}
              options={KIND_OPTIONS}
              onChange={(kind) => set({ kind })}
            />
            {isTask && <p className="field__hint">A dated to-do with a tick box. It lasts 30 minutes on the calendar.</p>}
          </div>

          <fieldset className="field">
            <legend className="field__label">When</legend>
            <label className="checkbox">
              <input type="checkbox" checked={form.allDay} onChange={(e) => set({ allDay: e.target.checked })} />
              All day
            </label>
            <div className="event-dialog__when">
              <span className="event-dialog__when-label">{isTask ? 'Due' : 'Starts'}</span>
              <input
                type="date"
                className="input"
                aria-label={isTask ? 'Due date' : 'Start date'}
                value={form.startDay}
                onChange={(e) => {
                  // Keep a one-day item one day long when its start date moves.
                  const sameDay = form.endDay === form.startDay;
                  set({ startDay: e.target.value, ...(sameDay ? { endDay: e.target.value } : {}) });
                }}
              />
              {!form.allDay && (
                <input
                  type="time"
                  className="input input--time"
                  aria-label={isTask ? 'Due time' : 'Start time'}
                  value={form.startTime}
                  onChange={(e) => set({ startTime: e.target.value })}
                />
              )}
            </div>
            {!isTask && (
              <div className="event-dialog__when">
                <span className="event-dialog__when-label">Ends</span>
                <input
                  type="date"
                  className="input"
                  aria-label="End date"
                  value={form.endDay}
                  onChange={(e) => set({ endDay: e.target.value })}
                />
                {!form.allDay && (
                  <input
                    type="time"
                    className="input input--time"
                    aria-label="End time"
                    value={form.endTime}
                    onChange={(e) => set({ endTime: e.target.value })}
                  />
                )}
              </div>
            )}
        </fieldset>

        {!oneDay && (
        <label className="field">
          <span className="field__label">Repeat</span>
          <select
            className="input"
            value={form.repeat ?? 'none'}
            disabled={customRepeat}
            aria-describedby={customRepeat ? 'event-repeat-hint' : undefined}
            onChange={(e) => {
              const value = e.target.value as RepeatChoice | 'none';
              set({ repeat: value === 'none' ? null : value });
            }}
          >
            {repeatChoices.map((choice) => (
              <option key={choice} value={choice}>
                {REPEAT_LABELS[choice]}
              </option>
            ))}
          </select>
          {customRepeat && (
            <span id="event-repeat-hint" className="field__hint">
              This repeat can only be changed in Google Calendar. Saving here keeps it.
            </span>
          )}
          {everyRepeat && <span className="field__hint">Changes apply to every repeat.</span>}
        </label>
        )}

        <fieldset className="field">
          <legend className="field__label">Reminders</legend>
          <div className="toggle-chips" role="group" aria-label="Reminders">
            {offersGoogleDefault && (
              <button
                type="button"
                className="toggle-chip"
                aria-pressed={usesGoogleDefault}
                onClick={() => set({ reminderMinutes: usesGoogleDefault ? [] : null })}
              >
                Google default
              </button>
            )}
            {reminderChoices.map((minutes) => {
              const on = minutesOn.includes(minutes);
              return (
                <button
                  key={minutes}
                  type="button"
                  className="toggle-chip"
                  aria-pressed={on}
                  disabled={!on && minutesOn.length >= MAX_REMINDERS}
                  onClick={() => toggleReminder(minutes)}
                >
                  {describeReminder(minutes)}
                </button>
              );
            })}
          </div>
          <span className="field__hint">
            {usesGoogleDefault
              ? 'Uses the default reminders set in Google Calendar.'
              : 'Google Calendar sends these to your phone once the event syncs.'}
          </span>
        </fieldset>

        <label className="field">
          <span className="field__label">Description</span>
          <textarea
            className="input event-dialog__description"
            rows={3}
            value={form.description}
            onChange={(e) => set({ description: e.target.value })}
          />
        </label>
        </fieldset>

        {error && (
          <p className="habit-dialog__error" role="alert">
            {error}
          </p>
        )}

        {readOnly ? (
          <div className="habit-dialog__buttons habit-dialog__buttons--end">
            <button type="button" className="button" onClick={onClose}>
              Close
            </button>
          </div>
        ) : resetting ? (
          <div
            className="habit-dialog__confirm"
            role="alertdialog"
            aria-labelledby="event-reset-text"
            aria-describedby="event-reset-hint"
          >
            <p id="event-reset-text">
              {resetting.count === 1
                ? '1 changed or deleted day will be reset'
                : `${resetting.count} changed or deleted days will be reset`}
            </p>
            <p id="event-reset-hint" className="field__hint">
              A new date, time or repeat puts every day back to normal, here and in Google Calendar. Deleted days come
              back.
            </p>
            <div className="habit-dialog__buttons">
              <button type="button" className="button" autoFocus disabled={busy} onClick={() => setResetting(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void run(() => onSave(resetting.input, true))}
              >
                Save and reset
              </button>
            </div>
          </div>
        ) : confirmingDelete && event ? (
          <div className="habit-dialog__confirm" role="alertdialog" aria-labelledby="event-confirm-text">
            <p id="event-confirm-text">
              {oneDay
                ? `Delete “${event.title}” on ${longDay(initial.startDay)}? The other days stay.`
                : `Delete “${event.title}”?${everyRepeat ? ' Every repeat is deleted, changed days too.' : ''}`}
            </p>
            <div className="habit-dialog__buttons">
              <button
                type="button"
                className="button"
                autoFocus
                disabled={busy}
                onClick={() => setConfirmingDelete(false)}
              >
                Keep it
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void run(() => onDelete(event.id))}
              >
                Delete {noun}
              </button>
            </div>
          </div>
        ) : (
          <div className="habit-dialog__footer">
            {event && (
              <div className="habit-dialog__buttons">
                <button
                  type="button"
                  className="button button--quiet button--danger-text"
                  disabled={busy}
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Icon name="trash" />
                  Delete
                </button>
              </div>
            )}
            <div className="habit-dialog__buttons habit-dialog__buttons--end">
              <button type="button" className="button" disabled={busy} onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="button button--primary" disabled={busy}>
                <Icon name="save" />
                Save {noun}
              </button>
            </div>
          </div>
        )}
      </form>
    </dialog>
  );
}
