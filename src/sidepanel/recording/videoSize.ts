// Frame size of a saved screen recording, read from its metadata by the browser. Jira needs it (with the width)
// to show the embedded player at the right shape under Actual Result.
import { getBlob } from '@/shared/blobStore';
import type { MediaSize } from '@/shared/mediaSize';

export async function videoSize(blobKey: string, timeoutMs = 4000): Promise<MediaSize | undefined> {
  const blob = await getBlob(blobKey).catch(() => undefined);
  if (!blob) return undefined;
  const url = URL.createObjectURL(blob);
  const v = document.createElement('video');
  v.preload = 'metadata';
  v.muted = true;
  try {
    return await new Promise<MediaSize | undefined>((resolve) => {
      const done = () =>
        resolve(v.videoWidth && v.videoHeight ? { width: v.videoWidth, height: v.videoHeight } : undefined);
      const t = setTimeout(() => resolve(undefined), timeoutMs);
      v.onloadedmetadata = () => {
        clearTimeout(t);
        done();
      };
      v.onerror = () => {
        clearTimeout(t);
        resolve(undefined);
      };
      v.src = url;
    });
  } finally {
    v.removeAttribute('src');
    v.load();
    URL.revokeObjectURL(url);
  }
}
