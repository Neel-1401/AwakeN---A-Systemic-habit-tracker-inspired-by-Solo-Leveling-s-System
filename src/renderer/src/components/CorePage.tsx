import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { areaName, AREA_IDS, type AreaId } from '../../../core/areas';
import type { WeekStartsOn } from '../../../core/dates';
import type { Progress, Range } from '../../../core/progress';
import type { EventOccurrenceDto } from '../../../shared/ipc';
import { useShortcuts } from '../hooks/useShortcuts';
import { createDust, type Dust, type Speck } from '../lib/dust';
import {
  BOARD,
  boardPoint,
  dayBlocks,
  hexagonPath,
  labelRadius,
  layoutHologram,
  levelPath,
  partClip,
  partPath,
  TILT,
  type HologramLayout,
} from '../lib/hexagon';
import { plural } from '../lib/words';
import { Hologram } from './Hologram';
import { Icon } from './Icon';
import { RangePicker } from './RangePicker';
import './CorePage.css';

const PHONE_WIDTH = 700;

interface CorePageProps {
  progress: Progress;
  range: Range;
  onRangeChange(range: Range): void;
  /** "2 of 7 done today" */
  summary: string;
  /** "Next: Lab report, 5:00 PM." */
  next: string;
  today: string;
  weekStartsOn: WeekStartsOn;
  weekEvents: EventOccurrenceDto[];
  /** The parts' real colours, for the dust. The rest of the page uses the CSS variables. */
  colors: Record<AreaId, string>;
  dustOn: boolean;
  /** A part to open straight away, from search. `key` changes on every request. */
  openRequest: { area: AreaId; key: number } | null;
  onToggle(habitId: string): void;
  /** No area: a new habit in no part yet. */
  onAddHabit(area?: AreaId): void;
  /** No habits at all yet. */
  isEmpty: boolean;
  onSort(): void;
  onOpenDay(day: string): void;
  onOpenStats(): void;
}

/** The part that's open turns to the front, by the shortest way round. */
function rotationFor(id: AreaId, current: number): number {
  const target = 180 - 60 * AREA_IDS.indexOf(id);
  return target + 360 * Math.round((current - target) / 360);
}

/**
 * The hexagon. Picking a part tips the board back and projects that part's card above the middle.
 * React owns what's open; lib/dust.ts animates the grains between the two states.
 */
export function CorePage(props: CorePageProps) {
  const { progress, range, summary, next, today, weekStartsOn, colors, dustOn, openRequest } = props;
  const viewRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const restRef = useRef<HTMLCanvasElement>(null);
  const flightRef = useRef<HTMLCanvasElement>(null);
  const dustRef = useRef<Dust | null>(null);
  /** Where the dust was just before the last change, so the next flight starts from there. */
  const leavingRef = useRef<Speck[]>([]);

  const [selected, setSelected] = useState<AreaId>('coding');
  const [isOpen, setIsOpen] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [layout, setLayout] = useState<HologramLayout | null>(null);

  const index = AREA_IDS.indexOf(selected);
  const area = progress.areas[index];

  function measure() {
    const view = viewRef.current!;
    const phone = view.closest('.app')!.clientWidth <= PHONE_WIDTH;
    return layoutHologram(view.clientWidth, view.clientHeight, stageRef.current!.offsetWidth, phone);
  }

  function open(id: AreaId) {
    leavingRef.current = isOpen ? (dustRef.current?.snapshot() ?? []) : [];
    setSelected(id);
    setIsOpen(true);
    setRotation((current) => rotationFor(id, current));
    setLayout(measure());
  }

  function close() {
    leavingRef.current = dustRef.current?.snapshot() ?? [];
    setIsOpen(false);
    setRotation((current) => 360 * Math.round(current / 360));
  }

  const step = (by: 1 | -1) => open(AREA_IDS[(index + by + AREA_IDS.length) % AREA_IDS.length]);

  useEffect(() => {
    const dust = createDust({
      view: viewRef.current!,
      stage: stageRef.current!,
      restCanvas: restRef.current!,
      flightCanvas: flightRef.current!,
    });
    dustRef.current = dust;
    return dust.destroy;
  }, []);

  useEffect(() => {
    dustRef.current?.setParts(progress.areas.map(({ id, percent }) => ({ color: colors[id], percent })));
  }, [progress, colors]);
  useEffect(() => dustRef.current?.setEnabled(dustOn), [dustOn]);

  // After React has updated the page: start the flight that matches what changed.
  const previous = useRef({ isOpen, selected });
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { isOpen, selected };
    const dust = dustRef.current;
    if (!dust) return;
    dust.setLayout(layout);
    if (isOpen && !before.isOpen) {
      const main = viewRef.current!.closest('.app__main');
      if (main && main.scrollTop > 0) main.scrollTo({ top: 0, behavior: 'smooth' });
      dust.open(index);
    } else if (isOpen && before.selected !== selected) {
      dust.turn(index, leavingRef.current);
    } else if (!isOpen && before.isOpen) {
      dust.home(index, leavingRef.current);
      stageRef.current?.querySelector<HTMLElement>('.hex-part.is-selected')?.focus({ preventScroll: true });
    }
  }, [isOpen, selected, layout, index]);

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => setLayout(measure());
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, [isOpen]);

  useEffect(() => {
    if (openRequest) open(openRequest.area);
  }, [openRequest?.key]); // once per request

  // Esc closes the open part and the arrow keys move between parts.
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event) => {
    if (!isOpen || event.defaultPrevented || document.querySelector('dialog[open], .panel')) return;
    if ((event.target as Element).closest?.('input, select, textarea, .seg')) return;
    if (event.key === 'Escape') close();
    else if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(1);
  };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => keys.current(event);
    addEventListener('keydown', onKeyDown);
    return () => removeEventListener('keydown', onKeyDown);
  }, []);

  useShortcuts({ n: () => props.onAddHabit(isOpen ? selected : undefined) });

  // Swiping sideways on a touch screen moves between parts too.
  const touch = useRef<{ x: number; y: number } | null>(null);
  function onTouchEnd(x: number, y: number) {
    const start = touch.current;
    touch.current = null;
    if (!start || !isOpen) return;
    const dx = x - start.x;
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(y - start.y) * 1.8) step(dx < 0 ? 1 : -1);
  }

  const ring = isOpen ? area.percent : progress.total;
  const viewStyle = {
    '--h': `var(--area-${selected})`,
    ...(layout && {
      '--screen-top': `${layout.top}px`,
      '--screen-height': `${layout.height}px`,
      '--screen-width': `${layout.width}px`,
      '--hub-y': `${layout.hubY}px`,
      '--hub-width': `${layout.hubWidth}px`,
      '--corner': `${layout.corner}px`,
    }),
  } as CSSProperties;
  const tipped = isOpen && layout;
  const stageStyle = {
    transform:
      `perspective(1200px) translateY(${tipped ? layout.shiftY : 0}px) rotateX(${tipped ? TILT : 0}deg) ` +
      `scale(${tipped ? layout.scale : 1}) rotate(${rotation}deg)`,
    '--upright': `${-rotation}deg`,
  } as CSSProperties;

  return (
    <>
      <header className="page-title">
        <div>
          <h1>Core</h1>
          <p className="muted">
            {summary}. {next}
          </p>
        </div>
        <RangePicker value={range} onChange={props.onRangeChange} />
      </header>

      <div
        ref={viewRef}
        className={`core-view${isOpen ? ' is-open' : ''}`}
        style={viewStyle}
        onTouchStart={(event) => (touch.current = { x: event.touches[0].clientX, y: event.touches[0].clientY })}
        onTouchEnd={(event) => onTouchEnd(event.changedTouches[0].clientX, event.changedTouches[0].clientY)}
      >
        <div
          className="core-camera"
          onClick={(event) => {
            if (isOpen && !(event.target as Element).closest('.hex-part, .hex-hub')) close();
          }}
        >
          <div className="core-board">
            <Hexagon
              stageRef={stageRef}
              style={stageStyle}
              progress={progress}
              selected={selected}
              isOpen={isOpen}
              ring={ring}
              rotation={rotation}
              rangeName={range}
              summary={summary}
              onPick={(id) => (isOpen && id === selected ? close() : open(id))}
              onHub={isOpen ? close : props.onOpenStats}
            />
            <canvas ref={restRef} className="dust-rest" aria-hidden="true" />
          </div>
        </div>
        <canvas ref={flightRef} className="dust-flight" aria-hidden="true" />

        {isOpen && layout && (
          <Hologram
            area={area}
            range={range}
            today={today}
            weekStartsOn={weekStartsOn}
            layout={layout}
            events={props.weekEvents}
            onToggle={props.onToggle}
            onAddHabit={() => props.onAddHabit(selected)}
            onOpenDay={props.onOpenDay}
            onStep={step}
            onPick={(id) => id !== selected && open(id)}
            onClose={close}
          />
        )}

        {!isOpen && props.isEmpty && (
          <div className="core-sort">
            <span>Add a habit and its part starts to fill.</span>
            <button type="button" className="button" onClick={() => props.onAddHabit()}>
              Add your first habit
            </button>
          </div>
        )}
        {!isOpen && progress.unsorted.length > 0 && (
          <div className="core-sort">
            <span>{plural(progress.unsorted.length, 'habit is', 'habits are')} not in a part yet.</span>
            <button type="button" className="button" onClick={props.onSort}>
              Sort them
            </button>
          </div>
        )}
      </div>
    </>
  );
}

interface HexagonProps {
  stageRef: React.RefObject<HTMLElement | null>;
  style: CSSProperties;
  progress: Progress;
  selected: AreaId;
  isOpen: boolean;
  /** 0 to 100: how much of the inner hexagon's outline is lit. */
  ring: number;
  rotation: number;
  rangeName: Range;
  summary: string;
  onPick(id: AreaId): void;
  onHub(): void;
}

const VIEW_BOX = `0 0 ${BOARD.width} ${BOARD.height}`;

function Hexagon(props: HexagonProps) {
  const { stageRef, style, progress, selected, isOpen, ring, rotation, rangeName, summary, onPick, onHub } = props;
  const selectedIndex = AREA_IDS.indexOf(selected);
  // The outline and shapes never change; only the levels and day blocks follow the data.
  const shapes = useMemo(() => AREA_IDS.map((_, i) => ({ panel: partPath(i), clip: partClip(i) })), []);

  return (
    <section ref={stageRef} className="hex-stage" aria-label="Your six parts" style={style}>
      <svg className="hex-lines" viewBox={VIEW_BOX} aria-hidden="true" fill="none">
        <path className="hex-frame" d={hexagonPath(268)} />
        {progress.areas.map((area, i) => (
          <g key={area.id}>
            <path className="hex-days" d={dayBlocks(i, area.week, false)} />
            <path className="hex-days is-lit" d={dayBlocks(i, area.week, true)} fill={`var(--area-${area.id})`} />
          </g>
        ))}
      </svg>
      <svg className="hex-lines hex-core" viewBox={VIEW_BOX} aria-hidden="true" fill="none">
        <path className="hex-core__face" d={hexagonPath(88)} />
        <path
          className="hex-core__ring"
          pathLength={100}
          strokeDasharray={`${ring} ${100 - ring}`}
          strokeDashoffset={rotation / 3.6}
          d={hexagonPath(88)}
        />
      </svg>

      {progress.areas.map((area, i) => {
        const [x, y] = boardPoint(i, labelRadius(i), 0);
        // Parts at the back while another is open: their names would be hidden by the screen.
        const isRear = isOpen && [2, 3, 4].includes((i - selectedIndex + 6) % 6);
        const checkedIn = area.week.filter(Boolean).length;
        return (
          <button
            key={area.id}
            type="button"
            className={`hex-part${area.id === selected ? ' is-selected' : ''}${isRear ? ' is-rear' : ''}`}
            aria-pressed={isOpen && area.id === selected}
            aria-label={`${areaName(area.id)}, ${area.percent}% this ${rangeName}, ${
              area.left ? `${area.left} left today` : 'nothing left today'
            }, checked in on ${checkedIn} of the last 7 days`}
            style={
              {
                clipPath: shapes[i].clip,
                '--h': `var(--area-${area.id})`,
                '--lit': 0.4 + area.percent / 167,
              } as CSSProperties
            }
            onClick={() => onPick(area.id)}
          >
            <svg className="hex-lines" viewBox={VIEW_BOX} aria-hidden="true">
              <path className="hex-part__face" d={shapes[i].panel} />
              <path className="hex-part__level" d={levelPath(i, area.percent)} />
              <path className="hex-part__glow" d={shapes[i].panel} />
              <path className="hex-part__edge" d={shapes[i].panel} />
            </svg>
            <span
              className="hex-label"
              style={{ left: `${(x / BOARD.width) * 100}%`, top: `${(y / BOARD.height) * 100}%` }}
            >
              <Icon name={area.id} className="area-icon" />
              <strong>{areaName(area.id)}</strong>
              <span>{area.percent}%</span>
            </span>
          </button>
        );
      })}

      <button
        type="button"
        className="hex-hub"
        aria-label={
          isOpen ? `Close ${areaName(selected)}` : `${progress.total}% overall, ${summary}. Open stats`
        }
        onClick={onHub}
      >
        <b>{progress.total}%</b>
        <span>{summary}</span>
      </button>
    </section>
  );
}
