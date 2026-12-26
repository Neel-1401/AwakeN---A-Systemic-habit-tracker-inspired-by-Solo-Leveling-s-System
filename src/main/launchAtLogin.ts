import type { App } from 'electron';
import type { LaunchAtLogin } from '../shared/ipc';

/** Windows starts AwakeN with this at login: only the tray icon, no window. */
export const HIDDEN_ARG = '--hidden';

type LoginApp = Pick<App, 'getLoginItemSettings' | 'setLoginItemSettings'>;

/**
 * Whether AwakeN starts when you sign in. Windows itself is asked each time, not our settings,
 * because it can be switched off in Task Manager too.
 */
export function getLaunchAtLogin(app: LoginApp, installed: boolean): LaunchAtLogin {
  if (!installed) return { available: false, on: false };
  return { available: true, on: app.getLoginItemSettings({ args: [HIDDEN_ARG] }).executableWillLaunchAtLogin };
}

/** Never registers a development version. The uninstaller removes the entry (build/installer.nsh). */
export function setLaunchAtLogin(app: LoginApp, installed: boolean, on: boolean): LaunchAtLogin {
  if (!installed) throw new Error('Launch at login only works in the installed app');
  // `enabled` also switches it back on if it was disabled in Task Manager.
  app.setLoginItemSettings({ openAtLogin: on, enabled: on, args: [HIDDEN_ARG] });
  return getLaunchAtLogin(app, installed);
}
