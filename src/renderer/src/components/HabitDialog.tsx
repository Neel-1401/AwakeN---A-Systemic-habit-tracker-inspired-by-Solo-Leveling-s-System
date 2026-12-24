import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { AREAS, guessArea, type AreaId } from '../../../core/areas';
import type { WeekStartsOn } from '../../../core/dates';
import { DEFAULT_HABIT_COLOR } from '../../../core/palette';
import type { Habit } from '../../../core/types';
import type { HabitInput } from '../../../shared/ipc';
import { errorMessage, orderedWeekdays, WEEKDAY_NAMES, WEEKDAY_SHORT } from '../lib/format';
import { Icon } from './Icon';
import { SegmentedControl } from './SegmentedControl';
import './HabitDialog.css';

interface HabitDialogProps {
  /** The habit being edited, or undefined when adding a new one. */
  habit?: Habit;
  /** The part a new habit starts in, when it's added from the hexagon. */
  defaultArea?: AreaId;
  weekStartsOn: WeekStartsOn;
  onClose(): void;
  onSave(input: HabitInput): Promise<void>;
  onArchive(id: string): Promise<void>;
  onDelete(id: string): Promise<void>;
}

const REPEAT_OPTIONS = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekdays', label: 'Chosen days' },
  { value: 'weekly', label: 'Once a week' },
] as const;

const DEFAULT_REMINDER = '20:00';

export function HabitDialog({ habit, defaultArea, weekStartsOn, onClose, onSave, onArchive, onDelete }: HabitDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(habit?.name ?? '');
  // Until you pick a part, the habit's name suggests one.
  const [chosenArea, setArea] = useState<AreaId | null>(habit?.area ?? defaultArea ?? null);
  const area = chosenArea ?? guessArea(name);
  const [frequency, setFrequency] = useState<Habit['frequency']>(habit?.frequency ?? 'daily');
  const [weekdays, setWeekdays] = useState<number[]>(habit?.weekdays ?? []);
  const [remind, setRemind] = useState(Boolean(habit?.reminderTime));
  const [reminderTime, setReminderTime] = useState(habit?.reminderTime ?? DEFAULT_REMINDER);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Refs point at the real DOM elements. showModal() is a DOM method, not something React does,
  // so it runs in an effect after the dialog is on the page.
  useEffect(() => {
    dialogRef.current?.showModal();
    nameRef.current?.focus();
  }, []);

  const needsDays = frequency === 'weekdays' && weekdays.length === 0;
  const canSave = name.trim().length > 0 && !needsDays && (!remind || reminderTime !== '') && !busy;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    void run(() =>
      onSave({
        name: name.trim(),
        // Habits take their part's colour now. The old choice is kept in case it's wanted again.
        color: habit?.color ?? DEFAULT_HABIT_COLOR,
        area,
        frequency,
        weekdays: frequency === 'weekdays' ? weekdays : undefined,
        reminderTime: remind ? reminderTime : null,
      })
    );
  }

  function toggleWeekday(day: number) {
    setWeekdays((days) => (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]));
  }

  return (
    <dialog
      ref={dialogRef}
      className="habit-dialog"
      aria-labelledby="habit-dialog-title"
      // Esc fires "cancel". We stop the browser closing it by itself and let React close it,
      // so React's state and the page always agree.
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit} noValidate>
        <h2 id="habit-dialog-title" className="habit-dialog__title">
          {habit ? 'Edit habit' : 'New habit'}
        </h2>

        <label className="field">
          <span className="field__label">Name</span>
          <input
            ref={nameRef}
            className="input"
            value={name}
            maxLength={80}
            placeholder="e.g. Read 20 pages"
            onChange={(event) => setName(event.target.value)}
          />
        </label>

        <div className="field" role="group" aria-labelledby="habit-area">
          <span id="habit-area" className="field__label">
            Part of
          </span>
          <div className="toggle-chips">
            {AREAS.map(({ id, name: label }) => (
              <button
                key={id}
                type="button"
                className="toggle-chip"
                aria-pressed={area === id}
                style={{ '--habit': `var(--area-${id})` } as CSSProperties}
                onClick={() => setArea(id)}
              >
                <span className="dot" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <SegmentedControl<Habit['frequency']>
            legend="Repeat"
            fill
            name="habit-repeat"
            value={frequency}
            options={REPEAT_OPTIONS}
            onChange={setFrequency}
          />
          {frequency === 'weekdays' && (
            <div className="weekday-chips" role="group" aria-label="Days">
              {orderedWeekdays(weekStartsOn).map((day) => (
                <button
                  key={day}
                  type="button"
                  className="weekday-chip"
                  aria-pressed={weekdays.includes(day)}
                  aria-label={WEEKDAY_NAMES[day]}
                  onClick={() => toggleWeekday(day)}
                >
                  {WEEKDAY_SHORT[day]}
                </button>
              ))}
            </div>
          )}
          {needsDays && <p className="field__hint">Choose at least one day.</p>}
          {frequency === 'weekly' && <p className="field__hint">Done on any day of the week.</p>}
        </div>

        <fieldset className="field">
          <legend className="field__label">Daily reminder</legend>
          <div className="reminder-row">
            <label className="checkbox">
              <input type="checkbox" checked={remind} onChange={(event) => setRemind(event.target.checked)} />
              Remind me at
            </label>
            <input
              type="time"
              className="input input--time"
              aria-label="Reminder time"
              value={reminderTime}
              disabled={!remind}
              onChange={(event) => setReminderTime(event.target.value)}
            />
          </div>
        </fieldset>

        {error && (
          <p className="habit-dialog__error" role="alert">
            {error}
          </p>
        )}

        {confirmingDelete && habit ? (
          <div className="habit-dialog__confirm" role="alertdialog" aria-labelledby="confirm-text">
            <p id="confirm-text">
              Delete “{habit.name}”? It disappears from every view, and this can’t be undone from the
              app. To keep its history, archive it instead.
            </p>
            <div className="habit-dialog__buttons">
              <button type="button" className="button" disabled={busy} onClick={() => setConfirmingDelete(false)}>
                Keep it
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={busy}
                onClick={() => void run(() => onDelete(habit.id))}
              >
                Delete habit
              </button>
            </div>
          </div>
        ) : (
          <div className="habit-dialog__footer">
            {habit && (
              <div className="habit-dialog__buttons">
                <button
                  type="button"
                  className="button button--quiet"
                  disabled={busy}
                  onClick={() => void run(() => onArchive(habit.id))}
                >
                  <Icon name="archive" />
                  Archive
                </button>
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
              <button type="submit" className="button button--primary" disabled={!canSave}>
                <Icon name="save" />
                Save habit
              </button>
            </div>
          </div>
        )}
      </form>
    </dialog>
  );
}
