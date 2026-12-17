// Service-worker side of step recording: per-tab buffers in chrome.storage.session (session-only, extension pages
// only, deleted when the tab closes — NFR-6), recording / pause / clear controls (FR-10..12) and the per-tab badge.
import { appendEvents, stepsKey, STEPS_KEY_PREFIX, type StepBuffer, type StepEvent } from '@/shared/steps';
import { getSettings, saveSettings } from './storage/settings';
import { listProfiles } from './storage/profiles';
import { syncContentScripts } from './permissions';

export type StepStatus = 'on' | 'off' | 'reload' | 'disabled' | 'unsupported';

// Writes for one tab are serialised so batches arriving together don't overwrite each other.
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

async function read(tabId: number): Promise<StepBuffer | undefined> {
  const k = stepsKey(tabId);
  return (await chrome.storage.session.get(k))[k] as StepBuffer | undefined;
}
async function write(tabId: number, b: StepBuffer): Promise<void> {
  await chrome.storage.session.set({ [stepsKey(tabId)]: b });
}

/** Batches from the content script (NFR-8). Dropped when capture is off or paused for the tab. */
export async function addStepEvents(tabId: number, events: StepEvent[]): Promise<void> {
  if (!events.length) return;
  const settings = await getSettings();
  if (!settings.stepCapture.enabled) return;
  await serial(tabId, async () => {
    const cur = await read(tabId);
    if (cur?.paused) return;
    const next = appendEvents(cur, events, Date.now());
    await write(tabId, next);
    if (next.recordingSince !== undefined) await setStepBadge(tabId, next);
  });
}

export async function stepControl(
  tabId: number,
  action: 'start' | 'stop' | 'pause' | 'resume' | 'clear',
  url = '',
): Promise<StepBuffer | undefined> {
  const now = Date.now();
  const result = await serial(tabId, async () => {
    const cur = await read(tabId);
    let next: StepBuffer | undefined;
    switch (action) {
      case 'start':
        next = appendEvents(
          { ...(cur ?? { events: [], updatedAt: now }), recordingSince: now, paused: false },
          [{ type: 'marker', label: 'recording-start', ts: now, url }],
          now,
        );
        break;
      case 'stop':
        if (!cur) return undefined;
        next = appendEvents(cur, [{ type: 'marker', label: 'recording-stop', ts: now, url }], now);
        next = { ...next, recordingSince: undefined };
        break;
      case 'pause':
        next = { ...(cur ?? { events: [], updatedAt: now }), paused: true, updatedAt: now };
        break;
      case 'resume':
        next = { ...(cur ?? { events: [], updatedAt: now }), paused: false, updatedAt: now };
        break;
      case 'clear':
        next = {
          events: [],
          updatedAt: now,
          paused: cur?.paused,
          // Clearing during a recording restarts it from now.
          ...(cur?.recordingSince !== undefined ? { recordingSince: now } : {}),
        };
        break;
    }
    await write(tabId, next);
    return next;
  });
  await setStepBadge(tabId, result);
  return result;
}

/** FR-11: "STEP" on the toolbar icon of a tab that is recording steps. */
export async function setStepBadge(tabId: number, b: StepBuffer | undefined): Promise<void> {
  const on = b?.recordingSince !== undefined;
  await chrome.action.setBadgeText({ tabId, text: on ? 'STEP' : '' }).catch(() => undefined);
  if (on) await chrome.action.setBadgeBackgroundColor({ tabId, color: '#3F7414' }).catch(() => undefined);
}

/** Is the content script alive in this tab (i.e. capture is on for the site)? */
async function contentAlive(tabId: number): Promise<boolean> {
  try {
    const r = (await chrome.tabs.sendMessage(tabId, { type: 'STEPS_PING' })) as { ok?: boolean } | undefined;
    return !!r?.ok;
  } catch {
    return false;
  }
}

export async function stepStatus(
  tabId: number,
): Promise<{ status: StepStatus; buffer?: StepBuffer; sitePattern?: string }> {
  const [settings, tab] = await Promise.all([getSettings(), chrome.tabs.get(tabId).catch(() => undefined)]);
  const url = tab?.url ?? '';
  let sitePattern: string | undefined;
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || u.protocol === 'http:') sitePattern = `${u.origin}/*`;
  } catch {
    /* no url (no permission) */
  }
  const alive = await contentAlive(tabId); // also flushes the page's pending batch
  // Give the flushed batch a moment to land.
  if (alive) await new Promise((r) => setTimeout(r, 60));
  const buffer = await serial(tabId, () => read(tabId));
  if (!settings.stepCapture.enabled) return { status: 'disabled', buffer, sitePattern };
  if (alive) return { status: 'on', buffer, sitePattern };
  if (!sitePattern) return { status: url ? 'unsupported' : 'off', buffer, sitePattern };
  // On an allowed site, but the page was open before capture was turned on (or the extension was reloaded).
  const registered = await chrome.scripting
    .getRegisteredContentScripts()
    .then((list) => list.flatMap((c) => c.matches ?? []))
    .catch(() => [] as string[]);
  const allowed = registered.some((p) => matchesPattern(p, url));
  return { status: allowed ? 'reload' : 'off', buffer, sitePattern };
}

/** Chrome match pattern test (scheme://host/path with * wildcards). */
export function matchesPattern(pattern: string, url: string): boolean {
  if (pattern === '<all_urls>') return /^(https?|file):/.test(url);
  const m = /^(\*|https?|file):\/\/([^/]*)(\/.*)$/.exec(pattern);
  if (!m) return false;
  const [, scheme, host, path] = m;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (scheme === '*' ? !/^https?:$/.test(u.protocol) : u.protocol !== `${scheme}:`) return false;
  const h = host!;
  const hostOk =
    h === '*' ||
    (h.startsWith('*.')
      ? u.hostname === h.slice(2) || u.hostname.endsWith(h.slice(1))
      : u.hostname === h.split(':')[0]);
  if (!hostOk) return false;
  const re = new RegExp(
    '^' +
      path!
        .split('*')
        .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*') +
      '$',
  );
  return re.test(u.pathname + u.search);
}

/** Turn step capture on for a site the tester granted from the panel, and start it in the open tab now. */
export async function enableStepSite(tabId: number, pattern: string): Promise<void> {
  const settings = await getSettings();
  if (!settings.stepCapture.extraSites.includes(pattern))
    await saveSettings({
      ...settings,
      stepCapture: { enabled: true, extraSites: [...settings.stepCapture.extraSites, pattern] },
    });
  else if (!settings.stepCapture.enabled)
    await saveSettings({ ...settings, stepCapture: { ...settings.stepCapture, enabled: true } });
  await syncContentScripts(await listProfiles());
  if (await contentAlive(tabId)) return;
  // Registered scripts start on the next page load; inject into the open page so capture starts right away.
  await chrome.scripting
    .executeScript({ target: { tabId }, files: ['content/main-world.js'], world: 'MAIN' })
    .catch(() => undefined);
  await chrome.scripting
    .executeScript({ target: { tabId }, files: ['content/index.js'] })
    .catch(() => undefined);
}

/** Drop a closed tab's buffer (NFR-6). */
export async function forgetTab(tabId: number): Promise<void> {
  queues.delete(tabId);
  await chrome.storage.session.remove(stepsKey(tabId)).catch(() => undefined);
}

/** Remove every buffer (e.g. step capture turned off). */
export async function clearAllStepBuffers(): Promise<void> {
  const all = await chrome.storage.session.get(null);
  await chrome.storage.session.remove(Object.keys(all).filter((k) => k.startsWith(STEPS_KEY_PREFIX)));
}
