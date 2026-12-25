import { addDays, format, startOfWeek } from 'date-fns';
import { useEffect, useMemo, useRef, useState } from 'react';
import { areaName, AREAS, type AreaId } from '../../core/areas';
import { toDay } from '../../core/dates';
import { progressFor, shiftDay, trackHabits, type Range } from '../../core/progress';
import { remindersForDay } from '../../core/reminders';
import type { Look } from '../../core/theme';
import type { Habit } from '../../core/types';
import type { EventOccurrenceDto } from '../../shared/ipc';
import { Backdrop } from './components/Backdrop';
import { clockTime } from './components/CalendarItem';
// Calendar and Settings load when they're opened, but their styles stay in the same place in the
// one stylesheet: a different order could change how things look (see electron.vite.config.ts).
import './components/CalendarMonth.css';
import './components/SegmentedControl.css';
import './components/HabitDialog.css';
import './components/EventDialog.css';
import './components/Hero.css';
import './components/PeriodToolbar.css';
import './components/SyncStatus.css';
import './components/Tabs.css';
import './components/TimeGrid.css';
import type { CalendarRequest } from './components/CalendarPage';
import { ColoursPanel } from './components/ColourTools';
import { CorePage } from './components/CorePage';
import { ErrorBanner } from './components/ErrorBanner';
import { HabitDialog } from './components/HabitDialog';
import { HabitsPage } from './components/HabitsPage';
import { lazyPage } from './components/lazyPage';
import { PageBoundary } from './components/PageBoundary';
import { RemindersPanel } from './components/RemindersPanel';
import { SearchDialog, type SearchItem } from './components/SearchDialog';
import './components/GoogleSection.css';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { SortHabitsDialog } from './components/SortHabitsDialog';
import { StatsPage } from './components/StatsPage';
import { AccountChangedDialog, UploadOfferDialog } from './components/SyncStatus';
import { TopBar, type Page } from './components/TopBar';
import { useEvents } from './hooks/useEvents';
import { useGlassLight } from './hooks/useGlassLight';
import { useHabits } from './hooks/useHabits';
import { useNow } from './hooks/useNow';
import { useSettings } from './hooks/useSettings';
import { useShortcuts } from './hooks/useShortcuts';
import { useSyncStatus } from './hooks/useSyncStatus';
import { useTheme } from './hooks/useTheme';
import { errorMessage } from './lib/format';
import { allProfiles, applyProfile } from './lib/look';
import './App.css';

const CalendarPage = lazyPage(() => import('./components/CalendarPage').then((m) => m.CalendarPage));
const SettingsPage = lazyPage(() => import('./components/SettingsPage').then((m) => m.SettingsPage));

/** How far either side of today search looks for events. */
const SEARCH_DAYS = 90;

/** The top bar's order, for the number keys. */
const PAGE_ORDER: Page[] = ['core', 'habits', 'calendar', 'stats', 'settings'];

/** null: closed. Otherwise the habit to edit, or the part a new one starts in. */
type HabitForm = null | { habit?: Habit; area?: AreaId };

export default function App() {
  const [page, setPage] = useState<Page>('core');
  const [range, setRange] = useState<Range>('week');
  const [panel, setPanel] = useState<'colours' | 'reminders' | null>(null);
  const [searching, setSearching] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [habitForm, setHabitForm] = useState<HabitForm>(null);
  const [sorting, setSorting] = useState(false);
  const [openPart, setOpenPart] = useState<{ area: AreaId; key: number } | null>(null);
  const [calendarRequest, setCalendarRequest] = useState<CalendarRequest | null>(null);
  const [toast, setToast] = useState<{ message: string; undoTo?: Look } | null>(null);
  const mainRef = useRef<HTMLElement>(null);

  const { settings, loaded, update, ...stored } = useSettings();
  const { look, weekStartsOn } = settings;
  const theme = useTheme(look);
  const sync = useSyncStatus();
  const now = useNow();
  const today = toDay(now);
  useGlassLight(look.glass);

  const data = useHabits(today);
  const { logs } = data;
  const items = useMemo(
    () => trackHabits(data.habits ?? [], logs ?? [], today, weekStartsOn),
    [data.habits, logs, today, weekStartsOn],
  );
  const progress = useMemo(() => progressFor(items, range, today, weekStartsOn), [items, range, today, weekStartsOn]);
  const habitsById = useMemo(() => new Map((data.habits ?? []).map((habit) => [habit.id, habit])), [data.habits]);
  const reminders = useMemo(() => {
    const logsById = new Map(items.map((item) => [item.habit.id, item.logs]));
    return remindersForDay(items.map((item) => item.habit), (id) => logsById.get(id) ?? [], now, weekStartsOn);
  }, [items, now, weekStartsOn]);

  const weekStart = toDay(startOfWeek(now, { weekStartsOn }));
  const eventsVersion = sync?.eventsVersion ?? null;
  const { occurrences, loadError: weekError } = useEvents(weekStart, toDay(addDays(startOfWeek(now, { weekStartsOn }), 6)), eventsVersion);
  const nextEvent = occurrences?.find(
    (o) => !o.event.allDay && o.day === today && o.startAt > now.toISOString() && !o.done,
  );
  const nextText = nextEvent
    ? `Next: ${nextEvent.event.title}, ${clockTime(nextEvent.startAt)}.`
    : weekError ? 'Your calendar couldn’t be loaded.'
    : 'Nothing else on the calendar today.';

  const due = items.filter((item) => item.due);
  const doneCount = due.filter((item) => item.doneToday).length;
  const summary =
    items.length === 0 ? 'Nothing here yet'
    : due.length === 0 ? 'Nothing scheduled today'
    : doneCount === due.length ? 'All done for today'
    : `${doneCount} of ${due.length} done today`;

  function notify(message: string, undoTo?: Look) {
    setToast({ message, undoTo });
  }
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const saveLook = (next: Look) => void update({ look: next }).catch((error) => notify(errorMessage(error)));
  const toggle = (habitId: string) => void data.toggle(habitId, today).catch((error) => notify(errorMessage(error)));

  function goTo(next: Page) {
    setPanel(null);
    setCalendarRequest(null);
    setOpenPart(null);
    setPage(next);
    mainRef.current?.scrollTo({ top: 0 });
  }

  function openCalendar(request: Omit<CalendarRequest, 'key'>) {
    goTo('calendar');
    setCalendarRequest({ ...request, key: Date.now() });
  }

  // When a reminder notification is clicked, main asks for the Today tab.
  // The effect returns the unsubscribe function, so React removes the listener on unmount.
  // If the click also opened this window, the message came too early, so ready() says it instead.
  useEffect(
    () => {
      const showToday = () => {
        goTo('habits');
        update({ habitsView: 'today' }).catch((error) => notify(errorMessage(error)));
      };
      const unsubscribe = window.api.events.onShowToday(showToday);
      window.api.app.ready().then((asked) => asked && showToday(), () => {});
      return unsubscribe;
    },
    // Subscribe once. Both only use state setters and window.api, so the first copy is fine.
    [],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!document.querySelector('dialog[open]')) setSearching(true);
      } else if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setPanel((open) => {
          if (open) event.preventDefault();
          return null;
        });
      }
    }
    addEventListener('keydown', onKeyDown);
    return () => removeEventListener('keydown', onKeyDown);
  }, []);

  useShortcuts({
    ...Object.fromEntries(PAGE_ORDER.map((name, i) => [String(i + 1), () => goTo(name)])),
    '?': () => setShowShortcuts(true),
  });

  // Without settings and habits there's no page to show, so say why instead of staying blank.
  const loadError = stored.loadError ?? data.loadError;

  const classes = ['app'];
  if (look.glass) classes.push('app--glass');
  if (!theme.dark) classes.push('app--light');
  if (!look.movingBackground) classes.push('app--still');
  if (!look.dust) classes.push('app--no-dust');

  return (
    <div className={classes.join(' ')}>
      <Backdrop
        colors={theme.backdrop}
        dark={theme.dark}
        moving={look.movingBackground}
        level={page === 'core' ? 1 : 0.5}
      />

      <div className="app__frame">
        <TopBar
          page={page}
          onNavigate={goTo}
          waiting={reminders.filter((reminder) => reminder.status !== 'done').length}
          openPanel={panel}
          onSearch={() => setSearching(true)}
          onTogglePanel={(next) => setPanel((open) => (open === next ? null : next))}
        />

        <main ref={mainRef} className="app__main">
          {/* The key replays the page's short fade when you switch. */}
          <div key={page} className={`app__content is-${page}`}>
            {loadError && (
              <ErrorBanner
                message={`AwakeN couldn’t load your data. ${loadError}`}
                onRetry={() => {
                  stored.reload();
                  data.reload();
                }}
              />
            )}
            <PageBoundary>
              {/* Wait for settings and habits so nothing jumps into place after the first paint. */}
              {loaded && data.habits && logs && page === 'core' && (
                <CorePage
                  progress={progress}
                  range={range}
                  onRangeChange={setRange}
                  summary={summary}
                  next={nextText}
                  today={today}
                  weekStartsOn={weekStartsOn}
                  weekEvents={occurrences ?? []}
                  colors={theme.areas}
                  dustOn={look.dust}
                  openRequest={openPart}
                  isEmpty={data.habits.length === 0}
                  onToggle={toggle}
                  onAddHabit={(area) => setHabitForm({ area })}
                  onSort={() => setSorting(true)}
                  onOpenDay={(day) => openCalendar({ day })}
                  onOpenStats={() => goTo('stats')}
                />
              )}
              {loaded && data.habits && logs && page === 'stats' && (
                <StatsPage
                  items={items}
                  progress={progress}
                  range={range}
                  onRangeChange={setRange}
                  summary={summary}
                  today={today}
                  weekStartsOn={weekStartsOn}
                  notify={notify}
                  onAddHabit={() => setHabitForm({})}
                />
              )}
              {loaded && page === 'habits' && (
                <HabitsPage
                  data={data}
                  summary={summary}
                  progress={due.length ? doneCount / due.length : 0}
                  weekStartsOn={weekStartsOn}
                  view={settings.habitsView}
                  onViewChange={(habitsView) => void update({ habitsView }).catch((error) => notify(errorMessage(error)))}
                />
              )}
              {loaded && page === 'calendar' && (
                <CalendarPage
                  key={calendarRequest?.key}
                  request={calendarRequest}
                  status={nextText}
                  weekStartsOn={weekStartsOn}
                  eventsVersion={eventsVersion}
                  onOpenSettings={() => goTo('settings')}
                />
              )}
              {loaded && page === 'settings' && (
                <SettingsPage
                  settings={settings}
                  onChange={update}
                  onEditColours={() => setPanel('colours')}
                  notify={notify}
                  onShowShortcuts={() => setShowShortcuts(true)}
                />
              )}
            </PageBoundary>
          </div>
        </main>
      </div>

      {panel === 'reminders' && (
        <>
          <button type="button" className="panel-away" aria-label="Close reminders" onClick={() => setPanel(null)} />
          <RemindersPanel reminders={reminders} habits={habitsById} />
        </>
      )}
      {panel === 'colours' && (
        <ColoursPanel look={look} onChange={saveLook} notify={notify} onClose={() => setPanel(null)} />
      )}

      {searching && (
        <AppSearch
          today={today}
          eventsVersion={eventsVersion}
          habits={items.map((item) => item.habit)}
          look={look}
          onClose={() => setSearching(false)}
          onPage={goTo}
          onArea={(area) => {
            goTo('core');
            setOpenPart({ area, key: Date.now() });
          }}
          onHabit={(habit) => setHabitForm({ habit })}
          onNewEvent={() => openCalendar({ day: today, newEvent: true })}
          onDay={(day) => openCalendar({ day })}
          onLook={saveLook}
          onShortcuts={() => setShowShortcuts(true)}
        />
      )}

      {habitForm && (
        <HabitDialog
          habit={habitForm.habit}
          defaultArea={habitForm.area}
          weekStartsOn={weekStartsOn}
          onClose={() => setHabitForm(null)}
          onSave={(input) => (habitForm.habit ? data.update(habitForm.habit.id, input) : data.create(input))}
          onArchive={data.archive}
          onDelete={data.remove}
        />
      )}
      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
      {sorting && (
        <SortHabitsDialog
          habits={progress.unsorted.map((item) => item.habit)}
          onClose={() => setSorting(false)}
          onSave={async (choices) => {
            for (const { habit, area } of choices) {
              const { name, color, frequency, weekdays, reminderTime } = habit;
              await data.update(habit.id, { name, color, frequency, weekdays, reminderTime, area });
            }
          }}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.undoTo && (
            <button
              type="button"
              onClick={() => {
                saveLook(toast.undoTo!);
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}

      {/* Shown wherever you are, until you choose: syncing waits for it. */}
      {sync?.accountChange && (
        <AccountChangedDialog
          key={`${sync.accountChange.linked}|${sync.accountChange.connected}`}
          change={sync.accountChange}
          onAnswer={(unlink) => window.api.sync.resolveAccountChange(unlink)}
        />
      )}
      {/* Shown wherever you are, right after connecting Google with events already here. */}
      {sync?.uploadOffer && (
        <UploadOfferDialog
          key={sync.uploadOffer}
          count={sync.uploadOffer}
          onAnswer={(upload) => void window.api.sync.answerUpload(upload).catch((error) => notify(errorMessage(error)))}
        />
      )}
    </div>
  );
}

interface AppSearchProps {
  today: string;
  eventsVersion: number | null;
  habits: Habit[];
  look: Look;
  onClose(): void;
  onPage(page: Page): void;
  onArea(area: AreaId): void;
  onHabit(habit?: Habit): void;
  onNewEvent(): void;
  onDay(day: string): void;
  onLook(look: Look): void;
  onShortcuts(): void;
}

/** Gathers everything Ctrl+K can jump to. Events load only while search is open. */
function AppSearch({
  today,
  eventsVersion,
  habits,
  look,
  onClose,
  onPage,
  onArea,
  onHabit,
  onNewEvent,
  onDay,
  onLook,
  onShortcuts,
}: AppSearchProps) {
  const { occurrences } = useEvents(shiftDay(today, -SEARCH_DAYS), shiftDay(today, SEARCH_DAYS), eventsVersion);

  const items = useMemo((): SearchItem[] => {
    // A repeating event appears once, on its next day (or its last one if it's over).
    const events = new Map<string, EventOccurrenceDto>();
    for (const o of occurrences ?? []) {
      const kept = events.get(o.event.id);
      if (!kept || (kept.day < today && o.day > kept.day)) events.set(o.event.id, o);
    }
    return [
      ...PAGE_ORDER.map((page) => ({
        key: `page-${page}`,
        title: page[0].toUpperCase() + page.slice(1),
        kind: 'Page',
        go: () => onPage(page),
      })),
      { key: 'new-habit', title: 'New habit', kind: 'Action', go: () => onHabit() },
      { key: 'new-event', title: 'New event', kind: 'Action', go: onNewEvent },
      { key: 'shortcuts', title: 'Keyboard shortcuts', kind: 'Help', go: onShortcuts },
      ...AREAS.map(({ id, name }) => ({ key: id, title: name, kind: 'Part of your hexagon', go: () => onArea(id) })),
      ...habits.map((habit) => ({
        key: habit.id,
        title: habit.name,
        kind: habit.area ? `${areaName(habit.area)} habit` : 'Habit',
        go: () => onHabit(habit),
      })),
      ...[...events.values()].map((o) => ({
        key: o.event.id,
        title: o.event.title,
        kind: `${o.event.kind === 'task' ? 'Task' : 'Event'}, ${format(new Date(`${o.day}T00:00`), 'd MMM')}`,
        go: () => onDay(o.day),
      })),
      ...allProfiles(look).map((profile) => ({
        key: profile.id,
        title: profile.name,
        kind: 'Colour profile',
        go: () => onLook(applyProfile(look, profile)),
      })),
    ];
  }, [occurrences, habits, look, today]); // the callbacks do the same thing on every render

  return <SearchDialog items={items} onClose={onClose} />;
}
