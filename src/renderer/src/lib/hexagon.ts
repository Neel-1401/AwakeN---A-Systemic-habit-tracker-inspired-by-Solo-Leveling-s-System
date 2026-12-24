import { AREA_IDS } from '../../../core/areas';

/**
 * Geometry of the hexagon on its 640 x 560 board. For part i (0 = top, clockwise), `r` is the
 * distance out from the middle and `w` the distance sideways along that side.
 */
export const BOARD = { width: 640, height: 560 };
export const INNER = 104;
export const OUTER = 236;
export const TAN30 = Math.tan(Math.PI / 6);

export type Point = [number, number];

export const directionOf = (i: number) => ((-90 + i * 60) * Math.PI) / 180;

/** Where a part's name sits. The bottom one is pulled in so it stays clear of the edge. */
export const labelRadius = (i: number) => (i === 3 ? 162 : 176);

export function boardPoint(i: number, r: number, w: number): Point {
  const angle = directionOf(i);
  return [
    BOARD.width / 2 + r * Math.cos(angle) - w * Math.sin(angle),
    BOARD.height / 2 + r * Math.sin(angle) + w * Math.cos(angle),
  ];
}

const pathOf = (points: Point[]) => `M${points.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}z`;

/** The four corners of a part between two distances from the middle. */
function slab(i: number, from: number, to: number): Point[] {
  const gap = 7;
  return ([[from, -1], [to, -1], [to, 1], [from, 1]] as const).map(([r, side]) =>
    boardPoint(i, r, side * (r * TAN30 - gap)),
  );
}

export const hexagonPath = (r: number) => pathOf(AREA_IDS.map((_, i) => boardPoint(i, r, -r * TAN30)));

export const partPath = (i: number) => pathOf(slab(i, INNER, OUTER));

export const levelPath = (i: number, percent: number) =>
  pathOf(slab(i, INNER, INNER + ((OUTER - INNER) * percent) / 100));

/** Makes only the part's own shape clickable. */
export const partClip = (i: number) =>
  `polygon(${slab(i, INNER, OUTER)
    .map(([x, y]) => `${((x / BOARD.width) * 100).toFixed(2)}% ${((y / BOARD.height) * 100).toFixed(2)}%`)
    .join(', ')})`;

/** The little blocks along a part's outer edge, one per day, oldest first. '' if none match. */
export function dayBlocks(i: number, week: readonly boolean[], lit: boolean): string {
  return week
    .map((on, day) => {
      if (on !== lit) return '';
      const step = i > 1 && i < 5 ? 6 - day : day; // keeps the week running left to right
      const w = -108 + step * 31;
      return pathOf([boardPoint(i, 246, w), boardPoint(i, 253, w), boardPoint(i, 253, w + 26), boardPoint(i, 246, w + 26)]);
    })
    .join('');
}

/** How far the hexagon tips back while a part is open. */
export const TILT = 56;

/** Where everything sits while a part is open, in pixels of the hexagon's area. */
export interface HologramLayout {
  scale: number;
  shiftY: number;
  top: number;
  height: number;
  width: number;
  /** The middle of the tipped hexagon, where the light comes from. */
  hubY: number;
  hubWidth: number;
  /** How far the screen's top and bottom corners are cut in. */
  corner: number;
}

/** The tipped board sits at the bottom above the arrows; the screen floats over its middle. */
export function layoutHologram(width: number, height: number, boardWidth: number, phone: boolean): HologramLayout {
  const k = boardWidth / BOARD.width;
  const cos = Math.cos((TILT * Math.PI) / 180);
  const sin = Math.sin((TILT * Math.PI) / 180);
  const scale = Math.min((0.235 * height) / (268 * k * cos), (width - 8) / (693 * k));
  const reach = 268 * k * scale;
  const hubRadius = 88 * k * scale;
  const arrows = phone ? 70 : 56;
  const gap = phone ? 24 : 38;

  let hubY = height - arrows - (reach * cos * 1200) / (1200 - reach * sin);
  let screen = hubY - hubRadius * cos - gap - 8;
  const spare = Math.max(0, screen - (phone ? 336 : 400));
  screen -= spare;
  hubY -= spare / 2;

  const corner = phone ? 30 : Math.round(screen * 0.289);
  return {
    scale: Number(scale.toFixed(3)),
    shiftY: Math.round(hubY - height / 2),
    top: Math.round(hubY - hubRadius * cos - gap - screen),
    height: Math.round(screen),
    width: Math.round(Math.min(width - (phone ? 12 : 20), 660 + corner * 1.4)),
    hubY: Math.round(hubY),
    hubWidth: Math.round(hubRadius * 1.8),
    corner,
  };
}

/** Outlines of the hologram's screen: the edge, a dashed line inside it, and the bright corners. */
export function screenPaths({ width: w, height: h, corner: c }: HologramLayout) {
  const outline = (inset: number) => {
    const x = c + inset * 0.58;
    const side = inset * 1.15;
    return `M${x} ${inset}H${w - x}L${w - side} ${h / 2}L${w - x} ${h - inset}H${x}L${side} ${h / 2}z`;
  };
  const q = 0.2;
  const u = 1.5;
  const v = (h / 2) * q;
  const x = c * q;
  const corners =
    `M${x + u} ${h / 2 - v}L${u} ${h / 2}L${x + u} ${h / 2 + v}` +
    `M${w - x - u} ${h / 2 - v}L${w - u} ${h / 2}L${w - x - u} ${h / 2 + v}` +
    `M${w * 0.42} ${u}H${w * 0.58}M${w * 0.42} ${h - u}H${w * 0.58}`;
  return { edge: outline(1.2), dashes: outline(9), corners };
}
