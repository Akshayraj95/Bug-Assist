// AI profile drafting: output contract + merge into an AppProfile. Pure — unit tested.
import { z } from 'zod';
import type { AppProfile } from './types';

const str = z.string();
export const ProfileDraftSchema = z.object({
  name: str.min(1).max(120),
  urlPatterns: z.array(str).max(10),
  appContext: str.min(20),
  glossary: z.array(z.object({ term: str.min(1), meaning: str })).max(60),
  modules: z.array(z.object({ name: str.min(1), jiraComponent: str, urlHint: str })).max(40),
  environments: z.array(z.object({ name: str.min(1), urlPattern: str })).max(10),
  template: z.object({
    summaryFormat: str.min(3),
    sections: z.array(str.min(1)).min(3).max(12),
    extraInstructions: str,
  }),
  labels: z.array(str).max(10),
  assumptions: z.array(str).max(20),
  questions: z.array(str).max(10),
});
export type ProfileDraft = z.infer<typeof ProfileDraftSchema>;

const s = { type: 'string' } as const;
const arr = (items: object, description?: string) => ({
  type: 'array',
  items,
  ...(description ? { description } : {}),
});
const obj = (properties: Record<string, object>) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});

/** JSON Schema for provider-side enforcement (OpenAI strict / Anthropic tool input). */
export const PROFILE_DRAFT_JSON_SCHEMA = obj({
  name: { type: 'string', description: 'Short profile name, e.g. "Acme B2B Storefront – SIT"' },
  urlPatterns: arr(
    s,
    'Chrome match patterns such as https://*.example.com/* — only hosts the tester mentioned or the current page',
  ),
  appContext: {
    type: 'string',
    description: 'Rich description: purpose, users/roles, key flows, business rules, integrations',
  },
  glossary: arr(obj({ term: s, meaning: s }), 'Domain terms and abbreviations'),
  modules: arr(
    obj({ name: s, jiraComponent: s, urlHint: s }),
    'Functional areas; jiraComponent "" if unknown; urlHint path fragment or ""',
  ),
  environments: arr(obj({ name: s, urlPattern: s }), 'e.g. SIT/UAT/PROD with match patterns; [] if unknown'),
  template: obj({
    summaryFormat: { type: 'string', description: 'e.g. "[{module}] {short description}"' },
    sections: arr(s, 'Ordered description sections'),
    extraInstructions: { type: 'string', description: 'Tone and output language for bug reports' },
  }),
  labels: arr(s, 'Jira labels to add to every bug (lowercase, no spaces)'),
  assumptions: arr(s, 'What you inferred rather than were told'),
  questions: arr(s, 'Missing details the tester should fill in'),
});

export interface ProfileDraftInput {
  description: string;
  page?: { url: string; title: string };
  projectKey?: string;
  jiraComponents?: string[];
  current: AppProfile;
}

const VALID_PATTERN = /^(\*|https?|file):\/\/(\*|\*\.[^/*]+|[^/*]+)(\/.*)$/;

export function buildProfilePrompt(
  i: ProfileDraftInput,
  hasScreenshot: boolean,
): { system: string; user: string } {
  const system = [
    'You are a senior QA lead setting up an application profile for an AI bug-reporting tool.',
    'The profile is given to another AI that drafts Jira bug reports, so be specific and practical.',
    "Use the tester's description, the current page and the screenshot (if any). Do not invent URLs, hosts,",
    'people, credentials or Jira ids. Infer reasonable modules (functional areas) and terms for this kind of application,',
    'and list every inference in "assumptions". List missing information the tester should add in "questions".',
    'Description sections should include at least',
    'Preconditions, Steps to Reproduce, Expected Result, Actual Result and Environment.',
    'URL patterns must be Chrome match patterns (scheme://host/path with * wildcards).',
    'If Jira components are listed, set each module\'s jiraComponent to the exact matching component name, else "".',
    'Write in the language the tester uses unless they ask otherwise. Return ONLY the JSON object.',
  ].join('\n');
  const user = [
    `Tester description:\n${i.description.trim() || '(none)'}`,
    i.page ? `Current page: ${i.page.url} (${i.page.title})` : '',
    i.projectKey ? `Jira project key: ${i.projectKey}` : '',
    i.jiraComponents?.length ? `Jira components in this project: ${i.jiraComponents.join(', ')}` : '',
    `Existing profile (keep anything useful):\n${JSON.stringify({
      name: i.current.name,
      urlPatterns: i.current.urlPatterns,
      appContext: i.current.appContext,
      glossary: i.current.glossary,
      modules: i.current.modules,
      environments: i.current.environments,
    })}`,
    hasScreenshot ? '[Screenshot of the application attached]' : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, user };
}

function mergeBy<T>(base: T[], next: T[], key: (t: T) => string): T[] {
  const map = new Map(base.map((b) => [key(b).toLowerCase(), b]));
  for (const n of next) map.set(key(n).toLowerCase(), n);
  return [...map.values()];
}

/** Apply an AI draft to the profile being edited. Jira ids, field maps and fixed fields are never touched. */
export function mergeProfileDraft(current: AppProfile, d: ProfileDraft, isDefault: boolean) {
  const validPatterns = d.urlPatterns.map((p) => p.trim()).filter((p) => VALID_PATTERN.test(p));
  const dropped = d.urlPatterns.filter((p) => !VALID_PATTERN.test(p.trim()));
  const keepName = isDefault || (current.name.trim() && !/^new profile$/i.test(current.name.trim()));
  const profile: AppProfile = {
    ...current,
    name: keepName ? current.name : d.name,
    urlPatterns: isDefault ? [] : [...new Set([...current.urlPatterns, ...validPatterns])],
    appContext: d.appContext,
    glossary: mergeBy(current.glossary, d.glossary, (g) => g.term),
    modules: mergeBy(
      current.modules,
      d.modules.map((m) => ({
        name: m.name,
        jiraComponent: m.jiraComponent || undefined,
        urlHint: m.urlHint || undefined,
      })),
      (m) => m.name,
    ),
    environments: mergeBy(
      current.environments,
      d.environments.filter((e) => VALID_PATTERN.test(e.urlPattern.trim())),
      (e) => e.name,
    ),
    template: { ...d.template },
    jiraDefaults: {
      ...current.jiraDefaults,
      labels: [
        ...new Set([
          ...current.jiraDefaults.labels,
          ...d.labels.map((l) => l.trim().toLowerCase().replace(/\s+/g, '-')).filter(Boolean),
        ]),
      ],
    },
  };
  const changed = [
    profile.name !== current.name && 'name',
    profile.urlPatterns.length !== current.urlPatterns.length && 'URL patterns',
    'application context',
    d.glossary.length && `glossary (${profile.glossary.length} terms)`,
    d.modules.length && `modules (${profile.modules.length})`,
    d.environments.length && `environments (${profile.environments.length})`,
    'template',
    d.labels.length && 'labels',
  ].filter(Boolean) as string[];
  const assumptions = [...d.assumptions, ...dropped.map((p) => `Ignored an invalid URL pattern: ${p}`)];
  return { profile, changed, assumptions, questions: d.questions };
}
