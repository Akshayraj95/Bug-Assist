import { LIMITS, STORAGE_KEYS } from '@/shared/constants';
import type { JiraIssue, JiraUser, MetricEvent, RecentUsage } from '@/shared/types';
import { getItem, setItem } from './kv';

export async function getRecent(): Promise<RecentUsage> {
  return (await getItem<RecentUsage>('local', STORAGE_KEYS.recent)) ?? { assignees: [], stories: [] };
}

export function pushRecent<T>(
  list: T[],
  item: T,
  key: (t: T) => string,
  max: number = LIMITS.recentItems,
): T[] {
  return [item, ...list.filter((x) => key(x) !== key(item))].slice(0, max);
}

export async function rememberUsage(assignee: JiraUser | null, stories: JiraIssue[]): Promise<void> {
  const r = await getRecent();
  if (assignee) r.assignees = pushRecent(r.assignees, assignee, (u) => u.accountId);
  for (const story of [...stories].reverse())
    r.stories = pushRecent(r.stories, { key: story.key, summary: story.summary }, (s) => s.key);
  await setItem('local', STORAGE_KEYS.recent, r);
}

// SEC-8: metrics stay on device.
export async function getMetrics(): Promise<MetricEvent[]> {
  return (await getItem<MetricEvent[]>('local', STORAGE_KEYS.metrics)) ?? [];
}
export async function recordMetric(e: MetricEvent): Promise<void> {
  const list = await getMetrics();
  list.push(e);
  await setItem('local', STORAGE_KEYS.metrics, list.slice(-500));
}
