import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GoogleStatus, SyncStatus } from '../../../../shared/ipc';
import { GoogleSection } from '../GoogleSection';

const noop = () => {};
const render = (status: GoogleStatus, extra: { onTest?: () => Promise<{ ok: boolean; message: string }> } = {}) =>
  renderToStaticMarkup(
    <GoogleSection status={status} onConnect={noop} onCancel={noop} onDisconnect={noop} {...extra} />,
  );
/** Button labels in order, from the static HTML. */
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe('GoogleSection (Settings → Google Calendar)', () => {
  it('not connected: only a Connect button', () => {
    const html = render({ state: 'not-connected' });
    expect(buttons(html)).toEqual(['Connect Google Calendar']);
    expect(html).not.toContain('Connected as');
  });

  it('connected: shows the account email and Disconnect', () => {
    const html = render({ state: 'connected', email: 'me@example.com' });
    expect(html).toContain('Connected as <strong>me@example.com</strong>');
    expect(buttons(html)).toEqual(['Disconnect']);
  });

  it('needs reconnect: says the sign-in expired, with Reconnect', () => {
    const html = render({ state: 'needs-reconnect', email: 'me@example.com' });
    expect(html).toContain('Google sign-in expired');
    expect(html).toContain('role="alert"');
    expect(html).toContain('me@example.com');
    expect(buttons(html)).toEqual(['Reconnect', 'Disconnect']);
  });

  it('shows a notice, e.g. after a denied sign-in', () => {
    const html = render({ state: 'not-connected', notice: 'Google sign-in was cancelled. Nothing was connected.' });
    expect(html).toContain('Google sign-in was cancelled.');
  });

  it('while waiting for the browser: a Cancel button so it never feels stuck', () => {
    expect(buttons(render({ state: 'connecting' }))).toEqual(['Cancel']);
  });

  it('without .env values: explains the setup, no buttons', () => {
    const html = render({ state: 'not-configured', envFile: 'C:\\data\\.env' });
    expect(html).toContain('Google sync isn’t set up.');
    expect(html).toContain('C:\\data\\.env');
    expect(html).toContain('GOOGLE_CLIENT_ID');
    expect(buttons(html)).toEqual([]);
  });

  it('dev Test connection button only shows while connected', () => {
    const onTest = async () => ({ ok: true, message: 'OK' });
    expect(buttons(render({ state: 'connected', email: 'a@b.c' }, { onTest }))).toContain('Test connection');
    expect(buttons(render({ state: 'not-connected' }, { onTest }))).not.toContain('Test connection');
  });

  it('connected with local-only events: offers to upload them', () => {
    const html = renderToStaticMarkup(
      <GoogleSection
        status={{ state: 'connected', email: 'me@example.com' }}
        onConnect={noop}
        onCancel={noop}
        onDisconnect={noop}
        localOnly={3}
        onUpload={noop}
      />,
    );
    expect(buttons(html)).toEqual(['Disconnect', 'Upload to Google']);
    expect(html).toContain('3 events are only in AwakeN.');
  });

  it('sync details: times, what is waiting, what needs a look, and Sync now', () => {
    const now = new Date(2026, 11, 25, 17, 30);
    const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000).toISOString();
    const sync: SyncStatus = {
      connection: 'on',
      pending: 2,
      failed: 1,
      conflicts: 0,
      lastSyncedAt: minutesAgo(2),
      lastPulledAt: minutesAgo(90),
      pullError: null,
      syncing: false,
      accountChange: null,
      offline: false,
      uploadOffer: null,
      localOnly: 0,
      eventsVersion: 0,
    };
    const show = (status: GoogleStatus, details: SyncStatus) =>
      renderToStaticMarkup(
        <GoogleSection
          status={status}
          onConnect={noop}
          onCancel={noop}
          onDisconnect={noop}
          sync={details}
          now={now}
          onShowIssues={noop}
        />,
      );
    const connected: GoogleStatus = { state: 'connected', email: 'me@example.com' };
    const html = show(connected, sync);
    expect(html).toContain('<dd>2 min ago</dd>');
    expect(html).toContain('<dd>at 4:00 PM</dd>');
    expect(html).toContain('<dd>2 changes</dd>');
    expect(html).toContain('1 failed');
    expect(buttons(html)).toEqual(['Disconnect', 'Show', 'Sync now']);

    const fine = show(connected, { ...sync, pending: 0, failed: 0, lastPulledAt: null });
    expect(buttons(fine)).toEqual(['Disconnect', 'Sync now']);
    expect(fine).toContain('Not yet');
    expect(show({ state: 'not-connected' }, sync)).not.toContain('Last sent');
    // Paused: still shows what's waiting, but there's nothing to sync with.
    const paused = show({ state: 'needs-reconnect', email: 'me@example.com' }, { ...sync, connection: 'needs-reconnect' });
    expect(paused).toContain('<dd>2 changes</dd>');
    expect(buttons(paused)).not.toContain('Sync now');
  });
});
