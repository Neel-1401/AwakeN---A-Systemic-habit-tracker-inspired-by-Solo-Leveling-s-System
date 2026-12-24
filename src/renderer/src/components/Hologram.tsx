import { addDays, format, startOfWeek } from 'date-fns';
import { useEffect, useRef, type CSSProperties } from 'react';
import { areaName, AREAS, type AreaId } from '../../../core/areas';
import { parseDay, toDay, type WeekStartsOn } from '../../../core/dates';
import { nextScheduledWeekday, type AreaProgress, type Range, type TrackedHabit } from '../../../core/progress';
import type { EventOccurrenceDto } from '../../../shared/ipc';
import { formatTime, WEEKDAY_NAMES } from '../lib/format';
import { screenPaths, type HologramLayout } from '../lib/hexagon';
import { plural, streakText, trendText } from '../lib/words';
import { CheckButton } from './CheckButton';
import { Icon } from './Icon';

interface HologramProps {
  area: AreaProgress;
  range: Range;
  today: string;
  weekStartsOn: WeekStartsOn;
  layout: HologramLayout;
  /** This week's calendar items, for the dots under the days. */
  events: EventOccurrenceDto[];
  onToggle(habitId: string): void;
  onAddHabit(): void;
  onOpenDay(day: string): void;
  onStep(by: 1 | -1): void;
  onPick(id: AreaId): void;
  onClose(): void;
}

/** One part of the hexagon, projected above it: score, today's habits and the week. */
export function Hologram({
  area,
  range,
  today,
  weekStartsOn,
  layout,
  events,
  onToggle,
  onAddHabit,
  onOpenDay,
  onStep,
  onPick,
  onClose,
}: HologramProps) {
  const sectionRef = useRef<HTMLElement>(null);
  useEffect(() => sectionRef.current?.focus({ preventScroll: true }), []);

  const name = areaName(area.id);
  const index = AREAS.findIndex(({ id }) => id === area.id);
  const neighbour = (by: number) => AREAS[(index + by + AREAS.length) % AREAS.length].name;
  const best = [...area.items].sort((a, b) => b.streaks.current - a.streaks.current)[0];
  const paths = screenPaths(layout);
  const weekStart = startOfWeek(parseDay(today), { weekStartsOn });
  const days = Array.from({ length: 7 }, (_, i) => toDay(addDays(weekStart, i)));
  const eventsOn = (day: string) =>
    events.filter((o) => (o.event.allDay ? o.startAt <= day && day < o.endAt : o.day === day)).length;

  return (
    <>
      <button type="button" className="button core-back" onClick={onClose}>
        <Icon name="back" />
        <span>All parts</span>
      </button>

      <section ref={sectionRef} className="holo" tabIndex={-1} aria-label={name}>
        <div className="holo__light" aria-hidden="true">
          <div className="holo__beam" />
          <div className="holo__screen">
            <i className="holo__sweep" />
            <svg viewBox={`0 0 ${layout.width} ${layout.height}`}>
              <path d={paths.edge} />
              <path className="holo__dashes" d={paths.dashes} />
              <path className="holo__corners" d={paths.corners} />
            </svg>
          </div>
        </div>

        {/* data-dust tells the dust which boxes to draw; it finds the words and icons itself. */}
        <div className="holo__card">
          <div className="holo__score">
            <div className="holo__title">
              <Icon name={area.id} className="area-icon" />
              <h2>{name}</h2>
            </div>
            <p className="holo__percent">{area.percent}%</p>
            <p className="holo__trend note" aria-live="polite">
              {trendText(area.percent, area.before, range)}
            </p>
            <div className="holo__bar">
              <div data-dust="fill" style={{ transform: `scaleX(${area.percent / 100})` }} />
            </div>
          </div>

          <div className="holo__habits">
            {area.items.length > 0 ? (
              <ul>
                {area.items.map((item) => (
                  <HabitLine key={item.habit.id} item={item} today={today} onToggle={() => onToggle(item.habit.id)} />
                ))}
              </ul>
            ) : (
              <p className="holo__empty muted">No habits in this part yet.</p>
            )}
            <div className="holo__foot">
              <span className="note">
                {best?.streaks.current ? `Longest current streak: ${streakText(best)}` : 'No streak yet'}
              </span>
              <button type="button" className="button" data-dust="edge" aria-label={`Add a habit to ${name}`} onClick={onAddHabit}>
                <Icon name="add" />
                Add habit
              </button>
            </div>
          </div>

          <div className="holo__week">
            {days.map((day) => {
              const count = eventsOn(day);
              const date = parseDay(day);
              return (
                <button
                  key={day}
                  type="button"
                  className={`holo__day${day === today ? ' is-today' : ''}`}
                  data-dust={day === today ? 'today' : 'edge'}
                  aria-label={`${format(date, 'EEEE d MMMM')}, ${plural(count, 'event')}`}
                  onClick={() => onOpenDay(day)}
                >
                  <span>{format(date, 'EEE')}</span>
                  <b>{format(date, 'd')}</b>
                  {count > 0 && <i />}
                </button>
              );
            })}
          </div>
        </div>

        <nav className="holo__nav" aria-label="Other parts">
          <button type="button" className="button" aria-label={`Previous: ${neighbour(-1)}`} onClick={() => onStep(-1)}>
            <Icon name="previous" />
            <span>{neighbour(-1)}</span>
          </button>
          <span className="holo__dots">
            {AREAS.map(({ id, name: label }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-current={id === area.id ? 'true' : undefined}
                style={{ '--h': `var(--area-${id})` } as CSSProperties}
                onClick={() => onPick(id)}
              >
                <i />
              </button>
            ))}
          </span>
          <button type="button" className="button" aria-label={`Next: ${neighbour(1)}`} onClick={() => onStep(1)}>
            <span>{neighbour(1)}</span>
            <Icon name="next" />
          </button>
        </nav>
      </section>
    </>
  );
}

function HabitLine({ item, today, onToggle }: { item: TrackedHabit; today: string; onToggle(): void }) {
  const { habit, due, doneToday } = item;
  let note: string;
  if (due) {
    if (doneToday) note = 'Done today';
    else if (habit.reminderTime) note = formatTime(habit.reminderTime);
    else note = habit.frequency === 'weekly' ? 'Once a week' : 'Due today';
  } else if (habit.frequency === 'weekly') {
    note = 'Done this week';
  } else {
    const next = nextScheduledWeekday(habit, today);
    note = next === null ? 'Not scheduled' : `Next on ${WEEKDAY_NAMES[next]}`;
  }
  return (
    <li>
      {due ? (
        <CheckButton done={doneToday} label={habit.name} onClick={onToggle} />
      ) : (
        <span className="holo__rest">
          <span className="dot" />
        </span>
      )}
      <span className="holo__name">{habit.name}</span>
      <span className="note">{note}</span>
    </li>
  );
}
