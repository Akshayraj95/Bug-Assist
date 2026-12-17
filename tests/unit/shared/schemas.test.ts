import { describe, expect, it } from 'vitest';
import { AppProfileSchema, BugDraftSchema, LlmBugDraftSchema, SettingsSchema } from '@/shared/schemas';
import { defaultProfile, defaultSettings } from '@/shared/defaults';
import { validDraft } from '../../fixtures/drafts';

describe('BugDraftSchema (FR-13 contract)', () => {
  it('accepts a valid draft', () => expect(BugDraftSchema.safeParse(validDraft).success).toBe(true));
  it('applies defaults', () => {
    const {
      preconditions: _p,
      testData: _t,
      labels: _l,
      assumptions: _a,
      additionalNotes: _n,
      suggestedStoryKeywords: _k,
      ...min
    } = validDraft;
    const r = BugDraftSchema.parse(min);
    expect(r.preconditions).toEqual([]);
    expect(r.additionalNotes).toBe('');
  });
  it.each([
    ['short summary', { summary: 'short' }],
    ['bad priority', { priority: 'Urgent' }],
    ['no steps', { stepsToReproduce: [] }],
    ['too many keywords', { suggestedStoryKeywords: ['a', 'b', 'c', 'd', 'e', 'f'] }],
    ['empty expected', { expectedResult: '' }],
  ])('rejects %s', (_n, patch) =>
    expect(LlmBugDraftSchema.safeParse({ ...validDraft, ...patch }).success).toBe(false),
  );
});

describe('BugDraftSchema (edited draft)', () => {
  it('accepts board-specific severity / priority names', () =>
    expect(BugDraftSchema.safeParse({ ...validDraft, severity: 'S2 - Major', priority: 'P1' }).success).toBe(
      true,
    ));
  it('rejects an empty priority', () =>
    expect(BugDraftSchema.safeParse({ ...validDraft, priority: ' ' }).success).toBe(false));
});

describe('Settings/Profile schemas', () => {
  it('default settings valid', () => expect(SettingsSchema.safeParse(defaultSettings()).success).toBe(true));
  it('rejects non-https Jira site', () => {
    const s = defaultSettings();
    s.jira.siteUrl = 'http://x.atlassian.net';
    expect(SettingsSchema.safeParse(s).success).toBe(false);
  });
  it('default profile valid', () => expect(AppProfileSchema.safeParse(defaultProfile()).success).toBe(true));
});
