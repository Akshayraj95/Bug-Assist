// "Log attachments" on the Review screen: logs.html with the console / network / actions counts, an on/off switch
// (on by default) and a Download button to open the same file locally.
import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { errorMessage } from '../bridge';
import { Icon, Spinner } from '../components/Icon';
import { flattenAll } from '../shots';
import { flatten } from '../annotate/flatten';
import type { BugDraft, SessionDraft } from '@/shared/types';
import type { TimelineEntry } from '@/shared/logs';
import { buildLogsHtml, collectTimeline } from './attach';

export function LogsAttachment({ session, draft }: { session: SessionDraft; draft: BugDraft }) {
  const { patchSession } = useStore();
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const on = session.attachLogs !== false;

  useEffect(() => {
    let alive = true;
    void collectTimeline(session.tabId).then((e) => alive && setEntries(e));
    return () => {
      alive = false;
    };
  }, [session.tabId]);

  const c = entries ?? [];
  const consoleN = c.filter((e) => e.kind === 'console').length;
  const errN = c.filter((e) => e.kind === 'console' && e.level === 'error').length;
  const netN = c.filter((e) => e.kind === 'network').length;
  const actN = c.filter((e) => e.kind === 'action').length;

  if (entries !== null && entries.length === 0)
    return (
      <div>
        <p className="label">Log attachments</p>
        <p className="hint">
          No console, network or action logs were recorded on this page, so logs.html isn’t attached.
        </p>
      </div>
    );

  async function download() {
    setBusy(true);
    setErr('');
    try {
      const flat = await flattenAll(session.screenshots ?? [], flatten);
      const html = await buildLogsHtml(session, draft, flat);
      const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'logs.html';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p className="label">Log attachments</p>
      <div className="flex items-center gap-3 rounded-lg border border-line px-3 py-2.5">
        <Icon name="activity" className="h-5 w-5 shrink-0 text-fg-muted" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold">logs.html</p>
          <p className="truncate text-xs text-fg-muted">
            {entries === null
              ? 'Counting…'
              : `Console ${consoleN}${errN ? ` (${errN} err)` : ''} · Network ${netN} · Actions ${actN}`}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm"
          onClick={() => void download()}
          disabled={busy}
          aria-label="Download logs.html"
          title="Download logs.html"
        >
          {busy ? <Spinner /> : <Icon name="download" />}
        </button>
        <label className="switch">
          <input
            type="checkbox"
            role="switch"
            checked={on}
            onChange={(e) => patchSession({ attachLogs: e.target.checked })}
          />
          <span className="sr-only">Attach logs.html to the Jira bug</span>
          <span className="switch-track" aria-hidden />
        </label>
      </div>
      <p className="hint mt-1">
        One page with the report and a timeline of console, network and your actions. Open it in any browser;
        with a recording, clicking a line jumps the video there.
      </p>
      {err && <p className="err mt-1">{err}</p>}
    </div>
  );
}
