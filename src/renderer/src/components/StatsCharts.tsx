import { differenceInCalendarDays, format, getDay } from 'date-fns';
import { type MouseEvent } from 'react';
import { areaName } from '../../../core/areas';
import { parseDay } from '../../../core/dates';
import type { AreaProgress, Stats, YearDay } from '../../../core/progress';
import { directionOf, type Point } from '../lib/hexagon';

/** The round and grid-shaped charts on the Stats page. All plain SVG. */

interface Ring {
  label: string;
  value: number;
  of: number;
  color: string;
  /** Show the value as a percentage instead of "2 of 7". */
  percent?: boolean;
}

export function Rings({ rings }: { rings: Ring[] }) {
  const [first] = rings;
  return (
    <>
      <svg className="rings" viewBox="0 0 200 200" role="img" aria-label="Rings for today">
        {rings.map((ring, i) => {
          const share = ring.of ? Math.min(100, (ring.value / ring.of) * 100) : 0;
          const circle = { cx: 100, cy: 100, r: 78 - i * 18, stroke: ring.color };
          return (
            <g key={ring.label}>
              <circle {...circle} className="rings__track" />
              {share > 0 && (
                <circle {...circle} className="rings__value" pathLength={100} strokeDasharray={`${share} ${100 - share}`} />
              )}
            </g>
          );
        })}
        <text x="100" y="108">
          {first.value}/{first.of}
        </text>
      </svg>
      <ul className="chart-key">
        {rings.map((ring) => (
          <li key={ring.label}>
            <i style={{ background: ring.color }} />
            <span>{ring.label}</span>
            <b>{ring.percent ? `${ring.value}%` : `${ring.value} of ${ring.of}`}</b>
          </li>
        ))}
      </ul>
    </>
  );
}

const RADAR = { x: 170, y: 132, r: 92 };

function radarPoint(i: number, r: number): Point {
  return [RADAR.x + r * Math.cos(directionOf(i)), RADAR.y + r * Math.sin(directionOf(i))];
}

const radarShape = (radius: (i: number) => number) =>
  `M${Array.from({ length: 6 }, (_, i) => radarPoint(i, radius(i)).map((n) => n.toFixed(1)).join(' ')).join('L')}z`;

/** Six axes, one per part. The dashed shape is the range before. */
export function BalanceRadar({ areas }: { areas: AreaProgress[] }) {
  // Never quite zero, so an empty part still leaves a visible corner.
  const radius = (percent: number) => (Math.max(4, percent) / 100) * RADAR.r;
  return (
    <svg
      className="radar"
      viewBox="0 0 340 264"
      role="img"
      aria-label={areas.map((area) => `${areaName(area.id)} ${area.percent}%`).join(', ')}
    >
      {[25, 50, 75, 100].map((n) => (
        <path key={n} className="radar__grid" d={radarShape(() => (n / 100) * RADAR.r)} />
      ))}
      {areas.map((area, i) => (
        <path key={area.id} className="radar__grid" d={`M${RADAR.x} ${RADAR.y}L${radarPoint(i, RADAR.r).join(' ')}`} />
      ))}
      {areas.some((area) => area.before !== null) && (
        <path className="radar__before" d={radarShape((i) => radius(areas[i].before ?? 0))} />
      )}
      <path className="radar__now" d={radarShape((i) => radius(areas[i].percent))} />
      {areas.map((area, i) => {
        const [cx, cy] = radarPoint(i, radius(area.percent));
        const [x, y] = radarPoint(i, i % 3 ? 104 : 112);
        return (
          <g key={area.id}>
            <circle cx={cx} cy={cy} r="4.5" fill={`var(--area-${area.id})`} />
            <text
              x={x}
              y={y - (i === 0 ? 8 : i === 3 ? -4 : 2)}
              textAnchor={i % 3 === 0 ? 'middle' : i < 3 ? 'start' : 'end'}
            >
              <tspan className="radar__percent">{area.percent}</tspan>
              <tspan dx="5">{areaName(area.id)}</tspan>
            </text>
          </g>
        );
      })}
    </svg>
  );
}

const ARC = 'M22 120A98 98 0 01218 120';

/** A half circle split by how much of your effort went to each part. */
export function ShareGauge({ shares }: { shares: Stats['shares'] }) {
  const total = shares.reduce((sum, share) => sum + share.count, 0);
  const percent = (count: number) => (total ? Math.round((count / total) * 100) : 0);
  const top = [...shares].sort((a, b) => b.count - a.count)[0];
  let start = 0;
  return (
    <>
      <svg className="gauge" viewBox="0 0 240 132" role="img" aria-label="Share of check-ins by part">
        <path className="gauge__track" d={ARC} />
        {shares
          .filter((share) => share.count > 0)
          .map((share) => {
            const width = (share.count / total) * 100;
            const offset = start;
            start += width;
            return (
              <path
                key={share.id}
                d={ARC}
                pathLength={100}
                stroke={`var(--area-${share.id})`}
                strokeDasharray={`${Math.max(0.6, width - 1.4)} 200`}
                strokeDashoffset={-(offset + 0.7)}
              />
            );
          })}
        <text x="120" y="100" className="gauge__percent">
          {percent(top.count)}%
        </text>
        <text x="120" y="121">
          {total ? areaName(top.id) : 'No check-ins'}
        </text>
      </svg>
      <ul className="chart-key is-double">
        {shares.map((share) => (
          <li key={share.id}>
            <i style={{ background: `var(--area-${share.id})` }} />
            <span>{areaName(share.id)}</span>
            <b>{percent(share.count)}%</b>
          </li>
        ))}
      </ul>
    </>
  );
}

const CELL = 14;
const LEVELS = [0, 1, 2, 3, 4] as const;

interface YearMapProps {
  year: string;
  days: YearDay[];
  onHover(day: YearDay | null): void;
}

/** One square a day, Monday at the top. Drawn as five paths, one per shade, to stay light. */
export function YearMap({ year, days, onHover }: YearMapProps) {
  const first = parseDay(`${year}-01-01`);
  const offset = (getDay(first) + 6) % 7;
  const column = (dayIndex: number) => Math.floor((dayIndex + offset) / 7);

  const pathFor = (level: number) =>
    days
      .map((day, i) =>
        day.level === level
          ? `M${column(i) * CELL + 2.5} ${((i + offset) % 7) * CELL}h6a2.5 2.5 0 012.5 2.5v6a2.5 2.5 0 01-2.5 2.5h-6a2.5 2.5 0 01-2.5-2.5v-6a2.5 2.5 0 012.5-2.5z`
          : '',
      )
      .join('');

  function dayAt(event: MouseEvent<SVGSVGElement>): YearDay | null {
    const box = event.currentTarget.getBoundingClientRect();
    const week = Math.floor(((event.clientX - box.left) / box.width) * 53);
    const weekday = Math.floor(((event.clientY - box.top) / box.height) * (116 / CELL));
    return weekday > 6 ? null : (days[week * 7 + weekday - offset] ?? null);
  }

  return (
    <>
      <div className="year-map">
        <svg
          viewBox="0 0 742 116"
          role="img"
          aria-label={`Check-ins on each day of ${year}`}
          onMouseMove={(event) => onHover(dayAt(event))}
          onMouseLeave={() => onHover(null)}
        >
          {LEVELS.map((level) => (
            <path key={level} className={`shade-${level}`} d={pathFor(level)} />
          ))}
          {Array.from({ length: 12 }, (_, m) => {
            const start = new Date(Number(year), m, 1);
            return (
              <text key={m} x={column(differenceInCalendarDays(start, first) + 6) * CELL} y="114">
                {format(start, 'MMM')}
              </text>
            );
          })}
        </svg>
      </div>
      <p className="year-map__key note">
        None
        {LEVELS.map((level) => (
          <i key={level} className={`shade-${level}`} />
        ))}
        All done
      </p>
    </>
  );
}
