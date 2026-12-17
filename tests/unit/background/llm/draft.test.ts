import { describe, expect, it, vi } from 'vitest';
import { parseDraft, runDraft, stripCodeFences } from '@/background/llm/draft';
import type { LlmAdapter } from '@/background/llm/adapter';
import { defaultProfile, defaultSettings } from '@/shared/defaults';
import { LlmError } from '@/shared/errors';
import type { DraftRequest } from '@/shared/types';
import { fencedDraft, invalidDraftJson, notJson, validDraftJson } from '../../../fixtures/drafts';

const req: DraftRequest = {
  screenshots: [{ mimeType: 'image/png', base64: 'AAA' }],
  profile: defaultProfile(),
  testerNote: 'n',
  pageContext: {
    url: 'https://x',
    title: '',
    userAgent: '',
    browser: '',
    os: '',
    viewport: { width: 1, height: 1, dpr: 1 },
    capturedAt: '',
    consoleErrors: [],
    failedRequests: [],
    evidenceAvailable: false,
  },
};

function fakeAdapter(outputs: (string | (() => Promise<string>))[]): LlmAdapter & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    id: 'openai',
    calls,
    testConnection: async () => ({ ok: true }),
    complete: async () => ({ text: '' }),
    draftBug: vi.fn(async (_r, signal: AbortSignal, ctx) => {
      calls.push(ctx.repair);
      const o = outputs.shift()!;
      const text = typeof o === 'string' ? o : await o();
      if (signal.aborted) throw new DOMException('aborted', 'AbortError');
      return { text };
    }),
  };
}

const deps = (adapter: LlmAdapter, timeoutMs = 45000) => ({
  settings: { ...defaultSettings(), llm: { ...defaultSettings().llm, timeoutMs } },
  secrets: {},
  adapter,
});

describe('parseDraft (FR-13)', () => {
  it('strips code fences', () => {
    expect(stripCodeFences(fencedDraft)).toBe(validDraftJson);
    expect(stripCodeFences('prefix ' + validDraftJson + ' suffix')).toBe(validDraftJson);
  });
  it('valid', () => expect(parseDraft(fencedDraft).ok).toBe(true));
  it('invalid json', () => expect(parseDraft(notJson)).toMatchObject({ ok: false }));
  it('schema failure lists paths', () => {
    const r = parseDraft(invalidDraftJson);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/priority/);
  });
});

describe('runDraft', () => {
  it('returns a valid draft on first try', async () => {
    const a = fakeAdapter([validDraftJson]);
    const d = await runDraft(req, new AbortController().signal, deps(a));
    expect(d.summary).toContain('Mini cart');
    expect(a.calls).toEqual([undefined]);
  });
  it('repairs once after invalid output', async () => {
    const a = fakeAdapter([invalidDraftJson, validDraftJson]);
    const d = await runDraft(req, new AbortController().signal, deps(a));
    expect(d.priority).toBe('High');
    expect(a.calls[1]).toMatchObject({ invalidOutput: invalidDraftJson });
  });
  it('second failure → invalid_output error, never reaches UI', async () => {
    const a = fakeAdapter([notJson, notJson]);
    await expect(runDraft(req, new AbortController().signal, deps(a))).rejects.toMatchObject({
      code: 'invalid_output',
    });
  });
  it('cancel aborts (FR-14)', async () => {
    const ctrl = new AbortController();
    const a = fakeAdapter([() => new Promise((r) => setTimeout(() => r(validDraftJson), 50))]);
    const p = runDraft(req, ctrl.signal, deps(a));
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
  });
  it('times out', async () => {
    const a = fakeAdapter([() => new Promise((r) => setTimeout(() => r(validDraftJson), 80))]);
    await expect(runDraft(req, new AbortController().signal, deps(a, 20))).rejects.toMatchObject({
      code: 'timeout',
    });
  });
  it('passes through adapter LlmErrors', async () => {
    const a = fakeAdapter([]);
    a.draftBug = async () => {
      throw new LlmError('OpenAI rejected the API key (401).', undefined, 401, 'http');
    };
    await expect(runDraft(req, new AbortController().signal, deps(a))).rejects.toMatchObject({ status: 401 });
  });
  it('logs metadata only', async () => {
    const log = vi.fn();
    await runDraft(req, new AbortController().signal, { ...deps(fakeAdapter([validDraftJson])), log });
    const all = JSON.stringify(log.mock.calls);
    expect(all).not.toContain('AAA');
    expect(all).toContain('latencyMs');
  });
});
