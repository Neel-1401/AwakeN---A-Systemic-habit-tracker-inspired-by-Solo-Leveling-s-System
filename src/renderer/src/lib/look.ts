import {
  DEFAULT_PROFILE,
  paletteOf,
  samePalette,
  type ColorProfile,
  type Look,
} from '../../../core/theme';

/** Changes to colour profiles. Each returns a new look; nothing here saves anything. */

export const allProfiles = (look: Look): ColorProfile[] => [DEFAULT_PROFILE, ...look.profiles];

export const activeProfile = (look: Look): ColorProfile =>
  allProfiles(look).find((profile) => profile.id === look.activeProfile) ?? DEFAULT_PROFILE;

export const hasUnsavedColors = (look: Look): boolean => !samePalette(look.colors, activeProfile(look));

export const applyProfile = (look: Look, profile: ColorProfile): Look => ({
  ...look,
  colors: paletteOf(profile),
  activeProfile: profile.id,
});

export function nameTaken(look: Look, name: string, exceptId?: string): boolean {
  const wanted = name.trim().toLowerCase();
  return allProfiles(look).some((profile) => profile.id !== exceptId && profile.name.toLowerCase() === wanted);
}

/** "Profile 1", or the next number that's free. */
export function unusedName(look: Look): string {
  let n = 1;
  while (nameTaken(look, `Profile ${n}`)) n += 1;
  return `Profile ${n}`;
}

export function addProfile(look: Look, name: string): Look {
  const profile = { id: crypto.randomUUID(), name: name.trim(), ...paletteOf(look.colors) };
  return { ...look, profiles: [...look.profiles, profile], activeProfile: profile.id };
}

const edit = (look: Look, id: string, changes: Partial<ColorProfile>): Look => ({
  ...look,
  profiles: look.profiles.map((profile) => (profile.id === id ? { ...profile, ...changes } : profile)),
});

export const updateActiveProfile = (look: Look): Look => edit(look, look.activeProfile, paletteOf(look.colors));

export const renameProfile = (look: Look, id: string, name: string): Look => edit(look, id, { name: name.trim() });

export function deleteProfile(look: Look, id: string): Look {
  const rest = { ...look, profiles: look.profiles.filter((profile) => profile.id !== id) };
  return look.activeProfile === id ? applyProfile(rest, DEFAULT_PROFILE) : rest;
}
