import { format } from 'date-fns';
import { useMemo, useState, type CSSProperties, type MouseEvent } from 'react';
import { areaName } from '../../../core/areas';
import { parseDay, type WeekStartsOn } from '../../../core/dates';
import { RANGE_DAYS, statsFor, type Progress, type Range, type TrackedHabit } from '../../../core/progress';
import { WEEKDAY_NAMES } from '../lib/format';
import { habitColor, plural } from '../lib/words';
import { EmptyState } from './EmptyState';
import { Icon, type IconName } from './Icon';
import { BalanceRadar, Rings, ShareGauge, YearMap } from './StatsCharts';
import { RangePicker } from './RangePicker';
import './StatsPage.css';

interface StatsPageProps {
  items: TrackedHabit[];
  progress: Progress;
  range: Range;
  onRangeChange(range: Range): void;
  summary: string;
  today: string;
  weekStartsOn: WeekStartsOn;
  notify(message: string): void;
  onAddHabit(): void;
}

const signed = (n: number, unit: string) => `${n > 0 ? '+' : ''}${n}${unit}`;

/** The little "+4 pts" next to a figure. Nothing to compare with: nothing shown. */
function Change({ by, unit }: { by: number | null; unit: string }) {
  if (by === null) return null;
  return <span className={`change${by > 0 ? ' is-up' : by < 0 ? ' is-down' : ''}`}>{signed(by, unit)}</span>;
}

export function StatsPage(props: StatsPageProps) {
  if (props.items.length > 0) return <Charts {...props} />;
  return (
    <>
      <header className="page-title">
        <h1>Stats</h1>
      </header>
      <EmptyState
        title="No stats yet"
        text="Add a habit and tick it off. Your streaks and charts fill in from there."
        action="Add a habit"
        icon="add"
        onAction={props.onAddHabit}
      />
    </>
  );
}

function Charts({ items, progress, range, onRangeChange, summary, today, weekStartsOn, notify }: StatsPageProps) {
  const [ranking, setRanking] = useState<'habits' | 'weekdays'>('habits');
  const stats = useMemo(() => statsFor(items, range, today, weekStartsOn), [items, range, today, weekStartsOn]);

  const year = today.slice(0, 4);
  const span = range === 'year' ? `${year} so far` : `Last ${RANGE_DAYS[range]} days`;
  const points = progress.totalBefore === null ? null : progress.total - progress.totalBefore;
  const growth = stats.checkInsBefore
    ? Math.round(((stats.checkIns - stats.checkInsBefore) / stats.checkInsBefore) * 100)
    : null;
  const streakLeader = items
    .filter((item) => item.habit.frequency === 'daily')
    .sort((a, b) => b.streaks.current - a.streaks.current)[0];
  const weakest = progress.areas.filter((area) => area.items.length).sort((a, b) => a.percent - b.percent)[0];

  const tiles: { label: string; value: string; note: string; icon: IconName; change?: [number | null, string] }[] = [
    { label: 'Completion', value: `${progress.total}%`, note: `on the ${range} before`, icon: 'done', change: [points, ' pts'] },
    { label: 'Check-ins', value: String(stats.checkIns), note: `on the ${range} before`, icon: 'bolt', change: [growth, '%'] },
    {
      label: 'Longest daily streak',
      value: plural(streakLeader?.streaks.current ?? 0, 'day'),
      note: streakLeader?.streaks.current ? streakLeader.habit.name : 'No streak yet',
      icon: 'flame',
    },
    {
      label: 'Needs attention',
      value: weakest ? areaName(weakest.id) : 'Nothing',
      note: weakest ? `${weakest.percent}% done this ${range}` : 'Sort your habits into parts',
      icon: 'warning',
    },
  ];

  const due = items.filter((item) => item.due);
  const dueAreas = new Set(due.map((item) => item.habit.area).filter(Boolean)).size;
  const touched = progress.areas.filter((area) => area.items.some((item) => item.doneToday)).length;
  const rings = [
    { label: 'Habits today', value: due.filter((item) => item.doneToday).length, of: due.length, color: 'var(--accent)' },
    { label: 'Parts touched today', value: touched, of: Math.max(dueAreas, touched), color: 'var(--ring)' },
    { label: `This ${range}`, value: progress.total, of: 100, color: 'var(--text)', percent: true },
  ];

  const rows =
    ranking === 'habits'
      ? stats.habits.map(({ item, percent }) => ({
          key: item.habit.id,
          label: item.habit.name,
          percent,
          color: habitColor(item.habit),
        }))
      : stats.weekdays.map(({ weekday, percent }) => ({
          key: String(weekday),
          label: WEEKDAY_NAMES[weekday],
          percent,
          color: 'var(--accent)',
        }));

  async function copyReport() {
    const lines = [
      `AwakeN report, ${span.toLowerCase()}`,
      `${summary}.`,
      ...tiles.map(({ label, value, note, change }) => {
        if (!change) return `${label}: ${value} (${note})`;
        return `${label}: ${value}${change[0] === null ? '' : ` (${signed(change[0], change[1])} ${note})`}`;
      }),
      '',
      ...progress.areas.map((area) => `${areaName(area.id)}: ${area.percent}%`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      notify('Report copied');
    } catch {
      notify('The report couldn’t be copied');
    }
  }

  return (
    <>
      <header className="page-title">
        <div>
          <h1>Stats</h1>
          <p className="muted">
            {span} across {plural(items.length, 'habit')}
          </p>
        </div>
        <div className="page-title__tools">
          <RangePicker value={range} onChange={onRangeChange} />
          <button type="button" className="button" onClick={() => void copyReport()}>
            <Icon name="copy" />
            Copy report
          </button>
        </div>
      </header>

      <div className="stats">
        {tiles.map((tile) => (
          <section key={tile.label} className="card stat-card is-quarter">
            <span className={`stat-card__icon${tile.icon === 'warning' ? ' is-warning' : ''}`}>
              <Icon name={tile.icon} />
            </span>
            <p className="note">{tile.label}</p>
            <p className="stat-card__value">
              {tile.value}
              {tile.change && <Change by={tile.change[0]} unit={tile.change[1]} />}
            </p>
            {(!tile.change || tile.change[0] !== null) && <p className="note">{tile.note}</p>}
          </section>
        ))}

        <CheckInBars stats={stats} range={range} growth={growth} today={today} />

        <section className="card stat-card is-third is-centred">
          <CardHead label="Activity rings" title="Today" />
          <Rings rings={rings} />
        </section>

        <TrendCard stats={stats} range={range} total={progress.total} points={points} today={today} />

        <YearCard stats={stats} items={items} year={year} />

        <section className="card stat-card is-third is-centred">
          <CardHead label="Balance" title="Six parts">
            {progress.areas.some((area) => area.before !== null) && (
              <span className="note balance-key">
                <i />
                Before
              </span>
            )}
          </CardHead>
          <BalanceRadar areas={progress.areas} />
        </section>

        <section className="card stat-card is-third is-centred">
          <CardHead label="Where your effort goes" title="Share of check-ins" />
          <ShareGauge shares={stats.shares} />
        </section>

        <section className="card stat-card is-third">
          <div className="stat-card__head">
            <div className="mini-tabs" role="group" aria-label="Ranking">
              <button type="button" aria-pressed={ranking === 'habits'} onClick={() => setRanking('habits')}>
                Habits
              </button>
              <button type="button" aria-pressed={ranking === 'weekdays'} onClick={() => setRanking('weekdays')}>
                Weekdays
              </button>
            </div>
            <span className="note stat-card__tip">{ranking === 'habits' ? span : 'Last 90 days'}</span>
          </div>
          <ul className="ranking">
            {rows.map((row) => (
              <li key={row.key} style={{ '--h': row.color } as CSSProperties}>
                <i style={{ width: `${row.percent}%` }} />
                <span>{row.label}</span>
                <b>{row.percent}%</b>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

function CardHead({ label, title, children }: { label: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="stat-card__head">
      <div>
        <p className="note">{label}</p>
        <h2>{title}</h2>
      </div>
      {children}
    </div>
  );
}

type Stats = ReturnType<typeof statsFor>;

/** "Wednesday 23 December", or "December" for a month key. */
function keyLabel(key: string, today: string): string {
  if (key === today) return 'Today';
  return key.length === 7 ? format(parseDay(`${key}-01`), 'MMMM') : format(parseDay(key), 'EEEE d MMMM');
}

/** Which of `count` equal columns the pointer is over. */
function columnAt(event: MouseEvent<HTMLElement>, count: number): number {
  const box = event.currentTarget.getBoundingClientRect();
  return Math.max(0, Math.min(count - 1, Math.floor(((event.clientX - box.left) / box.width) * count)));
}

function CheckInBars({ stats, range, growth, today }: { stats: Stats; range: Range; growth: number | null; today: string }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const { bars } = stats;
  const most = Math.max(1, ...bars.map((bar) => bar.count));
  const active = hovered === null ? null : bars[hovered];

  const shortLabel = (key: string, i: number) => {
    if (range === 'year') return format(parseDay(`${key}-01`), 'MMM');
    if (range === 'week') return format(parseDay(key), 'EEE');
    return i % 7 === 1 ? format(parseDay(key), 'd') : '';
  };

  return (
    <section className="card stat-card is-two-thirds">
      <div className="stat-card__head">
        <div>
          <p className="note">Check-ins</p>
          <p className="stat-card__value">
            {stats.checkIns}
            <Change by={growth} unit="%" />
          </p>
        </div>
        <span className="stat-card__tip" aria-live="polite">
          {active ? `${keyLabel(active.key, today)}: ${active.count}` : `Best: ${most}`}
        </span>
      </div>
      <div
        className={`bars is-${range}`}
        role="img"
        aria-label={`Check-ins: ${bars.map((bar) => `${keyLabel(bar.key, today)} ${bar.count}`).join(', ')}`}
        onMouseMove={(event) => setHovered(columnAt(event, bars.length))}
        onMouseLeave={() => setHovered(null)}
      >
        {bars.map((bar, i) => (
          <div key={bar.key} className={`bars__column${i === hovered ? ' is-hovered' : ''}`}>
            <span className="bars__track">
              <span style={{ height: `${(bar.count / most) * 100}%`, animationDelay: `${Math.min(i * 25, 400)}ms` }} />
            </span>
            <span className="bars__label">{shortLabel(bar.key, i)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

interface TrendCardProps {
  stats: Stats;
  range: Range;
  total: number;
  points: number | null;
  today: string;
}

function TrendCard({ stats, range, total, points, today }: TrendCardProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const { trend } = stats;
  const x = (i: number) => (trend.length > 1 ? (i / (trend.length - 1)) * 100 : 50);
  const line = trend.map((point, i) => `${x(i).toFixed(2)} ${100 - point.percent}`).join('L');
  const active = hovered === null ? null : trend[hovered];

  // Every point for a week or a year; about one a week for a month.
  const labelled = trend.filter((_, i) => range !== 'month' || i % 7 === 0 || i === trend.length - 1);
  const shortLabel = (key: string) => {
    if (range === 'year') return format(parseDay(`${key}-01`), 'MMM');
    return format(parseDay(key), range === 'week' ? 'EEE' : 'd MMM');
  };

  function onMove(event: MouseEvent<HTMLDivElement>) {
    if (!trend.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const i = Math.round(((event.clientX - box.left) / box.width) * (trend.length - 1));
    setHovered(Math.max(0, Math.min(trend.length - 1, i)));
  }

  return (
    <section className="card stat-card is-trend">
      <div className="stat-card__head">
        <div>
          <p className="note">Completion trend</p>
          <p className="stat-card__value">
            {total}%
            <Change by={points} unit=" pts" />
          </p>
        </div>
        <span className="stat-card__tip" aria-live="polite">
          {active && `${keyLabel(active.key, today)}: ${active.percent}%`}
        </span>
      </div>
      <div className="trend">
        <div className="trend__scale" aria-hidden="true">
          <span>100%</span>
          <span>50%</span>
          <span>0%</span>
        </div>
        <div className="trend__plot" onMouseMove={onMove} onMouseLeave={() => setHovered(null)}>
          <i style={{ top: 0 }} />
          <i style={{ top: '50%' }} />
          <i style={{ top: '100%' }} />
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Completion: ${trend.map((p) => `${keyLabel(p.key, today)} ${p.percent}%`).join(', ')}`}
          >
            <defs>
              <linearGradient id="trend-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity=".42" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {trend.length > 0 && (
              <>
                <path d={`M${line}L100 100L0 100z`} fill="url(#trend-fill)" />
                <path
                  d={`M${line}`}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>
          {active && hovered !== null && (
            <>
              <em style={{ left: `${x(hovered)}%` }} />
              <u style={{ left: `${x(hovered)}%`, top: `${100 - active.percent}%` }} />
            </>
          )}
        </div>
      </div>
      <div className="trend__labels" aria-hidden="true">
        {labelled.map((point) => (
          <span key={point.key}>{shortLabel(point.key)}</span>
        ))}
      </div>
    </section>
  );
}

function YearCard({ stats, items, year }: { stats: Stats; items: TrackedHabit[]; year: string }) {
  const [tip, setTip] = useState('');
  const { total, activeDays, perfectDays, months, days } = stats.year;
  const bestMonth = months.indexOf(Math.max(...months));
  const longest = Math.max(
    0,
    ...items.filter((item) => item.habit.frequency === 'daily').map((item) => item.streaks.best),
  );
  const facts = [
    ['Active days', activeDays],
    ['Perfect days', perfectDays],
    ['Best month', total ? format(new Date(Number(year), bestMonth, 1), 'MMMM') : 'None yet'],
    ['Longest streak', plural(longest, 'day')],
  ];
  return (
    <section className="card stat-card is-year">
      <div className="stat-card__head">
        <div>
          <p className="note">Check-ins this year</p>
          <p className="stat-card__value">{total.toLocaleString('en-IN')}</p>
        </div>
        <span className="stat-card__tip" aria-live="polite">
          {tip}
        </span>
      </div>
      <div className="year-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <b>{value}</b>
            <span className="muted">{label}</span>
          </div>
        ))}
      </div>
      <YearMap
        year={year}
        days={days}
        onHover={(day) =>
          setTip(day ? `${format(parseDay(day.day), 'EEEE d MMMM')}: ${plural(day.count, 'check-in')}` : '')
        }
      />
    </section>
  );
}
