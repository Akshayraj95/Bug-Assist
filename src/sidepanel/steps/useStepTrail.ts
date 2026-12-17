// Live step buffer for the panel's tab: initial STEPS_GET, then chrome.storage.onChanged pushes (session area).
import { useCallback, useEffect, useMemo, useState } from 'react';
import { send } from '../bridge';
import { buildTrail, stepsKey, type StepBuffer, type Trail } from '@/shared/steps';

export interface StepTrailState {
  loading: boolean;
  status: 'on' | 'off' | 'reload' | 'disabled' | 'unsupported';
  buffer?: StepBuffer;
  trail?: Trail;
  sitePattern?: string;
  refresh: () => Promise<void>;
  /** Re-renders every 15 s so "2m before" labels stay current. */
  now: number;
}

export function useStepTrail(tabId: number | null): StepTrailState {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<StepTrailState['status']>('off');
  const [buffer, setBuffer] = useState<StepBuffer | undefined>();
  const [sitePattern, setSitePattern] = useState<string | undefined>();
  const [now, setNow] = useState(Date.now());

  const refresh = useCallback(async () => {
    if (tabId === null) return;
    try {
      const r = await send('STEPS_GET', { tabId });
      setStatus(r.status);
      setBuffer(r.buffer);
      setSitePattern(r.sitePattern);
    } catch {
      setStatus('off');
    } finally {
      setLoading(false);
    }
  }, [tabId]);

  useEffect(() => {
    setLoading(true);
    void refresh();
    if (tabId === null) return;
    const key = stepsKey(tabId);
    const on = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && key in changes) setBuffer(changes[key]!.newValue as StepBuffer | undefined);
    };
    chrome.storage.onChanged.addListener(on);
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => {
      chrome.storage.onChanged.removeListener(on);
      clearInterval(t);
    };
  }, [tabId, refresh]);

  const trail = useMemo(() => (buffer ? buildTrail(buffer.events, buffer.dropped) : undefined), [buffer]);
  return { loading, status, buffer, trail, sitePattern, refresh, now };
}
