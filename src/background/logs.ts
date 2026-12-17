// Service-worker side of the Logs tab: per-tab console/network buffers in chrome.storage.session (session-only,
// deleted when the tab closes), written in order per tab. Follows the step-capture switch and its Pause.
import {
  appendLogs,
  emptyLogs,
  logsKey,
  LOGS_KEY_PREFIX,
  type LogBuffer,
  type LogEntry,
} from '@/shared/logs';
import { stepsKey, type StepBuffer } from '@/shared/steps';
import { getSettings } from './storage/settings';

const queues = new Map<number, Promise<unknown>>();
function serial<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(tabId) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(
    tabId,
    next.catch(() => undefined),
  );
  return next;
}

async function read(tabId: number): Promise<LogBuffer | undefined> {
  const k = logsKey(tabId);
  return (await chrome.storage.session.get(k))[k] as LogBuffer | undefined;
}

export async function addLogEntries(tabId: number, entries: LogEntry[]): Promise<void> {
  if (!entries.length) return;
  const settings = await getSettings();
  if (!settings.stepCapture.enabled) return;
  await serial(tabId, async () => {
    const sk = stepsKey(tabId);
    const steps = (await chrome.storage.session.get(sk))[sk] as StepBuffer | undefined;
    if (steps?.paused) return;
    const next = appendLogs(await read(tabId), entries, Date.now());
    await chrome.storage.session.set({ [logsKey(tabId)]: next });
  });
}

export async function getLogs(tabId: number): Promise<LogBuffer | undefined> {
  return serial(tabId, () => read(tabId));
}

export async function clearLogs(tabId: number, which: 'console' | 'network' | 'all'): Promise<LogBuffer> {
  return serial(tabId, async () => {
    const cur = (await read(tabId)) ?? emptyLogs();
    const next: LogBuffer = {
      console: which === 'network' ? cur.console : [],
      network: which === 'console' ? cur.network : [],
      dropped: false,
      updatedAt: Date.now(),
    };
    await chrome.storage.session.set({ [logsKey(tabId)]: next });
    return next;
  });
}

export async function forgetTabLogs(tabId: number): Promise<void> {
  queues.delete(tabId);
  await chrome.storage.session.remove(logsKey(tabId)).catch(() => undefined);
}

export async function clearAllLogBuffers(): Promise<void> {
  const all = await chrome.storage.session.get(null);
  await chrome.storage.session.remove(Object.keys(all).filter((k) => k.startsWith(LOGS_KEY_PREFIX)));
}
