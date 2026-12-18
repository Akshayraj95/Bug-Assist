export const STORAGE_KEYS = {
  settings: 'settings',
  secrets: 'secrets.enc',
  profiles: 'profiles',
  recent: 'recent',
  metrics: 'metrics',
  debugLog: 'debugLog',
  jiraCache: 'jiraCache',
  sessionDraftPrefix: 'draft:',
  sessionPassphrase: 'sp',
} as const;

export const LIMITS = {
  consoleBuffer: 50,
  networkBuffer: 20,
  promptConsoleMax: 10,
  promptNetworkMax: 10,
  consoleMessageChars: 300,
  contextBlockChars: 6000,
  maxOutputTokens: 1500,
  llmImageMaxSide: 2000,
  jiraAttachmentMaxBytes: 10 * 1024 * 1024,
  undoSteps: 20,
  recentItems: 5,
  debugLogEntries: 500,
  pbkdf2Iterations: 310_000,
  jiraCacheMs: 24 * 60 * 60 * 1000,
  maxRetries429: 3,
  attachmentRetries: 2,
} as const;

export const DEFAULT_TIMEOUT_MS = 45_000;
export const DEFAULT_TEMPERATURE = 0.2;

export const LLM_HOSTS: Record<string, string> = {
  openai: 'https://api.openai.com/*',
  anthropic: 'https://api.anthropic.com/*',
  gemini: 'https://generativelanguage.googleapis.com/*',
};

export const DEFAULT_MODELS: Record<string, string> = {
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-4-5',
  'azure-openai': 'gpt-4o',
  gemini: 'gemini-2.5-flash',
};

export const ANTHROPIC_VERSION = '2023-06-01';

export const PRIORITIES = ['Highest', 'High', 'Medium', 'Low', 'Lowest'] as const;

export const DEFAULT_SECTIONS = [
  'Preconditions',
  'Steps to Reproduce',
  'Expected Result',
  'Actual Result',
  'Environment',
  'Test Data',
  'Additional Notes',
];

/**
 * The side panel is opened per tab, and the bug in progress (screenshots, recording, note) belongs to that tab:
 * `draft:t<tabId>`. Older versions kept one per window (`draft:w<windowId>`, 0.9.3+) or per tab (`draft:<tabId>`).
 */
export const draftKey = (tabId: number) => `${STORAGE_KEYS.sessionDraftPrefix}t${tabId}`;
export const windowDraftKey = (windowId: number) => `${STORAGE_KEYS.sessionDraftPrefix}w${windowId}`;
export const legacyDraftKey = (tabId: number) => `${STORAGE_KEYS.sessionDraftPrefix}${tabId}`;

/** Side panel page bound to one tab (`?tabId=` pins the panel to it). */
export const sidePanelPath = (tabId: number) => `src/sidepanel/index.html?tabId=${tabId}`;

/** Every issue R.Bug Assist creates carries this label, so the Issues tab can list them. */
export const TRACKING_LABEL = 'rbug-assist';
