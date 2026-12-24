import type { CSSProperties } from 'react';
import { areaName } from '../../../core/areas';
import { toDay, type WeekStartsOn } from '../../../core/dates';
import type { Habit } from '../../../core/types';
import { describeSchedule, formatTime } from '../lib/format';
import type { HabitView } from '../lib/todayModel';
import { habitColor } from '../lib/words';
import { CheckButton } from './CheckButton';
import { DayStrip } from './DayStrip';
import { Icon } from './Icon';
import './HabitRow.css';

interface HabitRowProps {
  view: HabitView;
  now: Date;
  weekStartsOn: WeekStartsOn;
  /** For "Not scheduled today": dimmed, and no big check button (the strip still works). */
  muted?: boolean;
  onToggle(habitId: string, day: string): void;
  onEdit(habit: Habit): void;
}

export function HabitRow({ view, now, weekStartsOn, muted, onToggle, onEdit }: HabitRowProps) {
  const { habit, completed, streaks, doneToday } = view;
  const today = toDay(now);
  let schedule = describeSchedule(habit, weekStartsOn);
  if (habit.area) schedule = `${areaName(habit.area)}, ${schedule.replace(/^(Every|Once)/, (word) => word.toLowerCase())}`;
  if (habit.frequency === 'weekly') schedule += muted || doneToday ? ', done this week' : ', not done this week';
  const unit = habit.frequency === 'weekly' ? 'weeks' : 'days';
  if (habit.reminderTime) schedule += `, ${formatTime(habit.reminderTime)}`;

  // A CSS custom property set inline: everything inside the row can use var(--habit).
  const style = { '--habit': habitColor(habit) } as CSSProperties;

  return (
    <li className={`habit-row${muted ? ' habit-row--muted' : ''}`} style={style}>
      <div className="habit-row__check">
        {muted ? (
          <span className="dot" />
        ) : (
          <CheckButton
            done={doneToday}
            label={habit.name}
            onClick={() => onToggle(habit.id, today)}
          />
        )}
      </div>

      <div className="habit-row__text">
        <span className="habit-row__name">{habit.name}</span>
        <span className="habit-row__schedule">{schedule}</span>
      </div>

      <DayStrip
        habit={habit}
        completed={completed}
        today={today}
        weekStartsOn={weekStartsOn}
        onToggle={(day) => onToggle(habit.id, day)}
      />

      <dl className="habit-row__streaks">
        <div>
          <dt>current</dt>
          <dd>{streaks.current}</dd>
        </div>
        <div>
          <dt>best {unit}</dt>
          <dd>{streaks.best}</dd>
        </div>
      </dl>

      <button
        type="button"
        className="button button--quiet habit-row__edit"
        aria-label={`Edit ${habit.name}`}
        onClick={() => onEdit(habit)}
      >
        <Icon name="edit" />
        <span>Edit</span>
      </button>
    </li>
  );
}
