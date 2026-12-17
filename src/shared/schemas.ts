// Zod mirrors of types.ts. BugDraftSchema is the LLM output contract (FR-13).
import { z } from 'zod';
import { PRIORITIES } from './constants';

export const BugDraftSchema = z.object({
  summary: z.string().min(10).max(180),
  /** Plain-language explanation under the summary: situation, what goes wrong, impact (Jira "Issue" section). */
  issueDescription: z.string().default(''),
  /** @deprecated removed from the bug form (0.9.1); kept optional so older drafts still load. */
  module: z.string().optional(),
  // Free text: the options come from the chosen Jira board (they differ per project). See shared/jiraOptions.ts.
  /** @deprecated removed from the bug form (0.9.1). */
  severity: z.string().optional(),
  priority: z.string().trim().min(1).max(100),
  preconditions: z.array(z.string()).default([]),
  stepsToReproduce: z.array(z.string()).min(1),
  expectedResult: z.string().min(1),
  actualResult: z.string().min(1),
  environment: z.string(),
  testData: z.array(z.string()).default([]),
  additionalNotes: z.string().default(''),
  labels: z.array(z.string()).default([]),
  suggestedStoryKeywords: z.array(z.string()).max(5).default([]),
  confidence: z.enum(['high', 'medium', 'low']),
  assumptions: z.array(z.string()).default([]),
});

/** What the AI must return: generic levels, mapped onto the board's real options on the Review screen. */
export const LlmBugDraftSchema = BugDraftSchema.extend({
  priority: z.enum(PRIORITIES),
  issueDescription: z.string().min(20),
  // The prompt asks for non-empty additional notes; an empty value is still accepted so a draft never fails on it.
});

export const LlmProviderSchema = z.enum(['openai', 'anthropic', 'azure-openai', 'gemini']);

export const SettingsSchema = z.object({
  llm: z.object({
    provider: LlmProviderSchema,
    model: z.string().min(1),
    endpoint: z
      .string()
      .url()
      .optional()
      .or(z.literal('').transform(() => undefined)),
    azureDeployment: z.string().optional(),
    apiVersion: z.string().optional(),
    temperature: z.number().min(0).max(2),
    timeoutMs: z.number().int().min(5000).max(300000),
  }),
  jira: z.object({
    siteUrl: z
      .string()
      .refine(
        (v) => v === '' || /^https:\/\/[^/]+$/.test(v.replace(/\/$/, '')),
        'Must be https://<org>.atlassian.net',
      ),
    email: z.string(),
    authMode: z.enum(['api-token', 'oauth']),
    oauthServer: z.string().optional(),
    cloudId: z.string().optional(),
    siteName: z.string().optional(),
    accountName: z.string().optional(),
  }),
  aiEnabled: z.boolean(),
  defaultProfileId: z.string(),
  /** Navigation step recording: on/off and sites turned on from the panel (besides profile URL patterns). */
  stepCapture: z
    .object({
      enabled: z.boolean(),
      extraSites: z.array(z.string()),
    })
    .default({ enabled: true, extraSites: [] }),
});

export const SecretsSchema = z.object({
  llmApiKey: z.string().optional(),
  jiraApiToken: z.string().optional(),
  jiraOAuth: z
    .object({ accessToken: z.string(), refreshToken: z.string(), expiresAt: z.number(), cloudId: z.string() })
    .optional(),
});

export const BugTemplateSchema = z.object({
  summaryFormat: z.string(),
  sections: z.array(z.string()),
  extraInstructions: z.string(),
});

export const AppProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  urlPatterns: z.array(z.string()),
  appContext: z.string(),
  glossary: z.array(z.object({ term: z.string(), meaning: z.string() })),
  modules: z.array(
    z.object({ name: z.string(), jiraComponent: z.string().optional(), urlHint: z.string().optional() }),
  ),
  environments: z.array(z.object({ name: z.string(), urlPattern: z.string() })),
  severityRules: z.string(),
  template: BugTemplateSchema,
  sendLogsToLlm: z.boolean().default(true),
  jiraDefaults: z.object({
    projectKey: z.string(),
    issueTypeId: z.string(),
    linkTypeName: z.string(),
    linkDirection: z.enum(['outward', 'inward']),
    labels: z.array(z.string()),
    fieldMap: z.record(z.string(), z.string()),
    fixedFields: z.record(z.string(), z.unknown()),
  }),
});
