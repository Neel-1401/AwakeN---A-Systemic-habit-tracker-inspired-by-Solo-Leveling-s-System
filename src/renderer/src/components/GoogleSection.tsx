import { parseISO } from 'date-fns';
import { useState } from 'react';
import type { GoogleStatus, GoogleTestResult, SyncStatus } from '../../../shared/ipc';
import { errorMessage } from '../lib/format';
import { describeSync, syncedAgo } from '../lib/syncText';
import { SyncNowButton } from './SyncStatus';
import './GoogleSection.css';

interface GoogleSectionProps {
  status: GoogleStatus;
  /** A disconnect is in progress. */
  busy?: boolean;
  onConnect(): void;
  onCancel(): void;
  onDisconnect(): void;
  /** Development builds only: the "Test connection" button, shown while connected. */
  onTest?: () => Promise<GoogleTestResult>;
  /** Events only in AwakeN, and the button that uploads them (shown while connected). */
  localOnly?: number;
  onUpload?: () => void;
  /** How syncing is going, shown while an account is linked. */
  sync?: SyncStatus | null;
  now?: Date;
  /** Opens the list of failed events and conflicts. */
  onShowIssues?: () => void;
}

/** Settings → Google Calendar. Only shows what main reports; no tokens ever reach here. */
export function GoogleSection({
  status,
  busy = false,
  onConnect,
  onCancel,
  onDisconnect,
  onTest,
  localOnly = 0,
  onUpload,
  sync,
  now = new Date(),
  onShowIssues,
}: GoogleSectionProps) {
  return (
    <fieldset className="settings-field google-section">
      <legend className="segmented__legend">Google Calendar</legend>
      <GoogleState status={status} busy={busy} onConnect={onConnect} onCancel={onCancel} onDisconnect={onDisconnect} />
      {(status.state === 'connected' || status.state === 'needs-reconnect') && sync && (
        <SyncDetails sync={sync} now={now} onShowIssues={onShowIssues} />
      )}
      {status.state === 'connected' && localOnly > 0 && onUpload && (
        <p className="settings-test">
          <button type="button" className="button" onClick={onUpload}>
            Upload to Google
          </button>
          <span className="muted">
            {localOnly === 1 ? '1 event is' : `${localOnly} events are`} only in AwakeN.
          </span>
        </p>
      )}
      {status.state === 'connected' && onTest && <TestConnectionButton onTest={onTest} />}
      {status.notice && (
        <p className="settings-hint google-section__notice" role="status">
          {status.notice}
        </p>
      )}
    </fieldset>
  );
}

function SyncDetails({ sync, now, onShowIssues }: { sync: SyncStatus; now: Date; onShowIssues?: () => void }) {
  const ago = (at: string | null) => (at ? syncedAgo(parseISO(at), now) : 'Not yet');
  const issues = [
    sync.failed > 0 && `${sync.failed} failed`,
    sync.conflicts > 0 && `${sync.conflicts} ${sync.conflicts === 1 ? 'conflict' : 'conflicts'}`,
  ].filter(Boolean);
  return (
    <>
      <dl className="sync-details">
        <dt>Status</dt>
        <dd role="status">{sync.syncing ? 'Syncing…' : describeSync(sync, now)?.text}</dd>
        <dt>Last sent to Google</dt>
        <dd>{ago(sync.lastSyncedAt)}</dd>
        <dt>Last checked for changes</dt>
        <dd>{ago(sync.lastPulledAt)}</dd>
        <dt>Waiting to be sent</dt>
        <dd>{sync.pending === 0 ? 'Nothing' : sync.pending === 1 ? '1 change' : `${sync.pending} changes`}</dd>
        <dt>Needs a look</dt>
        <dd>
          {issues.length === 0 ? 'Nothing' : issues.join(', ')}
          {issues.length > 0 && onShowIssues && (
            <button type="button" className="button button--quiet" aria-haspopup="dialog" onClick={onShowIssues}>
              Show
            </button>
          )}
        </dd>
      </dl>
      {sync.pullError && <p className="settings-hint sync-details__error">{sync.pullError}</p>}
      {sync.connection === 'on' && (
        <>
          <p className="muted settings-hint">
            Changes go to Google right away. AwakeN checks Google for changes every 10 minutes while it’s open.
          </p>
          <div className="google-section__actions">
            <SyncNowButton status={sync} />
          </div>
        </>
      )}
    </>
  );
}

type StateProps = Required<Pick<GoogleSectionProps, 'status' | 'busy' | 'onConnect' | 'onCancel' | 'onDisconnect'>>;

function GoogleState({ status, busy, onConnect, onCancel, onDisconnect }: StateProps) {
  switch (status.state) {
    case 'not-configured':
      return (
        <p className="muted settings-hint">
          Google sync isn’t set up. Habits and the calendar work fully without it. To set it up, put your{' '}
          <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in{' '}
          <code className="settings-path">{status.envFile ?? '.env'}</code>, then quit AwakeN from the tray and open it again.
        </p>
      );

    case 'not-connected':
      return (
        <>
          <p className="muted settings-hint">
            Connect your Google account so events and their reminders can reach Google Calendar on your phone.
          </p>
          <div className="google-section__actions">
            <button type="button" className="button button--primary" onClick={onConnect}>
              Connect Google Calendar
            </button>
          </div>
        </>
      );

    case 'connecting':
      return (
        <>
          <p className="settings-hint" aria-live="polite">
            Finish signing in in your browser. AwakeN stops waiting after 5 minutes.
          </p>
          <div className="google-section__actions">
            <button type="button" className="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </>
      );

    case 'connected':
      return (
        <>
          <p className="google-section__account">
            Connected as <strong>{status.email}</strong>
          </p>
          <p className="muted settings-hint">
            Events and tasks sync both ways with your primary calendar, with their reminders, so Google can notify
            your phone. A ticked task has a ✓ in front of its title there.
          </p>
          <div className="google-section__actions">
            <button type="button" className="button" disabled={busy} onClick={onDisconnect}>
              {busy ? 'Disconnecting…' : 'Disconnect'}
            </button>
          </div>
        </>
      );

    case 'needs-reconnect':
      return (
        <>
          <div className="google-section__expired" role="alert">
            <strong>Google sign-in expired</strong>
            <span>
              Google no longer accepts AwakeN’s sign-in for {status.email}. This happens when access is removed, or
              after about 7 days while the Google project is in Testing mode.
            </span>
          </div>
          <div className="google-section__actions">
            <button type="button" className="button button--primary" onClick={onConnect}>
              Reconnect
            </button>
            <button type="button" className="button button--quiet" disabled={busy} onClick={onDisconnect}>
              Disconnect
            </button>
          </div>
        </>
      );
  }
}

/** Development builds only: one harmless read from Google Calendar. */
function TestConnectionButton({ onTest }: { onTest: () => Promise<GoogleTestResult> }) {
  const [result, setResult] = useState('');
  const [testing, setTesting] = useState(false);
  return (
    <p className="settings-test">
      <button
        type="button"
        className="button"
        disabled={testing}
        onClick={() => {
          setTesting(true);
          onTest()
            .then(({ message }) => setResult(message))
            .catch((caught) => setResult(errorMessage(caught)))
            .finally(() => setTesting(false));
        }}
      >
        Test connection
      </button>
      <span className="muted" aria-live="polite">
        {testing ? 'Asking Google…' : result || 'Dev only: reads your next event'}
      </span>
    </p>
  );
}
