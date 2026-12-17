// Pure helpers for recordings — unit tested.

/** Preferred container: MP4 (plays inline in Jira) when Chrome supports it, else WebM. */
export function pickMimeType(isSupported: (t: string) => boolean): string {
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return candidates.find((c) => isSupported(c)) ?? 'video/webm';
}

export function extensionFor(mime: string): 'mp4' | 'webm' {
  return mime.startsWith('video/mp4') ? 'mp4' : 'webm';
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(s).padStart(2, '0')}`;
}

/** Spoken form for screen readers, e.g. "1 minute 5 seconds". */
export function spokenDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  const parts = [];
  if (m) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
  parts.push(`${s} second${s === 1 ? '' : 's'}`);
  return parts.join(' ');
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function recordingFileName(recordedAt: string, mime: string): string {
  return `recording-${recordedAt.slice(0, 19).replace(/[:T]/g, '-')}.${extensionFor(mime)}`;
}

export function surfaceLabel(s: string): string {
  return s === 'browser' ? 'Tab' : s === 'window' ? 'Window' : s === 'monitor' ? 'Entire screen' : 'Screen';
}

/** Elapsed recording time excluding paused spans. */
export function elapsedMs(
  startedAt: number,
  pausedTotal: number,
  pausedAt: number | null,
  now: number,
): number {
  return Math.max(0, (pausedAt ?? now) - startedAt - pausedTotal);
}
