// Runtime host permissions + content-script registration (PRD: Permission model, SEC-4).
import type { AppProfile } from '@/shared/types';
import { getSettings } from './storage/settings';

const SCRIPT_IDS = { main: 'abr-main-world', isolated: 'abr-isolated' } as const;

/** Profile URL patterns that currently have host permission. */
export async function grantedPatterns(profiles: AppProfile[], extraSites: string[] = []): Promise<string[]> {
  const all = [...new Set([...profiles.flatMap((p) => p.urlPatterns), ...extraSites].filter(Boolean))];
  const out: string[] = [];
  for (const origin of all) {
    try {
      if (await chrome.permissions.contains({ origins: [origin] })) out.push(origin);
    } catch {
      /* invalid pattern */
    }
  }
  return out;
}

/** Content scripts run on profile URL patterns and on sites where step capture was turned on — when granted. */
export async function syncContentScripts(profiles: AppProfile[]): Promise<string[]> {
  const extra = (await getSettings().catch(() => undefined))?.stepCapture.extraSites ?? [];
  const matches = await grantedPatterns(profiles, extra);
  const existing = await chrome.scripting.getRegisteredContentScripts({
    ids: [SCRIPT_IDS.main, SCRIPT_IDS.isolated],
  });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  if (!matches.length) return [];
  await chrome.scripting.registerContentScripts([
    {
      id: SCRIPT_IDS.main,
      js: ['content/main-world.js'],
      matches,
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: false,
      persistAcrossSessions: true,
    },
    {
      id: SCRIPT_IDS.isolated,
      js: ['content/index.js'],
      matches,
      runAt: 'document_start',
      allFrames: false,
      persistAcrossSessions: true,
    },
  ]);
  return matches;
}
