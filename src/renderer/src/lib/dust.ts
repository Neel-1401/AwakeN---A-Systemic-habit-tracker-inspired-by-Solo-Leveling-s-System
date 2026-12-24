import { BOARD, boardPoint, directionOf, INNER, labelRadius, OUTER, TAN30, type HologramLayout } from './hexagon';
import { createDustPen, type DustPen } from './dustPen';

/**
 * The dust. Each part of the hexagon holds grains up to its score, like sand in a glass. Opening
 * a part sends its grains to the middle, where a beam lifts them into the shapes of the words and
 * numbers before the real text fades in.
 *
 * React draws the page; this only draws grains on two canvases, and sets data-ready on the
 * hologram when its text should show.
 */

export interface DustElements {
  /** The hexagon's whole area. */
  view: HTMLElement;
  /** The hexagon itself, which tips and turns with a CSS transform. */
  stage: HTMLElement;
  /** Grains resting in the parts. */
  restCanvas: HTMLCanvasElement;
  /** Grains in flight, and the light of the hologram. */
  flightCanvas: HTMLCanvasElement;
}

export interface Speck {
  x: number;
  y: number;
  color: string;
}

export interface DustPart {
  color: string;
  percent: number;
}

interface Grain {
  part: number;
  /** 0 to 1: grains appear in this order as the score rises. */
  order: number;
  /** Place between the inner edge and the level. */
  depth: number;
  /** One of the grains piled on the surface, so the level reads clearly. */
  surface: boolean;
  across: number;
  phase: number;
  speed: number;
  size: number;
  alpha: number;
}

interface FlyingGrain extends Speck {
  fromX: number;
  fromY: number;
  middleX: number;
  middleY: number;
  toX: number;
  toY: number;
  fromColor: string;
  toColor: string;
  delay: number;
  size: number;
  alpha: number;
  wobble: number;
  phase: number;
  /** When it changes to its new colour. */
  turnsAt: number;
}

interface Flight {
  kind: 'open' | 'turn' | 'home';
  startedAt: number;
  ms: number;
  lag: number;
  onArrive(): void;
  arrived: boolean;
}

/** On phones the resting board sits this far below the middle, under the title (see CorePage.css). */
const PHONE_REST = 76;
const PHONE_WIDTH = 700;
const GRAINS_PER_PART = 760;

let flying = false;
/** Whether dust is moving between places. The background holds still meanwhile. */
export const isDustFlying = () => flying;

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const between = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

export function createDust({ view, stage, restCanvas, flightCanvas }: DustElements) {
  const stillQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const restPen = createDustPen(restCanvas);
  const flightPen = createDustPen(flightCanvas);

  const grains: Grain[] = Array.from({ length: 6 }, (_, part) =>
    Array.from({ length: GRAINS_PER_PART }, (_, n): Grain => {
      const surface = n % 6 === 0;
      return {
        part,
        order: n / GRAINS_PER_PART,
        depth: surface ? between(0.965, 1) : Math.random(),
        surface,
        across: between(-1, 1),
        phase: between(0, 6.28),
        speed: between(0.5, 1.3),
        size: between(1.1, 2.7),
        alpha: between(0.45, 1),
      };
    }),
  ).flat();
  const motes = Array.from({ length: 70 }, () => ({
    t: Math.random(),
    across: between(-1, 1),
    speed: between(0.1, 0.24),
    size: between(1, 2.2),
    phase: between(0, 6.28),
  }));

  let enabled = true;
  let parts: DustPart[] = Array.from({ length: 6 }, () => ({ color: '#ffffff', percent: 0 }));
  let layout: HologramLayout | null = null;
  let openPart = 0;

  // Per part, each easing towards its target every frame.
  const level = [0, 0, 0, 0, 0, 0];
  const shown = [1, 1, 1, 1, 1, 1];
  const shownTarget = [1, 1, 1, 1, 1, 1];
  const stir = [0, 0, 0, 0, 0, 0];

  let flight: Flight | null = null;
  let flyers: FlyingGrain[] = [];
  let glow = 0;
  let flightDrawn = false;
  let pointer: PointerEvent | null = null;
  let last = performance.now();
  let frame = 0;
  let frameCount = 0;
  let settle: ReturnType<typeof setTimeout> | undefined;
  /** Goes up on every move, so a start that was waiting for the page knows it's out of date. */
  let run = 0;

  const hologram = () => view.querySelector<HTMLElement>('.holo');
  const card = () => view.querySelector<HTMLElement>('.holo__card');
  const skips = () => stillQuery.matches || !enabled;

  // Sizes are read once and kept until something resizes, because asking the browser for them in
  // the middle of an animation makes it lay the whole page out again.
  let cachedSize: { w: number; h: number; k: number; phone: boolean } | null = null;
  function size() {
    cachedSize ??= {
      w: view.clientWidth,
      h: view.clientHeight,
      k: stage.offsetWidth / BOARD.width,
      phone: (view.closest('.app') ?? view).clientWidth <= PHONE_WIDTH,
    };
    return cachedSize;
  }
  const pixelRatio = () => Math.min(devicePixelRatio || 1, size().phone ? 1.5 : 2);

  function fit(canvas: HTMLCanvasElement): number {
    const { w, h } = size();
    const d = pixelRatio();
    const [width, height] = [Math.round(w * d), Math.round(h * d)];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    return d;
  }

  /** Where a grain rests on the board, drifting a little unless `calm`. */
  function restingPlace(grain: Grain, now: number, calm: boolean): [number, number] {
    const bottom = INNER + 4;
    const top = bottom + (OUTER - INNER - 9) * level[grain.part];
    const sway = calm ? 0 : 1 + stir[grain.part] * 1.6;
    // The square root spreads grains evenly, since each part gets wider further out.
    const r =
      Math.sqrt(bottom * bottom + (top * top - bottom * bottom) * grain.depth) +
      Math.sin((now / 1300) * grain.speed + grain.phase) * 1.6 * sway;
    const halfWidth = Math.max(4, r * TAN30 - 11);
    const w = grain.across * halfWidth + Math.cos((now / 1700) * grain.speed + grain.phase * 2) * 2 * sway;
    return boardPoint(grain.part, r, w);
  }

  /** Turns board points into screen points from the middle of the view, tilt included. */
  function createLens(flat = false) {
    const { k } = size();
    const matrix = flat ? new DOMMatrix() : new DOMMatrix(getComputedStyle(stage).transform);
    return {
      matrix,
      at(x: number, y: number): [number, number, number] {
        const X = (x - BOARD.width / 2) * k;
        const Y = (y - BOARD.height / 2) * k;
        const W = matrix.m14 * X + matrix.m24 * Y + matrix.m44;
        return [
          (matrix.m11 * X + matrix.m21 * Y + matrix.m41) / W,
          (matrix.m12 * X + matrix.m22 * Y + matrix.m42) / W,
          1 / W,
        ];
      },
    };
  }

  function drawResting(now: number, dt: number) {
    const { w, h, k } = size();
    const { matrix, at } = createLens();
    const calm = stillQuery.matches;
    const zoom = Math.hypot(matrix.m11, matrix.m12, matrix.m13);
    const tipped = Math.abs(matrix.m23) > 0.05;
    const buttons = [...stage.querySelectorAll('.hex-part')];
    const rear = buttons.map((button) => button.matches('.is-rear'));
    const target = pointer?.target instanceof Element ? pointer.target.closest('.hex-part') : null;
    const hovered = target ? buttons.indexOf(target) : -1;

    for (let i = 0; i < 6; i++) {
      level[i] += (parts[i].percent / 100 - level[i]) * (calm ? 1 : Math.min(1, dt * 3.2));
      shown[i] += (shownTarget[i] - shown[i]) * Math.min(1, dt * (shownTarget[i] ? 4 : 14));
      stir[i] += ((hovered === i ? 1 : 0) - stir[i]) * Math.min(1, dt * 6);
    }

    const d = fit(restCanvas);
    const amount = w < 500 ? 0.62 : 1;
    // Grains keep clear of the middle of each part so its name stays readable.
    const clearRadius = (tipped ? 40 : 27) / Math.max(k, 0.75);
    restPen.begin(d, (d * w) / 2, (d * h) / 2);
    let lastPart = -1;
    for (const grain of grains) {
      const i = grain.part;
      const visible = clamp((level[i] * amount - grain.order) * 40) * shown[i];
      if (visible < 0.02) continue;
      if (i !== lastPart) {
        restPen.color(parts[i].color);
        lastPart = i;
      }
      const [x, y] = restingPlace(grain, now, calm);
      const [X, Y, depth] = at(x, y);
      const angle = directionOf(i);
      const fromLabel = Math.hypot(
        (x - BOARD.width / 2 - labelRadius(i) * Math.cos(angle)) / (tipped ? 1 : 1.25),
        y - BOARD.height / 2 - labelRadius(i) * Math.sin(angle),
      );
      const clear = rear[i] ? 1 : 0.1 + 0.9 * clamp((fromLabel - clearRadius) / 12);
      const twinkle = calm ? 0.85 : 0.72 + 0.28 * Math.sin((now / 600) * grain.speed + grain.phase * 3);
      const alpha = grain.alpha * (grain.surface ? 1.25 : 0.85) * twinkle * visible * clear * (1 + stir[i] * 0.4);
      restPen.dot(X, Y, grain.size * (0.55 + 0.45 * zoom) * depth * (1 + stir[i] * 0.25), alpha);
    }
    restPen.end();
  }

  /** The projected light: a drifting field of points on the screen, and motes in the beam. */
  function drawLight(now: number, dt: number) {
    const open = hologram() !== null;
    const lit = open && !(flight && (now - flight.startedAt) / flight.ms < 0.62) ? 1 : 0;
    glow += (lit - glow) * Math.min(1, dt * (lit ? 5 : 11));
    if (!open && glow < 0.02) glow = 0;
    if (!glow && !open) return;
    if (!layout) return;

    const { top, height, width, corner, hubY, hubWidth } = layout;
    const cx = size().w / 2;
    const t = stillQuery.matches ? 0 : now / 1000;
    const step = 7;
    flightPen.color(parts[openPart].color);

    if (glow > 0.03) {
      for (let y = 11; y < height - 8; y += step) {
        const edge = corner * Math.abs(1 - (2 * y) / height) + 7;
        for (let x = 5; x < width - 3; x += step) {
          if (x < edge || x > width - edge) continue;
          const wave =
            Math.sin(x * 0.017 + t * 0.5) +
            Math.sin(y * 0.03 - t * 0.35 + x * 0.006) +
            Math.sin((x + y) * 0.012 + t * 0.27);
          const noise = Math.sin(x * 12.99 + y * 78.23) * 43758.5;
          const random = noise - Math.floor(noise);
          const side = Math.abs(x / width - 0.5) * 2;
          const alpha = clamp(wave * 0.2 + 0.18 + side * side * 0.2) * (0.35 + 0.65 * random) * 0.62 * glow;
          if (alpha >= 0.05) flightPen.dot(cx - width / 2 + x, top + y, 1.5, alpha);
        }
      }
    }

    if (open && !stillQuery.matches) {
      const rise = hubY - (top + height);
      for (const mote of motes) {
        mote.t += mote.speed * dt * 1.6;
        if (mote.t > 1) {
          mote.t = 0;
          mote.across = between(-1, 1);
        }
        const half = (hubWidth + (width - 2 * corner - hubWidth) * mote.t) / 2;
        const alpha =
          0.85 * Math.sin(Math.PI * Math.min(1, mote.t * 1.02)) * (0.6 + 0.4 * Math.sin(now / 200 + mote.phase));
        flightPen.dot(cx + mote.across * half * 0.94, hubY - rise * mote.t, mote.size, alpha);
      }
    }
  }

  function drawFlight(now: number, dt: number) {
    if (!flight && !glow && !hologram()) {
      if (flightDrawn) flightPen.clear();
      flightDrawn = false;
      return;
    }
    flightDrawn = true;
    flightPen.begin(fit(flightCanvas), 0, 0);
    drawLight(now, dt);

    if (flight) {
      const HALFWAY = 0.42;
      const progress = (now - flight.startedAt) / flight.ms;
      const end = 1 + flight.lag;
      const fade = clamp((progress - end) / 0.3);
      if (progress > end - 0.1 && !flight.arrived) {
        flight.arrived = true;
        flight.onArrive();
      }
      for (const grain of flyers) {
        // First half: into the middle. Second half: up the beam and out to its place.
        const t = clamp(progress - grain.delay);
        if (t < HALFWAY) {
          const q = t / HALFWAY;
          const eased = q * q * (3 - 2 * q);
          const swirl = Math.sin(Math.PI * q) * 20 * grain.wobble;
          grain.x = grain.fromX + (grain.middleX - grain.fromX) * eased + Math.cos(grain.phase + q * 4) * swirl;
          grain.y = grain.fromY + (grain.middleY - grain.fromY) * eased + Math.sin(grain.phase + q * 4) * swirl * 0.6;
        } else {
          const q = (t - HALFWAY) / (1 - HALFWAY);
          const eased = 1 - (1 - q) ** 3;
          const swirl = Math.sin(Math.PI * q) * 12 * grain.wobble;
          grain.x = grain.middleX + (grain.toX - grain.middleX) * eased ** 1.35 + Math.cos(grain.phase + q * 6) * swirl;
          grain.y = grain.middleY + (grain.toY - grain.middleY) * eased;
        }
        grain.color = t > grain.turnsAt ? grain.toColor : grain.fromColor;
        const alpha = grain.alpha * (1 - fade) * (flight.kind === 'open' ? clamp(t * 9 + 0.15) : 1);
        if (alpha < 0.02) continue;
        flightPen.color(grain.color);
        flightPen.dot(grain.x, grain.y, grain.size, alpha);
      }
      if (progress > end + 0.3) {
        flight = null;
        flyers = [];
      }
    }
    flightPen.end();
  }

  function loop(now: number) {
    frame = requestAnimationFrame(loop);
    flying = flight !== null;
    if (document.hidden) {
      last = now;
      return;
    }
    if (!flight && now - last < 30) return; // 30 frames a second while nothing is flying
    const dt = Math.min(0.06, (now - last) / 1000);
    last = now;
    if (!enabled) return;
    // On phones, resting dust skips every second frame during a flight.
    if (!(flight && size().phone && frameCount++ % 2)) drawResting(now, dt);
    drawFlight(now, dt);
  }

  /** The grains of one part as they rest now, in the view's pixels. */
  function specksOf(part: number, centerY: number, flat = false): Speck[] {
    const { at } = createLens(flat);
    const cx = size().w / 2;
    const now = performance.now();
    return grains
      .filter((grain) => grain.part === part && grain.order < Math.max(0.12, level[part]))
      .map((grain) => {
        const [x, y] = at(...restingPlace(grain, now, true));
        return { x: cx + x, y: centerY + y, color: parts[part].color };
      });
  }

  function send(
    from: readonly Speck[],
    to: readonly Speck[],
    options: Pick<Flight, 'kind' | 'ms' | 'lag' | 'onArrive'> & { centerY: number; spread: number; jitter: number },
  ): boolean {
    if (!from.length || !to.length) return false;
    const cx = size().w / 2;
    flyers = to.map((target) => {
      const start = pick(from);
      const x = start.x + between(-options.jitter, options.jitter);
      const y = start.y + between(-options.jitter, options.jitter);
      const phase = between(0, 6.28);
      const radius = Math.sqrt(Math.random()) * options.spread;
      return {
        x,
        y,
        color: start.color,
        fromX: x,
        fromY: y,
        middleX: cx + Math.cos(phase) * radius,
        middleY: options.centerY + Math.sin(phase) * radius * 0.55,
        toX: target.x,
        toY: target.y,
        fromColor: start.color,
        toColor: target.color,
        delay: Math.random() * options.lag,
        size: between(1.1, 2.3),
        alpha: between(0.65, 1),
        wobble: between(0.6, 1.4),
        phase,
        turnsAt: between(0.44, 0.72),
      };
    });
    const { kind, ms, lag, onArrive } = options;
    flight = { kind, ms, lag, onArrive, startedAt: performance.now(), arrived: false };
    return true;
  }

  const showCard = (on: boolean) => hologram()?.toggleAttribute('data-ready', on);

  /** Runs a flight, or goes straight to the finished screen if it can't or shouldn't fly. */
  function attempt(start: () => boolean) {
    try {
      if (!skips() && start()) return;
    } catch (error) {
      console.error('Dust animation failed', error);
    }
    flight = null;
    flyers = [];
    showCard(true);
    if (!hologram()) shownTarget.fill(1);
  }

  /** Costly glows step aside while the hexagon tips and turns (see [data-moving] in CorePage.css). */
  function markMoving() {
    view.dataset.moving = '';
    clearTimeout(settle);
    settle = setTimeout(() => view.removeAttribute('data-moving'), 860);
  }

  function project(kind: 'open' | 'turn', part: number, ms: number, start: () => Speck[]) {
    markMoving();
    openPart = part;
    shownTarget.fill(1);
    shownTarget[part] = 0.22;
    showCard(false);
    const mine = ++run;
    const begin = () => {
      if (mine !== run || !layout || !hologram()) return;
      attempt(() => {
        const target = card();
        if (!target || !layout) return false;
        const from = start();
        const to = samplePoints(target, view, size().phone ? 1500 : 3600);
        return send(from, to, {
          kind,
          ms,
          lag: 0.24,
          jitter: 3,
          centerY: layout.hubY,
          spread: layout.hubWidth * 0.46,
          onArrive: () => showCard(true),
        });
      });
    };
    // Reading the card takes a moment, so let the page show the first frames of the tilt first.
    if (skips()) begin();
    else requestAnimationFrame(() => requestAnimationFrame(begin));
  }

  const restCenter = () => size().h / 2 + (size().phone ? PHONE_REST : 0);

  const onPointerMove = (event: PointerEvent) => {
    pointer = event.pointerType === 'touch' ? null : event;
  };
  const onPointerLeave = () => {
    pointer = null;
  };
  const sizes = new ResizeObserver(() => {
    cachedSize = null;
  });
  sizes.observe(view);
  document.addEventListener('pointermove', onPointerMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave);
  frame = requestAnimationFrame(loop);

  return {
    setParts(next: DustPart[]) {
      parts = next;
    },
    setLayout(next: HologramLayout | null) {
      layout = next;
    },
    setEnabled(on: boolean) {
      enabled = on;
      if (on) return;
      flight = null;
      flyers = [];
      glow = 0;
      restPen.clear();
      flightPen.clear();
      showCard(true);
    },
    /** Where the dust is right now, mid-flight or resting as text. Call before the page changes. */
    snapshot(): Speck[] {
      const target = card();
      if (skips() || !target) return [];
      if (flight) return flyers.map(({ x, y, color }) => ({ x, y, color }));
      return samplePoints(target, view, 1600);
    },
    open(part: number) {
      project('open', part, 1180, () => specksOf(part, restCenter()));
    },
    turn(part: number, from: readonly Speck[]) {
      project('turn', part, 1000, () => [...from, ...specksOf(part, size().h / 2).filter((_, n) => n % 2)]);
    },
    home(part: number, from: readonly Speck[]) {
      run += 1;
      markMoving();
      attempt(() => {
        if (!layout) return false;
        const centerY = restCenter();
        const to = specksOf(part, centerY, true);
        const targets = from.map(() => pick(to));
        return send(from, targets, {
          kind: 'home',
          ms: 860,
          lag: 0.16,
          jitter: 0,
          centerY: (centerY + layout.hubY) / 2,
          spread: layout.hubWidth * 0.4,
          onArrive: () => shownTarget.fill(1),
        });
      });
    },
    destroy() {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      sizes.disconnect();
      document.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      restPen.destroy();
      flightPen.destroy();
      flying = false;
    },
  };
}

export type Dust = ReturnType<typeof createDust>;

/**
 * Draws the hologram's card (icons, words, boxes) on a hidden canvas and picks points from it, so
 * the dust knows where to land. Drawn 1:1; close enough, since the real text takes over.
 */
function samplePoints(root: HTMLElement, box: HTMLElement, count: number): Speck[] {
  const origin = box.getBoundingClientRect();
  const width = Math.ceil(origin.width);
  const height = Math.ceil(origin.height);
  if (!width || !height) return [];
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.textBaseline = 'middle';
  const place = (rect: DOMRect) => ({ x: rect.x - origin.x, y: rect.y - origin.y, w: rect.width, h: rect.height });

  for (const element of root.querySelectorAll<HTMLElement | SVGSVGElement>('*')) {
    if (element instanceof SVGElement && element.ownerSVGElement) continue;
    const style = getComputedStyle(element);
    const r = place(element.getBoundingClientRect());
    if (!r.w || !r.h || style.display === 'none') continue;
    g.globalAlpha = 1;

    if (element instanceof SVGSVGElement) {
      if (element.viewBox.baseVal.width !== 24) continue;
      g.save();
      g.translate(r.x, r.y);
      g.scale(r.w / 24, r.h / 24);
      g.fillStyle = style.fill;
      for (const path of element.querySelectorAll('path')) g.fill(new Path2D(path.getAttribute('d') ?? ''));
      g.restore();
      continue;
    }

    // data-dust says how to draw a box: 'fill' is solid, 'today' tinted, 'edge' its outline.
    const kind = element.dataset.dust;
    if (kind === 'fill') {
      g.fillStyle = style.backgroundColor;
      g.fillRect(r.x, r.y, r.w, r.h);
    } else if (kind) {
      g.beginPath();
      g.roundRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2, 8);
      if (kind === 'today') {
        g.globalAlpha = 0.35;
        g.fillStyle = style.backgroundColor;
        g.fill();
      } else {
        g.globalAlpha = 0.6;
        g.lineWidth = 1.5;
        g.strokeStyle = style.color;
        g.stroke();
      }
    }

    g.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    g.fillStyle = style.color;
    g.globalAlpha = 1;
    for (const node of element.childNodes) {
      if (!(node instanceof Text)) continue;
      for (const word of node.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        const b = place(range.getBoundingClientRect());
        if (b.w) g.fillText(word[0], b.x, b.y + b.h / 2 + 1);
      }
    }
  }

  const pixels = g.getImageData(0, 0, width, height).data;
  const inked: number[] = [];
  for (let i = 0; i < width * height; i++) {
    const alpha = pixels[i * 4 + 3];
    if (alpha > 40 && Math.random() * 255 < alpha) inked.push(i);
  }
  if (!inked.length) return [];
  return Array.from({ length: count }, () => {
    const i = pick(inked);
    const [red, green, blue] = pixels.subarray(i * 4, i * 4 + 3);
    return { x: i % width, y: Math.floor(i / width), color: `rgb(${red},${green},${blue})` };
  });
}
