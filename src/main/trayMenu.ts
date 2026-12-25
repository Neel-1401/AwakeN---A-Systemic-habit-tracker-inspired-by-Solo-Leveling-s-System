import type { MenuItemConstructorOptions } from 'electron';
import type { SyncStatus } from '../shared/ipc';

export interface TrayActions {
  open(): void;
  syncNow(): void;
  quit(): void;
}

/** Sync now is greyed out unless Google is connected and syncing isn't paused. */
export function trayMenu(connection: SyncStatus['connection'], actions: TrayActions): MenuItemConstructorOptions[] {
  return [
    { label: 'Open AwakeN', click: actions.open },
    { label: 'Sync now', enabled: connection === 'on', click: actions.syncNow },
    { type: 'separator' },
    { label: 'Quit', click: actions.quit },
  ];
}

/** Shown when you point at the icon, so Sync now can be followed without a window. */
export function trayTooltip(status: SyncStatus): string {
  if (status.connection === 'off') return 'AwakeN';
  if (status.connection !== 'on') return 'AwakeN: syncing is paused, open to fix';
  if (status.syncing) return 'AwakeN: syncing…';
  if (status.offline) return 'AwakeN: offline, will sync later';
  if (status.failed > 0 || status.pullError) return 'AwakeN: some things didn’t sync';
  if (status.pending > 0) return 'AwakeN: changes waiting to sync';
  return 'AwakeN: synced';
}
