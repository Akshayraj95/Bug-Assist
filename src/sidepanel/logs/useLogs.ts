// Live console / network logs for the panel's tab: LOGS_GET once, then chrome.storage.onChanged pushes.
import { useCallback, useEffect, useState } from 'react';
import { send } from '../bridge';
import { logsKey, type LogBuffer } from '@/shared/logs';

export function useLogs(tabId: number | null) {
  const [logs, setLogs] = useState<LogBuffer | undefined>();
  const refresh = useCallback(async () => {
    if (tabId === null) return;
    try {
      setLogs((await send('LOGS_GET', { tabId })).logs);
    } catch {
      setLogs(undefined);
    }
  }, [tabId]);

  useEffect(() => {
    setLogs(undefined);
    void refresh();
    if (tabId === null) return;
    const key = logsKey(tabId);
    const on = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'session' && key in changes) setLogs(changes[key]!.newValue as LogBuffer | undefined);
    };
    chrome.storage.onChanged.addListener(on);
    return () => chrome.storage.onChanged.removeListener(on);
  }, [tabId, refresh]);

  return { logs, refresh, setLogs };
}
