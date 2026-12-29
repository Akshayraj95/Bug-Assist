// Typed message contract between contexts (PRD: Message contract). Discriminated union on `type`.
import type {
  AppProfile,
  Attachment,
  BugDraft,
  DraftRequest,
  FieldMeta,
  IssueDetail,
  IssueRow,
  IssueTransition,
  JiraIssue,
  JiraIssueType,
  JiraLinkType,
  JiraProject,
  JiraUser,
  MetricEvent,
  PageContext,
  RecentUsage,
  LlmProvider,
  Settings,
  SubmitResult,
  SubmitStepName,
} from './types';
import type { SerializedError } from './errors';
import type { ProfileDraft } from './profileDraft';

export interface SubmitInput {
  submissionId: string;
  projectKey: string;
  issueTypeId: string;
  draft: BugDraft;
  profileId: string;
  assignee: JiraUser | null;
  /** Stories to link the bug to (any number; empty = no links). */
  stories: JiraIssue[];
  linkTypeName: string;
  linkDirection: 'outward' | 'inward';
  customFields: Record<string, unknown>;
  attachments: Attachment[];
  pageContext?: PageContext;
  testerName?: string;
  /** When retrying, the previous result so completed steps are never repeated (no duplicate issues). */
  previous?: SubmitResult;
  onlyStep?: SubmitStepName;
}

export interface JiraSite {
  id: string;
  url: string;
  name: string;
}

export interface SecretsStatus {
  exists: boolean;
  unlocked: boolean;
  hasLlmKey: boolean;
  hasJiraToken: boolean;
  hasJiraOAuth?: boolean;
}

/** Request → response map for one-shot messages (chrome.runtime.sendMessage). */
export interface RequestMap {
  CAPTURE_TAB: {
    req: { tabId: number; windowId?: number };
    res: { pngDataUrl: string; pageContext: PageContext };
  };
  GET_PAGE_CONTEXT: {
    req: Record<string, never>;
    res: Pick<PageContext, 'consoleErrors' | 'failedRequests'> & {
      viewport: PageContext['viewport'];
      userAgent: string;
    };
  };
  /** Step recording (navigation trail): status + buffer for a tab. */
  STEPS_GET: {
    req: { tabId: number };
    res: {
      status: 'on' | 'off' | 'reload' | 'disabled' | 'unsupported';
      buffer?: import('./steps').StepBuffer;
      sitePattern?: string;
    };
  };
  STEPS_CONTROL: {
    req: { tabId: number; action: 'start' | 'stop' | 'pause' | 'resume' | 'clear' };
    res: { buffer?: import('./steps').StepBuffer };
  };
  /** Live console / network logs for a tab (the Logs tab; actions come from STEPS_GET). */
  LOGS_GET: { req: { tabId: number }; res: { logs?: import('./logs').LogBuffer } };
  LOGS_CLEAR: {
    req: { tabId: number; which: 'console' | 'network' | 'all' };
    res: { logs: import('./logs').LogBuffer };
  };
  /** After the tester granted the site's host permission from the panel. */
  STEPS_ENABLE_SITE: { req: { tabId: number; pattern: string }; res: { ok: true } };
  /** Page context without a screenshot (used when the screenshot comes from a recording frame). */
  PAGE_CONTEXT: { req: { tabId: number }; res: PageContext };
  CANCEL_DRAFT: { req: { requestId: string }; res: { cancelled: boolean } };
  /** Screen recording in a small recorder window (keeps the side panel out of the video). */
  REC_OPEN: {
    req: { tabId: number; mic: boolean; systemAudio: boolean; hidePanel: boolean };
    res: { ok: true };
  };
  REC_CONTROL: {
    req: { action: 'pause' | 'resume' | 'stop'; delayMs?: number; auto?: boolean };
    res: { ok: true };
  };
  /** AI-drafts an application profile from the tester's description (+ optional page and screenshot). */
  DRAFT_PROFILE: {
    req: {
      requestId: string;
      description: string;
      page?: { url: string; title: string };
      screenshotPng?: string;
      projectKey?: string;
      current: AppProfile;
    };
    res: ProfileDraft;
  };
  JIRA_GET_PROJECTS: { req: { refresh?: boolean }; res: JiraProject[] };
  JIRA_GET_ISSUE_TYPES: { req: { projectKey: string; refresh?: boolean }; res: JiraIssueType[] };
  JIRA_GET_LINK_TYPES: { req: { refresh?: boolean }; res: JiraLinkType[] };
  JIRA_SEARCH_USERS: { req: { projectKey: string; query: string }; res: JiraUser[] };
  JIRA_SEARCH_STORIES: { req: { projectKey: string; query?: string }; res: JiraIssue[] };
  JIRA_FIND_DUPLICATES: { req: { projectKey: string; summary: string }; res: JiraIssue[] };
  JIRA_GET_CREATEMETA: {
    req: { projectKey: string; issueTypeId: string; refresh?: boolean };
    res: FieldMeta[];
  };
  JIRA_MYSELF: { req: Record<string, never>; res: JiraUser };
  SETTINGS_GET: { req: Record<string, never>; res: Settings };
  SETTINGS_SAVE: { req: { settings: Settings }; res: Settings };
  SETTINGS_TEST_JIRA: {
    req: { settings?: Settings; apiToken?: string };
    res: { ok: boolean; error?: string; displayName?: string };
  };
  SETTINGS_TEST_LLM: { req: { settings?: Settings; apiKey?: string }; res: { ok: boolean; error?: string } };
  /** Models the AI provider offers to this key (typed key, or the saved one). */
  LLM_MODELS: { req: { provider: LlmProvider; apiKey?: string }; res: { models: { id: string; label: string }[] } };
  /** Jira OAuth (Sign in with Atlassian) through the team's token service. */
  JIRA_OAUTH_CONNECT: {
    /** passphrase: first-time setup only (encrypts the tokens). */
    req: { server: string; passphrase?: string };
    res: { sites: JiraSite[]; site: JiraSite; displayName?: string };
  };
  JIRA_OAUTH_SELECT_SITE: { req: { cloudId: string }; res: { site: JiraSite; displayName?: string } };
  JIRA_DISCONNECT: { req: Record<string, never>; res: Settings };
  /** Issues tab. */
  ISSUES_LIST: {
    req: { scope: 'mine' | 'all'; status: 'open' | 'all'; query?: string };
    res: { issues: IssueRow[]; siteUrl: string };
  };
  ISSUE_GET: { req: { key: string }; res: IssueDetail };
  ISSUE_TRANSITIONS: { req: { key: string }; res: IssueTransition[] };
  ISSUE_TRANSITION: {
    req: { key: string; transitionId: string };
    res: { status: string; statusCategory: string };
  };
  ISSUE_COMMENT: {
    req: { key: string; text: string; files: Attachment[]; transitionId?: string; resolution?: string };
    res: { uploaded: string[]; commented: boolean; transitioned?: string; errors: string[] };
  };
  SECRETS_STATUS: { req: Record<string, never>; res: SecretsStatus };
  UNLOCK_SECRETS: { req: { passphrase: string }; res: SecretsStatus };
  SECRETS_SAVE: {
    req: { passphrase?: string; llmApiKey?: string; jiraApiToken?: string };
    res: SecretsStatus;
  };
  SECRETS_LOCK: { req: Record<string, never>; res: SecretsStatus };
  SECRETS_RESET: { req: Record<string, never>; res: SecretsStatus };
  PROFILES_LIST: { req: Record<string, never>; res: AppProfile[] };
  PROFILES_SAVE: { req: { profile: AppProfile }; res: AppProfile[] };
  PROFILES_DELETE: { req: { id: string }; res: AppProfile[] };
  PROFILES_MATCH: {
    req: { url: string };
    res: { profile: AppProfile; matched: boolean; environment?: string };
  };
  CONTENT_SCRIPTS_SYNC: { req: Record<string, never>; res: { registered: string[] } };
  RECENT_GET: { req: Record<string, never>; res: RecentUsage };
  METRICS_GET: { req: Record<string, never>; res: MetricEvent[] };
  METRICS_RECORD: { req: { event: MetricEvent }; res: { ok: true } };
  DEBUG_LOG_GET: { req: Record<string, never>; res: string[] };
}

export type RequestType = keyof RequestMap;
export type Message = { [K in RequestType]: { type: K } & RequestMap[K]['req'] }[RequestType];
export type MessageOf<K extends RequestType> = { type: K } & RequestMap[K]['req'];
export type Response<K extends RequestType> = RequestMap[K]['res'];

export type Envelope<T> = { ok: true; data: T } | { ok: false; error: SerializedError };

// ---- Port protocol for long-running calls (DRAFT_BUG, JIRA_SUBMIT) ----
export const PORT_DRAFT = 'DRAFT_BUG';
export const PORT_SUBMIT = 'JIRA_SUBMIT';

export type DraftPortIn =
  | { type: 'start'; requestId: string; request: Omit<DraftRequest, 'profile'> & { profileId: string } }
  | { type: 'cancel'; requestId: string };
export type DraftPortOut =
  | { type: 'progress'; requestId: string; stage: 'preparing' | 'calling' | 'validating' | 'repairing' }
  | { type: 'result'; requestId: string; draft: BugDraft }
  | { type: 'error'; requestId: string; error: SerializedError };

export type SubmitPortIn = { type: 'start'; input: SubmitInput };
export type SubmitPortOut =
  | { type: 'progress'; result: SubmitResult }
  | { type: 'result'; result: SubmitResult }
  | { type: 'error'; error: SerializedError; result?: SubmitResult };

export const PAGE_EVENT_SOURCE = 'ai-bug-reporter';
export type PageEvent =
  | {
      source: typeof PAGE_EVENT_SOURCE;
      kind: 'console';
      level: 'error' | 'warn';
      message: string;
      src?: string;
      ts: string;
    }
  | {
      source: typeof PAGE_EVENT_SOURCE;
      kind: 'network';
      method: string;
      url: string;
      status: number;
      durationMs: number;
      ts: string;
    };

export function isPageEvent(v: unknown): v is PageEvent {
  return !!v && typeof v === 'object' && (v as { source?: unknown }).source === PAGE_EVENT_SOURCE;
}
