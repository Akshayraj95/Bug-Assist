// FR-19 / NFR-3: in-progress drafts live in chrome.storage.session, one per tab (the side panel is opened per tab).
import { draftKey } from '@/shared/constants';
import type { SessionDraft } from '@/shared/types';
import { getItem, removeItem, setItem } from './kv';

export const sessionKey = (tabId: number) => draftKey(tabId);

export async function getSessionDraft(tabId: number): Promise<SessionDraft | undefined> {
  return getItem<SessionDraft>('session', sessionKey(tabId));
}
export async function saveSessionDraft(d: SessionDraft): Promise<void> {
  await setItem('session', sessionKey(d.tabId), { ...d, updatedAt: Date.now() });
}
export async function clearSessionDraft(tabId: number): Promise<void> {
  await removeItem('session', sessionKey(tabId));
}
