// Recorder window: shows Chrome's tab/window/screen picker, owns the MediaRecorder, then minimises itself so the
// side panel can close (keeping it out of window and screen recordings). Controlled by the panel via the SW.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../sidepanel/index.css';
import { Icon, Spinner } from '../sidepanel/components/Icon';
import { putBlob } from '@/shared/blobStore';
import { parseRecorderUrl, type RecEvent, type RecorderCommand } from '@/shared/recording';
import { chooseSource, RecorderError, StreamRecorder } from '../sidepanel/recording/recorder';
import {
  elapsedMs,
  formatDuration,
  recordingFileName,
  spokenDuration,
  surfaceLabel,
} from '../sidepanel/recording/format';

const opts = parseRecorderUrl(location.search);
const emit = (e: RecEvent) => chrome.runtime.sendMessage(e).catch(() => undefined);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let pickerShown = false; // guard against effects running twice (React StrictMode in dev)

type Phase = 'picking' | 'recording' | 'paused' | 'saving' | 'done' | 'error';

function Recorder() {
  const [phase, setPhase] = useState<Phase>('picking');
  const [surface, setSurface] = useState('unknown');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const rec = useRef<StreamRecorder | null>(null);
  /** Browser window of the tab being reported — where the side panel reopens after recording. */
  const targetWindow = useRef<number | undefined>(undefined);
  const panelOpened = useRef(false);
  const stopping = useRef(false);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    void chrome.tabs
      .get(opts.tabId)
      .then((t) => (targetWindow.current = t.windowId))
      .catch(() => undefined);
  }, []);

  /**
   * Reopen R.Bug Assist's side panel. Chrome only allows this during a user gesture (a click or a shortcut), so call it
   * synchronously from the click handler — never after an await.
   */
  const openPanel = (): Promise<boolean> => {
    const windowId = targetWindow.current;
    if (windowId === undefined) return Promise.resolve(false);
    return chrome.sidePanel.open({ windowId }).then(
      () => (panelOpened.current = true),
      () => false,
    );
  };
  const t = useRef({ startedAt: 0, pausedTotal: 0, pausedAt: null as number | null });

  useEffect(() => {
    let cancelled = false;
    if (pickerShown) return;
    pickerShown = true;
    void (async () => {
      try {
        const source = await chooseSource(opts.systemAudio);
        const r = new StreamRecorder({
          mic: opts.mic,
          systemAudio: opts.systemAudio,
          onStop: async ({ blob, mimeType, surface: s, hasAudio }) => {
            setPhase('saving');
            void emit({ type: 'REC_EVENT', event: 'saving' });
            const tm = t.current;
            const durationMs = elapsedMs(tm.startedAt, tm.pausedTotal, tm.pausedAt, Date.now());
            const recordedAt = new Date(tm.startedAt).toISOString();
            const blobKey = `rec:${opts.tabId}:${tm.startedAt}`;
            try {
              await putBlob(blobKey, blob);
              await emit({
                type: 'REC_EVENT',
                event: 'saved',
                tabId: opts.tabId,
                meta: {
                  blobKey,
                  fileName: recordingFileName(recordedAt, mimeType),
                  mimeType,
                  size: blob.size,
                  durationMs,
                  surface: (['browser', 'window', 'monitor'].includes(s) ? s : 'unknown') as 'browser',
                  hasAudio,
                  recordedAt,
                },
              });
              setPhase('done');
              // Stopped from the panel, the shortcut or this window's Stop button: the panel is already open.
              if (panelOpened.current || (await openPanel())) {
                setTimeout(() => window.close(), 300);
                return;
              }
              // Stopped with Chrome's "Stop sharing" bar: Chrome won't let an extension open its panel without a
              // click, so bring this window forward with a one-click "Open R.Bug Assist" button.
              const win = await chrome.windows.getCurrent();
              if (win.id !== undefined)
                await chrome.windows
                  .update(win.id, { state: 'normal', focused: true, drawAttention: true })
                  .catch(() => undefined);
            } catch (e) {
              fail(`Could not save the recording: ${String(e)}`, 'failed');
            }
          },
          onError: (e) => fail(e.message, e.code),
        });
        const s = await r.open(source);
        if (cancelled) {
          r.stop();
          return;
        }
        rec.current = r;
        setSurface(s);
        // Get out of the way first, so this window and the side panel never appear in the video.
        const win = await chrome.windows.getCurrent();
        if (win.id !== undefined && s !== 'browser')
          await chrome.windows.update(win.id, { state: 'minimized' }).catch(() => undefined);
        await wait(opts.hidePanel && s !== 'browser' ? 700 : 150);
        t.current = { startedAt: Date.now(), pausedTotal: 0, pausedAt: null };
        r.begin();
        setPhase('recording');
        void emit({ type: 'REC_EVENT', event: 'started', startedAt: t.current.startedAt, surface: s });
      } catch (e) {
        const re = e instanceof RecorderError ? e : new RecorderError(String(e), 'failed');
        fail(re.message, re.code);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function fail(message: string, code: string) {
    setError(message);
    setPhase('error');
    void emit({ type: 'REC_EVENT', event: 'error', message, code }).then(() => {
      if (code === 'cancelled') window.close();
    });
  }

  function pause() {
    if (!rec.current || t.current.pausedAt || stopping.current) return;
    rec.current.pause();
    t.current.pausedAt = Date.now();
    setPhase('paused');
    void emit({ type: 'REC_EVENT', event: 'paused', at: t.current.pausedAt });
  }
  async function resume(delayMs = 0) {
    if (delayMs) await wait(delayMs);
    const tm = t.current;
    if (!rec.current || !tm.pausedAt || stopping.current) return;
    const at = Date.now();
    tm.pausedTotal += at - tm.pausedAt;
    tm.pausedAt = null;
    rec.current.resume();
    setPhase('recording');
    void emit({ type: 'REC_EVENT', event: 'resumed', at });
  }
  const stop = () => {
    if (!rec.current || stopping.current) return;
    stopping.current = true;
    rec.current.stop();
  };
  /** This window's Stop button: reopen the panel in the same click, then stop. */
  const stopFromHere = () => {
    void openPanel();
    stop();
  };

  // Commands from the side panel (through the service worker).
  useEffect(() => {
    const on = (msg: RecorderCommand, sender: chrome.runtime.MessageSender) => {
      if (sender.id !== chrome.runtime.id || msg?.target !== 'recorder') return;
      if (msg.type === 'REC_PAUSE') pause();
      else if (msg.type === 'REC_RESUME') void resume(msg.delayMs);
      else if (msg.type === 'REC_STOP') {
        if (msg.panelOpened) panelOpened.current = true;
        stop();
      }
    };
    chrome.runtime.onMessage.addListener(on);
    return () => chrome.runtime.onMessage.removeListener(on);
  });

  useEffect(() => {
    if (phase !== 'recording') return;
    const i = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(i);
  }, [phase]);

  const tm = t.current;
  const elapsed =
    phase === 'recording' || phase === 'paused'
      ? elapsedMs(tm.startedAt, tm.pausedTotal, tm.pausedAt, now)
      : 0;

  return (
    <main className="mx-auto max-w-md space-y-3 p-4">
      <h1 className="flex items-center gap-2 text-base font-semibold">
        <span
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand text-on-brand"
          aria-hidden
        >
          <Icon name="video" />
        </span>
        R.Bug Assist recorder
      </h1>
      <div role="status" aria-live="polite" className="card space-y-3">
        {phase === 'picking' && (
          <p className="flex items-center gap-2 text-sm">
            <Spinner /> Choose a tab, window or your entire screen in Chrome&apos;s dialog.
          </p>
        )}
        {(phase === 'recording' || phase === 'paused') && (
          <>
            <div className="flex items-center gap-3">
              <span
                className={`h-2.5 w-2.5 rounded-full bg-rec ${phase === 'recording' ? 'animate-pulse' : ''}`}
                aria-hidden
              />
              <p className="flex-1 text-sm font-semibold text-danger">
                {phase === 'paused' ? 'Paused' : 'Recording'} · {surfaceLabel(surface)}
              </p>
              <span
                className="font-mono font-semibold tabular-nums"
                role="timer"
                aria-label={`Elapsed ${spokenDuration(elapsed)}`}
              >
                {formatDuration(elapsed)}
              </span>
            </div>
            <p className="hint">
              Keep this window open (you can minimise it). Stop here, in the side panel, with Alt+Shift+S, or
              with Chrome&apos;s “Stop sharing”.
            </p>
            <div className="flex gap-2">
              {phase === 'recording' ? (
                <button className="btn btn-secondary flex-1" onClick={pause}>
                  <Icon name="pause" /> Pause
                </button>
              ) : (
                <button className="btn btn-secondary flex-1" onClick={() => void resume()}>
                  <Icon name="play" /> Resume
                </button>
              )}
              <button className="btn btn-rec flex-1" onClick={stopFromHere}>
                <Icon name="stop" /> Stop and save
              </button>
            </div>
          </>
        )}
        {phase === 'saving' && (
          <p className="flex items-center gap-2 text-sm">
            <Spinner /> Saving the recording…
          </p>
        )}
        {phase === 'done' && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-success">
              <Icon name="check" /> Recording saved.
            </p>
            <p className="hint">Open R.Bug Assist to review it and finish the bug.</p>
            <div className="flex gap-2">
              <button
                className="btn btn-primary flex-1"
                autoFocus
                onClick={() => void openPanel().then((ok) => (ok ? window.close() : setOpenFailed(true)))}
              >
                <Icon name="external" /> Open R.Bug Assist
              </button>
              <button className="btn btn-secondary" onClick={() => window.close()}>
                Close
              </button>
            </div>
            {openFailed && (
              <p className="err text-sm" role="alert">
                Chrome didn&apos;t open the panel. Click the R.Bug Assist icon in the toolbar instead.
              </p>
            )}
          </div>
        )}
        {phase === 'error' && (
          <div className="space-y-2">
            <p className="err text-sm">
              <Icon name="error" /> {error}
            </p>
            <button className="btn btn-secondary" onClick={() => window.close()}>
              Close
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Recorder />
  </React.StrictMode>,
);
