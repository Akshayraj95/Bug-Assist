// Capture screen: FR-2, FR-3, FR-6, FR-9..11, FR-12, FR-14, FR-16, SEC-6, screen recording.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { BridgeError, errorMessage, send, startDraft, type DraftHandle } from '../bridge';
import Annotator from '../components/Annotator';
import DraftProgress from './Draft';
import RecordingCard from '../recording/RecordingCard';
import StepsCard from '../steps/StepsCard';
import { useStepTrail } from '../steps/useStepTrail';
import { buildStepPayload, selectedSteps, stepLines, type StepPayload } from '@/shared/steps';
import { buildPrompt } from '@/background/llm/prompt';
import { Banner } from '../components/Banner';
import { Section, SelectButton } from '../components/Fields';
import { Icon, Spinner } from '../components/Icon';
import { flatten } from '../annotate/flatten';
import type { Shape } from '../annotate/types';
import { useSessionProfile } from '../hooks/useProfile';
import { blankDraft } from '@/shared/defaults';
import type { AppProfile, PageContext, Screenshot } from '@/shared/types';
import { flattenAll, MAX_SHOTS, dropShot, shapesOf, storeShot, useShotUrl } from '../shots';
import { dataUrlToBase64, formatEnvironment } from '@/shared/util';

// Auto-capture only for the tab the panel was opened on: Chrome's activeTab grant covers that tab, not tabs
// the tester switches to later (those need a toolbar click or the opt-in <all_urls> permission).
let autoCaptureUsed = false;

function emptyContext(): PageContext {
  const ua = navigator.userAgent;
  return {
    url: '',
    title: '',
    userAgent: ua,
    browser: '',
    os: '',
    viewport: { width: window.screen.width, height: window.screen.height, dpr: window.devicePixelRatio },
    capturedAt: new Date().toISOString(),
    consoleErrors: [],
    failedRequests: [],
    evidenceAvailable: false,
  };
}

const PROVIDER_LABEL: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  'azure-openai': 'Azure OpenAI',
  gemini: 'Google Gemini',
};

export default function Capture({ tabUrl, profiles }: { tabUrl: string; profiles: AppProfile[] }) {
  const { session, patchSession, tabId, windowId, settings, setUnlockOpen, openSettings } = useStore();
  const stepState = useStepTrail(tabId);
  const [promptText, setPromptText] = useState('');
  const profile = useSessionProfile();
  const [capturing, setCapturing] = useState(false);
  const [captureErr, setCaptureErr] = useState<{ message: string; code?: string; detail?: string } | null>(
    null,
  );
  const [matched, setMatched] = useState(true);
  const [stage, setStage] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const [draftErr, setDraftErr] = useState<{ message: string; code?: string } | null>(null);
  const handle = useRef<DraftHandle | null>(null);
  const autoTried = useRef(false);

  const capture = useCallback(async () => {
    if (tabId === null) return;
    setCapturing(true);
    setCaptureErr(null);
    try {
      const r = await send('CAPTURE_TAB', { tabId, windowId: windowId ?? undefined });
      const m = await send('PROFILES_MATCH', { url: r.pageContext.url });
      setMatched(m.matched);
      const shot = await storeShot(tabId, r.pngDataUrl, r.pageContext);
      patchSession((cur) => ({
        screenshots: [...(cur.screenshots ?? []), shot],
        activeShotId: shot.id,
        pageContext: r.pageContext,
        profileId: m.profile.id,
      }));
      const n = (useStore.getState().session?.screenshots ?? []).length;
      setAnnounce(`Screenshot ${n} added.`);
    } catch (e) {
      setCaptureErr(
        e instanceof BridgeError
          ? { message: e.error.message, code: e.error.code, detail: e.error.detail }
          : { message: errorMessage(e) },
      );
    } finally {
      setCapturing(false);
    }
  }, [tabId, windowId, patchSession]);

  // Opt-in fallback when Chrome did not grant activeTab: <all_urls> lets captureVisibleTab work on any page.
  async function allowAllAndRetry() {
    const granted = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    if (granted) void capture();
    else
      setCaptureErr((c) =>
        c
          ? {
              ...c,
              message: 'Access was not granted. Click the toolbar icon on the page instead, then Capture.',
            }
          : c,
      );
  }

  // A frame from the screen recording is added as a screenshot (works even where tab capture is blocked).
  const applyFrame = useCallback(
    async (png: string) => {
      setCaptureErr(null);
      let ctx = useStore.getState().session?.pageContext;
      if (!ctx && tabId !== null) ctx = await send('PAGE_CONTEXT', { tabId }).catch(() => undefined);
      const m = ctx?.url ? await send('PROFILES_MATCH', { url: ctx.url }).catch(() => undefined) : undefined;
      if (m) setMatched(m.matched);
      if (tabId === null) return;
      if ((useStore.getState().session?.screenshots ?? []).length >= MAX_SHOTS) {
        setAnnounce(`You can add up to ${MAX_SHOTS} screenshots. Remove one first.`);
        return;
      }
      const shot = await storeShot(tabId, png, ctx);
      patchSession((cur) => ({
        screenshots: [...(cur.screenshots ?? []), shot],
        activeShotId: shot.id,
        pageContext: ctx,
        ...(m ? { profileId: m.profile.id } : {}),
      }));
      setAnnounce('Recording frame added as a screenshot.');
    },
    [tabId, patchSession],
  );

  useEffect(() => {
    if (
      !autoTried.current &&
      !autoCaptureUsed &&
      session &&
      !session.screenshots?.length &&
      !session.screenshotPng &&
      !session.autoCaptured
    ) {
      autoTried.current = true;
      autoCaptureUsed = true;
      patchSession({ autoCaptured: true });
      void capture();
    }
  }, [session, capture, patchSession]);

  useEffect(() => {
    if (session?.pageContext)
      void send('PROFILES_MATCH', { url: session.pageContext.url })
        .then((m) => setMatched(m.matched))
        .catch(() => undefined);
  }, [session?.pageContext]);

  function removeScreenshot(id: string) {
    const list = useStore.getState().session?.screenshots ?? [];
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return;
    const rest = list.filter((x) => x.id !== id);
    void dropShot(list[i]!.blobKey);
    const next = rest[Math.min(i, rest.length - 1)];
    patchSession({ screenshots: rest, activeShotId: next?.id });
    setCaptureErr(null);
    setAnnounce(
      rest.length
        ? `Screenshot ${i + 1} removed. ${rest.length} left.`
        : 'Screenshot removed. You can still create the bug without one.',
    );
  }

  /** Page context without a screenshot (bugs can be filed with no screenshot or recording). */
  async function ensureContext() {
    const cur = useStore.getState().session?.pageContext;
    if (cur || tabId === null) return cur;
    const ctx = await send('PAGE_CONTEXT', { tabId }).catch(() => undefined);
    if (ctx) patchSession({ pageContext: ctx });
    return ctx;
  }

  const shots = session?.screenshots ?? [];
  const active: Screenshot | undefined = shots.find((x) => x.id === session?.activeShotId) ?? shots.at(-1);
  const activeId = active?.id;
  const onShapes = useCallback(
    (s: Shape[]) =>
      patchSession((cur) => ({
        screenshots: (cur.screenshots ?? []).map((x) =>
          x.id === activeId ? { ...x, annotationsJson: JSON.stringify(s) } : x,
        ),
      })),
    [patchSession, activeId],
  );
  const activeUrl = useShotUrl(active?.blobKey);

  if (!session) return null;
  const full = shots.length >= MAX_SHOTS;
  const ctx = session.pageContext;
  const aiOn = !!settings?.aiEnabled;
  const chosenSteps = stepState.trail ? selectedSteps(stepState.trail, session.stepSelection) : [];

  /** AI payload for the selected steps (FR-21), or undefined when there are none. */
  function stepPayload(c: PageContext | undefined): StepPayload | undefined {
    if (!session || !stepState.trail || !chosenSteps.length) return undefined;
    return buildStepPayload({
      trail: stepState.trail,
      selection: session.stepSelection,
      bugUrl: tabUrl || c?.url || '',
      bugTitle: c?.title ?? '',
      summary: session.testerNote,
      expected: session.expected ?? '',
      actual: session.testerNote,
      preconditionNotes: '',
      appContext: c?.appContext,
      viewport: c?.viewport ?? { width: window.screen.width, height: window.screen.height },
      language: navigator.language,
      userAgent: c?.userAgent ?? navigator.userAgent,
    });
  }

  /** Report flow stops a running step recording (it becomes part of this report). */
  async function stopStepRecording() {
    if (tabId !== null && stepState.buffer?.recordingSince !== undefined)
      await send('STEPS_CONTROL', { tabId, action: 'stop' }).catch(() => undefined);
  }

  async function copyText(text: string) {
    await navigator.clipboard.writeText(text);
  }

  /** AC-10: without an AI service, show the full prompt so it can be pasted into any assistant. */
  async function showPrompt() {
    if (!session) return;
    const c = (await ensureContext()) ?? emptyContext();
    const p = buildPrompt({
      screenshots: [],
      pageContext: c,
      profile,
      testerNote: session.testerNote,
      expected: session.expected,
      stepTrail: stepPayload(c),
    });
    setPromptText(`${p.system}\n\n---\n\n${p.user}`);
    setTimeout(() => document.getElementById('ai-prompt-text')?.focus(), 0);
  }
  const provider = PROVIDER_LABEL[settings?.llm.provider ?? 'openai'] ?? settings?.llm.provider ?? '';
  const pageChanged = !!ctx && !!tabUrl && tabUrl !== ctx.url && (shots.length > 0 || !!session.recording);

  async function draftWithAi() {
    if (!session) return;
    if (!shots.length && !session.testerNote.trim() && !chosenSteps.length) {
      setDraftErr({
        message: 'Describe what went wrong first — without a screenshot the AI drafts from your note.',
        code: 'no_input',
      });
      document.getElementById('tester-note')?.focus();
      return;
    }
    setDraftErr(null);
    setStage('preparing');
    try {
      await stopStepRecording();
      const pageContext = (await ensureContext()) ?? emptyContext();
      // All screenshots go to the AI (each with its annotations), in the order they were taken.
      const screenshots = (await flattenAll(shots, flatten)).map((png) => ({
        mimeType: 'image/png' as const,
        base64: dataUrlToBase64(png),
      }));
      const h = startDraft(
        {
          screenshots,
          pageContext,
          profileId: profile.id,
          testerNote: session.testerNote,
          expected: session.expected || undefined,
          stepTrail: stepPayload(pageContext),
        },
        setStage,
      );
      handle.current = h;
      const draft = await h.done;
      patchSession({ draft, aiDraft: draft, stage: 'review' });
    } catch (e) {
      const err =
        e instanceof BridgeError
          ? e.error
          : { kind: 'LlmError' as const, message: errorMessage(e), code: undefined };
      if (err.kind === 'LockedError') setUnlockOpen(true);
      if (err.code !== 'cancelled') setDraftErr({ message: err.message, code: err.code ?? undefined });
    } finally {
      handle.current = null;
      setStage(null);
    }
  }

  async function fillManually() {
    await stopStepRecording();
    const c = (await ensureContext()) ?? ctx;
    const env = c ? formatEnvironment(c) : '';
    const blank = blankDraft(env);
    const lines = stepLines(chosenSteps);
    patchSession({
      draft: {
        ...blank,
        summary: session?.testerNote ?? '',
        issueDescription: session?.testerNote ?? '',
        ...(lines.length ? { stepsToReproduce: lines } : {}),
        ...(session?.expected ? { expectedResult: session.expected } : {}),
      },
      aiDraft: undefined,
      stage: 'review',
    });
  }

  const sentFields = [
    shots.length
      ? shots.length === 1
        ? 'annotated screenshot'
        : `${shots.length} annotated screenshots`
      : null,
    'page URL (query values removed) and title',
    'browser, OS and viewport',
    ctx?.environment ? 'environment name' : null,
    'your note',
    chosenSteps.length ? `${chosenSteps.length} recorded steps (typed values masked)` : null,
    `“${profile.name}” profile context`,
    profile.sendLogsToLlm && ctx?.evidenceAvailable ? 'console errors and failed request URLs' : null,
  ].filter(Boolean);

  return (
    <div className="space-y-3">
      {!matched && ctx && (
        <Banner
          tone="info"
          title="No profile matches this site"
          actions={
            <button className="btn btn-secondary btn-sm" onClick={() => openSettings('profiles')}>
              Create profile
            </button>
          }
        >
          Using “{profile.name}”. A profile gives the AI context about your app and sets Jira defaults.
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start">
        <div className="min-w-0 space-y-3">
          <Section
            title={shots.length > 1 ? `Screenshots (${shots.length})` : 'Screenshot'}
            action={
              <span className="flex flex-wrap justify-end gap-1.5">
                {active && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-danger"
                    onClick={() => removeScreenshot(active.id)}
                    disabled={capturing || !!stage}
                    aria-label={
                      shots.length > 1
                        ? `Remove screenshot ${shots.indexOf(active) + 1}`
                        : 'Remove screenshot'
                    }
                  >
                    <Icon name="trash" /> Remove
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void capture()}
                  disabled={capturing || !!stage || full}
                  title={full ? `Up to ${MAX_SHOTS} screenshots` : undefined}
                >
                  {capturing ? <Spinner /> : <Icon name={shots.length ? 'plus' : 'camera'} />}
                  {capturing ? 'Capturing…' : shots.length ? 'Add screenshot' : 'Capture'}
                </button>
              </span>
            }
          >
            <div>
              <label htmlFor="profile-select" className="label">
                Application profile
              </label>
              <select
                id="profile-select"
                className="input"
                value={profile.id}
                onChange={(e) => patchSession({ profileId: e.target.value })}
              >
                <SelectButton />
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {pageChanged && (
              <Banner tone="info" title="You're on a different page from the last capture">
                {shots.length
                  ? 'Your screenshots are kept. Use Add screenshot to capture this page too.'
                  : 'Capture to use what’s on screen now.'}
              </Banner>
            )}

            {captureErr && (
              <Banner
                tone={captureErr.code === 'restricted_page' ? 'info' : 'warn'}
                live="polite"
                title={
                  captureErr.code === 'restricted_page' ? "This page can't be captured" : captureErr.message
                }
                actions={
                  <>
                    {captureErr.code === 'needs_grant' && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void allowAllAndRetry()}
                      >
                        Allow capture on all sites
                      </button>
                    )}
                    {captureErr.code !== 'restricted_page' && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void capture()}
                      >
                        Try again
                      </button>
                    )}
                  </>
                }
              >
                {captureErr.code === 'restricted_page' && <p>{captureErr.message}</p>}
                <p>
                  <strong>A screenshot is optional.</strong> You can still describe the bug below and use{' '}
                  <em>Draft bug with AI</em> or <em>Fill manually</em>, or record the screen and use a frame.
                </p>
                {captureErr.detail && (
                  <details className="mt-1">
                    <summary className="cursor-pointer">Technical details</summary>
                    <code className="break-all text-xs">{captureErr.detail}</code>
                  </details>
                )}
              </Banner>
            )}

            {shots.length > 1 && (
              <ShotStrip
                shots={shots}
                activeId={active?.id}
                onSelect={(id) => patchSession({ activeShotId: id })}
              />
            )}
            {full && (
              <p className="hint">{MAX_SHOTS} screenshots is the maximum. Remove one to add another.</p>
            )}

            {active ? (
              activeUrl ? (
                <Annotator key={active.id} src={activeUrl} initial={shapesOf(active)} onChange={onShapes} />
              ) : (
                <p className="flex items-center gap-2 text-sm text-fg-muted">
                  <Spinner /> Loading screenshot…
                </p>
              )
            ) : (
              !capturing &&
              !captureErr && (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line-strong/60 px-4 py-8 text-center">
                  <Icon name="camera" className="h-6 w-6 text-fg-muted" />
                  <p className="text-sm text-fg-muted">No screenshot yet — it's optional.</p>
                </div>
              )
            )}

            {ctx && (
              <details className="group rounded-lg border border-line">
                <summary className="flex min-h-[40px] cursor-pointer items-center justify-between px-3 text-[13px] font-medium">
                  Page details & evidence
                  <Icon name="down" className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 border-t border-line px-3 py-2.5 text-xs">
                  <dt className="text-fg-muted">URL</dt>
                  <dd className="break-all">{ctx.url || '—'}</dd>
                  <dt className="text-fg-muted">Title</dt>
                  <dd>{ctx.title || '—'}</dd>
                  <dt className="text-fg-muted">Environment</dt>
                  <dd>{ctx.environment ?? '—'}</dd>
                  <dt className="text-fg-muted">Browser / OS</dt>
                  <dd>
                    {ctx.browser} · {ctx.os}
                  </dd>
                  <dt className="text-fg-muted">Viewport</dt>
                  <dd>
                    {ctx.viewport.width}×{ctx.viewport.height} @{ctx.viewport.dpr}x
                  </dd>
                  <dt className="text-fg-muted">Captured</dt>
                  <dd>{ctx.capturedAt}</dd>
                  <dt className="text-fg-muted">Console</dt>
                  <dd>
                    {ctx.evidenceAvailable
                      ? `${ctx.consoleErrors.length} error/warning(s)`
                      : 'Unavailable — grant page access in the profile'}
                  </dd>
                  <dt className="text-fg-muted">Network</dt>
                  <dd>
                    {ctx.evidenceAvailable ? `${ctx.failedRequests.length} failed request(s)` : 'Unavailable'}
                  </dd>
                </dl>
              </details>
            )}
          </Section>
        </div>
        <div className="min-w-0 space-y-3">
          <StepsCard
            st={stepState}
            tabUrl={tabUrl}
            onCopyData={async () => {
              const c = (await ensureContext()) ?? ctx;
              await copyText(JSON.stringify(stepPayload(c), null, 2));
            }}
          />
          <RecordingCard onUseFrame={(png) => void applyFrame(png)} />

          <Section title="Describe the bug">
            <div>
              <label htmlFor="tester-note" className="label">
                What went wrong?
              </label>
              <textarea
                id="tester-note"
                rows={2}
                className="input"
                aria-describedby="tester-note-hint"
                placeholder="e.g. mini cart qty not updating after add to cart on PLP"
                value={session.testerNote}
                onChange={(e) => patchSession({ testerNote: e.target.value })}
              />
              <p id="tester-note-hint" className="hint mt-1">
                One line is enough — the AI expands it into steps. Without a screenshot, add a little more
                detail.
              </p>
            </div>

            <div>
              <label htmlFor="expected-result" className="label">
                Expected result <span className="font-normal text-fg-muted">(optional)</span>
              </label>
              <input
                id="expected-result"
                className="input"
                placeholder="e.g. Quantity shows 1 after Add to cart"
                value={session.expected ?? ''}
                onChange={(e) => patchSession({ expected: e.target.value })}
              />
            </div>

            {aiOn && !stage && (
              <div
                className="flex gap-2 rounded-lg bg-surface-2 px-3 py-2.5 text-xs text-fg-muted"
                aria-label="Data disclosure"
              >
                <Icon name="shield" className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  <strong className="text-fg">Data sent to {provider}:</strong> {sentFields.join(', ')}. Blur
                  anything sensitive first.
                </p>
              </div>
            )}
          </Section>

          {promptText && (
            <Section
              title="AI prompt"
              action={
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPromptText('')}>
                  <Icon name="x" /> Close
                </button>
              }
            >
              <p className="hint">
                No AI service is set up. Copy this prompt into the assistant you use, then fill the bug in
                manually.
              </p>
              <textarea
                id="ai-prompt-text"
                className="input font-mono text-xs"
                rows={10}
                readOnly
                value={promptText}
                aria-label="AI prompt"
              />
              <button type="button" className="btn btn-secondary" onClick={() => void copyText(promptText)}>
                <Icon name="copy" /> Copy prompt
              </button>
            </Section>
          )}

          {stage && (
            <DraftProgress stage={stage} provider={provider} onCancel={() => handle.current?.cancel()} />
          )}

          {draftErr && (
            <Banner
              tone="danger"
              live="assertive"
              title={draftErr.message}
              actions={
                <>
                  <button className="btn btn-secondary btn-sm" onClick={() => void draftWithAi()}>
                    <Icon name="refresh" /> Retry
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => openSettings('general')}>
                    Switch provider
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={() => void fillManually()}>
                    Fill manually
                  </button>
                </>
              }
            />
          )}
        </div>
      </div>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>

      <div className="action-bar">
        {aiOn && (
          <button
            className="btn btn-primary flex-1"
            disabled={!!stage || capturing}
            onClick={() => void draftWithAi()}
          >
            <Icon name="sparkles" /> Draft bug with AI
          </button>
        )}
        {!aiOn && (
          <button className="btn btn-secondary" disabled={!!stage} onClick={() => void showPrompt()}>
            <Icon name="copy" /> Copy AI prompt
          </button>
        )}
        <button
          className={`btn ${aiOn ? 'btn-secondary' : 'btn-primary flex-1'}`}
          disabled={!!stage}
          onClick={() => void fillManually()}
        >
          Fill manually
        </button>
      </div>
    </div>
  );
}

/** Thumbnails to switch between screenshots; each is annotated separately. */
function ShotStrip({
  shots,
  activeId,
  onSelect,
}: {
  shots: Screenshot[];
  activeId?: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div role="group" aria-label="Screenshots" className="flex gap-2 overflow-x-auto pb-1">
      {shots.map((s, i) => (
        <Thumb
          key={s.id}
          shot={s}
          index={i}
          total={shots.length}
          active={s.id === activeId}
          onSelect={() => onSelect(s.id)}
        />
      ))}
    </div>
  );
}

function Thumb({
  shot,
  index,
  total,
  active,
  onSelect,
}: {
  shot: Screenshot;
  index: number;
  total: number;
  active: boolean;
  onSelect: () => void;
}) {
  const url = useShotUrl(shot.blobKey);
  const marks = shapesOf(shot).length;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={active}
      aria-label={`Screenshot ${index + 1} of ${total}${marks ? `, ${marks} annotation${marks > 1 ? 's' : ''}` : ''}`}
      className={`relative h-14 w-24 shrink-0 overflow-hidden rounded-md border-2 bg-surface-2 ${
        active ? 'border-ink' : 'border-line hover:border-line-strong'
      }`}
    >
      {url && <img src={url} alt="" className="h-full w-full object-cover object-top" />}
      <span
        className={`absolute left-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-sm px-1 text-[11px] font-semibold ${
          active ? 'bg-ink text-on-ink' : 'bg-surface text-fg'
        }`}
        aria-hidden
      >
        {index + 1}
      </span>
    </button>
  );
}
