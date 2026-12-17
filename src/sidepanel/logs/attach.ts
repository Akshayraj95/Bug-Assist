// Builds logs.html for the bug in progress from the tab's live logs, its step events, the screenshots and the
// screen recording (embedded when small enough; otherwise the viewer offers to open the attached file).
import { send } from '../bridge';
import { actionsFromSteps, mergeTimeline, type TimelineEntry } from '@/shared/logs';
import { getBlob } from '@/shared/blobStore';
import type { BugDraft, SessionDraft } from '@/shared/types';
import { blobToDataUrl, LOGS_HTML_LIMITS, logsHtml, shrinkForEmbed } from './logsHtml';

export async function collectTimeline(tabId: number): Promise<TimelineEntry[]> {
  const [l, s] = await Promise.all([
    send('LOGS_GET', { tabId }).catch(() => ({ logs: undefined })),
    send('STEPS_GET', { tabId }).catch(() => ({ buffer: undefined })),
  ]);
  return mergeTimeline(l.logs, actionsFromSteps(s.buffer?.events ?? []));
}

export async function buildLogsHtml(
  session: SessionDraft,
  draft: BugDraft | undefined,
  flatPngs: string[],
): Promise<string> {
  const entries = await collectTimeline(session.tabId);
  // Nothing was recorded on this page: no logs.html (the screenshots and recording are attached anyway).
  if (!entries.length) return '';
  const shots: string[] = [];
  let used = 0;
  for (const png of flatPngs.slice(0, 4)) {
    const small = await shrinkForEmbed(png).catch(() => '');
    if (!small || used + small.length > LOGS_HTML_LIMITS.screenshotsBytes * 1.37) break;
    used += small.length;
    shots.push(small);
  }
  const rec = session.recording;
  let videoDataUrl: string | undefined;
  if (rec && rec.size <= LOGS_HTML_LIMITS.videoBytes) {
    const blob = await getBlob(rec.blobKey).catch(() => undefined);
    if (blob) videoDataUrl = await blobToDataUrl(blob);
  }
  return logsHtml({
    title: draft?.summary || session.testerNote || 'Bug report',
    draft,
    pageContext: session.pageContext,
    entries,
    recording: rec,
    videoDataUrl,
    screenshots: shots,
  });
}
