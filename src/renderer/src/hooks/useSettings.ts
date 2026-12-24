import { useEffect, useRef, useState } from 'react';
import { DEFAULT_LOOK } from '../../../core/theme';
import type { AppSettings } from '../../../shared/ipc';

const FALLBACK: AppSettings = {
  theme: 'dark',
  weekStartsOn: 1,
  habitsView: 'today',
  habitNotifications: true,
  look: DEFAULT_LOOK,
};

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(FALLBACK);
  const [loaded, setLoaded] = useState(false);
  /** Dragging in a colour picker saves many times a second, so only the last answer counts. */
  const latest = useRef(0);

  useEffect(() => {
    void window.api.settings.get().then((saved) => {
      setSettings(saved);
      setLoaded(true);
    });
  }, []);

  /** Applies the change on screen straight away, then saves it and keeps what main returns. */
  async function update(changes: Partial<AppSettings>) {
    const mine = ++latest.current;
    setSettings((current) => ({ ...current, ...changes }));
    try {
      const saved = await window.api.settings.update(changes);
      if (mine === latest.current) setSettings(saved);
    } catch (error) {
      setSettings(await window.api.settings.get());
      throw error;
    }
  }

  return { settings, loaded, update };
}
