// @vitest-environment node
// Contract tests for LLM adapters against recorded-style responses (MSW).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../../../msw';
import { anthropicAdapter, buildAnthropicBody } from '@/background/llm/anthropic';
import { buildOpenAiBody, openAiAdapter, azureOpenAiAdapter } from '@/background/llm/openai';
import { defaultProfile, defaultSettings } from '@/shared/defaults';
import type { DraftRequest, Settings } from '@/shared/types';
import { validDraft, validDraftJson } from '../../../fixtures/drafts';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const req: DraftRequest = {
  screenshots: [{ mimeType: 'image/png', base64: 'iVBORw0K' }],
  profile: defaultProfile(),
  testerNote: 'note',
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
const settings = (p: Settings['llm']['provider'], model = 'm'): Settings => ({
  ...defaultSettings(),
  llm: { ...defaultSettings().llm, provider: p, model },
});
const sig = () => new AbortController().signal;

describe('OpenAI adapter', () => {
  it('builds body with image data URL and strict json_schema', () => {
    const b = buildOpenAiBody(req, settings('openai', 'gpt-4o'));
    const user = b.messages[1]!.content as { type: string; image_url?: { url: string } }[];
    expect(user.some((c) => c.image_url?.url.startsWith('data:image/png;base64,iVBORw0K'))).toBe(true);
    expect(b.response_format.json_schema.strict).toBe(true);
    expect(b).toMatchObject({ temperature: 0.2, max_completion_tokens: 1500 });
  });
  it('omits temperature for reasoning models', () => {
    expect('temperature' in buildOpenAiBody(req, settings('openai', 'o4-mini'))).toBe(false);
  });
  it('sends bearer key and returns text', async () => {
    let auth = '';
    server.use(
      http.post('https://api.openai.com/v1/chat/completions', ({ request }) => {
        auth = request.headers.get('authorization') ?? '';
        return HttpResponse.json({
          choices: [{ message: { content: validDraftJson } }],
          usage: { prompt_tokens: 10, completion_tokens: 20 },
        });
      }),
    );
    const r = await openAiAdapter.draftBug(req, sig(), {
      settings: settings('openai'),
      secrets: { llmApiKey: 'sk-test' },
    });
    expect(auth).toBe('Bearer sk-test');
    expect(JSON.parse(r.text)).toEqual(validDraft);
  });
  it('maps 401 and 429', async () => {
    server.use(
      http.post('https://api.openai.com/v1/chat/completions', () =>
        HttpResponse.json({ error: { message: 'Incorrect API key' } }, { status: 401 }),
      ),
    );
    await expect(
      openAiAdapter.draftBug(req, sig(), { settings: settings('openai'), secrets: { llmApiKey: 'k' } }),
    ).rejects.toMatchObject({ status: 401, message: expect.stringContaining('rejected the API key') });
    server.use(
      http.post('https://api.openai.com/v1/chat/completions', () => HttpResponse.json({}, { status: 429 })),
    );
    await expect(
      openAiAdapter.draftBug(req, sig(), { settings: settings('openai'), secrets: { llmApiKey: 'k' } }),
    ).rejects.toMatchObject({ status: 429 });
  });
  it('requires a key', async () => {
    await expect(
      openAiAdapter.draftBug(req, sig(), { settings: settings('openai'), secrets: {} }),
    ).rejects.toMatchObject({ code: 'config' });
  });
  it('testConnection reports exact error', async () => {
    server.use(
      http.post('https://api.openai.com/v1/chat/completions', () =>
        HttpResponse.json({ error: { message: 'model not found' } }, { status: 404 }),
      ),
    );
    expect(await openAiAdapter.testConnection(settings('openai'), { llmApiKey: 'k' })).toEqual({
      ok: false,
      error: expect.stringContaining('model not found'),
    });
  });
  it('Azure uses deployment URL and api-key header', async () => {
    let hdr = '';
    server.use(
      http.post('https://res.openai.azure.com/openai/deployments/dep/chat/completions', ({ request }) => {
        hdr = request.headers.get('api-key') ?? '';
        return HttpResponse.json({ choices: [{ message: { content: '{}' } }] });
      }),
    );
    const s = settings('azure-openai');
    s.llm.endpoint = 'https://res.openai.azure.com';
    s.llm.azureDeployment = 'dep';
    await azureOpenAiAdapter.draftBug(req, sig(), { settings: s, secrets: { llmApiKey: 'az' } });
    expect(hdr).toBe('az');
  });
});

describe('Anthropic adapter', () => {
  it('builds body with base64 image block and forced tool', () => {
    const b = buildAnthropicBody(req, settings('anthropic'), { invalidOutput: 'bad', error: 'e' });
    const first = b.messages[0]!.content as { type: string; source?: { data: string } }[];
    expect(first[0]).toMatchObject({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0K' },
    });
    expect(b.tool_choice).toEqual({ type: 'tool', name: 'submit_bug_draft' });
    expect(b.messages).toHaveLength(3);
  });
  it('sends required headers and extracts tool input', async () => {
    let h: Headers | null = null;
    server.use(
      http.post('https://api.anthropic.com/v1/messages', ({ request }) => {
        h = request.headers;
        return HttpResponse.json({
          content: [{ type: 'tool_use', name: 'submit_bug_draft', input: validDraft }],
          usage: { input_tokens: 1, output_tokens: 2 },
        });
      }),
    );
    const r = await anthropicAdapter.draftBug(req, sig(), {
      settings: settings('anthropic'),
      secrets: { llmApiKey: 'ak' },
    });
    expect(h!.get('x-api-key')).toBe('ak');
    expect(h!.get('anthropic-version')).toBe('2023-06-01');
    expect(h!.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(JSON.parse(r.text)).toEqual(validDraft);
  });
  it('falls back to text content', async () => {
    server.use(
      http.post('https://api.anthropic.com/v1/messages', () =>
        HttpResponse.json({ content: [{ type: 'text', text: 'hello' }] }),
      ),
    );
    expect(
      (
        await anthropicAdapter.draftBug(req, sig(), {
          settings: settings('anthropic'),
          secrets: { llmApiKey: 'ak' },
        })
      ).text,
    ).toBe('hello');
  });
});

describe('generic structured completion', () => {
  it('Anthropic names the tool after the schema', async () => {
    const { buildAnthropicStructuredBody } = await import('@/background/llm/anthropic');
    const b = buildAnthropicStructuredBody(
      {
        system: 's',
        user: 'u',
        images: [],
        schema: { type: 'object' },
        schemaName: 'app_profile',
        description: 'd',
        maxTokens: 4000,
      },
      settings('anthropic'),
    );
    expect(b.tool_choice).toEqual({ type: 'tool', name: 'submit_app_profile' });
    expect(b.max_tokens).toBe(4000);
  });
  it('OpenAI uses the schema name and token budget', async () => {
    const { buildOpenAiStructuredBody } = await import('@/background/llm/openai');
    const b = buildOpenAiStructuredBody(
      {
        system: 's',
        user: 'u',
        images: [],
        schema: { type: 'object' },
        schemaName: 'app_profile',
        description: 'd',
        maxTokens: 4000,
      },
      settings('openai', 'gpt-4o'),
    );
    expect(b.response_format.json_schema.name).toBe('app_profile');
    expect(b.max_completion_tokens).toBe(4000);
  });
});

describe('newer Claude models (Sonnet 5.6 and later)', () => {
  it('tells modern from older model ids', async () => {
    const { isModernClaude } = await import('@/shared/constants');
    for (const m of [
      'claude-sonnet-5-6',
      'claude-opus-5',
      'claude-haiku-5-5',
      'claude-opus-4-7',
      'claude-fable-5-2',
    ])
      expect(isModernClaude(m)).toBe(true);
    for (const m of ['claude-sonnet-4-6', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-5', 'gpt-4o', 'm'])
      expect(isModernClaude(m)).toBe(false);
  });
  it('drops temperature and forced tool use, adds thinking budget and low effort', () => {
    const b = buildAnthropicBody(req, settings('anthropic', 'claude-sonnet-5-6')) as Record<string, unknown>;
    expect(b.temperature).toBeUndefined();
    expect(b.tool_choice).toEqual({ type: 'auto' });
    expect(b.output_config).toEqual({ effort: 'low' });
    expect(b.max_tokens).toBeGreaterThan(10000);
    expect(String(b.system)).toContain('submit_bug_draft');
  });
  it('reads the tool call after thinking blocks, or the last text block', async () => {
    server.use(
      http.post('https://api.anthropic.com/v1/messages', () =>
        HttpResponse.json({
          content: [
            { type: 'thinking', thinking: '…' },
            { type: 'text', text: 'Here it is.' },
            { type: 'tool_use', name: 'submit_bug_draft', input: validDraft },
          ],
        }),
      ),
    );
    const ctx = { settings: settings('anthropic', 'claude-sonnet-5-6'), secrets: { llmApiKey: 'ak' } };
    expect(JSON.parse((await anthropicAdapter.draftBug(req, sig(), ctx)).text)).toEqual(validDraft);
    server.use(
      http.post('https://api.anthropic.com/v1/messages', () =>
        HttpResponse.json({
          content: [
            { type: 'thinking', thinking: '…' },
            { type: 'text', text: '{"a":1}' },
          ],
        }),
      ),
    );
    expect((await anthropicAdapter.draftBug(req, sig(), ctx)).text).toBe('{"a":1}');
  });
});
