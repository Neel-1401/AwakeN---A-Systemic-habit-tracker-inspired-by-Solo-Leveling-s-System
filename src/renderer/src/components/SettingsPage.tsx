import { useState } from 'react';
import type { WeekStartsOn } from '../../../core/dates';
import type { Look } from '../../../core/theme';
import type { AppSettings, ThemeSetting } from '../../../shared/ipc';
import { useGoogle } from '../hooks/useGoogle';
import { useNow } from '../hooks/useNow';
import { useSyncStatus } from '../hooks/useSyncStatus';
import { errorMessage } from '../lib/format';
import { ColourProfiles } from './ColourTools';
import { GoogleSection } from './GoogleSection';
import { Icon } from './Icon';
import { SegmentedControl } from './SegmentedControl';
import { FailedSyncDialog } from './SyncStatus';

interface SettingsPageProps {
  settings: AppSettings;
  onChange(changes: Partial<AppSettings>): Promise<void>;
  onEditColours(): void;
  notify(message: string, undoTo?: Look): void;
}

const THEME_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly { value: ThemeSetting; label: string }[];

const WEEK_OPTIONS = [
  { value: 1, label: 'Monday' },
  { value: 0, label: 'Sunday' },
] as const satisfies readonly { value: WeekStartsOn; label: string }[];

const EFFECTS = [
  { key: 'movingBackground', label: 'Moving background' },
  { key: 'dust', label: 'Dust effects' },
  { key: 'glass', label: 'Frosted glass cards' },
] as const;

export function SettingsPage({ settings, onChange, onEditColours, notify }: SettingsPageProps) {
  const [error, setError] = useState<string | null>(null);

  function change(changes: Partial<AppSettings>) {
    setError(null);
    onChange(changes).catch((caught) => setError(errorMessage(caught)));
  }

  const { look } = settings;
  const changeLook = (changes: Partial<Look>) => change({ look: { ...look, ...changes } });

  return (
    <div className="fade-in">
      <header className="page-title">
        <h1>Settings</h1>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <section className="card settings-card">
        <h2>Look</h2>
        <SegmentedControl<ThemeSetting>
          legend="Theme"
          name="theme"
          value={settings.theme}
          options={THEME_OPTIONS}
          onChange={(theme) => change({ theme })}
        />
        <div className="settings-row">
          <div>
            <h3>Colours</h3>
            <p className="muted settings-hint">Try your own five colours, or paste a Coolors link.</p>
          </div>
          <button type="button" className="button" onClick={onEditColours}>
            <Icon name="palette" />
            Edit colours
          </button>
        </div>
        <div className="settings-field">
          {EFFECTS.map(({ key, label }) => (
            <label key={key} className="checkbox">
              <input type="checkbox" checked={look[key]} onChange={(event) => changeLook({ [key]: event.target.checked })} />
              {label}
            </label>
          ))}
        </div>
      </section>

      <section className="card settings-card">
        <div>
          <h2>Colour profiles</h2>
          <p className="muted settings-hint">Save a set of colours under a name, then switch whenever you like.</p>
        </div>
        <ColourProfiles look={look} onChange={(next) => change({ look: next })} notify={notify} />
      </section>

      <section className="card settings-card">
        <h2>Your week</h2>
        <SegmentedControl<WeekStartsOn>
          legend="Week starts on"
          name="week-start"
          value={settings.weekStartsOn}
          options={WEEK_OPTIONS}
          onChange={(weekStartsOn) => change({ weekStartsOn })}
        />
        <fieldset className="settings-field">
          <legend className="segmented__legend">Reminders</legend>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.habitNotifications}
              onChange={(event) => change({ habitNotifications: event.target.checked })}
            />
            Desktop notifications for habit reminders
          </label>
          <p className="muted settings-hint">
            Shown at a habit’s reminder time if it isn’t done yet, while AwakeN is open.
          </p>
          {import.meta.env.DEV && <TestReminderButton />}
          {import.meta.env.DEV && <SampleDataButton />}
        </fieldset>
      </section>

      <section className="card settings-card">
        <GoogleSettings />
      </section>
    </div>
  );
}

/** Connects the Google section to main. */
function GoogleSettings() {
  const google = useGoogle();
  const sync = useSyncStatus();
  const now = useNow();
  const [showIssues, setShowIssues] = useState(false);
  if (!google.status) return null;
  return (
    <>
      <GoogleSection
        status={google.status}
        busy={google.busy}
        onConnect={google.connect}
        onCancel={google.cancel}
        onDisconnect={google.disconnect}
        onTest={import.meta.env.DEV ? () => window.api.google.testConnection() : undefined}
        localOnly={sync?.localOnly ?? 0}
        onUpload={() => void window.api.sync.uploadLocal().catch(() => {})}
        sync={sync}
        now={now}
        onShowIssues={() => setShowIssues(true)}
      />
      {showIssues && sync && <FailedSyncDialog status={sync} onClose={() => setShowIssues(false)} />}
    </>
  );
}

/** Development builds only (import.meta.env.DEV is false in `npm run build`). */
function TestReminderButton() {
  const [status, setStatus] = useState('');
  return (
    <p className="settings-test">
      <button
        type="button"
        className="button"
        onClick={() =>
          window.api.reminders
            .test()
            .then(() => setStatus('Sent. Check the corner of your screen.'))
            .catch((caught) => setStatus(errorMessage(caught)))
        }
      >
        Test reminder
      </button>
      <span className="muted" aria-live="polite">
        {status || 'Dev only'}
      </span>
    </p>
  );
}

/** Development builds only: fills an empty database so every view has something to show. */
function SampleDataButton() {
  const [status, setStatus] = useState('');
  return (
    <p className="settings-test">
      <button
        type="button"
        className="button"
        onClick={() =>
          window.api.dev
            .seedSample()
            .then(({ habits, events }) => setStatus(`Added ${habits} habits and ${events} calendar items.`))
            .catch((caught) => setStatus(errorMessage(caught)))
        }
      >
        Add sample data
      </button>
      <span className="muted" aria-live="polite">
        {status || 'Dev only, empty database only'}
      </span>
    </p>
  );
}
