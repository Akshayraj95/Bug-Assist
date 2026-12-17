// "Steps" card: the navigation trail recorded on this tab (FR-10..19). Testers start/stop a clean recording, pause or
// clear capture, choose the first step ("Start here"), exclude noise, and see errors under the step they followed.
import { useState } from 'react';
import { send, errorMessage } from '../bridge';
import { useStore } from '../store';
import { Section } from '../components/Fields';
import { Banner } from '../components/Banner';
import { Icon, Spinner } from '../components/Icon';
import {
  pageName,
  routePattern,
  scrubText,
  routeOf,
  selectedSteps,
  startIndex,
  trailWarnings,
  type StepSelection,
} from '@/shared/steps';
import type { StepTrailState } from './useStepTrail';

export function ago(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 && m < 10 ? `${m}m ${s % 60}s` : `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export default function StepsCard({
  st,
  tabUrl,
  onCopyData,
}: {
  st: StepTrailState;
  tabUrl: string;
  /** Copies the AI payload (schemaVersion 1) for the selected steps. */
  onCopyData: () => Promise<void>;
}) {
  const { tabId, session, patchSession, openSettings } = useStore();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [announce, setAnnounce] = useState('');
  const { status, buffer, trail, now } = st;
  const sel: StepSelection = session?.stepSelection ?? { excluded: [] };
  const recording = buffer?.recordingSince !== undefined;
  const paused = !!buffer?.paused;

  let host = '';
  try {
    host = st.sitePattern ? new URL(st.sitePattern.replace(/\/\*$/, '/')).host : new URL(tabUrl).host;
  } catch {
    /* no url */
  }
  const sitePattern = st.sitePattern ?? (/^https?:/.test(tabUrl) ? `${new URL(tabUrl).origin}/*` : undefined);

  async function control(action: 'start' | 'stop' | 'pause' | 'resume' | 'clear') {
    if (tabId === null) return;
    setBusy(true);
    setErr('');
    try {
      await send('STEPS_CONTROL', { tabId, action });
      if (action === 'start' || action === 'clear') patchSession({ stepSelection: undefined });
      setAnnounce(
        {
          start: 'Recording steps. Reproduce the bug, then draft it.',
          stop: 'Step recording stopped.',
          pause: 'Step capture paused.',
          resume: 'Step capture resumed.',
          clear: 'Step history cleared.',
        }[action],
      );
      await st.refresh();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  // Must run inside the click: chrome.permissions.request needs the user gesture.
  function turnOn() {
    if (!sitePattern || tabId === null) return;
    setErr('');
    void chrome.permissions
      .request({ origins: [sitePattern] })
      .then(async (granted) => {
        if (!granted) {
          setErr('Access was not granted, so steps are not recorded on this site.');
          return;
        }
        setBusy(true);
        await send('STEPS_ENABLE_SITE', { tabId, pattern: sitePattern });
        await st.refresh();
        setAnnounce(`Step capture is on for ${host}.`);
      })
      .catch((e: unknown) => setErr(errorMessage(e)))
      .finally(() => setBusy(false));
  }

  const setSel = (next: StepSelection) => patchSession({ stepSelection: next });
  const steps = trail?.steps ?? [];
  const start = trail ? startIndex(trail, sel) : 0;
  const excluded = new Set(sel.excluded);
  const chosen = trail ? selectedSteps(trail, sel) : [];
  const bugPattern = routePattern(scrubText(routeOf(tabUrl)));
  const warn = trail ? trailWarnings(trail, sel, bugPattern) : { notReaching: false, dropped: false };
  const firstTs = buffer?.events[0]?.ts;

  const statusLine =
    status === 'disabled'
      ? 'Step recording is turned off.'
      : status === 'unsupported'
        ? "Steps can't be recorded on this page."
        : status === 'reload'
          ? `Step capture is on for ${host || 'this site'}. Reload the page to start recording.`
          : status === 'off'
            ? `Step capture isn't turned on for ${host || 'this site'}.`
            : paused
              ? 'Capture is paused.'
              : recording
                ? `Recording for ${ago(now - buffer!.recordingSince!)}. Reproduce the bug, then draft it.`
                : steps.length && firstTs
                  ? `${steps.length} recent step${steps.length > 1 ? 's' : ''} captured over the last ${ago(now - firstTs)}.`
                  : 'No steps yet. Use the page and your clicks, typing and page changes appear here.';

  // Numbering follows the selection live (FR-17).
  let n = 0;
  const numberOf = new Map<string, number>();
  steps.forEach((s, i) => {
    if (i >= start && !excluded.has(s.id)) numberOf.set(s.id, ++n);
  });

  return (
    <Section
      title="Steps"
      action={
        recording ? (
          <span className="chip border-rec/40 text-danger">
            <span className="h-2 w-2 animate-pulse rounded-full bg-rec" aria-hidden /> Recording
          </span>
        ) : (
          <span className="text-xs text-fg-muted">Optional</span>
        )
      }
    >
      <p className="text-sm text-fg-muted" role="status">
        {st.loading ? (
          <span className="flex items-center gap-2">
            <Spinner /> Checking…
          </span>
        ) : (
          statusLine
        )}
      </p>

      {status === 'off' && sitePattern && (
        <div className="space-y-1.5">
          <button type="button" className="btn btn-secondary w-full" onClick={turnOn} disabled={busy}>
            <Icon name="route" /> Turn on for {host}
          </button>
          <p className="hint">
            Records what you do on {host} (last 10 minutes) so the AI can write real steps. Passwords and card
            data are never recorded; emails, phone numbers and names are masked.
          </p>
        </div>
      )}
      {status === 'reload' && tabId !== null && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void chrome.tabs.reload(tabId).then(() => setTimeout(() => void st.refresh(), 1500))}
        >
          <Icon name="refresh" /> Reload page
        </button>
      )}
      {status === 'disabled' && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openSettings('general')}>
          Turn on in Settings
        </button>
      )}

      {status === 'on' && (
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void control(recording ? 'stop' : 'start')}
            disabled={busy}
          >
            <Icon name={recording ? 'stop' : 'record'} />{' '}
            {recording ? 'Stop recording' : 'Start recording steps'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void control(paused ? 'resume' : 'pause')}
            disabled={busy}
          >
            <Icon name={paused ? 'play' : 'pause'} /> {paused ? 'Resume capture' : 'Pause capture'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void control('clear')}
            disabled={busy || !buffer?.events.length}
          >
            <Icon name="trash" /> Clear history
          </button>
        </div>
      )}

      {err && <p className="err text-sm">{err}</p>}

      {steps.length > 0 && (
        <>
          {warn.notReaching && (
            <Banner tone="warn" title="These steps don't reach this page">
              The last included step doesn&apos;t open {bugPattern}. Include the step that leads here, or
              choose an earlier start.
            </Banner>
          )}
          {warn.dropped && (
            <Banner tone="info" title="Older history was dropped">
              Only the last 10 minutes are kept. Use <em>Start recording steps</em> before reproducing a long
              flow.
            </Banner>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-medium">
              Using {chosen.length} of {steps.length} steps
            </p>
            <span className="flex gap-1.5">
              {(sel.startId || sel.excluded.length > 0) && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSel({ excluded: [] })}
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={!chosen.length}
                onClick={() =>
                  void onCopyData()
                    .then(() => setAnnounce('Report data copied.'))
                    .catch((e: unknown) => setErr(errorMessage(e)))
                }
              >
                <Icon name="copy" /> Copy report data
              </button>
            </span>
          </div>

          <ol
            className="max-h-[420px] space-y-0 overflow-y-auto rounded-lg border border-line"
            aria-label="Recorded steps"
            tabIndex={0}
          >
            {steps.map((s, i) => {
              const before = i < start;
              const out = excluded.has(s.id);
              const num = numberOf.get(s.id);
              const newPage = i === 0 || steps[i - 1]!.page !== s.page;
              return (
                <li key={s.id} className={before ? 'opacity-55' : ''}>
                  {newPage && (
                    <div className="flex items-start gap-2 border-b border-line bg-surface-2 px-3 py-2">
                      <Icon name="pin" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold">{pageName(s.page)} page</p>
                        <p className="break-all text-[11px] text-fg-muted">
                          {s.page}
                          {s.pageTitle && <> · {s.pageTitle}</>}
                        </p>
                      </div>
                    </div>
                  )}
                  <div
                    className={`flex gap-2 border-b border-line px-3 py-2 ${
                      before ? 'border-l-2 border-l-line border-dashed' : ''
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-5 min-w-5 shrink-0 items-center justify-center rounded-sm px-1 text-[11px] font-semibold ${
                        num ? 'bg-ink text-on-ink' : 'border border-line-strong text-fg-muted'
                      }`}
                      aria-hidden
                    >
                      {num ?? '–'}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className={`break-words text-[13px] ${out ? 'text-fg-muted line-through' : ''}`}>
                        {s.action}
                      </p>
                      <p className="text-xs text-fg-muted">
                        {ago(now - s.ts)} ago
                        {s.leadsTo && s.leadsTo !== s.page && s.kind !== 'back' && (
                          <span className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-primary-soft px-2 py-px font-medium text-primary">
                            → opens the {pageName(s.leadsTo)} page
                          </span>
                        )}
                      </p>
                      {s.evidence.length > 0 && (
                        <ul className="flex flex-wrap gap-1">
                          {s.evidence.map((e, k) => (
                            <li
                              key={k}
                              className="rounded-sm border border-danger-line bg-danger-soft px-1.5 py-0.5 text-[11px] text-danger"
                            >
                              {e.text}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        <button
                          type="button"
                          className="text-xs font-medium text-primary underline underline-offset-2 disabled:text-fg-muted disabled:no-underline"
                          disabled={i === start}
                          aria-pressed={i === start}
                          onClick={() => {
                            setSel({ ...sel, startId: s.id });
                            setAnnounce(`Steps now start at: ${s.action}.`);
                          }}
                        >
                          {i === start ? 'First step' : 'Start here'}
                        </button>
                        <label className="flex items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            className="check"
                            checked={!out}
                            disabled={before}
                            onChange={(e) =>
                              setSel({
                                ...sel,
                                excluded: e.target.checked
                                  ? sel.excluded.filter((x) => x !== s.id)
                                  : [...sel.excluded, s.id],
                              })
                            }
                          />
                          Include
                          <span className="sr-only">: {s.action}</span>
                        </label>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
    </Section>
  );
}
