// Zustand store for the panel. chrome.storage is the source of truth (session draft per tab).
import { create } from 'zustand';
import type { SecretsStatus } from '@/shared/messages';
import type { AppProfile, RecentUsage, SessionDraft, Settings } from '@/shared/types';
import { draftKey, legacyDraftKey, STORAGE_KEYS, windowDraftKey } from '@/shared/constants';
import { send } from './bridge';
import { deleteBlob } from '@/shared/blobStore';
import { dropShot, migrateLegacyShot } from './shots';

export type View = 'main' | 'logs' | 'issues' | 'settings';

interface State {
  ready: boolean;
  view: View;
  tabId: number | null;
  windowId: number | null;
  tabUrl: string;
  session: SessionDraft | null;
  settings: Settings | null;
  profiles: AppProfile[];
  secrets: SecretsStatus | null;
  recent: RecentUsage;
  unlockOpen: boolean;
  /** True while a screen recording runs: the panel stays bound to its tab. */
  recordingActive: boolean;
  settingsTab: 'general' | 'preferences' | 'profiles';
  openSettings(tab?: 'general' | 'profiles'): void;
  setView(v: View): void;
  setUnlockOpen(v: boolean): void;
  setTab(tabId: number, windowId: number, url: string): Promise<void>;
  patchSession(patch: Partial<SessionDraft> | ((s: SessionDraft) => Partial<SessionDraft>)): void;
  resetSession(): Promise<void>;
  refreshSettings(): Promise<void>;
  refreshProfiles(): Promise<void>;
  refreshSecrets(): Promise<void>;
  refreshRecent(): Promise<void>;
}

const keyOf = (s: Pick<SessionDraft, 'tabId'>) => draftKey(s.tabId);

export function newSession(tabId: number, windowId?: number): SessionDraft {
  return {
    tabId,
    ...(windowId !== undefined ? { windowId } : {}),
    stage: 'capture',
    testerNote: '',
    jira: { customFields: {} },
    openedAt: Date.now(),
    updatedAt: Date.now(),
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
async function persist(s: SessionDraft) {
  try {
    await chrome.storage.session.set({ [keyOf(s)]: s });
  } catch {
    // Quota: drop other tabs' drafts and retry once (NFR-3 for the active tab).
    const all = await chrome.storage.session.get(null);
    const others = Object.keys(all).filter(
      (k) => k.startsWith(STORAGE_KEYS.sessionDraftPrefix) && k !== keyOf(s),
    );
    await chrome.storage.session.remove(others);
    try {
      await chrome.storage.session.set({ [keyOf(s)]: s });
    } catch {
      await chrome.storage.session.set({ [keyOf(s)]: { ...s, screenshotPng: undefined } });
    }
  }
}

export const useStore = create<State>((set, get) => ({
  ready: false,
  view: 'main',
  tabId: null,
  windowId: null,
  tabUrl: '',
  session: null,
  settings: null,
  profiles: [],
  secrets: null,
  recent: { assignees: [], stories: [] },
  unlockOpen: false,
  recordingActive: false,
  settingsTab: 'general',
  openSettings: (tab) => set({ view: 'settings', ...(tab ? { settingsTab: tab } : {}) }),
  setView: (view) => set({ view }),
  setUnlockOpen: (unlockOpen) => set({ unlockOpen }),
  async setTab(tabId, windowId, url) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      const cur = get().session;
      if (cur) await persist(cur);
    }
    // Same tab: keep the bug in progress (screenshots, recording, note).
    const cur = get().session;
    if (cur && cur.tabId === tabId) {
      const next = { ...cur, windowId };
      set({ tabId, windowId, tabUrl: url, session: next, ready: true });
      await persist(next);
      return;
    }
    const k = draftKey(tabId);
    const r = await chrome.storage.session.get([k, windowDraftKey(windowId), legacyDraftKey(tabId)]);
    let existing = r[k] as SessionDraft | undefined;
    // Drafts from older versions: per window (0.9.3+, taken over by the tab it was last on) or per tab.
    const fromWindow = r[windowDraftKey(windowId)] as SessionDraft | undefined;
    const old = !existing && fromWindow?.tabId === tabId ? windowDraftKey(windowId) : legacyDraftKey(tabId);
    if (!existing && r[old]) {
      existing = r[old] as SessionDraft;
      await chrome.storage.session.remove(old);
    }
    if (existing) existing = { ...existing, tabId, windowId };
    if (existing?.screenshotPng) existing = await migrateLegacyShot(existing).catch(() => existing);
    if (existing) await persist(existing);
    set({ tabId, windowId, tabUrl: url, session: existing ?? newSession(tabId, windowId), ready: true });
  },
  patchSession(patch) {
    const cur = get().session;
    if (!cur) return;
    const p = typeof patch === 'function' ? patch(cur) : patch;
    const next = { ...cur, ...p, updatedAt: Date.now() };
    set({ session: next });
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void persist(get().session ?? next);
    }, 300);
  },
  async resetSession() {
    const { tabId, windowId, session } = get();
    if (tabId === null) return;
    if (session?.recording) await deleteBlob(session.recording.blobKey).catch(() => undefined);
    for (const shot of session?.screenshots ?? []) await dropShot(shot.blobKey);
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    const fresh = { ...newSession(tabId, windowId ?? undefined), autoCaptured: true };
    await chrome.storage.session.set({ [keyOf(fresh)]: fresh });
    set({ session: fresh });
  },
  async refreshSettings() {
    set({ settings: await send('SETTINGS_GET', {}) });
  },
  async refreshProfiles() {
    set({ profiles: await send('PROFILES_LIST', {}) });
  },
  async refreshSecrets() {
    set({ secrets: await send('SECRETS_STATUS', {}) });
  },
  async refreshRecent() {
    set({ recent: await send('RECENT_GET', {}) });
  },
}));
