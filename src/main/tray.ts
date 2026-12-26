import { Menu, Tray } from 'electron';
import type { SyncStatus } from '../shared/ipc';
import icon from './assets/tray.ico?asset';
import { trayMenu, trayTooltip, type TrayActions } from './trayMenu';

/** Adds the tray icon. Call the function it returns whenever the sync status changes. */
export function createTray(name: string, status: SyncStatus, actions: TrayActions): (status: SyncStatus) => void {
  const tray = new Tray(icon);
  tray.on('click', actions.open);
  let connection: SyncStatus['connection'] | null = null;
  const update = (next: SyncStatus) => {
    tray.setToolTip(trayTooltip(next, name));
    // The menu only depends on the connection, so an open menu isn't replaced on every sync.
    if (next.connection === connection) return;
    connection = next.connection;
    tray.setContextMenu(Menu.buildFromTemplate(trayMenu(connection, actions, name)));
  };
  update(status);
  return update;
}
