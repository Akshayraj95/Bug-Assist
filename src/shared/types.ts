// All domain types (PRD: Data model and schemas). Mirrored by Zod schemas in schemas.ts.
import type { z } from 'zod';
import type { BugDraftSchema } from './schemas';

export type LlmProvider = 'openai' | 'anthropic' | 'azure-openai' | 'gemini';

export interface Settings {
  llm: {
    provider: LlmProvider;
    model: string;
    endpoint?: string;
    azureDeployment?: string;
    apiVersion?: string;
    temperature: number;
    timeoutMs: number;
  };
  jira: {
    siteUrl: string;
    email: string;
    authMode: 'api-token' | 'oauth';
    /** OAuth: the token service that holds the Atlassian app's client secret (server/oauth-token-service). */
    oauthServer?: string;
    /** OAuth: the Jira site chosen at sign-in. */
    cloudId?: string;
    siteName?: string;
    /** OAuth: who signed in (shown on the Connectors page). */
    accountName?: string;
  };
  aiEnabled: boolean;
  defaultProfileId: string;
  stepCapture: { enabled: boolean; extraSites: string[] };
}

export interface Secrets {
  llmApiKey?: string;
  jiraApiToken?: string;
  jiraOAuth?: { accessToken: string; refreshToken: string; expiresAt: number; cloudId: string };
}

export interface BugTemplate {
  summaryFormat: string;
  sections: string[];
  extraInstructions: string;
}

export interface AppProfile {
  id: string;
  name: string;
  urlPatterns: string[];
  appContext: string;
  glossary: { term: string; meaning: string }[];
  modules: { name: string; jiraComponent?: string; urlHint?: string }[];
  environments: { name: string; urlPattern: string }[];
  severityRules: string;
  template: BugTemplate;
  sendLogsToLlm: boolean; // SEC-6 per-profile toggle
  jiraDefaults: {
    projectKey: string;
    issueTypeId: string;
    linkTypeName: string;
    linkDirection: 'outward' | 'inward';
    labels: string[];
    fieldMap: Record<string, string>;
    fixedFields: Record<string, unknown>;
  };
}

export interface ConsoleEntry {
  level: 'error' | 'warn';
  message: string;
  source?: string;
  ts: string;
}
export interface FailedRequest {
  method: string;
  url: string;
  status: number;
  durationMs: number;
  ts: string;
}

export interface PageContext {
  url: string;
  title: string;
  userAgent: string;
  browser: string;
  os: string;
  viewport: { width: number; height: number; dpr: number };
  capturedAt: string;
  environment?: string;
  consoleErrors: ConsoleEntry[];
  failedRequests: FailedRequest[];
  evidenceAvailable: boolean; // false when no host permission / content script not present
  /** Context the app exposes through window.bugAssistContext (role, plan, version, flags) — sanitized. */
  appContext?: Record<string, unknown>;
}

export type BugDraft = z.infer<typeof BugDraftSchema>;

export interface DraftRequest {
  screenshots: { mimeType: 'image/png'; base64: string }[];
  pageContext: PageContext;
  profile: AppProfile;
  testerNote: string;
  /** Optional tester input (FR-20). */
  expected?: string;
  preconditions?: string;
  /** Recorded navigation trail (schemaVersion 1, FR-21). */
  stepTrail?: import('./steps').StepPayload;
  extraInstruction?: string;
}

export interface RecentUsage {
  assignees: JiraUser[]; // last 5
  stories: JiraIssue[]; // last 5
}

export interface JiraUser {
  accountId: string;
  displayName: string;
  avatarUrl?: string;
  emailAddress?: string;
}

export interface JiraIssue {
  key: string;
  summary: string;
  status?: string;
  issueType?: string;
}

/** A bug filed with R.Bug Assist, as listed on the Issues tab. */
export interface IssueRow {
  key: string;
  summary: string;
  status: string;
  /** Jira status category: new | indeterminate | done. */
  statusCategory: string;
  priority?: string;
  assignee?: string;
  reporter?: string;
  issueType?: string;
  created: string;
  updated?: string;
  url: string;
}

export interface IssueComment {
  id: string;
  author: string;
  created: string;
  text: string;
}

export interface IssueAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  created: string;
}

export interface IssueTransition {
  id: string;
  name: string;
  to: string;
  toCategory: string;
  /** Resolution options when the transition asks for one. */
  resolutions?: string[];
  /** Other required fields we can't fill (the tester must close it in Jira). */
  otherRequired: string[];
}

export interface IssueDetail extends IssueRow {
  description: string;
  attachments: IssueAttachment[];
  comments: IssueComment[];
  transitions: IssueTransition[];
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}
export interface JiraIssueType {
  id: string;
  name: string;
  subtask?: boolean;
}
export interface JiraLinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

export interface FieldMeta {
  fieldId: string;
  key: string;
  name: string;
  required: boolean;
  hasDefaultValue: boolean;
  schema: { type: string; items?: string; system?: string; custom?: string };
  allowedValues?: { id?: string; name?: string; value?: string }[];
}

export type SubmitStepName = 'validate' | 'create' | 'attach' | 'link';
export type StepStatus = 'pending' | 'running' | 'ok' | 'failed' | 'skipped';

export interface SubmitResult {
  issueKey?: string;
  issueUrl?: string;
  steps: Record<SubmitStepName, { status: StepStatus; message?: string }>;
  fieldErrors?: Record<string, string>;
}

/** Inline (base64) for small files; `blobKey` points at a Blob in IndexedDB (screen recordings). */
export type Attachment =
  | { fileName: string; mimeType: string; base64: string; blobKey?: undefined; width?: number; height?: number }
  | {
      fileName: string;
      mimeType: string;
      blobKey: string;
      size: number;
      base64?: undefined;
      /** Video frame size, so Jira can show the player at the right shape. */
      width?: number;
      height?: number;
    };

export interface RecordingMeta {
  blobKey: string;
  fileName: string;
  mimeType: string;
  size: number;
  durationMs: number;
  surface: 'browser' | 'window' | 'monitor' | 'unknown';
  hasAudio: boolean;
  recordedAt: string;
}

/** One screenshot of a bug report. The image lives in IndexedDB (`blobKey`) so several fit in session storage. */
export interface Screenshot {
  id: string;
  blobKey: string;
  annotationsJson: string;
  capturedAt: string;
  pageUrl?: string;
  pageTitle?: string;
}

/** Session-persisted work in progress (FR-19). */
export interface SessionDraft {
  /** Tab the panel was last on (captures and steps use the active tab). */
  tabId: number;
  /** Window the bug belongs to — the storage key (`draft:w<windowId>`). */
  windowId?: number;
  stage: 'capture' | 'review' | 'success';
  /** Screenshots in the order they were taken (each with its own annotations). */
  screenshots?: Screenshot[];
  /** The screenshot shown in the annotator. */
  activeShotId?: string;
  /** @deprecated v0.7 single screenshot (data URL) — migrated to `screenshots` on load. */
  screenshotPng?: string;
  annotatedPng?: string;
  /** @deprecated v0.7 annotations of the single screenshot. */
  annotationsJson?: string;
  pageContext?: PageContext;
  profileId?: string;
  testerNote: string;
  draft?: BugDraft;
  aiDraft?: BugDraft; // original AI output, for edit-diff metric
  jira: {
    projectKey?: string;
    issueTypeId?: string;
    assignee?: JiraUser | null;
    /** @deprecated single story from v0.3 drafts — migrated to `stories`. */
    story?: JiraIssue | null;
    stories?: JiraIssue[];
    linkTypeName?: string;
    linkDirection?: 'outward' | 'inward';
    customFields: Record<string, unknown>;
  };
  submitResult?: SubmitResult;
  submissionId?: string;
  recording?: RecordingMeta;
  /** Step trail choices (FR-17): chosen first step and excluded steps. */
  stepSelection?: import('./steps').StepSelection;
  /** Tester's expected result / preconditions typed before drafting (FR-20). */
  expected?: string;
  preconditions?: string;
  /** Auto-capture already ran (or the tester cleared the draft): don't capture again on reopen. */
  autoCaptured?: boolean;
  /** Attach logs.html (console, network and actions timeline) to the Jira bug. Default on. */
  attachLogs?: boolean;
  openedAt: number;
  updatedAt: number;
}

export interface MetricEvent {
  ts: string;
  durationMs: number;
  editedFields: number;
  issueKey: string;
  aiUsed: boolean;
}
