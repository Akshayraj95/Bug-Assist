import type { AppProfile, Settings } from './types';
import { DEFAULT_SECTIONS, DEFAULT_TEMPERATURE, DEFAULT_TIMEOUT_MS } from './constants';

export const DEFAULT_PROFILE_ID = 'default';

export function defaultSettings(): Settings {
  return {
    llm: {
      provider: 'openai',
      model: 'gpt-4o',
      temperature: DEFAULT_TEMPERATURE,
      timeoutMs: DEFAULT_TIMEOUT_MS,
    },
    jira: { siteUrl: '', email: '', authMode: 'api-token' },
    aiEnabled: true,
    defaultProfileId: DEFAULT_PROFILE_ID,
    stepCapture: { enabled: true, extraSites: [] },
  };
}

export function defaultProfile(): AppProfile {
  return {
    id: DEFAULT_PROFILE_ID,
    name: 'Default',
    urlPatterns: [],
    appContext: 'A web application under test.',
    glossary: [],
    modules: [],
    environments: [],
    severityRules:
      'Blocker: blocks testing or a core flow with no workaround. Critical: core feature broken, workaround hard. ' +
      'Major: feature broken with workaround. Minor: cosmetic or small functional issue. Trivial: typo or polish.',
    template: {
      summaryFormat: '[{module}] {short description}',
      sections: [...DEFAULT_SECTIONS],
      extraInstructions: 'Write in English. Be concise and factual.',
    },
    sendLogsToLlm: true,
    jiraDefaults: {
      projectKey: '',
      issueTypeId: '',
      linkTypeName: 'Relates',
      linkDirection: 'outward',
      labels: ['ai-drafted'],
      fieldMap: {},
      fixedFields: {},
    },
  };
}

export function blankDraft(environment = ''): import('./types').BugDraft {
  return {
    summary: '',
    issueDescription: '',
    priority: 'Medium',
    preconditions: [],
    stepsToReproduce: [''],
    expectedResult: '',
    actualResult: '',
    environment,
    testData: [],
    additionalNotes: '',
    labels: [],
    suggestedStoryKeywords: [],
    confidence: 'high',
    assumptions: [],
  };
}
