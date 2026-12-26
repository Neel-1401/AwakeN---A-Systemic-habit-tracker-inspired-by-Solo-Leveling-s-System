import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveProfile } from '../profile';

const appData = path.join('C:', 'Users', 'me', 'AppData', 'Roaming');
const exePath = path.join('C:', 'Programs', 'awaken', 'AwakeN.exe');
const withUninstaller = (file: string) => file === path.join(path.dirname(exePath), 'Uninstall AwakeN.exe');
const dev = { installed: false, name: 'AwakeN Dev', userData: path.join(appData, 'awaken-dev') };

describe('resolveProfile', () => {
  it('the installed app uses the real data, whatever it was started with', () => {
    const profile = resolveProfile({ isPackaged: true, exePath, appData, exists: withUninstaller, userDataDir: 'D:\\x' });
    expect(profile).toMatchObject({ installed: true, name: 'AwakeN', userData: path.join(appData, 'awaken') });
  });

  it('npm run dev and npm run preview never do', () => {
    expect(resolveProfile({ isPackaged: false, exePath, appData, exists: () => true })).toMatchObject(dev);
  });

  it('nor does the unpacked build folder', () => {
    expect(resolveProfile({ isPackaged: true, exePath, appData, exists: () => false })).toMatchObject(dev);
  });

  it('development can be pointed at another folder', () => {
    const profile = resolveProfile({ isPackaged: false, exePath, appData, exists: () => false, userDataDir: 'D:\\test' });
    expect(profile.userData).toBe('D:\\test');
  });

  it('matches the installer: same ID and name', () => {
    const config = readFileSync(path.resolve(__dirname, '../../../electron-builder.yml'), 'utf8');
    const { appId, name } = resolveProfile({ isPackaged: true, exePath, appData, exists: () => true });
    expect(config).toMatch(new RegExp(`^appId: ${appId}$`, 'm'));
    expect(config).toMatch(new RegExp(`^productName: ${name}$`, 'm'));
  });
});
