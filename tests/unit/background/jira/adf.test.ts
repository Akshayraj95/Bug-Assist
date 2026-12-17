import { describe, expect, it } from 'vitest';
import { consoleText, draftToAdf, networkText, textToAdf } from '@/background/jira/adf';
import { DEFAULT_SECTIONS } from '@/shared/constants';
import type { PageContext } from '@/shared/types';
import { validDraft } from '../../../fixtures/drafts';

const ctx: PageContext = {
  url: 'https://x',
  title: '',
  userAgent: '',
  browser: '',
  os: '',
  viewport: { width: 1, height: 1, dpr: 1 },
  capturedAt: '',
  evidenceAvailable: true,
  consoleErrors: [{ level: 'error', message: 'TypeError: x is undefined', ts: 't1' }],
  failedRequests: [
    { method: 'POST', url: 'https://api.test/cart?token=abc', status: 500, durationMs: 33, ts: 't2' },
  ],
};

describe('draftToAdf', () => {
  const doc = draftToAdf(validDraft, {
    sections: DEFAULT_SECTIONS,
    attachmentNames: ['screenshot.png'],
    pageContext: ctx,
    testerName: 'Asha',
  });
  const types = doc.content.map((n) => n.type);
  it('is a v1 doc', () => expect(doc).toMatchObject({ type: 'doc', version: 1 }));
  it('uses level-3 headings and the right list types', () => {
    expect(
      doc.content
        .filter((n) => n.type === 'heading')
        .every((n) => (n.attrs as { level: number }).level === 3),
    ).toBe(true);
    expect(types).toContain('orderedList');
    expect(types).toContain('bulletList');
  });
  it('omits empty sections (test data)', () => {
    const headings = doc.content
      .filter((n) => n.type === 'heading')
      .map((n) => (n.content as { text: string }[])[0]!.text);
    expect(headings).toEqual([
      'Issue',
      'Preconditions',
      'Steps to Reproduce',
      'Expected Result',
      'Actual Result',
      'Environment',
      'Additional Notes',
      'Evidence',
    ]);
  });
  it('opens with the issue description (paragraphs), or puts it where the template says', () => {
    expect((doc.content[1] as { content: { text: string }[] }).content[0]!.text).toMatch(/^On the PLP/);
    expect(doc.content.filter((n) => n.type === 'paragraph').length).toBeGreaterThan(1);
    const custom = draftToAdf(validDraft, {
      sections: ['Steps to Reproduce', 'Description'],
      attachmentNames: [],
    });
    const hs = custom.content
      .filter((n) => n.type === 'heading')
      .map((n) => (n.content as { text: string }[])[0]!.text);
    // Template order first; filled sections the template leaves out follow, so nothing reviewed is lost.
    expect(hs).toEqual([
      'Steps to Reproduce',
      'Description',
      'Preconditions',
      'Expected Result',
      'Actual Result',
      'Environment',
      'Additional Notes',
    ]);
    const none = draftToAdf({ ...validDraft, issueDescription: '' }, { sections: [], attachmentNames: [] });
    expect(JSON.stringify(none)).not.toContain('"Issue"'); // no Issue section without a description
  });
  it('Additional Notes reach Jira even when the profile template leaves them out', () => {
    const d = draftToAdf(validDraft, {
      sections: ['Preconditions', 'Steps to Reproduce', 'Expected Result', 'Actual Result', 'Environment'],
      attachmentNames: [],
    });
    const json = JSON.stringify(d);
    expect(json).toContain('Additional Notes');
    expect(json).toContain('Happens on every product in SIT');
    const empty = draftToAdf({ ...validDraft, additionalNotes: '' }, { sections: [], attachmentNames: [] });
    expect(JSON.stringify(empty)).not.toContain('Additional Notes');
  });
  it('evidence has codeBlock and table without query values', () => {
    expect(types).toContain('codeBlock');
    expect(types).toContain('table');
    expect(JSON.stringify(doc)).not.toContain('token=abc');
  });
  it('footer names the reviewer', () =>
    expect(JSON.stringify(doc.content.at(-1))).toContain('reviewed by Asha'));
  it('text helpers', () => {
    expect(textToAdf('a\nb\n\nc').content).toHaveLength(2);
    expect(consoleText(ctx)).toContain('ERROR TypeError');
    expect(networkText(ctx)).toContain('POST https://api.test/cart?token= -> 500');
  });
});
