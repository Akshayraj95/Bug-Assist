// Thin typed wrapper over chrome.storage. Never uses chrome.storage.sync (PRD storage rules).
export type Area = 'local' | 'session';

export async function getItem<T>(area: Area, key: string): Promise<T | undefined> {
  const r = await chrome.storage[area].get(key);
  return r[key] as T | undefined;
}
export async function setItem(area: Area, key: string, value: unknown): Promise<void> {
  await chrome.storage[area].set({ [key]: value });
}
export async function removeItem(area: Area, key: string): Promise<void> {
  await chrome.storage[area].remove(key);
}
