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
  anthropic: 'claude-sonnet-5-6',
  'azure-openai': 'gpt-4o',
  gemini: 'gemini-2.5-flash',
};

export const ANTHROPIC_VERSION = '2023-06-01';

/** Anthropic model ids that have been retired; saved settings using one move to the current default. */
export const RETIRED_ANTHROPIC_MODELS = [
  'claude-sonnet-4-5',
  'claude-sonnet-4-5-20250929',
  'claude-sonnet-4-20250514',
  'claude-sonnet-4-0',
  'claude-opus-4-20250514',
  'claude-opus-4-1-20250805',
  'claude-3-7-sonnet-20250219',
  'claude-3-7-sonnet-latest',
  'claude-3-5-sonnet-latest',
  'claude-3-5-haiku-20241022',
  'claude-3-haiku-20240307',
];

/**
 * Newer Claude models (generation 5+, and Opus 4.7/4.8) always think, reject `temperature`/`top_p`/`top_k`, and
 * reject forced tool use (`tool_choice` "tool"/"any"). Older ids keep the original request shape.
 */
export function isModernClaude(model: string): boolean {
  const m = /claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?/.exec(model.trim().toLowerCase());
  if (!m) return false;
  const major = Number(m[1]);
  const minor = m[2] && m[2].length <= 2 ? Number(m[2]) : 0;
  return major >= 5 || (major === 4 && minor >= 7);
}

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
