// Screen recording UI: tab / window / screen via Chrome's picker, optional mic narration, pause/resume,
// preview, and "use this frame as the screenshot". Recordings live in IndexedDB and upload to Jira.
//
// Keeping the panel out of the video: the picker and MediaRecorder run in a small recorder window (minimised while
// recording), and when a window or the entire screen is recorded the side panel closes itself. Reopening the panel
// pauses the recording automatically (so the panel is never filmed) and offers Resume-and-hide or Stop.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { send } from '../bridge';
import { Banner } from '../components/Banner';
import { Checkbox, Section } from '../components/Fields';
import { Icon, Spinner } from '../components/Icon';
import { deleteBlob, getBlob } from '@/shared/blobStore';
import { useRecState } from './useRecState';
import { elapsedMs, formatBytes, formatDuration, spokenDuration, surfaceLabel } from './format';

type Phase = 'idle' | 'opening';

const HIDE_KEY = 'abr.hidePanelWhileRecording';

export default function RecordingCard({ onUseFrame }: { onUseFrame: (pngDataUrl: string) => void }) {
  const { session, patchSession, tabId } = useStore();
  const rec = session?.recording;
  const off = useRecState();
  const [phase, setPhase] = useState<Phase>('idle');
  const [mic, setMic] = useState(false);
  const [systemAudio, setSystemAudio] = useState(false);
  const [hidePanel, setHidePanel] = useState(() => {
    try {
      return localStorage.getItem(HIDE_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [err, setErr] = useState<{ message: string; code?: string } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [announce, setAnnounce] = useState('');
  const autoPauseDone = useRef(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  const offLive = off.state; // one recording at a time (the panel reopens on its tab)
  const panelWouldBeFilmed = !!offLive && offLive.hidePanel && offLive.surface !== 'browser';

  // Load a saved recording (e.g. after reopening the panel) for preview.
  useEffect(() => {
    if (!rec) return setUrl(null);
    let alive = true;
    let objectUrl: string | null = null;
    void getBlob(rec.blobKey).then((b) => {
      if (!alive) return;
      if (!b) {
        patchSession({ recording: undefined });
        return;
      }
      objectUrl = URL.createObjectURL(b);
      setUrl(objectUrl);
    });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [rec, patchSession]);

  // Reopened while a hidden recording runs → pause it, so the panel isn't filmed.
  useEffect(() => {
    if (!off.loaded || autoPauseDone.current) return;
    autoPauseDone.current = true;
    if (off.state?.status === 'recording' && off.state.hidePanel && off.state.surface !== 'browser') {
      void send('REC_CONTROL', { action: 'pause', auto: true });
      setAnnounce('Recording paused while this panel is open.');
    }
  }, [off.loaded, off.state]);

  useEffect(() => {
    if (off.error) {
      setErr({ message: off.error.message, code: off.error.code });
      off.clearError();
    }
  }, [off]);

  const ticking = offLive?.status === 'recording';
  useEffect(() => {
    if (!ticking) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [ticking]);

  // Keep the panel bound to this tab while recording.
  useEffect(() => {
    useStore.setState({ recordingActive: phase !== 'idle' || !!offLive });
  }, [phase, offLive]);
  useEffect(() => () => useStore.setState({ recordingActive: false }), []);
  useEffect(() => {
    if (offLive?.status === 'saving') setAnnounce('Saving the recording…');
  }, [offLive?.status]);
  const prevBlob = useRef(rec?.blobKey);
  useEffect(() => {
    if (rec && rec.blobKey !== prevBlob.current)
      setAnnounce(`Recording saved, ${spokenDuration(rec.durationMs)}.`);
    prevBlob.current = rec?.blobKey;
  }, [rec]);

  function setHide(v: boolean) {
    setHidePanel(v);
    try {
      localStorage.setItem(HIDE_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  async function start() {
    setErr(null);
    if (tabId === null) return;
    setPhase('opening');
    try {
      await send('REC_OPEN', { tabId, mic, systemAudio, hidePanel });
      setAnnounce('Choose what to record in the window that opened.');
    } catch (e) {
      setErr({ message: e instanceof Error ? e.message : String(e) });
    } finally {
      setPhase('idle');
    }
  }

  // Close the panel once a window/screen recording has started, so it isn't filmed.
  const closedForRec = useRef(false);
  useEffect(() => {
    if (
      offLive?.status === 'recording' &&
      offLive.hidePanel &&
      offLive.surface !== 'browser' &&
      !offLive.autoPaused &&
      !closedForRec.current &&
      startedHere.current
    ) {
      closedForRec.current = true;
      window.close();
    }
  }, [offLive]);
  const startedHere = useRef(false);
  useEffect(() => {
    if (offLive?.status === 'starting') startedHere.current = true;
  }, [offLive?.status]);

  // ---- controls ----
  function pause() {
    void send('REC_CONTROL', { action: 'pause' });
    setAnnounce('Recording paused.');
  }
  function resume() {
    if (panelWouldBeFilmed) {
      // Resume after the panel has closed, so it isn't filmed.
      closedForRec.current = true;
      void send('REC_CONTROL', { action: 'resume', delayMs: 700 });
      setTimeout(() => window.close(), 50);
    } else void send('REC_CONTROL', { action: 'resume' });
    setAnnounce('Recording resumed.');
  }
  function stop() {
    void send('REC_CONTROL', { action: 'stop' });
  }
  async function remove() {
    if (rec) await deleteBlob(rec.blobKey).catch(() => undefined);
    patchSession({ recording: undefined });
    setAnnounce('Recording removed.');
  }
  function grabFrame() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    v.pause();
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    onUseFrame(c.toDataURL('image/png'));
    setAnnounce(`Frame at ${spokenDuration(v.currentTime * 1000)} is now the screenshot.`);
  }

  // ---- derived view state ----
  const starting = offLive?.status === 'starting';
  const live = !!offLive && (offLive.status === 'recording' || offLive.status === 'paused');
  const paused = offLive?.status === 'paused';
  const saving = offLive?.status === 'saving';
  const elapsed =
    live && offLive ? elapsedMs(offLive.startedAt, offLive.pausedTotal, offLive.pausedAt, now) : 0;

  return (
    <Section
      title="Screen recording"
      action={
        rec && !live ? (
          <span className="chip">
            <Icon name="check" className="h-3 w-3 text-success" />
            Attached
          </span>
        ) : (
          <span className="hint">Optional</span>
        )
      }
    >
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      {err && (
        <Banner
          tone="danger"
          live="assertive"
          title={err.message}
          actions={
            err.code === 'mic_denied' ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  void chrome.tabs.create({ url: chrome.runtime.getURL('src/permission/mic.html') })
                }
              >
                <Icon name="mic" /> Allow microphone
              </button>
            ) : undefined
          }
        >
          {err.code === 'mic_denied' && (
            <p>
              Chrome can&apos;t ask for the microphone inside the side panel. Allow it once in a tab, then
              start recording again.
            </p>
          )}
        </Banner>
      )}

      {starting ? (
        <div className="space-y-2" role="status">
          <p className="flex items-center gap-2 text-sm text-fg-muted">
            <Spinner /> Choose a tab, window or your entire screen in the recorder window.
          </p>
          <button type="button" className="btn btn-ghost btn-sm" onClick={stop}>
            Cancel
          </button>
        </div>
      ) : saving ? (
        <p className="flex items-center gap-2 text-sm text-fg-muted" role="status">
          <Spinner /> Saving the recording…
        </p>
      ) : live ? (
        <div className="space-y-3">
          {offLive?.autoPaused && paused && (
            <Banner tone="info" title="Paused while this panel is open">
              So the panel doesn&apos;t appear in your video. Resume to hide the panel and keep recording, or
              stop to attach the video.
            </Banner>
          )}
          <div className="flex items-center gap-3 rounded-lg border border-danger-line bg-danger-soft px-3 py-2.5">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full bg-rec ${paused ? '' : 'animate-pulse'}`}
              aria-hidden
            />
            <div className="flex-1">
              <p className="text-sm font-semibold text-danger">{paused ? 'Paused' : 'Recording'}</p>
              <p className="hint">
                {offLive ? `${surfaceLabel(offLive.surface)} · ` : ''}Reproduce the bug, then press Stop.
              </p>
            </div>
            <span
              className="font-mono text-base font-semibold tabular-nums text-fg"
              role="timer"
              aria-label={`Elapsed ${spokenDuration(elapsed)}`}
            >
              {formatDuration(elapsed)}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {paused ? (
              <button type="button" className="btn btn-secondary flex-1" onClick={resume}>
                <Icon name="play" /> {panelWouldBeFilmed ? 'Resume and hide panel' : 'Resume'}
              </button>
            ) : (
              <button type="button" className="btn btn-secondary flex-1" onClick={pause}>
                <Icon name="pause" /> Pause
              </button>
            )}
            <button type="button" className="btn btn-rec flex-1" onClick={stop}>
              <Icon name="stop" /> {paused ? 'Stop and save' : 'Stop'}
            </button>
          </div>
        </div>
      ) : rec && url ? (
        <div className="space-y-2">
          <video
            ref={videoRef}
            src={url}
            controls
            playsInline
            className="w-full rounded-lg border border-line bg-black"
            aria-label={`Screen recording, ${spokenDuration(rec.durationMs)}`}
          />
          <p className="hint flex flex-wrap gap-x-2">
            <span>{formatDuration(rec.durationMs)}</span>·<span>{formatBytes(rec.size)}</span>·
            <span>{rec.fileName.split('.').pop()?.toUpperCase()}</span>·
            <span>{surfaceLabel(rec.surface)}</span>
            {rec.hasAudio && (
              <>
                ·<span>with audio</span>
              </>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={grabFrame}
              title="Pause the video on the right moment first"
            >
              <Icon name="image" /> Use this frame as screenshot
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void start()}
              disabled={phase !== 'idle'}
            >
              <Icon name="refresh" /> Record again
            </button>
            <button type="button" className="btn btn-ghost btn-sm text-danger" onClick={() => void remove()}>
              <Icon name="trash" /> Remove
            </button>
          </div>
          <p className="hint">The recording is attached to the Jira issue. It is not sent to the AI.</p>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-fg-muted">
            Record a video of the bug. You choose a tab, a window or your entire screen.
          </p>
          <div className="space-y-2">
            <Checkbox label="Narrate with microphone" checked={mic} onChange={setMic} />
            <Checkbox
              label="Include tab or system audio"
              checked={systemAudio}
              onChange={setSystemAudio}
              hint="Only when the picked source offers audio."
            />
            <Checkbox
              label="Hide this panel while recording"
              checked={hidePanel}
              onChange={setHide}
              hint={
                <>
                  Keeps the panel out of window and screen recordings (tabs never include it). To stop: click{' '}
                  <strong>Stop sharing</strong> in Chrome&apos;s bar, press{' '}
                  <kbd className="font-mono">Alt+Shift+S</kbd>, or click the extension icon.
                </>
              }
            />
          </div>
          <button
            type="button"
            className="btn btn-secondary w-full"
            onClick={() => void start()}
            disabled={phase !== 'idle'}
          >
            {phase === 'idle' ? (
              <span className="h-2.5 w-2.5 rounded-full bg-rec" aria-hidden />
            ) : (
              <Spinner />
            )}
            {phase === 'opening' ? 'Opening the recorder…' : 'Start recording'}
          </button>
        </div>
      )}
    </Section>
  );
}
