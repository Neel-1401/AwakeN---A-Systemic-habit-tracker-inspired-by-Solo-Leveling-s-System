import type { CSSProperties } from 'react';
import type { TodayReminder } from '../../../core/reminders';
import type { Habit } from '../../../core/types';
import { formatCountdown, formatTime } from '../lib/format';
import { habitColor } from '../lib/words';

interface RemindersPanelProps {
  reminders: TodayReminder[];
  habits: ReadonlyMap<string, Habit>;
}

/** The small panel behind the bell. */
export function RemindersPanel({ reminders, habits }: RemindersPanelProps) {
  return (
    <section className="card panel" aria-label="Reminders today">
      <h2>Reminders today</h2>
      {reminders.length === 0 && <p className="note">No reminders for today. Give a habit a reminder time and it shows up here.</p>}
      {reminders.map((reminder) => {
        const habit = habits.get(reminder.habitId);
        if (!habit) return null;
        const status =
          reminder.status === 'upcoming' ? formatCountdown(reminder.minutesUntil) : { done: 'done', due: 'due now' }[reminder.status];
        return (
          <div key={reminder.habitId} className="panel__row" style={{ '--habit': habitColor(habit) } as CSSProperties}>
            <span className="dot" />
            <span>{habit.name}</span>
            <span className="note">
              {formatTime(reminder.time)}, {status}
            </span>
          </div>
        );
      })}
    </section>
  );
}
