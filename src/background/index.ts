// Service worker: message router. The only context that touches the network or secrets.
import { serializeError } from '@/shared/errors';
import {
  PORT_DRAFT,
  PORT_SUBMIT,
  type DraftPortIn,
  type DraftPortOut,
  type Envelope,
  type Message,
  type MessageOf,
  type RequestType,
  type Response,
  type SubmitPortIn,
  type SubmitPortOut,
} from '@/shared/messages';
import { captureTab, collectContext, downscalePng } from './capture';
import { runDraft } from './llm/draft';
import { runProfileDraft } from './llm/profile';
import { base64ByteLength, dataUrlToBase64 } from '@/shared/util';
import { getAdapter } from './llm/adapter';
import { listModels } from './llm/models';
import { registerAllAdapters } from './llm';
import { findDuplicates, searchStories } from './jira/api';
import { authFrom, basicHeader } from './jira/client';
import { submitBug } from './jira/submit';
import { consoleText, networkText } from './jira/adf';
import { syncContentScripts } from './permissions';
import {
  cachedCreatemeta,
  cachedIssueTypes,
  cachedLinkTypes,
  cachedProjects,
  jiraApi,
  jiraAuth,
  jiraConnected,
} from './jiraService';
import { accessibleSites, normalizeServer, signIn } from './jira/oauth';
import { evidenceName, makeIssuesApi } from './jira/issues';
import { LIMITS } from '@/shared/constants';
import { createClient } from './jira/client';
import { JiraError } from '@/shared/errors';
import * as secrets from './storage/secrets';
import { getSettings, normalizeSettings, saveSettings } from './storage/settings';
import { deleteProfile, listProfiles, saveProfile, selectProfile } from './storage/profiles';
import { getMetrics, getRecent, recordMetric, rememberUsage } from './storage/recent';
import { getLog, log } from './storage/debugLog';
import { getItem, setItem } from './storage/kv';
import { defaultProfile } from '@/shared/defaults';
import { clearBlobs, deleteBlob, getBlob } from '@/shared/blobStore';
import { applyPause, recorderUrl, REC_STATE_KEY, type RecEvent, type RecState } from '@/shared/recording';
import { LockedError, ValidationError } from '@/shared/errors';
import { sessionKey } from './storage/session';
import { openPanelForTab } from '@/shared/panel';
import {
  addStepEvents,
  clearAllStepBuffers,
  enableStepSite,
  forgetTab,
  stepControl,
  stepStatus,
} from './steps';
import type { StepEvent } from '@/shared/steps';
import { sanitizeLogEntries } from '@/shared/logs';
import { addLogEntries, clearAllLogBuffers, clearLogs, forgetTabLogs, getLogs } from './logs';
import type { SessionDraft } from '@/shared/types';

registerAllAdapters();

// The side panel is opened per tab (see openPanelForTab), so it stays on the tab it was opened for instead of showing
// on every tab of the window. The toolbar icon (and its Alt+Shift+B shortcut) opens it for the current tab.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => undefined);
chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) void openPanelForTab(tab.id).catch(() => undefined);
});

chrome.runtime.onInstalled.addListener(() => {
  void listProfiles().then(syncContentScripts);
  void log('installed', { version: chrome.runtime.getManifest().version });
});
chrome.runtime.onStartup.addListener(() => {
  // Recordings belong to the browser session, like drafts in chrome.storage.session.
  void clearBlobs().catch(() => undefined);
});
chrome.permissions.onAdded.addListener(() => void listProfiles().then(syncContentScripts));
chrome.permissions.onRemoved.addListener(() => void listProfiles().then(syncContentScripts));

// ---------- one-shot messages ----------
type Handler<K extends RequestType> = (
  msg: MessageOf<K>,
  sender: chrome.runtime.MessageSender,
) => Promise<Response<K>>;
type Handlers = { [K in RequestType]?: Handler<K> };

const activeDrafts = new Map<string, AbortController>();

async function resolveProfile(url: string) {
  const [profiles, settings] = await Promise.all([listProfiles(), getSettings()]);
  return selectProfile(profiles, url, settings.defaultProfileId);
}

const handlers: Handlers = {
  CAPTURE_TAB: async (m) => {
    const t0 = Date.now();
    const r = await captureTab(m, async (url) => (await resolveProfile(url)).environment);
    void log('capture', { ms: Date.now() - t0, evidence: r.pageContext.evidenceAvailable });
    return r;
  },
  PAGE_CONTEXT: async (m) =>
    collectContext(await chrome.tabs.get(m.tabId), async (url) => (await resolveProfile(url)).environment),
  DRAFT_PROFILE: async (m) => {
    const ctrl = new AbortController();
    activeDrafts.set(m.requestId, ctrl);
    try {
      const [settings, sec] = await Promise.all([getSettings(), secrets.getSecrets()]);
      // Map modules to real Jira components when Jira is set up (best effort).
      let jiraComponents: string[] | undefined;
      if (m.projectKey && (await jiraConnected()))
        jiraComponents = await (await jiraApi()).components(m.projectKey).catch(() => undefined);
      const shot = m.screenshotPng ? await downscalePng(dataUrlToBase64(m.screenshotPng)) : undefined;
      return await runProfileDraft(
        {
          description: m.description,
          page: m.page,
          projectKey: m.projectKey,
          jiraComponents,
          current: m.current,
        },
        shot,
        ctrl.signal,
        { settings, secrets: sec, log: (e, meta) => void log(e, meta) },
      );
    } finally {
      activeDrafts.delete(m.requestId);
    }
  },
  REC_OPEN: async (m) => {
    const existing = await getItem<RecState>('session', REC_STATE_KEY);
    if (existing) throw new ValidationError('A recording is already running. Stop it first.');
    const opts = { tabId: m.tabId, mic: m.mic, systemAudio: m.systemAudio, hidePanel: m.hidePanel };
    const win = await chrome.windows.create({
      url: chrome.runtime.getURL(recorderUrl(opts)),
      type: 'popup',
      width: 440,
      height: 300,
      focused: true,
    });
    const target = await chrome.tabs.get(m.tabId).catch(() => undefined);
    const state: RecState = {
      status: 'starting',
      tabId: m.tabId,
      windowId: win?.id,
      targetWindowId: target?.windowId,
      startedAt: 0,
      pausedTotal: 0,
      pausedAt: null,
      surface: 'unknown',
      hidePanel: m.hidePanel,
    };
    await setItem('session', REC_STATE_KEY, state);
    return { ok: true as const };
  },
  REC_CONTROL: async (m) => {
    if (m.action === 'pause' && m.auto) {
      const st = await getItem<RecState>('session', REC_STATE_KEY);
      if (st) await setItem('session', REC_STATE_KEY, { ...st, autoPaused: true });
    }
    await sendToRecorder(
      m.action === 'pause'
        ? { type: 'REC_PAUSE' }
        : m.action === 'resume'
          ? { type: 'REC_RESUME', delayMs: m.delayMs }
          : { type: 'REC_STOP', panelOpened: true },
    );
    return { ok: true as const };
  },
  CANCEL_DRAFT: async (m) => {
    const c = activeDrafts.get(m.requestId);
    c?.abort();
    return { cancelled: !!c };
  },
  SETTINGS_GET: async () => getSettings(),
  SETTINGS_SAVE: async (m) => {
    const saved = await saveSettings(m.settings);
    await syncContentScripts(await listProfiles());
    if (!saved.stepCapture.enabled) {
      await clearAllStepBuffers();
      await clearAllLogBuffers();
    }
    return saved;
  },
  SETTINGS_TEST_JIRA: async (m) => {
    const s = m.settings ? normalizeSettings(m.settings) : await getSettings();
    if (s.jira.authMode === 'oauth') {
      try {
        const me = await (await jiraApi()).myself();
        return { ok: true, displayName: me.displayName };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
    const token = m.apiToken || (await secrets.getSecrets()).jiraApiToken;
    try {
      const auth = authFrom(s, { jiraApiToken: token });
      const res = await fetch(`${auth.siteUrl}/rest/api/3/myself`, {
        headers: { Authorization: basicHeader(auth.email, auth.apiToken), Accept: 'application/json' },
        credentials: 'omit',
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          ok: false,
          error: `HTTP ${res.status}${res.status === 401 ? ' – email or API token is wrong' : ''}${body && res.status !== 401 ? `: ${body.slice(0, 200)}` : ''}`,
        };
      }
      const me = (await res.json()) as { displayName?: string };
      return { ok: true, displayName: me.displayName };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },
  JIRA_OAUTH_CONNECT: async (m) => {
    const server = normalizeServer(m.server);
    // The tokens go into the encrypted vault: make sure it can be written before sending the tester to sign in.
    const vault = await secrets.status();
    if (!vault.exists && (!m.passphrase || m.passphrase.length < 8))
      throw new ValidationError('Choose a passphrase of at least 8 characters to encrypt your sign-in.');
    if (vault.exists && !vault.unlocked) throw new LockedError();
    const tokens = await signIn(server, {
      launch: (url) => chrome.identity.launchWebAuthFlow({ url, interactive: true }),
      extensionId: chrome.runtime.id,
    });
    const sites = await accessibleSites(tokens.accessToken);
    if (!sites.length)
      throw new JiraError('Your Atlassian account has no Jira site that allowed R.Bug Assist access.');
    const current = await getSettings();
    const site = sites.find((x) => x.id === current.jira.cloudId) ?? sites[0]!;
    await secrets.save({ jiraOAuth: { ...tokens, cloudId: site.id }, passphrase: m.passphrase });
    const displayName = await applyJiraSite(server, site);
    void log('jira.oauth', { sites: sites.length });
    return { sites, site, displayName };
  },
  JIRA_OAUTH_SELECT_SITE: async (m) => {
    const sec = await secrets.getSecrets();
    if (!sec.jiraOAuth) throw new JiraError('Sign in with Atlassian first.');
    const sites = await accessibleSites((await jiraApiToken()) ?? sec.jiraOAuth.accessToken);
    const site = sites.find((x) => x.id === m.cloudId);
    if (!site) throw new JiraError('That Jira site is not available for your account.');
    await secrets.save({ jiraOAuth: { ...sec.jiraOAuth, cloudId: site.id } });
    const s = await getSettings();
    const displayName = await applyJiraSite(s.jira.oauthServer ?? '', site);
    return { site, displayName };
  },
  ISSUES_LIST: async (m) => {
    const s = await getSettings();
    const api = makeIssuesApi(createClient(jiraAuth), s.jira.siteUrl);
    return { issues: await api.list(m), siteUrl: s.jira.siteUrl };
  },
  ISSUE_GET: async (m) => {
    const s = await getSettings();
    return makeIssuesApi(createClient(jiraAuth), s.jira.siteUrl).detail(m.key);
  },
  ISSUE_TRANSITIONS: async (m) => {
    const s = await getSettings();
    return makeIssuesApi(createClient(jiraAuth), s.jira.siteUrl).transitions(m.key);
  },
  ISSUE_TRANSITION: async (m) => {
    const s = await getSettings();
    const t = await makeIssuesApi(createClient(jiraAuth), s.jira.siteUrl).transition(m.key, m.transitionId);
    void log('jira.transition', { category: t.toCategory });
    return { status: t.to, statusCategory: t.toCategory };
  },
  ISSUE_COMMENT: async (m) => {
    const s = await getSettings();
    const api = makeIssuesApi(createClient(jiraAuth), s.jira.siteUrl);
    const files = m.files.slice(0, 10).map((f, i) => ({ ...f, fileName: evidenceName(f.fileName, i) }));
    const big = files.find((f) => f.base64 && base64ByteLength(f.base64) > LIMITS.jiraAttachmentMaxBytes);
    if (big) throw new ValidationError(`${big.fileName} is larger than 10 MB.`);
    const r = await api.comment(m.key, { ...m, files });
    void log('jira.comment', {
      files: r.uploaded.length,
      transitioned: !!r.transitioned,
      errors: r.errors.length,
    });
    return r;
  },
  JIRA_DISCONNECT: async () => {
    const s = await getSettings();
    if (s.jira.authMode === 'oauth') await secrets.save({ jiraOAuth: null }).catch(() => undefined);
    return saveSettings({
      ...s,
      jira: {
        ...s.jira,
        cloudId: undefined,
        siteName: undefined,
        accountName: undefined,
        ...(s.jira.authMode === 'oauth' ? { siteUrl: '' } : {}),
      },
    });
  },
  LLM_MODELS: async (m) => {
    const key = m.apiKey || (await secrets.getSecrets()).llmApiKey || '';
    return { models: await listModels(m.provider, key, AbortSignal.timeout(15000)) };
  },
  SETTINGS_TEST_LLM: async (m) => {
    const s = m.settings ? normalizeSettings(m.settings) : await getSettings();
    const key = m.apiKey || (await secrets.getSecrets()).llmApiKey;
    try {
      const r = await getAdapter(s.llm.provider).testConnection(
        s,
        { llmApiKey: key },
        AbortSignal.timeout(20000),
      );
      void log('llm.test', { provider: s.llm.provider, ok: r.ok });
      return r;
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },
  SECRETS_STATUS: async () => secrets.status(),
  UNLOCK_SECRETS: async (m) => secrets.unlock(m.passphrase),
  SECRETS_SAVE: async (m) => secrets.save(m),
  SECRETS_LOCK: async () => secrets.lock(),
  SECRETS_RESET: async () => secrets.reset(),
  PROFILES_LIST: async () => listProfiles(),
  PROFILES_SAVE: async (m) => {
    const list = await saveProfile(m.profile);
    await syncContentScripts(list);
    return list;
  },
  PROFILES_DELETE: async (m) => {
    const list = await deleteProfile(m.id);
    await syncContentScripts(list);
    return list;
  },
  PROFILES_MATCH: async (m) => resolveProfile(m.url),
  STEPS_GET: async (m) => stepStatus(m.tabId),
  STEPS_CONTROL: async (m) => {
    const tab = await chrome.tabs.get(m.tabId).catch(() => undefined);
    // "Clear history" clears the whole activity log: steps, console and network.
    if (m.action === 'clear') await clearLogs(m.tabId, 'all');
    return { buffer: await stepControl(m.tabId, m.action, tab?.url ?? '') };
  },
  LOGS_GET: async (m) => ({ logs: await getLogs(m.tabId) }),
  LOGS_CLEAR: async (m) => ({ logs: await clearLogs(m.tabId, m.which) }),
  STEPS_ENABLE_SITE: async (m) => {
    if (!(await chrome.permissions.contains({ origins: [m.pattern] })))
      throw new ValidationError('R.Bug Assist has not been allowed on this site yet.');
    await enableStepSite(m.tabId, m.pattern);
    return { ok: true as const };
  },
  CONTENT_SCRIPTS_SYNC: async () => ({ registered: await syncContentScripts(await listProfiles()) }),
  JIRA_MYSELF: async () => (await jiraApi()).myself(),
  JIRA_GET_PROJECTS: async (m) => cachedProjects(m.refresh),
  JIRA_GET_ISSUE_TYPES: async (m) => cachedIssueTypes(m.projectKey, m.refresh),
  JIRA_GET_LINK_TYPES: async (m) => cachedLinkTypes(m.refresh),
  JIRA_GET_CREATEMETA: async (m) => cachedCreatemeta(m.projectKey, m.issueTypeId, m.refresh),
  JIRA_SEARCH_USERS: async (m) => (await jiraApi()).assignableUsers(m.projectKey, m.query),
  JIRA_SEARCH_STORIES: async (m) => searchStories(await jiraApi(), m.projectKey, m.query),
  JIRA_FIND_DUPLICATES: async (m) => findDuplicates(await jiraApi(), m.projectKey, m.summary),
  RECENT_GET: async () => getRecent(),
  METRICS_GET: async () => getMetrics(),
  METRICS_RECORD: async (m) => {
    await recordMetric(m.event);
    return { ok: true as const };
  },
  DEBUG_LOG_GET: async () => getLog(),
};

chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse: (r: Envelope<unknown>) => void) => {
  if (sender.id !== chrome.runtime.id) return false;
  // Only extension pages may send commands — content scripts (web-page origins) are ignored.
  if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  const h = handlers[msg?.type] as Handler<RequestType> | undefined;
  if (!h) return false;
  h(msg as never, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e: unknown) => {
      const err = serializeError(e);
      void log('error', { type: msg.type, kind: err.kind, status: err.status });
      sendResponse({ ok: false, error: err });
    });
  return true;
});

// Step events from the content script (web pages): the only message pages may send, and only for their own tab.
chrome.runtime.onMessage.addListener((msg: { type?: string; events?: StepEvent[] }, sender) => {
  if (msg?.type !== 'STEP_EVENTS' || sender.id !== chrome.runtime.id) return false;
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0 || !Array.isArray(msg.events)) return false;
  void addStepEvents(tabId, msg.events.slice(0, 200));
  return false;
});
// Console and network log batches from the same content script (masked in the page).
chrome.runtime.onMessage.addListener((msg: { type?: string; entries?: unknown }, sender) => {
  if (msg?.type !== 'LOG_EVENTS' || sender.id !== chrome.runtime.id) return false;
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0) return false;
  void addLogEntries(tabId, sanitizeLogEntries(msg.entries));
  return false;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void forgetTab(tabId);
  void forgetTabLogs(tabId);
  // The tab's side panel closed with it, so its bug in progress can't be reached any more.
  void chrome.storage.session.remove(sessionKey(tabId)).catch(() => undefined);
});

// ---------- long-running ports ----------
chrome.runtime.onConnect.addListener((port) => {
  if (port.sender?.id !== chrome.runtime.id || !port.sender.url?.startsWith(chrome.runtime.getURL('')))
    return port.disconnect();
  if (port.name === PORT_DRAFT) handleDraftPort(port);
  else if (port.name === PORT_SUBMIT) handleSubmitPort(port);
});

function handleDraftPort(port: chrome.runtime.Port) {
  const post = (m: DraftPortOut) => {
    try {
      port.postMessage(m);
    } catch {
      /* panel closed */
    }
  };
  const mine = new Set<string>();
  port.onDisconnect.addListener(() => mine.forEach((id) => activeDrafts.get(id)?.abort()));
  port.onMessage.addListener(async (msg: DraftPortIn) => {
    if (msg.type === 'cancel') {
      activeDrafts.get(msg.requestId)?.abort();
      return;
    }
    const { requestId, request } = msg;
    const ctrl = new AbortController();
    activeDrafts.set(requestId, ctrl);
    mine.add(requestId);
    try {
      post({ type: 'progress', requestId, stage: 'preparing' });
      const [settings, profiles, sec] = await Promise.all([
        getSettings(),
        listProfiles(),
        secrets.getSecrets(),
      ]);
      const profile = profiles.find((p) => p.id === request.profileId) ?? defaultProfile();
      const screenshots = await Promise.all(
        request.screenshots.map(async (s) => ({
          mimeType: s.mimeType,
          base64: await downscalePng(s.base64),
        })),
      );
      const draft = await runDraft({ ...request, profile, screenshots }, ctrl.signal, {
        settings,
        secrets: sec,
        onStage: (stage) => post({ type: 'progress', requestId, stage }),
        log: (e, meta) => void log(e, meta),
      });
      post({ type: 'result', requestId, draft });
    } catch (e) {
      post({ type: 'error', requestId, error: serializeError(e) });
    } finally {
      activeDrafts.delete(requestId);
      mine.delete(requestId);
    }
  });
}

function handleSubmitPort(port: chrome.runtime.Port) {
  const post = (m: SubmitPortOut) => {
    try {
      port.postMessage(m);
    } catch {
      /* panel closed — progress is persisted */
    }
  };
  port.onMessage.addListener(async (msg: SubmitPortIn) => {
    if (msg.type !== 'start') return;
    const input = msg.input;
    try {
      const [settings, profiles] = await Promise.all([getSettings(), listProfiles()]);
      const profile = profiles.find((p) => p.id === input.profileId) ?? defaultProfile();
      const api = await jiraApi();
      const meta = await cachedCreatemeta(input.projectKey, input.issueTypeId).catch(() => []);
      // Idempotency: pick up a persisted result for this submission (e.g. after SW restart).
      const persistedKey = `submit:${input.submissionId}`;
      const persisted = await getItem<typeof input.previous>('session', persistedKey);
      const attachments = [...input.attachments];
      if (input.pageContext?.consoleErrors.length)
        attachments.push(textAttachment('console.txt', consoleText(input.pageContext)));
      if (input.pageContext?.failedRequests.length)
        attachments.push(textAttachment('network.txt', networkText(input.pageContext)));
      const t0 = Date.now();
      const result = await submitBug(
        { ...input, attachments, previous: input.previous ?? persisted },
        {
          api,
          meta,
          profile,
          siteUrl: settings.jira.siteUrl,
          onProgress: (r) => post({ type: 'progress', result: r }),
          persist: (id, r) => setItem('session', `submit:${id}`, r),
          loadBlob: getBlob,
        },
      );
      void log('jira.submit', {
        ms: Date.now() - t0,
        create: result.steps.create.status,
        attach: result.steps.attach.status,
        link: result.steps.link.status,
      });
      if (result.issueKey) await rememberUsage(input.assignee, input.stories);
      post({ type: 'result', result });
    } catch (e) {
      post({ type: 'error', error: serializeError(e) });
    }
  });
}

/** Switch Jira to OAuth on this site and remember who signed in. */
async function applyJiraSite(
  server: string,
  site: { id: string; url: string; name: string },
): Promise<string | undefined> {
  const s = await getSettings();
  await saveSettings({
    ...s,
    jira: {
      ...s.jira,
      authMode: 'oauth',
      oauthServer: server,
      cloudId: site.id,
      siteUrl: site.url,
      siteName: site.name,
    },
  });
  const me = await (await jiraApi()).myself().catch(() => undefined);
  const after = await getSettings();
  await saveSettings({ ...after, jira: { ...after.jira, accountName: me?.displayName } });
  return me?.displayName;
}

/** A fresh OAuth access token (refreshing if needed), or undefined when Jira isn't on OAuth. */
async function jiraApiToken(): Promise<string | undefined> {
  const a = await jiraAuth().catch(() => undefined);
  return a?.kind === 'oauth' ? a.accessToken : undefined;
}

function textAttachment(fileName: string, text: string) {
  const bytes = new TextEncoder().encode(text);
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return { fileName, mimeType: 'text/plain', base64: btoa(s) };
}

// ---------- screen recording (recorder window) ----------
async function sendToRecorder(cmd: Record<string, unknown>): Promise<void> {
  const st = await getItem<RecState>('session', REC_STATE_KEY);
  if (!st) return;
  await chrome.runtime.sendMessage({ target: 'recorder', ...cmd }).catch(() => undefined);
}

async function setBadge(state: RecState | undefined): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ color: '#dc2626' }).catch(() => undefined);
  const text =
    !state || state.status === 'starting'
      ? ''
      : state.status === 'paused'
        ? '❚❚'
        : state.status === 'saving'
          ? '…'
          : 'REC';
  await chrome.action.setBadgeText({ text }).catch(() => undefined);
  await chrome.action
    .setTitle({
      title: text ? 'Recording — open R.Bug Assist to pause or stop' : 'R.Bug Assist — report a bug',
    })
    .catch(() => undefined);
}

async function endRecording(): Promise<void> {
  await chrome.storage.session.remove(REC_STATE_KEY);
  await setBadge(undefined);
}

chrome.runtime.onMessage.addListener((msg: RecEvent, sender) => {
  if (msg?.type !== 'REC_EVENT' || sender.id !== chrome.runtime.id) return false;
  void (async () => {
    const st = await getItem<RecState>('session', REC_STATE_KEY);
    switch (msg.event) {
      case 'started':
        if (st) {
          const next: RecState = {
            ...st,
            status: 'recording',
            startedAt: msg.startedAt,
            surface: msg.surface,
            pausedTotal: 0,
            pausedAt: null,
          };
          await setItem('session', REC_STATE_KEY, next);
          await setBadge(next);
          void log('rec.start', { surface: msg.surface, hidden: st.hidePanel });
        }
        break;
      case 'paused':
      case 'resumed':
        if (st) {
          const next = applyPause(st, msg.event, msg.at, msg.event === 'paused' && !!st.autoPaused);
          await setItem('session', REC_STATE_KEY, next);
          await setBadge(next);
        }
        break;
      case 'saving':
        if (st) {
          const next: RecState = { ...st, status: 'saving' };
          await setItem('session', REC_STATE_KEY, next);
          await setBadge(next);
        }
        break;
      case 'saved': {
        // The recording goes into the bug in progress of the tab it was started from.
        const tabId = st?.tabId ?? msg.tabId;
        const tab = await chrome.tabs.get(tabId).catch(() => undefined);
        if (!tab) {
          await endRecording();
          break;
        }
        const key = sessionKey(tabId);
        const draft = await getItem<SessionDraft>('session', key);
        if (draft?.recording && draft.recording.blobKey !== msg.meta.blobKey)
          await deleteBlob(draft.recording.blobKey).catch(() => undefined);
        const base: SessionDraft = draft ?? {
          tabId,
          windowId: tab.windowId,
          stage: 'capture',
          testerNote: '',
          jira: { customFields: {} },
          openedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await setItem('session', key, { ...base, recording: msg.meta, updatedAt: Date.now() });
        await endRecording();
        void log('rec.saved', { ms: msg.meta.durationMs, bytes: msg.meta.size });
        break;
      }
      case 'error':
        await endRecording();
        if (msg.code !== 'cancelled')
          await setItem('session', 'recError', { message: msg.message, code: msg.code, at: Date.now() });
        break;
    }
  })();
  return false;
});

// The recorder window was closed by hand: the recording is gone.
chrome.windows.onRemoved.addListener((windowId) => {
  void (async () => {
    const st = await getItem<RecState>('session', REC_STATE_KEY);
    if (st?.windowId !== windowId || st.status === 'saving') return;
    await endRecording();
    await setItem('session', 'recError', {
      message:
        'The recorder window was closed, so the recording was discarded. Use Stop to keep a recording.',
      code: 'failed',
      at: Date.now(),
    });
  })();
});

// Tab the running recording belongs to, kept in memory so the stop shortcut can reopen its panel without an await.
let recTabId: number | undefined;
void getItem<RecState>('session', REC_STATE_KEY).then((s) => (recTabId ??= s?.tabId));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && REC_STATE_KEY in changes)
    recTabId = (changes[REC_STATE_KEY]!.newValue as RecState | undefined)?.tabId;
});

// Keyboard shortcut to stop a recording while the panel is hidden. A shortcut counts as a user gesture, so the side
// panel can be reopened right away (chrome.sidePanel.open must be called synchronously, before any await).
chrome.commands.onCommand.addListener((command) => {
  if (command !== 'stop-recording') return;
  const opened =
    recTabId !== undefined
      ? openPanelForTab(recTabId).then(
          () => true,
          () => false,
        )
      : Promise.resolve(false);
  void opened.then((panelOpened) => sendToRecorder({ type: 'REC_STOP', panelOpened }));
});
