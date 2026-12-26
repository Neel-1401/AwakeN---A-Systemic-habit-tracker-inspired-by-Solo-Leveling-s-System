import path from 'node:path';

/** The installer and uninstaller start AwakeN with this to close the copy in the tray properly. */
export const QUIT_ARG = '--quit';

export interface Profile {
  /** Installed with the installer. False for npm run dev, npm run preview and release/win-unpacked. */
  installed: boolean;
  /** Shown in the window title, tray and messages. */
  name: string;
  /** Windows names notifications by this. The installed one must match appId in electron-builder.yml. */
  appId: string;
  /** Where the database and the Google sign-in are kept. */
  userData: string;
}

/**
 * Which AwakeN this is. Only the installed app may use %APPDATA%\awaken; everything else gets its own
 * folder, so unfinished code can't touch real data and both can run at once. app.isPackaged isn't
 * enough: it's also true for the unpacked build folder, which has no uninstaller next to it.
 */
export function resolveProfile(options: {
  isPackaged: boolean;
  exePath: string;
  appData: string;
  exists(file: string): boolean;
  /** --user-data-dir, for testing. The installed app ignores it. */
  userDataDir?: string;
}): Profile {
  const uninstaller = path.join(path.dirname(options.exePath), 'Uninstall AwakeN.exe');
  if (options.isPackaged && options.exists(uninstaller)) {
    return {
      installed: true,
      name: 'AwakeN',
      appId: 'com.neel.awaken',
      userData: path.join(options.appData, 'awaken'),
    };
  }
  return {
    installed: false,
    name: 'AwakeN Dev',
    appId: 'com.neel.awaken.dev',
    userData: options.userDataDir || path.join(options.appData, 'awaken-dev'),
  };
}
