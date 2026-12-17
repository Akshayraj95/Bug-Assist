import { describe, expect, it } from 'vitest';
import { draftToAdf } from '@/background/jira/adf';
import { adfToWikiWithMedia, escWiki } from '@/background/jira/wiki';
import type { BugDraft } from '@/shared/types';

const draft: BugDraft = {
  summary: '[Cart] Qty not updated',
  issueDescription: 'Clicking *Add* does nothing.',
  module: '',
  severity: '',
  priority: 'High',
  preconditions: ['Logged in'],
  stepsToReproduce: ['Open PLP', 'Click Add to Cart'],
  expectedResult: 'Quantity becomes 1',
  actualResult: 'Quantity stays 0',
  environment: 'SIT',
  testData: [],
  additionalNotes: 'Every time.',
  labels: [],
  suggestedStoryKeywords: [],
  confidence: 'high',
  assumptions: [],
} as unknown as BugDraft;

const adf = draftToAdf(draft, {
  sections: ['Preconditions', 'Steps to Reproduce', 'Expected Result', 'Actual Result', 'Environment'],
  attachmentNames: ['shot-1.png', 'recording.webm'],
  testerName: 'QA',
});

describe('adfToWikiWithMedia', () => {
  const wiki = adfToWikiWithMedia(adf, {
    afterHeading: (h) => /^actual/i.test(h),
    media: ['shot-1.png', 'recording.webm'],
  });
  it('places the media right after the Actual Result section, before the next heading', () => {
    const actual = wiki.indexOf('h3. Actual Result');
    const img = wiki.indexOf('!shot-1.png!');
    const vid = wiki.indexOf('!recording.webm!');
    const env = wiki.indexOf('h3. Environment');
    expect(actual).toBeGreaterThan(-1);
    expect(img).toBeGreaterThan(wiki.indexOf('Quantity stays 0'));
    expect(vid).toBeGreaterThan(img);
    expect(env).toBeGreaterThan(vid);
  });
  it('keeps the rest of the description as wiki markup', () => {
    expect(wiki).toContain('# Open PLP\n# Click Add to Cart');
    expect(wiki).toContain('* Logged in');
    expect(wiki).toContain('Clicking \\*Add\\* does nothing.');
    expect(wiki).toContain('----');
    expect(wiki).toContain('_Drafted with R.Bug Assist; reviewed by QA_');
  });
  it('falls back to before the footer when there is no Actual Result section', () => {
    const w = adfToWikiWithMedia(adf, { afterHeading: () => false, media: ['a.png'] });
    expect(w.indexOf('!a.png!')).toBeLessThan(w.lastIndexOf('----'));
    expect(w.indexOf('!a.png!')).toBeGreaterThan(w.indexOf('h3. Environment'));
  });
  it('escapes wiki characters', () => {
    expect(escWiki('a*b_[c]!d|e')).toBe('a\\*b\\_\\[c\\]\\!d\\|e');
  });
});
