import { useEffect } from 'react';
import { useStore } from './store';
import { send } from './bridge';
import Capture from './screens/Capture';
import Review from './screens/Review';
import Success from './screens/Success';
import SettingsScreen from './screens/Settings';
import Logs from './screens/Logs';
import Issues from './screens/Issues';
import { Segmented } from './components/Segmented';
import { useLogs } from './logs/useLogs';
import UnlockDialog from './components/UnlockDialog';
import { Banner } from './components/Banner';
import { Icon } from './components/Icon';
import { StepIndicator } from './components/StepIndicator';
import { DiscardButton } from './components/DiscardButton';
import { PoweredBy } from './components/PoweredBy';
import { REC_STATE_KEY, type RecState } from '@/shared/recording';
import { draftKey } from '@/shared/constants';
import type { SessionDraft } from '@/shared/types';

export default function App() {
  const { ready, view, setView, session, secrets, setUnlockOpen, tabUrl, profiles, settings, tabId } =
    useStore();
  const { logs } = useLogs(tabId);
  const problems =
    (logs?.console.filter((c) => c.level === 'error').length ?? 0) +
    (logs?.network.filter((n) => n.status === 0 || (n.status ?? 0) >= 400).length ?? 0);

  useEffect(() => {
    const s = useStore.getState();
    void Promise.all([s.refreshSettings(), s.refreshProfiles(), s.refreshSecrets(), s.refreshRecent()]).catch(
      () => undefined,
    );
    // `?tabId=` binds the panel to its tab: the side panel is opened per tab (see openPanelForTab), and the E2E suite
    // opens the panel as a page with it.
    const pinned = Number(new URLSearchParams(location.search).get('tabId'));
    const loadActive = async () => {
      if (pinned) {
        const t = await chrome.tabs.get(pinned);
        return useStore.getState().setTab(pinned, t.windowId, t.url ?? '');
      }
      // While a recording runs (panel hidden), reopen on the tab the recording belongs to.
      const rec = (await chrome.storage.session.get(REC_STATE_KEY))[REC_STATE_KEY] as RecState | undefined;
      if (rec) {
        const t = await chrome.tabs.get(rec.tabId).catch(() => undefined);
        if (t?.id !== undefined) return useStore.getState().setTab(t.id, t.windowId, t.url ?? '');
      }
      // The side panel belongs to one browser window: use that window's active tab. ("Last focused window" can be
      // the recorder pop-up after a recording, which would bind the panel to a window that is about to close.)
      const own = await chrome.windows.getCurrent().catch(() => undefined);
      const [tab] = await chrome.tabs.query(
        own?.id !== undefined && own.type === 'normal'
          ? { active: true, windowId: own.id }
          : { active: true, lastFocusedWindow: true, windowType: 'normal' },
      );
      if (tab?.id !== undefined) await useStore.getState().setTab(tab.id, tab.windowId, tab.url ?? '');
    };
    void loadActive();
    // The service worker writes a finished recording into this tab's draft (the panel may have been closed).
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area !== 'session') return;
      const st = useStore.getState();
      if (st.tabId === null || !st.session) return;
      const ch = changes[draftKey(st.tabId)];
      const next = (ch?.newValue as SessionDraft | undefined)?.recording;
      if (ch && next?.blobKey !== st.session.recording?.blobKey && next)
        useStore.setState({ session: { ...st.session, recording: next } });
    };
    chrome.storage.onChanged.addListener(onStorage);
    const onActivated = (info: { tabId: number; windowId: number }) => {
      // A panel bound to its tab stays there. (Without `?tabId=`, follow tab switches in this panel's own window.)
      if (pinned) return;
      const st = useStore.getState();
      if (st.windowId !== null && info.windowId !== st.windowId) return;
      if (st.recordingActive) return; // don't interrupt a recording
      void chrome.tabs
        .get(info.tabId)
        .then((t) => useStore.getState().setTab(info.tabId, info.windowId, t.url || t.pendingUrl || ''));
    };
    const onUpdated = (tabId: number, change: { url?: string; status?: string }, tab: chrome.tabs.Tab) => {
      if (tabId !== useStore.getState().tabId) return;
      const url = change.url ?? (change.status === 'complete' ? tab.url : undefined);
      if (url) useStore.setState({ tabUrl: url });
    };
    // The tab the panel is on was closed (e.g. the recorder window): move to the window's active tab.
    const onRemoved = (tabId: number) => {
      if (tabId === useStore.getState().tabId && !pinned) void loadActive();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);

  // Move focus to the main heading when the screen changes, so keyboard and screen-reader users land at the top.
  useEffect(() => {
    document.getElementById('screen-title')?.focus();
  }, [view, session?.stage]);

  const hasWork = !!(
    session?.screenshots?.length ||
    session?.recording ||
    session?.testerNote ||
    session?.draft
  );
  const locked = secrets?.exists && !secrets.unlocked;
  const needsSetup = settings && (!settings.jira.siteUrl || !secrets?.exists);
  const stage = session?.stage ?? 'capture';
  const title =
    view === 'settings'
      ? 'Settings'
      : view === 'logs'
        ? 'Activity logs'
        : view === 'issues'
          ? 'Bugs filed'
          : stage === 'capture'
            ? 'Capture the bug'
            : stage === 'review'
              ? 'Review and create'
              : 'Bug created';

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <header className="brand-bar sticky top-0 z-20 border-b border-line bg-surface text-fg">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            {/* Chrome's side-panel header already shows the extension name and icon, so we don't repeat them. */}
            {view === 'settings' && (
              <button
                className="btn btn-ghost btn-icon -ml-2"
                onClick={() => setView('main')}
                aria-label="Back to bug report"
              >
                <Icon name="back" />
              </button>
            )}
            <h1
              id="screen-title"
              tabIndex={-1}
              className="min-w-0 truncate text-sm font-semibold text-fg focus:outline-none"
            >
              {title}
            </h1>
          </div>
          {view !== 'settings' && (
            <div className="flex items-center gap-1">
              {view === 'main' && hasWork && session?.stage !== 'success' && <DiscardButton />}
              <button className="btn btn-ghost btn-sm" onClick={() => setView('settings')}>
                <Icon name="settings" /> Settings
              </button>
            </div>
          )}
        </div>
        {view !== 'settings' && ready && (
          <div className="mx-auto w-full max-w-6xl space-y-2.5 px-4 pb-2.5">
            <Segmented
              tabs
              stretch
              label="Panel"
              value={view === 'logs' || view === 'issues' ? view : 'main'}
              onChange={(v) => setView(v)}
              options={[
                { value: 'main', label: 'Report', icon: 'report' },
                { value: 'issues', label: 'Issues', icon: 'jira' },
                {
                  value: 'logs',
                  label: 'Logs',
                  icon: 'activity',
                  ...(problems ? { count: problems, alert: true } : {}),
                },
              ]}
            />
            {view === 'main' && <StepIndicator current={stage} />}
          </div>
        )}
      </header>

      <main
        id="main"
        className="mx-auto w-full max-w-6xl flex-1 space-y-3 px-3 py-3 min-[400px]:px-4 min-[400px]:py-4"
      >
        {locked && (
          <Banner
            tone="warn"
            title="Your API keys are locked"
            actions={
              <button className="btn btn-secondary btn-sm" onClick={() => setUnlockOpen(true)}>
                <Icon name="lock" /> Unlock
              </button>
            }
          >
            Enter your passphrase once after the browser restarts.
          </Banner>
        )}
        {!locked && needsSetup && view === 'main' && (
          <Banner
            tone="info"
            title="Finish setup"
            actions={
              <button className="btn btn-secondary btn-sm" onClick={() => setView('settings')}>
                Open Settings
              </button>
            }
          >
            Add your Jira site and API keys to create issues.
          </Banner>
        )}

        {!ready || !session ? (
          <p className="text-sm text-fg-muted" role="status">
            Loading…
          </p>
        ) : view === 'settings' ? (
          <SettingsScreen />
        ) : view === 'logs' ? (
          <Logs tabUrl={tabUrl} />
        ) : view === 'issues' ? (
          <Issues />
        ) : session.stage === 'capture' ? (
          <Capture key={session.windowId ?? session.tabId} tabUrl={tabUrl} profiles={profiles} />
        ) : session.stage === 'review' ? (
          <Review key={session.windowId ?? session.tabId} />
        ) : (
          <Success key={session.windowId ?? session.tabId} />
        )}
      </main>
      {view !== 'settings' && (
        <footer className="mx-auto w-full max-w-6xl px-4 pb-4 pt-1">
          <PoweredBy />
        </footer>
      )}
      <UnlockDialog
        onUnlocked={() => void send('SECRETS_STATUS', {}).then((s) => useStore.setState({ secrets: s }))}
      />
    </div>
  );
}
