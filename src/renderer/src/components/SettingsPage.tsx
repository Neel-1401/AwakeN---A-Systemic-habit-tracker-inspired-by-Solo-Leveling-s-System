import { useEffect, useState } from 'react';
import type { WeekStartsOn } from '../../../core/dates';
import type { Look } from '../../../core/theme';
import type { AppSettings, LaunchAtLogin, ThemeSetting } from '../../../shared/ipc';
import { useGoogle } from '../hooks/useGoogle';
import { useNow } from '../hooks/useNow';
import { useSyncStatus } from '../hooks/useSyncStatus';
import { errorMessage } from '../lib/format';
import { ColourProfiles } from './ColourTools';
import { ErrorBanner } from './ErrorBanner';
import { GoogleSection } from './GoogleSection';
import { Icon } from './Icon';
import { SegmentedControl } from './SegmentedControl';
import { FailedSyncDialog } from './SyncStatus';

interface SettingsPageProps {
  settings: AppSettings;
  onChange(changes: Partial<AppSettings>): Promise<void>;
  onEditColours(): void;
  notify(message: string, undoTo?: Look): void;
  onShowShortcuts(): void;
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

export function SettingsPage({ settings, onChange, onEditColours, notify, onShowShortcuts }: SettingsPageProps) {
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

      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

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
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.reminderSound}
              disabled={!settings.habitNotifications}
              onChange={(event) => change({ reminderSound: event.target.checked })}
            />
            Play a sound
          </label>
          <p className="muted settings-hint">
            Shown at a habit’s reminder time if it isn’t done yet, while AwakeN is running, in the tray too.
          </p>
          <p className="muted settings-hint">
            If reminders don’t pop up, check Do not disturb in Windows Settings.
          </p>
          {import.meta.env.DEV && <TestReminderButton />}
          {import.meta.env.DEV && <SampleDataButton />}
        </fieldset>
      </section>

      <section className="card settings-card">
        <GoogleSettings notify={notify} />
      </section>

      <section className="card settings-card">
        <h2>In the background</h2>
        <div className="settings-field">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={settings.closeToTray}
              onChange={(event) => change({ closeToTray: event.target.checked })}
            />
            Keep running in the tray when I close the window
          </label>
          <p className="muted settings-hint">
            Reminders and sync keep working. To stop AwakeN, right-click its tray icon and choose Quit.
          </p>
          <LaunchAtLoginSwitch />
        </div>
      </section>

      <DataCard notify={notify} />

      <section className="card settings-card">
        <div className="settings-row">
          <div>
            <h2>Keyboard shortcuts</h2>
            <p className="muted settings-hint">
              Press <kbd>?</kbd> anywhere to see them.
            </p>
          </div>
          <button type="button" className="button" onClick={onShowShortcuts}>
            Show shortcuts
          </button>
        </div>
      </section>
    </div>
  );
}

/** Windows keeps this one, not our settings: it can be switched off in Task Manager too. */
function LaunchAtLoginSwitch() {
  const [launch, setLaunch] = useState<LaunchAtLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (caught: unknown) => setError(errorMessage(caught));
  useEffect(() => {
    window.api.app.getLaunchAtLogin().then(setLaunch, fail);
  }, []);

  return (
    <>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={launch?.on ?? false}
          disabled={!launch?.available}
          onChange={(event) => {
            setError(null);
            window.api.app.setLaunchAtLogin(event.target.checked).then(setLaunch, fail);
          }}
        />
        Start AwakeN when I sign in to Windows
      </label>
      <p className="muted settings-hint">
        {launch?.available === false ? 'Only works in the installed app.' : 'It starts in the tray, without a window.'}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Export everything as a file, and where the database is. */
function DataCard({ notify }: { notify(message: string): void }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = (caught: unknown) => setError(errorMessage(caught));
  useEffect(() => {
    window.api.data.databasePath().then(setPath, fail);
  }, []);

  function exportAll() {
    setBusy(true);
    setError(null);
    window.api.data
      .export()
      .then((file) => file && notify(`Exported as ${file.split(/[\\/]/).pop()}`), fail)
      .finally(() => setBusy(false));
  }

  return (
    <section className="card settings-card">
      <h2>Your data</h2>
      <div className="settings-row">
        <div>
          <h3>Export</h3>
          <p className="muted settings-hint">
            Saves your habits, ticks, calendar and settings as one JSON file. Your Google sign-in isn’t in it.
          </p>
        </div>
        <button type="button" className="button" disabled={busy} onClick={exportAll}>
          {busy ? 'Exporting…' : 'Export as JSON'}
        </button>
      </div>
      <div className="settings-row">
        <div>
          <h3>Database</h3>
          <p className="muted settings-hint settings-path">{path}</p>
        </div>
        <button type="button" className="button" onClick={() => window.api.data.showDatabase().catch(fail)}>
          Show in folder
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

/** Connects the Google section to main. */
function GoogleSettings({ notify }: { notify(message: string): void }) {
  const google = useGoogle();
  const sync = useSyncStatus();
  const now = useNow();
  const [showIssues, setShowIssues] = useState(false);
  if (!google.status) {
    return google.loadError && <ErrorBanner message={`Google Calendar’s status couldn’t be loaded. ${google.loadError}`} />;
  }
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
        onUpload={() => void window.api.sync.uploadLocal().catch((error) => notify(errorMessage(error)))}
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
