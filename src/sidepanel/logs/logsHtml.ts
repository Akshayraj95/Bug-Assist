// logs.html: one self-contained page attached to the Jira bug — the report, the screenshots or recording, and a
// merged timeline of console, network and actions (click a line to jump the video there). No network access,
// no external files; all values were masked in the browser before they were recorded.
import template from './viewer.html?raw';
import type { BugDraft, PageContext, RecordingMeta } from '@/shared/types';
import type { TimelineEntry } from '@/shared/logs';
import { formatEnvironment } from '@/shared/util';

export interface LogsHtmlInput {
  title: string;
  draft?: BugDraft;
  pageContext?: PageContext;
  entries: TimelineEntry[];
  recording?: RecordingMeta;
  /** Recording as a data URL, when small enough to embed. */
  videoDataUrl?: string;
  screenshots?: string[];
  generatedAt?: number;
}

/** Keep logs.html well under Jira's attachment limit (10 MB). */
export const LOGS_HTML_LIMITS = { videoBytes: 6 * 1024 * 1024, screenshotsBytes: 2.5 * 1024 * 1024 } as const;

export function logsHtml(i: LogsHtmlInput): string {
  const d = i.draft;
  const env: [string, string][] = [];
  const ctx = i.pageContext;
  if (ctx) {
    env.push(['Page', ctx.url]);
    for (const line of formatEnvironment(ctx).split('\n')) {
      const m = /^([^:]+):\s*(.+)$/.exec(line.trim());
      if (m && m[1] !== 'URL') env.push([m[1]!, m[2]!]);
    }
  }
  const sections: { heading: string; text?: string; items?: string[]; ordered?: boolean }[] = [];
  if (d) {
    if (d.issueDescription?.trim()) sections.push({ heading: 'Issue', text: d.issueDescription });
    if (d.preconditions.length) sections.push({ heading: 'Preconditions', items: d.preconditions });
    if (d.stepsToReproduce.length)
      sections.push({ heading: 'Steps to reproduce', items: d.stepsToReproduce, ordered: true });
    if (d.expectedResult) sections.push({ heading: 'Expected result', text: d.expectedResult });
    if (d.actualResult) sections.push({ heading: 'Actual result', text: d.actualResult });
    if (d.additionalNotes?.trim()) sections.push({ heading: 'Additional notes', text: d.additionalNotes });
  }
  const data = {
    title: i.title,
    generatedAt: i.generatedAt ?? Date.now(),
    env,
    sections,
    entries: i.entries,
    ...(i.recording
      ? {
          videoStart: Date.parse(i.recording.recordedAt),
          video: {
            name: i.recording.fileName,
            mime: i.recording.mimeType,
            durationMs: i.recording.durationMs,
            ...(i.videoDataUrl ? { src: i.videoDataUrl } : {}),
          },
        }
      : {}),
    screenshots: i.screenshots ?? [],
  };
  // JSON inside <script>: escape "<" so no value can close the tag or open a comment.
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return template.replace('__RBA_DATA__', () => json);
}

/** UTF-8 text → base64 (Jira attachments are sent as base64). */
export function textToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** A screenshot shrunk to a JPEG for embedding (max 1600 px wide). */
export async function shrinkForEmbed(pngDataUrl: string, maxW = 1600, quality = 0.82): Promise<string> {
  const b64 = pngDataUrl.slice(pngDataUrl.indexOf(',') + 1);
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const blob = new Blob([bytes], { type: 'image/png' });
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxW / bmp.width);
  const c = new OffscreenCanvas(Math.round(bmp.width * scale), Math.round(bmp.height * scale));
  const g = c.getContext('2d');
  if (!g) return pngDataUrl;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  const out = await c.convertToBlob({ type: 'image/jpeg', quality });
  return blobToDataUrl(out);
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}
