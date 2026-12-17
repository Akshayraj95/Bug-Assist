// Happy path step 8: issue key link, Copy link, File another bug.
import { useState } from 'react';
import { useStore } from '../store';
import { Icon } from '../components/Icon';

export default function Success() {
  const { session, resetSession } = useStore();
  const [copied, setCopied] = useState(false);
  const r = session?.submitResult;
  if (!r?.issueKey) return null;
  return (
    <div className="card space-y-4 py-8 text-center" role="status">
      <span
        className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success"
        aria-hidden
      >
        <Icon name="check" className="h-6 w-6" />
      </span>
      <div className="space-y-1">
        <p className="text-base font-semibold">Bug created in Jira</p>
        <a
          href={r.issueUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-mono text-xl font-bold"
        >
          {r.issueKey}
          <Icon name="external" className="h-4 w-4" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        {(r as { embedded?: boolean }).embedded ? (
          <p className="hint">
            {session?.recording ? 'Screenshots and the screen recording are' : 'Screenshots are'} shown under
            Actual Result.
          </p>
        ) : (
          session?.recording && <p className="hint">Screenshot and screen recording attached.</p>
        )}
        {r.steps.attach.status === 'ok' && r.steps.attach.message && (
          <p className="mx-auto max-w-sm text-xs text-warn">{r.steps.attach.message}</p>
        )}
      </div>
      <div className="flex justify-center gap-2">
        <button
          className="btn btn-secondary"
          onClick={() => {
            void navigator.clipboard.writeText(r.issueUrl ?? r.issueKey!).then(() => setCopied(true));
          }}
        >
          <Icon name={copied ? 'check' : 'copy'} />
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <button className="btn btn-primary" onClick={() => void resetSession()}>
          <Icon name="plus" /> File another bug
        </button>
      </div>
      <p className="sr-only" aria-live="polite">
        {copied ? `Link to ${r.issueKey} copied to clipboard` : ''}
      </p>
    </div>
  );
}
