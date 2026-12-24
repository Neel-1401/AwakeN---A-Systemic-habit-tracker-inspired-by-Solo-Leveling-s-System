import type { AreaId } from './areas';

/**
 * A theme is five colours. Every other colour in the app is worked out from them here, and nudged
 * until text is readable, so any palette is safe to try.
 */
export interface Palette {
  bg: string;
  accent: string;
  fill: string;
  hot: string;
  light: string;
}

export const PALETTE_ROLES: readonly { key: keyof Palette; label: string }[] = [
  { key: 'bg', label: 'Background' },
  { key: 'accent', label: 'Highlight' },
  { key: 'fill', label: 'Buttons' },
  { key: 'hot', label: 'Spark' },
  { key: 'light', label: 'Text' },
];

export interface ColorProfile extends Palette {
  id: string;
  name: string;
}

/** Everything about how the app looks, apart from light/dark. Saved as one setting. */
export interface Look {
  /** The colours in use now. They can differ from the active profile until you save or undo. */
  colors: Palette;
  activeProfile: string;
  /** Your own profiles and the extra ones the app starts with. Default isn't in here. */
  profiles: ColorProfile[];
  movingBackground: boolean;
  dust: boolean;
  glass: boolean;
}

/** Always there and can't be changed or deleted, so there's a safe one to go back to. */
export const DEFAULT_PROFILE: ColorProfile = {
  id: 'default',
  name: 'Default',
  bg: '#000405',
  accent: '#5eead4',
  fill: '#0e7490',
  hot: '#ff2600',
  light: '#f0fdfa',
};

export const MAX_PROFILES = 50;
export const MAX_PROFILE_NAME_LENGTH = 30;

export function paletteOf({ bg, accent, fill, hot, light }: Palette): Palette {
  return { bg, accent, fill, hot, light };
}

export const DEFAULT_LOOK: Look = {
  colors: paletteOf(DEFAULT_PROFILE),
  activeProfile: DEFAULT_PROFILE.id,
  profiles: [
    { id: 'neon', name: 'Neon', bg: '#011627', accent: '#41ead4', fill: '#b91372', hot: '#ff0022', light: '#fdfffc' },
    { id: 'indigo', name: 'Indigo', bg: '#09090b', accent: '#8b93ff', fill: '#4f46e5', hot: '#38bdf8', light: '#f4f4f5' },
    { id: 'violet', name: 'Violet', bg: '#0f0a1f', accent: '#c4b5fd', fill: '#7c3aed', hot: '#f472b6', light: '#faf5ff' },
    { id: 'ocean', name: 'Ocean', bg: '#04151c', accent: '#5eead4', fill: '#0e7490', hot: '#fbbf24', light: '#f0fdfa' },
  ],
  movingBackground: true,
  dust: true,
  glass: true,
};

export function samePalette(a: Palette, b: Palette): boolean {
  return PALETTE_ROLES.every(({ key }) => a[key] === b[key]);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parsePalette(value: unknown): Palette | null {
  if (!isRecord(value)) return null;
  const ok = PALETTE_ROLES.every(({ key }) => /^#[0-9a-f]{6}$/.test(String(value[key])));
  return ok ? paletteOf(value as unknown as Palette) : null;
}

/** Checks a look from the window or the database. null if anything in it is wrong. */
export function parseLook(value: unknown): Look | null {
  if (!isRecord(value) || !Array.isArray(value.profiles) || value.profiles.length > MAX_PROFILES) return null;
  const colors = parsePalette(value.colors);
  if (!colors) return null;

  const profiles: ColorProfile[] = [];
  for (const item of value.profiles as unknown[]) {
    const palette = parsePalette(item);
    if (!palette || !isRecord(item)) return null;
    const { id, name } = item;
    if (typeof id !== 'string' || !id || id.length > 64 || id === DEFAULT_PROFILE.id) return null;
    if (typeof name !== 'string' || !name.trim() || name.length > MAX_PROFILE_NAME_LENGTH) return null;
    if (profiles.some((profile) => profile.id === id)) return null;
    profiles.push({ id, name: name.trim(), ...palette });
  }

  const { activeProfile, movingBackground, dust, glass } = value;
  if (typeof movingBackground !== 'boolean' || typeof dust !== 'boolean' || typeof glass !== 'boolean') return null;
  const known = activeProfile === DEFAULT_PROFILE.id || profiles.some((profile) => profile.id === activeProfile);
  return {
    colors,
    activeProfile: known ? (activeProfile as string) : DEFAULT_PROFILE.id,
    profiles,
    movingBackground,
    dust,
    glass,
  };
}

type Rgb = [number, number, number];

export const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

const toHex = (rgb: readonly number[]) =>
  '#' +
  rgb
    .map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0'))
    .join('');

/** t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const to = toRgb(b);
  return toHex(toRgb(a).map((n, i) => n + (to[i] - n) * t));
}

/** How bright a colour looks, 0 (black) to 1 (white). The formula is WCAG's. */
export function luminance(hex: string): number {
  const [r, g, b] = toRgb(hex).map((n) => {
    const c = n / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast between two colours, 1 (same) to 21 (black on white). Small text needs 4.5. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Moves a colour towards `to`, only as far as it needs to be readable on `on`. */
function readable(color: string, on: string, to: string, min: number): string {
  let result = color;
  for (let t = 0.05; contrast(result, on) < min && t <= 1; t += 0.05) result = mix(color, to, t);
  return result;
}

export interface Theme {
  /** CSS custom properties, without the leading "--". */
  vars: Record<string, string>;
  areas: Record<AreaId, string>;
  /** Colours for the moving background. */
  backdrop: { base: Rgb; colors: [Rgb, Rgb, Rgb] };
}

export function themeOf(palette: Palette, dark: boolean, glass: boolean): Theme {
  const WHITE = '#ffffff';
  const BLACK = '#000000';
  let bg = palette.bg;
  while (luminance(bg) > 0.03) bg = mix(bg, BLACK, 0.15);

  const { accent, fill, hot } = palette;
  const light = readable(palette.light, bg, WHITE, 11);
  const page = dark ? bg : mix(WHITE, light, 0.5);
  const ink = dark ? light : bg;
  const solid = dark ? mix(bg, light, 0.035) : WHITE;
  // Glass is lighter than a solid card, so text is matched to that instead.
  const card = glass && dark ? mix(mix(mix(bg, BLACK, 0.65), accent, 0.04), WHITE, 0.05) : solid;

  const onCard = (color: string) => readable(color, card, ink, 4.6);
  const onWhite = (color: string) => readable(color, WHITE, bg, 4.6);
  const highlight = onCard(accent);
  const onButton = [light, bg, WHITE, BLACK].find((color) => contrast(fill, color) >= 4.5) ?? WHITE;
  const muted = [card, mix(card, ink, 0.1), mix(solid, highlight, 0.3)].reduce(
    (color, on) => readable(color, on, ink, 4.7),
    mix(card, ink, 0.6),
  );
  // Icons, bars and hexagon parts keep more of their own colour than text can.
  const tone = (color: string) => readable(readable(color, solid, ink, 4.6), card, ink, 3);

  return {
    areas: {
      gym: tone(hot),
      mind: tone(mix(fill, light, dark ? 0.3 : 0)),
      studies: highlight,
      coding: dark ? light : mix(bg, accent, 0.15),
      ai: tone(mix(accent, fill, 0.42)),
      career: tone(mix(hot, ink, 0.48)),
    },
    vars: {
      back: page,
      surface: solid,
      solid,
      border: mix(card, ink, 0.15),
      line: mix(card, ink, 0.11),
      line2: mix(card, ink, 0.28),
      cell: mix(card, ink, 0.075),
      hover: mix(card, ink, 0.075),
      text: ink,
      muted,
      accent: highlight,
      fill,
      'on-button': onButton,
      'on-fill': dark ? bg : WHITE,
      danger: onCard(hot),
      spark: hot,
      tint: mix(card, highlight, 0.09),
      g0: mix(bg, fill, 0.12),
      g1: onWhite(mix(bg, fill, 0.85)),
      g2: onWhite(mix(bg, fill, 0.5)),
      g3: onWhite(mix(bg, accent, 0.38)),
      c1: onWhite(mix(bg, fill, 0.55)),
      c2: onWhite(fill),
    },
    backdrop: {
      base: toRgb(page),
      colors: [
        toRgb(mix(bg, fill, dark ? 0.38 : 0.7)),
        toRgb(mix(bg, fill, dark ? 0.68 : 1)),
        toRgb(dark ? mix(bg, accent, 0.8) : accent),
      ],
    },
  };
}

/**
 * Reads any text holding hex colours, such as a Coolors link, and gives each colour a job by its
 * brightness. null if there are fewer than three colours in it.
 */
export function readPalette(text: string): Palette | null {
  const found = text.toLowerCase().split(/[^0-9a-f]+/).filter((part) => part.length === 6);
  const colors = [...new Set(found)].map((part) => `#${part}`);
  if (colors.length < 3) return null;
  colors.sort((a, b) => luminance(a) - luminance(b));

  const bg = colors.shift()!;
  const light = luminance(colors.at(-1)!) > 0.5 ? colors.pop()! : '#fdfffc';
  const accent = colors.pop() ?? light;
  const fill = colors.shift() ?? accent;
  const hot = colors.pop() ?? accent;
  return { bg, accent, fill, hot, light };
}
