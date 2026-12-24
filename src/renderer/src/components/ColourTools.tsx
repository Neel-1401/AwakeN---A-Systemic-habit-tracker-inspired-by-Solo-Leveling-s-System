import { useState, type FormEvent } from 'react';
import {
  DEFAULT_PROFILE,
  MAX_PROFILE_NAME_LENGTH,
  MAX_PROFILES,
  PALETTE_ROLES,
  readPalette,
  type Look,
  type Palette,
} from '../../../core/theme';
import {
  activeProfile,
  addProfile,
  allProfiles,
  applyProfile,
  deleteProfile,
  hasUnsavedColors,
  nameTaken,
  renameProfile,
  unusedName,
  updateActiveProfile,
} from '../lib/look';
import { Icon } from './Icon';
import './ColourTools.css';

export interface LookProps {
  look: Look;
  onChange(look: Look): void;
  /** A short message at the bottom, with Undo when `undoTo` is given. */
  notify(message: string, undoTo?: Look): void;
}

function Swatches({ colors }: { colors: Palette }) {
  return (
    <span className="palette-strip">
      {[colors.bg, colors.fill, colors.hot, colors.accent, colors.light].map((color, i) => (
        <i key={i} style={{ background: color }} />
      ))}
    </span>
  );
}

/** Shown while the colours differ from the profile they started from. */
function UnsavedColours({ look, onChange, notify }: LookProps) {
  if (!hasUnsavedColors(look)) return null;
  const profile = activeProfile(look);
  return (
    <div className="colour-changes">
      <span>You changed the colours of {profile.name}.</span>
      <span className="colour-changes__buttons">
        {profile.id !== DEFAULT_PROFILE.id && (
          <button
            type="button"
            className="button"
            onClick={() => {
              onChange(updateActiveProfile(look));
              notify(`${profile.name} updated`, look);
            }}
          >
            Update {profile.name}
          </button>
        )}
        <button type="button" className="button button--quiet" onClick={() => onChange(applyProfile(look, profile))}>
          <Icon name="undo" />
          Undo changes
        </button>
      </span>
    </div>
  );
}

function SaveProfile({ look, onChange, notify }: LookProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  function save(event: FormEvent) {
    event.preventDefault();
    const wanted = name.trim() || unusedName(look);
    if (nameTaken(look, wanted)) {
      setError(`You already have a profile called ${wanted}. Try another name.`);
      return;
    }
    if (look.profiles.length >= MAX_PROFILES) {
      setError(`You can keep up to ${MAX_PROFILES} profiles. Delete one first.`);
      return;
    }
    onChange(addProfile(look, wanted));
    notify(`${wanted} saved`);
    setName('');
    setError('');
  }

  return (
    <form className="profile-save" onSubmit={save}>
      <label className="field">
        <span className="field__label">Save these colours as a profile</span>
        <input
          className="input"
          value={name}
          maxLength={MAX_PROFILE_NAME_LENGTH}
          placeholder="Name, e.g. Late night"
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
      </label>
      <button type="submit" className="button button--primary">
        <Icon name="save" />
        Save
      </button>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** The small panel behind the palette button. Colours change across the app as you pick. */
export function ColoursPanel({ look, onChange, notify, onClose }: LookProps & { onClose(): void }) {
  const [link, setLink] = useState('');
  const palette = readPalette(link);
  const { colors } = look;
  const setColors = (next: Palette) => onChange({ ...look, colors: next });

  return (
    <section className="card panel colours" aria-label="Colours">
      <div className="panel__head">
        <h2>Colours</h2>
        <button type="button" className="button button--quiet" onClick={onClose}>
          <Icon name="close" />
          Close
        </button>
      </div>

      <label className="field">
        <span className="field__label">Paste a Coolors link</span>
        <input
          className="input"
          value={link}
          placeholder="coolors.co/palette/..."
          autoComplete="off"
          onChange={(event) => {
            setLink(event.target.value);
            const found = readPalette(event.target.value);
            if (found) setColors(found);
          }}
        />
      </label>
      {link.trim() && !palette && (
        <p className="form-error" role="alert">
          That needs at least three hex colours, like 011627-41ead4-fdfffc.
        </p>
      )}

      <div>
        {PALETTE_ROLES.map(({ key, label }) => (
          <label key={key} className="colour-role">
            <input type="color" value={colors[key]} onChange={(event) => setColors({ ...colors, [key]: event.target.value })} />
            <span>{label}</span>
            <kbd>{colors[key]}</kbd>
          </label>
        ))}
      </div>
      <button
        type="button"
        className="button"
        onClick={() => setColors({ ...colors, accent: colors.fill, fill: colors.hot, hot: colors.accent })}
      >
        <Icon name="swap" />
        Swap the three bright colours
      </button>

      <UnsavedColours look={look} onChange={onChange} notify={notify} />
      <SaveProfile look={look} onChange={onChange} notify={notify} />

      <h3 className="field__label">Your profiles</h3>
      <div className="profile-tiles">
        {allProfiles(look).map((profile) => (
          <button
            key={profile.id}
            type="button"
            aria-pressed={profile.id === look.activeProfile}
            onClick={() => onChange(applyProfile(look, profile))}
          >
            <Swatches colors={profile} />
            <span>{profile.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Settings: every profile, with rename and delete for your own. */
export function ColourProfiles({ look, onChange, notify }: LookProps) {
  const [renaming, setRenaming] = useState<{ id: string; name: string; error: string } | null>(null);
  const unsaved = hasUnsavedColors(look);

  function saveName(event: FormEvent) {
    event.preventDefault();
    if (!renaming) return;
    const name = renaming.name.trim();
    if (name && nameTaken(look, name, renaming.id)) {
      setRenaming({ ...renaming, error: `Another profile is called ${name}.` });
      return;
    }
    if (name) onChange(renameProfile(look, renaming.id, name));
    setRenaming(null);
  }

  return (
    <>
      <ul className="profile-list">
        {allProfiles(look).map((profile) => {
          const active = profile.id === look.activeProfile;
          if (renaming?.id === profile.id) {
            return (
              <li key={profile.id} className={active ? 'is-active' : undefined}>
                <form className="profile-rename" onSubmit={saveName}>
                  <input
                    className="input"
                    aria-label="Profile name"
                    value={renaming.name}
                    maxLength={MAX_PROFILE_NAME_LENGTH}
                    autoFocus
                    autoComplete="off"
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setRenaming({ ...renaming, name: event.target.value, error: '' })}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') setRenaming(null);
                    }}
                  />
                  <button type="submit" className="button">
                    Save
                  </button>
                  <button type="button" className="button button--quiet" onClick={() => setRenaming(null)}>
                    Cancel
                  </button>
                  {renaming.error && (
                    <p className="form-error" role="alert">
                      {renaming.error}
                    </p>
                  )}
                </form>
              </li>
            );
          }
          return (
            <li key={profile.id} className={active ? 'is-active' : undefined}>
              <button
                type="button"
                className="profile-list__use"
                aria-pressed={active}
                aria-label={`Use ${profile.name} colours`}
                onClick={() => onChange(applyProfile(look, profile))}
              >
                <Swatches colors={profile} />
                <span className="profile-list__name">
                  <b>{profile.name}</b>
                  {active && <span className="note">{unsaved ? 'In use, with changes' : 'In use'}</span>}
                </span>
              </button>
              {profile.id !== DEFAULT_PROFILE.id && (
                <span className="profile-list__buttons">
                  <button
                    type="button"
                    className="button button--quiet"
                    aria-label={`Rename ${profile.name}`}
                    onClick={() => setRenaming({ id: profile.id, name: profile.name, error: '' })}
                  >
                    <Icon name="edit" />
                    <span>Rename</span>
                  </button>
                  <button
                    type="button"
                    className="button button--quiet"
                    aria-label={`Delete ${profile.name}`}
                    onClick={() => {
                      onChange(deleteProfile(look, profile.id));
                      notify(`${profile.name} deleted`, look);
                    }}
                  >
                    <Icon name="trash" />
                    <span>Delete</span>
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <UnsavedColours look={look} onChange={onChange} notify={notify} />
      <SaveProfile look={look} onChange={onChange} notify={notify} />
    </>
  );
}
