// Multiple screenshots per bug. Images are stored in IndexedDB (chrome.storage.session has a 10 MB quota, which a
// few full-HD PNGs would exhaust); the session keeps only ids, annotations and metadata.
import { useEffect, useState } from 'react';
import { deleteBlob, getBlob, putBlob } from '@/shared/blobStore';
import type { PageContext, Screenshot, SessionDraft } from '@/shared/types';
import type { Shape } from './annotate/types';

export const MAX_SHOTS = 10;

const urls = new Map<string, string>();

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head = '', data = ''] = dataUrl.split(',', 2);
  const mime = /^data:([^;]+)/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** screenshot-2026-11-30-10-15-02.png, or screenshot-2-of-3-… when there are several. */
export function screenshotFileName(capturedAt: string, index: number, total: number): string {
  const ts = capturedAt.slice(0, 19).replace(/[:T]/g, '-');
  return total > 1 ? `screenshot-${index + 1}-of-${total}-${ts}.png` : `screenshot-${ts}.png`;
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('Could not read screenshot'));
    r.readAsDataURL(b);
  });
}

/** Store a captured PNG and return its screenshot record. */
export async function storeShot(tabId: number, pngDataUrl: string, ctx?: PageContext): Promise<Screenshot> {
  const id = crypto.randomUUID();
  const blobKey = `shot:${tabId}:${id}`;
  const blob = dataUrlToBlob(pngDataUrl);
  await putBlob(blobKey, blob);
  urls.set(blobKey, URL.createObjectURL(blob));
  return {
    id,
    blobKey,
    annotationsJson: '[]',
    capturedAt: ctx?.capturedAt ?? new Date().toISOString(),
    pageUrl: ctx?.url,
    pageTitle: ctx?.title,
  };
}

/** Object URL for a stored screenshot (cached for the panel's lifetime). */
export async function shotUrl(blobKey: string): Promise<string | undefined> {
  const hit = urls.get(blobKey);
  if (hit) return hit;
  const b = await getBlob(blobKey).catch(() => undefined);
  if (!b) return undefined;
  const u = URL.createObjectURL(b);
  urls.set(blobKey, u);
  return u;
}

export async function shotDataUrl(blobKey: string): Promise<string | undefined> {
  const b = await getBlob(blobKey).catch(() => undefined);
  return b ? blobToDataUrl(b) : undefined;
}

export async function dropShot(blobKey: string): Promise<void> {
  const u = urls.get(blobKey);
  if (u) URL.revokeObjectURL(u);
  urls.delete(blobKey);
  await deleteBlob(blobKey).catch(() => undefined);
}

export function useShotUrl(blobKey: string | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(blobKey ? urls.get(blobKey) : undefined);
  useEffect(() => {
    let alive = true;
    if (!blobKey) {
      setUrl(undefined);
      return;
    }
    setUrl(urls.get(blobKey));
    void shotUrl(blobKey).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [blobKey]);
  return url;
}

export const shapesOf = (s: Screenshot): Shape[] => {
  try {
    return JSON.parse(s.annotationsJson || '[]') as Shape[];
  } catch {
    return [];
  }
};

export const shotsOf = (s: SessionDraft | null | undefined): Screenshot[] => s?.screenshots ?? [];

/** v0.7 drafts kept one screenshot as a data URL in session storage: move it to IndexedDB. */
export async function migrateLegacyShot(s: SessionDraft): Promise<SessionDraft> {
  if (!s.screenshotPng) return s;
  const shot = await storeShot(s.tabId, s.screenshotPng, s.pageContext);
  shot.annotationsJson = s.annotationsJson ?? '[]';
  return {
    ...s,
    screenshots: [...(s.screenshots ?? []), shot],
    activeShotId: shot.id,
    screenshotPng: undefined,
    annotationsJson: undefined,
  };
}

/** Flatten each screenshot with its annotations into PNG data URLs (in order). */
export async function flattenAll(
  shots: Screenshot[],
  flatten: (src: string, shapes: Shape[]) => Promise<string>,
): Promise<string[]> {
  const out: string[] = [];
  for (const s of shots) {
    const u = await shotUrl(s.blobKey);
    if (u) out.push(await flatten(u, shapesOf(s)));
  }
  return out;
}
