// IndexedDB store for large binary evidence (screen recordings). Shared by the side panel (writes) and the
// service worker (reads for upload) — both run on the extension origin. Never chrome.storage.sync.
const DB = 'ai-bug-reporter';
const STORE = 'blobs';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(req.result);
      t.onerror = () => reject(t.error ?? req.error);
      t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    db.close();
  }
}

export const putBlob = (key: string, blob: Blob) =>
  tx('readwrite', (s) => s.put(blob, key)).then(() => undefined);
export const getBlob = (key: string) =>
  tx<Blob | undefined>('readonly', (s) => s.get(key) as IDBRequest<Blob | undefined>);
export const deleteBlob = (key: string) => tx('readwrite', (s) => s.delete(key)).then(() => undefined);
export const clearBlobs = () => tx('readwrite', (s) => s.clear()).then(() => undefined);
