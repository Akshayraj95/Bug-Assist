// FR-19 / NFR-3: in-progress drafts live in chrome.storage.session, one per browser window (the side panel is per
// window, so switching tabs keeps the bug in progress).
import { draftKey } from '@/shared/constants';
import type { SessionDraft } from '@/shared/types';
import { getItem, removeItem, setItem } from './kv';

export const sessionKey = (windowId: number) => draftKey(windowId);

export async function getSessionDraft(windowId: number): Promise<SessionDraft | undefined> {
  return getItem<SessionDraft>('session', sessionKey(windowId));
}
export async function saveSessionDraft(d: SessionDraft & { windowId: number }): Promise<void> {
  await setItem('session', sessionKey(d.windowId), { ...d, updatedAt: Date.now() });
}
export async function clearSessionDraft(windowId: number): Promise<void> {
  await removeItem('session', sessionKey(windowId));
}
