import { addDays, endOfMonth, format } from 'date-fns';
import { useMemo, useState } from 'react';
import { toDay, type WeekStartsOn } from '../../../core/dates';
import type { Habit } from '../../../core/types';
import type { HabitsView } from '../../../shared/ipc';
import type { HabitsData } from '../hooks/useHabits';
import { useNow } from '../hooks/useNow';
import { useShortcuts } from '../hooks/useShortcuts';
import { errorMessage } from '../lib/format';
import { buildTodayModel } from '../lib/todayModel';
import { EmptyState } from './EmptyState';
import { ErrorBanner } from './ErrorBanner';
import { HabitDialog } from './HabitDialog';
import { Hero } from './Hero';
import { Icon } from './Icon';
import { MonthView } from './MonthView';
import { panelId, tabId, Tabs } from './Tabs';
import { TodayView } from './TodayView';
import { YearView } from './YearView';

interface HabitsPageProps {
  data: HabitsData;
  /** "2 of 7 done today" */
  summary: string;
  /** 0 to 1: how much of today is done. */
  progress: number;
  weekStartsOn: WeekStartsOn;
  view: HabitsView;
  onViewChange(view: HabitsView): void;
}

const VIEW_TABS = [
  { value: 'today', label: 'Today' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
] as const satisfies readonly { value: HabitsView; label: string }[];

/** null: closed. 'new': adding a habit. A Habit: editing that habit. */
type DialogState = null | 'new' | Habit;

/**
 * Which logs Month and Year need. They get 6 extra days on each side so a weekly habit can see
 * the whole of a week that crosses the edge.
 */
function logRange(view: 'month' | 'year', year: number, month: number) {
  const first = view === 'month' ? new Date(year, month - 1, 1) : new Date(year, 0, 1);
  const last = view === 'month' ? endOfMonth(first) : new Date(year, 11, 31);
  return { from: toDay(addDays(first, -6)), to: toDay(addDays(last, 6)) };
}

export function HabitsPage({ data, summary, progress, weekStartsOn, view, onViewChange }: HabitsPageProps) {
  const now = useNow();
  const today = toDay(now);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [error, setError] = useState<string | null>(null);

  // Each view remembers where you were, so switching tabs doesn't reset the month or year.
  const [shownMonth, setShownMonth] = useState({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const [shownYear, setShownYear] = useState(now.getFullYear());
  const isThisMonth = shownMonth.year === now.getFullYear() && shownMonth.month === now.getMonth() + 1;

  // Today shows streaks, which need every completion ever made.
  const range = view === 'today' ? null : logRange(view, view === 'year' ? shownYear : shownMonth.year, shownMonth.month);
  const [from, to] = [range?.from, range?.to];
  const logs = useMemo(
    () => (from && to && data.logs ? data.logs.filter((log) => log.date >= from && log.date <= to) : data.logs),
    [data.logs, from, to]
  );

  const todayModel = useMemo(
    () => view === 'today' && data.habits && logs && buildTodayModel(data.habits, logs, today, weekStartsOn),
    [view, data.habits, logs, today, weekStartsOn]
  );
  const activeHabits = useMemo(() => data.habits?.filter((habit) => !habit.archivedAt) ?? [], [data.habits]);

  /** Runs an action and shows its error in the banner instead of failing silently. */
  async function attempt(action: () => Promise<void>) {
    try {
      setError(null);
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  const toggle = (habitId: string, day: string) => attempt(() => data.toggle(habitId, day));

  function moveMonth(delta: number) {
    setShownMonth(({ year, month }) => {
      const index = year * 12 + (month - 1) + delta;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });
  }

  const isEmpty = data.habits?.length === 0;

  const move = (delta: number) => {
    if (view === 'month') moveMonth(delta);
    if (view === 'year') setShownYear((year) => year + delta);
  };
  const show = (next: HabitsView) => !isEmpty && onViewChange(next);
  useShortcuts({
    t: () => show('today'),
    m: () => show('month'),
    y: () => show('year'),
    j: () => move(1),
    k: () => move(-1),
    n: () => setDialog('new'),
  });

  return (
    <>
      <Hero
        date={format(now, 'EEEE d MMMM yyyy')}
        title="Habits"
        status={summary}
        progress={isEmpty ? undefined : progress}
      />

      {!isEmpty && (
        <div className="page-bar">
          <Tabs idPrefix="habits" label="Habit views" tabs={VIEW_TABS} value={view} onChange={onViewChange} />
          <button type="button" className="button button--primary" aria-keyshortcuts="N" onClick={() => setDialog('new')}>
            <Icon name="add" />
            New habit
          </button>
        </div>
      )}

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      <div
        id={panelId('habits')}
        role="tabpanel"
        aria-labelledby={isEmpty ? undefined : tabId('habits', view)}
      >
        {isEmpty && (
          <EmptyState
            title="No habits yet"
            text="Add something small you want to do regularly, like reading, coding or a gym session."
            action="Add your first habit"
            icon="add"
            onAction={() => setDialog('new')}
          />
        )}

        {!isEmpty && view === 'today' && todayModel && (
          <TodayView
            model={todayModel}
            now={now}
            weekStartsOn={weekStartsOn}
            onToggle={toggle}
            onEdit={setDialog}
            onRestore={(id) => attempt(() => data.restore(id))}
          />
        )}

        {!isEmpty && view === 'month' && (
          <MonthView
            habits={activeHabits}
            logs={logs}
            year={shownMonth.year}
            month={shownMonth.month}
            today={today}
            weekStartsOn={weekStartsOn}
            onMove={moveMonth}
            onReset={
              isThisMonth
                ? undefined
                : () => setShownMonth({ year: now.getFullYear(), month: now.getMonth() + 1 })
            }
            onToggle={toggle}
            onEdit={setDialog}
          />
        )}

        {!isEmpty && view === 'year' && data.habits && (
          <YearView
            habits={data.habits}
            logs={logs}
            year={shownYear}
            today={today}
            weekStartsOn={weekStartsOn}
            onMove={(delta) => setShownYear((year) => year + delta)}
            onReset={shownYear === now.getFullYear() ? undefined : () => setShownYear(now.getFullYear())}
          />
        )}
      </div>

      {dialog && (
        <HabitDialog
          habit={dialog === 'new' ? undefined : dialog}
          weekStartsOn={weekStartsOn}
          onClose={() => setDialog(null)}
          onSave={(input) => (dialog === 'new' ? data.create(input) : data.update(dialog.id, input))}
          onArchive={(id) => data.archive(id)}
          onDelete={(id) => data.remove(id)}
        />
      )}
    </>
  );
}
