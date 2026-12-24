import { describe, expect, it } from 'vitest';
import { contrast, DEFAULT_LOOK, DEFAULT_PROFILE, parseLook, readPalette, themeOf, type Palette } from '../theme';

const palettes: [string, Palette][] = [
  ...[DEFAULT_PROFILE, ...DEFAULT_LOOK.profiles].map((p): [string, Palette] => [p.name, p]),
  ['all grey', { bg: '#777777', accent: '#777777', fill: '#777777', hot: '#777777', light: '#777777' }],
  ['pale', { bg: '#ffffff', accent: '#ffff00', fill: '#ffee00', hot: '#ffcccc', light: '#ffffff' }],
];

describe('themeOf', () => {
  it.each(palettes)('keeps text readable with %s', (_, palette) => {
    for (const dark of [true, false]) {
      const { vars } = themeOf(palette, dark, false);
      expect(contrast(vars.text, vars.solid)).toBeGreaterThanOrEqual(7);
      expect(contrast(vars.muted, vars.solid)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars.accent, vars.solid)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars.danger, vars.solid)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(vars['on-button'], vars.fill)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('readPalette', () => {
  it('reads a Coolors link and gives each colour a job by brightness', () => {
    expect(readPalette('https://coolors.co/011627-fdfffc-41ead4-b91372-ff0022')).toEqual({
      bg: '#011627',
      light: '#fdfffc',
      accent: '#41ead4',
      fill: '#b91372',
      hot: '#ff0022',
    });
  });

  it('needs three different colours', () => {
    expect(readPalette('011627-41ead4')).toBeNull();
    expect(readPalette('011627-011627-011627')).toBeNull();
    expect(readPalette('hello')).toBeNull();
  });
});

describe('parseLook', () => {
  it('accepts the default and drops unknown fields', () => {
    expect(parseLook({ ...DEFAULT_LOOK, extra: 1 })).toEqual(DEFAULT_LOOK);
  });

  it('falls back to Default when the active profile is gone', () => {
    expect(parseLook({ ...DEFAULT_LOOK, activeProfile: 'deleted' })?.activeProfile).toBe('default');
  });

  it('rejects anything unsafe or broken', () => {
    const [profile] = DEFAULT_LOOK.profiles;
    expect(parseLook(null)).toBeNull();
    expect(parseLook({ ...DEFAULT_LOOK, colors: { ...DEFAULT_LOOK.colors, bg: 'red;}' } })).toBeNull();
    expect(parseLook({ ...DEFAULT_LOOK, profiles: [{ ...profile, name: ' ' }] })).toBeNull();
    expect(parseLook({ ...DEFAULT_LOOK, profiles: [{ ...profile, id: 'default' }] })).toBeNull();
    expect(parseLook({ ...DEFAULT_LOOK, profiles: [profile, profile] })).toBeNull();
    expect(parseLook({ ...DEFAULT_LOOK, dust: 'yes' })).toBeNull();
  });
});
