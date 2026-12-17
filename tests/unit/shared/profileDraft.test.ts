import { describe, expect, it, vi } from 'vitest';
import {
  buildProfilePrompt,
  mergeProfileDraft,
  PROFILE_DRAFT_JSON_SCHEMA,
  type ProfileDraft,
} from '@/shared/profileDraft';
import { parseProfileDraft, runProfileDraft } from '@/background/llm/profile';
import { defaultProfile, defaultSettings } from '@/shared/defaults';
import type { LlmAdapter } from '@/background/llm/adapter';

const draft: ProfileDraft = {
  name: 'Acme B2B Storefront – SIT',
  urlPatterns: ['https://*.shop.example.co.jp/*', 'shop.example.co.jp'],
  appContext: 'B2B storefront for dealers: browse, cart, purchase-order checkout, admin approval.',
  glossary: [{ term: 'PLP', meaning: 'Product listing page' }],
  modules: [
    { name: 'Mini cart', jiraComponent: 'Cart', urlHint: '/cart' },
    { name: 'Search', jiraComponent: '', urlHint: '' },
  ],
  environments: [
    { name: 'SIT', urlPattern: 'https://sit.shop.example.co.jp/*' },
    { name: 'Bad', urlPattern: 'nope' },
  ],
  template: {
    summaryFormat: '[{module}] {short description}',
    sections: ['Preconditions', 'Steps to Reproduce', 'Expected Result', 'Actual Result', 'Environment'],
    extraInstructions: 'Write in English.',
  },
  labels: ['B2B Shop'],
  assumptions: ['Assumed PO checkout'],
  questions: ['What is the UAT URL?'],
};

describe('profile draft schema & prompt', () => {
  it('JSON schema is strict (all properties required, no extras) for OpenAI', () => {
    const check = (o: Record<string, unknown>) => {
      if (o.type === 'object') {
        expect(o.additionalProperties).toBe(false);
        expect(o.required).toEqual(Object.keys(o.properties as object));
        Object.values(o.properties as Record<string, Record<string, unknown>>).forEach(check);
      }
      if (o.type === 'array') check(o.items as Record<string, unknown>);
    };
    check(PROFILE_DRAFT_JSON_SCHEMA as unknown as Record<string, unknown>);
  });
  it('prompt includes description, page, components and existing profile', () => {
    const p = buildProfilePrompt(
      {
        description: 'Dealer portal',
        page: { url: 'https://sit.shop.example.co.jp/plp', title: 'PLP' },
        projectKey: 'NEJP',
        jiraComponents: ['Cart', 'Search'],
        current: defaultProfile(),
      },
      true,
    );
    expect(p.system).toContain('Do not invent URLs');
    expect(p.user).toContain('Dealer portal');
    expect(p.user).toContain('https://sit.shop.example.co.jp/plp');
    expect(p.user).toContain('Cart, Search');
    expect(p.user).toContain('[Screenshot of the application attached]');
  });
  it('parses fenced JSON and rejects bad drafts', () => {
    expect(parseProfileDraft('```json\n' + JSON.stringify(draft) + '\n```').ok).toBe(true);
    expect(parseProfileDraft(JSON.stringify({ ...draft, appContext: 'short' })).ok).toBe(false);
    expect(parseProfileDraft('nope').ok).toBe(false);
  });
});

describe('mergeProfileDraft', () => {
  const current = {
    ...defaultProfile(),
    id: 'p1',
    name: 'New profile',
    urlPatterns: ['https://sit.shop.example.co.jp/*'],
    glossary: [{ term: 'PO', meaning: 'Purchase order' }],
    jiraDefaults: {
      ...defaultProfile().jiraDefaults,
      projectKey: 'NEJP',
      fieldMap: { severity: 'customfield_1' },
      labels: ['ai-drafted'],
    },
  };
  const r = mergeProfileDraft(current, draft, false);
  it('fills fields and keeps Jira mapping untouched', () => {
    expect(r.profile.name).toBe('Acme B2B Storefront – SIT');
    expect(r.profile.appContext).toContain('B2B storefront');
    expect(r.profile.glossary.map((g) => g.term)).toEqual(['PO', 'PLP']);
    expect(r.profile.modules).toEqual([
      { name: 'Mini cart', jiraComponent: 'Cart', urlHint: '/cart' },
      { name: 'Search', jiraComponent: undefined, urlHint: undefined },
    ]);
    expect(r.profile.jiraDefaults.projectKey).toBe('NEJP');
    expect(r.profile.jiraDefaults.fieldMap).toEqual({ severity: 'customfield_1' });
    expect(r.profile.jiraDefaults.labels).toEqual(['ai-drafted', 'b2b-shop']);
    expect(r.profile.id).toBe('p1');
  });
  it('validates URL patterns and environments', () => {
    expect(r.profile.urlPatterns).toEqual([
      'https://sit.shop.example.co.jp/*',
      'https://*.shop.example.co.jp/*',
    ]);
    expect(r.profile.environments).toEqual([{ name: 'SIT', urlPattern: 'https://sit.shop.example.co.jp/*' }]);
    expect(r.assumptions).toContain('Ignored an invalid URL pattern: shop.example.co.jp');
    expect(r.questions).toEqual(['What is the UAT URL?']);
  });
  it('keeps a name the tester typed, and never adds URLs to the default profile', () => {
    expect(mergeProfileDraft({ ...current, name: 'My shop' }, draft, false).profile.name).toBe('My shop');
    expect(mergeProfileDraft(defaultProfile(), draft, true).profile.urlPatterns).toEqual([]);
  });
});

describe('runProfileDraft', () => {
  it('uses the generic structured call and repairs once', async () => {
    const complete = vi
      .fn()
      .mockResolvedValueOnce({ text: '{"name":""}' })
      .mockResolvedValueOnce({ text: JSON.stringify(draft) });
    const adapter = {
      id: 'openai',
      testConnection: vi.fn(),
      draftBug: vi.fn(),
      complete,
    } as unknown as LlmAdapter;
    const d = await runProfileDraft(
      { description: 'x', current: defaultProfile() },
      'IMG',
      new AbortController().signal,
      {
        settings: defaultSettings(),
        secrets: { llmApiKey: 'k' },
        adapter,
      },
    );
    expect(d.name).toBe(draft.name);
    const [req, , ctx] = complete.mock.calls[1]!;
    expect(req.schemaName).toBe('app_profile');
    expect(req.images).toHaveLength(1);
    expect(ctx.repair.error).toContain('name');
    expect(ctx.settings.llm.timeoutMs).toBeGreaterThanOrEqual(90_000);
  });
});
