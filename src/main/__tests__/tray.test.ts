import { describe, expect, it, vi } from 'vitest';
import type { SyncStatus } from '../../shared/ipc';
import { getLaunchAtLogin, setLaunchAtLogin } from '../launchAtLogin';
import { trayMenu, trayTooltip } from '../trayMenu';

const status: SyncStatus = {
  connection: 'on',
  pending: 0,
  failed: 0,
  conflicts: 0,
  lastSyncedAt: null,
  lastPulledAt: null,
  pullError: null,
  syncing: false,
  accountChange: null,
  offline: false,
  uploadOffer: null,
  localOnly: 0,
  eventsVersion: 0,
};

describe('trayMenu', () => {
  const actions = { open: vi.fn(), syncNow: vi.fn(), quit: vi.fn() };

  it('has Open AwakeN, Sync now and Quit, each doing its own thing', () => {
    const items = trayMenu('on', actions).filter((item) => item.type !== 'separator');
    expect(items.map((item) => item.label)).toEqual(['Open AwakeN', 'Sync now', 'Quit']);
    expect(items.map((item) => item.click)).toEqual([actions.open, actions.syncNow, actions.quit]);
  });

  it('greys out Sync now unless Google is connected', () => {
    const enabled = (connection: SyncStatus['connection']) => trayMenu(connection, actions)[1].enabled;
    expect(enabled('on')).toBe(true);
    expect(enabled('off')).toBe(false);
    expect(enabled('needs-reconnect')).toBe(false);
    expect(enabled('account-changed')).toBe(false);
  });
});

describe('trayTooltip', () => {
  it('says how syncing is going', () => {
    expect(trayTooltip({ ...status, connection: 'off' })).toBe('AwakeN');
    expect(trayTooltip({ ...status, connection: 'needs-reconnect' })).toContain('paused');
    expect(trayTooltip({ ...status, syncing: true })).toContain('syncing…');
    expect(trayTooltip({ ...status, offline: true, pending: 2 })).toContain('offline');
    expect(trayTooltip({ ...status, failed: 1 })).toContain('didn’t sync');
    expect(trayTooltip({ ...status, pending: 1 })).toContain('waiting');
    expect(trayTooltip(status)).toBe('AwakeN: synced');
    expect(trayTooltip(status, 'AwakeN Dev')).toBe('AwakeN Dev: synced');
  });
});

describe('launch at login', () => {
  function fakeApp() {
    let on = false;
    return {
      getLoginItemSettings: vi.fn(() => ({ executableWillLaunchAtLogin: on }) as Electron.LoginItemSettings),
      setLoginItemSettings: vi.fn((settings: Electron.Settings) => void (on = settings.openAtLogin ?? false)),
    };
  }

  it('is off until switched on, then starts hidden in the tray', () => {
    const app = fakeApp();
    expect(getLaunchAtLogin(app, true)).toEqual({ available: true, on: false });
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
    expect(setLaunchAtLogin(app, true, true)).toEqual({ available: true, on: true });
    expect(app.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true, enabled: true, args: ['--hidden'] });
    expect(setLaunchAtLogin(app, true, false)).toEqual({ available: true, on: false });
  });

  it('never registers a development version', () => {
    const app = fakeApp();
    expect(getLaunchAtLogin(app, false)).toEqual({ available: false, on: false });
    expect(() => setLaunchAtLogin(app, false, true)).toThrow('installed app');
    expect(app.setLoginItemSettings).not.toHaveBeenCalled();
  });
});
