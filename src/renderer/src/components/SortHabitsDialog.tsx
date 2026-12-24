import { useEffect, useRef, useState } from 'react';
import { AREAS, guessArea, isAreaId, type AreaId } from '../../../core/areas';
import type { Habit } from '../../../core/types';
import { errorMessage } from '../lib/format';
import './HabitDialog.css';

interface SortHabitsDialogProps {
  habits: Habit[];
  onSave(choices: { habit: Habit; area: AreaId }[]): Promise<void>;
  onClose(): void;
}

/** Puts habits made before the hexagon into its parts. Guesses from the name; you confirm. */
export function SortHabitsDialog({ habits, onSave, onClose }: SortHabitsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [choices, setChoices] = useState<Record<string, AreaId | null>>(() =>
    Object.fromEntries(habits.map((habit) => [habit.id, guessArea(habit.name)])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => dialogRef.current?.showModal(), []);

  const chosen = habits.flatMap((habit) => {
    const area = choices[habit.id];
    return area ? [{ habit, area }] : [];
  });

  async function save() {
    setBusy(true);
    try {
      await onSave(chosen);
      onClose();
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="habit-dialog"
      aria-labelledby="sort-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="sort-title" className="habit-dialog__title">
        Sort your habits
      </h2>
      <p className="muted sort-habits__intro">
        Pick the part of the hexagon each habit belongs to. Your history stays as it is.
      </p>
      <ul className="sort-habits">
        {habits.map((habit) => (
          <li key={habit.id}>
            <label>
              <span>{habit.name}</span>
              <select
                className="input"
                value={choices[habit.id] ?? ''}
                onChange={(event) => {
                  const { value } = event.target;
                  setChoices((current) => ({ ...current, [habit.id]: isAreaId(value) ? value : null }));
                }}
              >
                <option value="">Choose later</option>
                {AREAS.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
              </select>
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <p className="habit-dialog__error" role="alert">
          {error}
        </p>
      )}
      <div className="habit-dialog__footer">
        <div className="habit-dialog__buttons habit-dialog__buttons--end">
        <button type="button" className="button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="button button--primary" disabled={busy || !chosen.length} onClick={() => void save()}>
          Save
        </button>
        </div>
      </div>
    </dialog>
  );
}
