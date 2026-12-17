// "Draft this profile with AI": the tester describes the app; the AI fills in a detailed profile for review.
import { useRef, useState } from 'react';
import { shotDataUrl } from '../../shots';
import { useStore } from '../../store';
import { BridgeError, errorMessage, send } from '../../bridge';
import { Banner } from '../../components/Banner';
import { Checkbox } from '../../components/Fields';
import { Icon, Spinner } from '../../components/Icon';
import type { AppProfile } from '@/shared/types';
import type { ProfileDraft } from '@/shared/profileDraft';

const EXAMPLE =
  'e.g. B2B e-commerce storefront for Japanese dealers. Buyers browse the product list, add to cart, ' +
  'checkout with purchase orders; admins approve orders. SIT is sit.shop.example.co.jp, UAT is uat.shop.example.co.jp. ' +
  'Key areas: login, search, product list, mini cart, checkout, order history. Bugs should be written in English.';

export function ProfileAiDraft({
  getCurrent,
  projectKey,
  onDraft,
  defaultOpen,
}: {
  getCurrent: () => AppProfile;
  projectKey: string;
  onDraft: (d: ProfileDraft) => void;
  defaultOpen: boolean;
}) {
  const { settings, secrets, session, tabUrl, openSettings, setUnlockOpen } = useStore();
  const [description, setDescription] = useState('');
  const [usePage, setUsePage] = useState(true);
  const [useShot, setUseShot] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const requestId = useRef<string | null>(null);

  const pageUrl = session?.pageContext?.url || tabUrl;
  const pageOk = /^https?:/.test(pageUrl);
  const shotList = session?.screenshots ?? [];
  const shot = shotList.find((x) => x.id === session?.activeShotId) ?? shotList.at(-1);
  const hasShot = !!shot;
  const aiReady = settings?.aiEnabled && secrets?.hasLlmKey;

  async function run() {
    if (!description.trim()) {
      setErr('Describe the application first — a few sentences is enough.');
      document.getElementById('ai-profile-desc')?.focus();
      return;
    }
    setErr('');
    setBusy(true);
    const id = crypto.randomUUID();
    requestId.current = id;
    try {
      const d = await send('DRAFT_PROFILE', {
        requestId: id,
        description,
        page: usePage && pageOk ? { url: pageUrl, title: session?.pageContext?.title ?? '' } : undefined,
        screenshotPng: useShot && shot ? await shotDataUrl(shot.blobKey) : undefined,
        projectKey: projectKey || undefined,
        current: getCurrent(),
      });
      if (requestId.current === id) onDraft(d);
    } catch (e) {
      if (e instanceof BridgeError && e.error.kind === 'LockedError') setUnlockOpen(true);
      if (!(e instanceof BridgeError && e.error.code === 'cancelled')) setErr(errorMessage(e));
    } finally {
      if (requestId.current === id) requestId.current = null;
      setBusy(false);
    }
  }

  function cancel() {
    if (requestId.current) void send('CANCEL_DRAFT', { requestId: requestId.current });
  }

  return (
    <details className="card group border-primary/40 bg-primary-soft/40 !p-0" open={defaultOpen}>
      <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 px-4 py-3">
        <span
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand text-on-brand"
          aria-hidden
        >
          <Icon name="sparkles" className="h-4 w-4" />
        </span>
        <span className="flex-1">
          <span className="block text-sm font-semibold">Draft this profile with AI</span>
          <span className="block text-xs text-fg-muted">
            Describe the app — the AI fills in context, glossary, modules, environments and rules.
          </span>
        </span>
        <Icon name="down" className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-line px-4 py-3">
        {!aiReady ? (
          <Banner
            tone="info"
            title={settings?.aiEnabled ? 'Add an AI API key first' : 'AI drafting is turned off'}
            actions={
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => openSettings('general')}
              >
                Open Connections
              </button>
            }
          >
            Set up OpenAI or Anthropic under Settings → Connections.
          </Banner>
        ) : (
          <>
            <div>
              <label htmlFor="ai-profile-desc" className="label">
                Tell the AI about this application
              </label>
              <textarea
                id="ai-profile-desc"
                rows={5}
                className="input"
                placeholder={EXAMPLE}
                value={description}
                aria-describedby="ai-profile-hint"
                aria-invalid={!!err && !description.trim()}
                onChange={(e) => setDescription(e.target.value)}
              />
              <p id="ai-profile-hint" className="hint mt-1">
                Mention what it does, who uses it, main areas/flows, environment URLs, domain terms and the
                language for bug reports.
              </p>
            </div>
            <div className="space-y-2">
              {pageOk && (
                <Checkbox
                  label="Include the current page address and title"
                  checked={usePage}
                  onChange={setUsePage}
                  hint={<span className="break-all">{pageUrl}</span>}
                />
              )}
              {hasShot && (
                <Checkbox
                  label="Include the current screenshot"
                  checked={useShot}
                  onChange={setUseShot}
                  hint="Helps the AI recognise modules and terms. Blur anything sensitive first."
                />
              )}
              {projectKey && (
                <p className="hint">
                  Modules will be matched to Jira components in project {projectKey} when available.
                </p>
              )}
            </div>
            {err && <Banner tone="danger" live="assertive" title={err} />}
            <div className="flex flex-wrap items-center gap-2" role="status" aria-live="polite">
              {busy ? (
                <>
                  <span className="flex items-center gap-2 text-sm text-fg-muted">
                    <Spinner /> Drafting the profile… this can take up to a minute.
                  </span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={cancel}>
                    Cancel
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => void run()}>
                  <Icon name="sparkles" /> Draft profile
                </button>
              )}
            </div>
            <p className="hint">
              Sent to your AI provider: your description and the options ticked above. The result fills the
              form below for you to review — nothing is saved until you click Save profile.
            </p>
          </>
        )}
      </div>
    </details>
  );
}
