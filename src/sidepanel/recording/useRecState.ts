import { useEffect, useState } from 'react';
import { REC_STATE_KEY, type RecState } from '@/shared/recording';

export interface RecError {
  message: string;
  code: string;
  at: number;
}

/** Live view of the recording state kept by the service worker in chrome.storage.session. */
export function useRecState(): {
  state: RecState | null;
  loaded: boolean;
  error: RecError | null;
  clearError: () => void;
} {
  const [state, setState] = useState<RecState | null>(null);
  const [error, setError] = useState<RecError | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    void chrome.storage.session.get([REC_STATE_KEY, 'recError']).then((r) => {
      if (!alive) return;
      setState((r[REC_STATE_KEY] as RecState | undefined) ?? null);
      setError((r.recError as RecError | undefined) ?? null);
      setLoaded(true);
    });
    const on = (c: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session') return;
      if (REC_STATE_KEY in c) setState((c[REC_STATE_KEY]!.newValue as RecState | undefined) ?? null);
      if ('recError' in c) setError((c.recError!.newValue as RecError | undefined) ?? null);
    };
    chrome.storage.onChanged.addListener(on);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(on);
    };
  }, []);
  return { state, loaded, error, clearError: () => void chrome.storage.session.remove('recError') };
}
