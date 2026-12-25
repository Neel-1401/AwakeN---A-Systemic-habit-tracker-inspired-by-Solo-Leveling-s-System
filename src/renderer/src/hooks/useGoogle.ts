import { useEffect, useState } from 'react';
import type { GoogleStatus } from '../../../shared/ipc';
import { errorMessage } from '../lib/format';

/** The Google connection for Settings. Main also pushes changes (e.g. a sign-in that expired). */
export function useGoogle() {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = window.api.events.onGoogleStatus(setStatus);
    window.api.google.getStatus().then(setStatus, (error) => setLoadError(errorMessage(error)));
    return unsubscribe;
  }, []);

  /** Shows an IPC failure as a notice without changing the state. */
  function fail(caught: unknown) {
    setStatus((current) => (current ? { ...current, notice: errorMessage(caught) } : current));
  }

  return {
    status,
    loadError,
    busy,
    // Resolves when the browser sign-in finishes; 'connecting' arrives as a push meanwhile.
    connect: () => void window.api.google.connect().then(setStatus, fail),
    cancel: () => void window.api.google.cancelConnect().catch(fail),
    disconnect: () => {
      setBusy(true);
      window.api.google
        .disconnect()
        .then(setStatus, fail)
        .finally(() => setBusy(false));
    },
  };
}
