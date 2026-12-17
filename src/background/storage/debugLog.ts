// NFR-8: local debug ring buffer (metadata only, never prompts/images/keys).
import { LIMITS, STORAGE_KEYS } from '@/shared/constants';
import { redactSecrets } from '@/shared/errors';
import { getItem, setItem } from './kv';

let buffer: string[] | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export async function log(
  event: string,
  meta: Record<string, string | number | boolean | undefined> = {},
): Promise<void> {
  if (!buffer) buffer = (await getItem<string[]>('local', STORAGE_KEYS.debugLog)) ?? [];
  const metaStr = Object.entries(meta)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
  buffer.push(redactSecrets(`${new Date().toISOString()} ${event} ${metaStr}`.trim()));
  if (buffer.length > LIMITS.debugLogEntries) buffer = buffer.slice(-LIMITS.debugLogEntries);
  if (!flushTimer)
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void setItem('local', STORAGE_KEYS.debugLog, buffer);
    }, 200);
}

export async function getLog(): Promise<string[]> {
  return buffer ?? (await getItem<string[]>('local', STORAGE_KEYS.debugLog)) ?? [];
}
