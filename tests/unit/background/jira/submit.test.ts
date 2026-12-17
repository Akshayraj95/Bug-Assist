import { describe, expect, it, vi } from 'vitest';
import { linkKeys, submitBug, type SubmitDeps } from '@/background/jira/submit';
import { JiraError } from '@/shared/errors';
import { defaultProfile } from '@/shared/defaults';
import type { SubmitInput } from '@/shared/messages';
import { validDraft } from '../../../fixtures/drafts';
import { createmeta } from '../../../fixtures/createmeta';

const profile = {
  ...defaultProfile(),
  jiraDefaults: { ...defaultProfile().jiraDefaults, fieldMap: { severity: 'customfield_10045' } },
};
const input = (over: Partial<SubmitInput> = {}): SubmitInput => ({
  submissionId: 's1',
  projectKey: 'NEJP',
  issueTypeId: '10004',
  draft: validDraft,
  profileId: 'default',
  assignee: null,
  stories: [{ key: 'NEJP-12', summary: 'Story' }],
  linkTypeName: 'Relates',
  linkDirection: 'outward',
  customFields: { customfield_10070: 'Sprint 12' },
  attachments: [{ fileName: 'a.png', mimeType: 'image/png', base64: 'AQI=' }],
  ...over,
});

function deps(over: Partial<SubmitDeps['api']> = {}) {
  const api = {
    createIssue: vi.fn(async () => ({ id: '1', key: 'NEJP-99' })),
    addAttachment: vi.fn(async () => []),
    createLink: vi.fn(async () => undefined),
    ...over,
  };
  const persisted: unknown[] = [];
  return {
    api,
    persisted,
    d: {
      api,
      meta: createmeta,
      profile,
      siteUrl: 'https://acme.atlassian.net',
      persist: async (_id: string, r: unknown) => void persisted.push(structuredClone(r)),
      sleep: async () => undefined,
    } satisfies SubmitDeps,
  };
}

describe('submitBug (FR-24)', () => {
  it('happy path: create → attach → link', async () => {
    const { api, d } = deps();
    const r = await submitBug(input(), d);
    expect(r.issueKey).toBe('NEJP-99');
    expect(r.issueUrl).toBe('https://acme.atlassian.net/browse/NEJP-99');
    expect(Object.values(r.steps).map((s) => s.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    expect(api.createLink).toHaveBeenCalledWith('Relates', 'NEJP-12', 'NEJP-99');
  });
  it('validates required fields locally and stops before create', async () => {
    const { api, d } = deps();
    const r = await submitBug(input({ customFields: {} }), d);
    expect(r.steps.validate.status).toBe('failed');
    expect(r.fieldErrors).toEqual({ customfield_10070: 'Found in sprint is required' });
    expect(api.createIssue).not.toHaveBeenCalled();
  });
  it('maps 400 errors to form fields', async () => {
    const { d } = deps({
      createIssue: vi.fn(async () => {
        throw new JiraError('bad', '', 400, { customfield_10045: 'invalid option' });
      }),
    });
    const r = await submitBug(input(), d);
    expect(r.steps.create.status).toBe('failed');
    expect(r.fieldErrors).toEqual({ severity: 'invalid option' });
    expect(r.issueKey).toBeUndefined();
  });
  it('persists the key before attachments', async () => {
    const { d, persisted } = deps({
      addAttachment: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    await submitBug(input(), d);
    const firstWithKey = persisted.findIndex((p) => (p as { issueKey?: string }).issueKey);
    const attachRunning = persisted.findIndex(
      (p) => (p as { steps: { attach: { status: string } } }).steps.attach.status === 'running',
    );
    expect(firstWithKey).toBeGreaterThanOrEqual(0);
    expect(firstWithKey).toBeLessThan(attachRunning);
  });
  it('retries each attachment up to 2 times, then reports which step failed', async () => {
    const add = vi.fn(async () => {
      throw new Error('503');
    });
    const { d } = deps({ addAttachment: add });
    const r = await submitBug(input(), d);
    expect(add).toHaveBeenCalledTimes(3);
    expect(r.steps.attach).toMatchObject({
      status: 'failed',
      message: expect.stringContaining('Issue NEJP-99 created; attachment failed'),
    });
    expect(r.steps.link.status).toBe('ok');
  });
  it('retrying a step never creates the issue twice', async () => {
    let fail = true;
    const { api, d } = deps({
      addAttachment: vi.fn(async () => {
        if (fail) throw new Error('x');
        return [];
      }),
    });
    const first = await submitBug(input(), d);
    fail = false;
    const second = await submitBug(input({ previous: first, onlyStep: 'attach' }), d);
    expect(api.createIssue).toHaveBeenCalledTimes(1);
    expect(second.steps.attach.status).toBe('ok');
    expect(second.issueKey).toBe('NEJP-99');
  });
  it('link failure only affects link step; retry link only', async () => {
    let fail = true;
    const { api, d } = deps({
      createLink: vi.fn(async () => {
        if (fail) throw new Error('no perm');
      }),
    });
    const r = await submitBug(input(), d);
    expect(r.steps.link.status).toBe('failed');
    fail = false;
    const r2 = await submitBug(input({ previous: r, onlyStep: 'link' }), d);
    expect(r2.steps.link.status).toBe('ok');
    expect(api.addAttachment).toHaveBeenCalledTimes(1);
  });
  it('skips link without story and attach without files', async () => {
    const { d } = deps();
    const r = await submitBug(input({ stories: [], attachments: [] }), d);
    expect(r.steps.attach.status).toBe('skipped');
    expect(r.steps.link.status).toBe('skipped');
  });
  it('rejects attachments over 10 MB', async () => {
    const { api, d } = deps();
    const big = 'A'.repeat(Math.ceil((10 * 1024 * 1024 + 10) / 3) * 4);
    const r = await submitBug(
      input({ attachments: [{ fileName: 'big.png', mimeType: 'image/png', base64: big }] }),
      d,
    );
    expect(api.addAttachment).not.toHaveBeenCalled();
    expect(r.steps.attach.message).toContain('larger than 10 MB');
  });
  it('uploads screen recordings from IndexedDB without the 10 MB image cap', async () => {
    const { api, d } = deps();
    const big = new Blob([new Uint8Array(12 * 1024 * 1024)], { type: 'video/mp4' });
    const r = await submitBug(
      input({
        attachments: [{ fileName: 'recording.mp4', mimeType: 'video/mp4', blobKey: 'rec:1', size: big.size }],
      }),
      { ...d, loadBlob: async (k) => (k === 'rec:1' ? big : undefined) },
    );
    expect(r.steps.attach.status).toBe('ok');
    expect(api.addAttachment).toHaveBeenCalledWith('NEJP-99', {
      fileName: 'recording.mp4',
      mimeType: 'video/mp4',
      bytes: big,
    });
  });
  it('reports a missing recording blob', async () => {
    const { d } = deps();
    const r = await submitBug(
      input({ attachments: [{ fileName: 'r.webm', mimeType: 'video/webm', blobKey: 'gone', size: 1 }] }),
      { ...d, loadBlob: async () => undefined },
    );
    expect(r.steps.attach.message).toContain('no longer available');
  });
  it('links several stories and retries only the failed ones', async () => {
    const fail = new Set(['NEJP-13']);
    const createLink = vi.fn(async (_t: string, inward: string) => {
      if (fail.has(inward)) throw new Error('no permission');
    });
    const { d } = deps({ createLink });
    const stories = [
      { key: 'NEJP-12', summary: 'A' },
      { key: 'NEJP-13', summary: 'B' },
      { key: 'NEJP-14', summary: 'C' },
    ];
    const r = await submitBug(input({ stories }), d);
    expect(r.steps.link.status).toBe('failed');
    expect(r.steps.link.message).toContain('NEJP-13');
    expect(r.linked).toEqual(['NEJP-12', 'NEJP-14']);
    fail.clear();
    const r2 = await submitBug(input({ stories, previous: r, onlyStep: 'link' }), d);
    expect(r2.steps.link.status).toBe('ok');
    expect(createLink).toHaveBeenCalledTimes(4); // 3 first time + only NEJP-13 on retry
    expect(createLink.mock.calls.map((c) => c[1])).toEqual(['NEJP-12', 'NEJP-13', 'NEJP-14', 'NEJP-13']);
  });
  it('linkKeys direction', () => {
    expect(linkKeys('outward', 'BUG-1', 'ST-1')).toEqual({ outwardKey: 'BUG-1', inwardKey: 'ST-1' });
    expect(linkKeys('inward', 'BUG-1', 'ST-1')).toEqual({ outwardKey: 'ST-1', inwardKey: 'BUG-1' });
  });
});

describe('media under Actual Result', () => {
  it('re-saves the description with the uploaded images and video embedded', async () => {
    const setDescriptionWiki = vi.fn(async () => undefined);
    const { d } = deps({ setDescriptionWiki });
    const r = await submitBug(
      input({
        attachments: [
          { fileName: 'shot.png', mimeType: 'image/png', base64: 'AQI=' },
          { fileName: 'logs.html', mimeType: 'text/html', base64: 'AQI=' },
        ],
      }),
      d,
    );
    expect(r.embedded).toBe(true);
    const [key, wiki] = setDescriptionWiki.mock.calls[0] as unknown as [string, string];
    expect(key).toBe('NEJP-99');
    expect(wiki).toContain('!shot.png!');
    expect(wiki).not.toContain('!logs.html!');
    expect(wiki.indexOf('!shot.png!')).toBeGreaterThan(wiki.indexOf('Actual Result'));
  });
  it('a failed embed keeps the issue and attachments ok, with a note', async () => {
    const { d } = deps({ setDescriptionWiki: vi.fn(async () => Promise.reject(new Error('403'))) });
    const r = await submitBug(input(), d);
    expect(r.steps.attach.status).toBe('ok');
    expect(r.embedded).toBeFalsy();
    expect(r.steps.attach.message).toContain("couldn't be shown under Actual Result");
  });
});
