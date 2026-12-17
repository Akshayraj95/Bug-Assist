// 24 h cache for projects, issue types, link types, createmeta (PRD: Resilience).
import { LIMITS, STORAGE_KEYS } from '@/shared/constants';
import { getItem, setItem } from './kv';

type CacheMap = Record<string, { ts: number; value: unknown }>;

export async function cached<T>(
  key: string,
  refresh: boolean,
  load: () => Promise<T>,
  now = Date.now(),
): Promise<T> {
  const map = (await getItem<CacheMap>('local', STORAGE_KEYS.jiraCache)) ?? {};
  const hit = map[key];
  if (!refresh && hit && now - hit.ts < LIMITS.jiraCacheMs) return hit.value as T;
  const value = await load();
  map[key] = { ts: now, value };
  await setItem('local', STORAGE_KEYS.jiraCache, map);
  return value;
}

export async function clearCache(): Promise<void> {
  await setItem('local', STORAGE_KEYS.jiraCache, {});
}
