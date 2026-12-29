// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../../../msw';
import { listModels, pickAnthropicModels, pickOpenAiModels } from '@/background/llm/models';

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('model lists for the Model dropdown', () => {
  it('keeps OpenAI chat/reasoning models, newest first', () => {
    const r = pickOpenAiModels([
      { id: 'gpt-4o', created: 1 },
      { id: 'text-embedding-3-large', created: 9 },
      { id: 'gpt-4o-audio-preview', created: 8 },
      { id: 'o3', created: 5 },
      { id: 'dall-e-3', created: 7 },
      { id: 'gpt-4o-mini-tts', created: 6 },
    ]);
    expect(r.map((m) => m.id)).toEqual(['o3', 'gpt-4o']);
  });
  it('labels Anthropic models with their display name, newest first', () => {
    const r = pickAnthropicModels([
      { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', created_at: '2026-06-01T00:00:00Z' },
      { id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', created_at: '2026-12-21T00:00:00Z' },
    ]);
    expect(r).toEqual([
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6 (claude-sonnet-5-6)' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (claude-haiku-5-5)' },
    ]);
  });
  it('calls the provider with the key and reports rejections', async () => {
    let key = '';
    server.use(
      http.get('https://api.anthropic.com/v1/models', ({ request }) => {
        key = request.headers.get('x-api-key') ?? '';
        return HttpResponse.json({ data: [{ id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6' }] });
      }),
      http.get('https://api.openai.com/v1/models', () =>
        HttpResponse.json({ error: { message: 'Incorrect API key' } }, { status: 401 }),
      ),
    );
    expect((await listModels('anthropic', 'ak')).map((m) => m.id)).toEqual(['claude-sonnet-5-6']);
    expect(key).toBe('ak');
    await expect(listModels('openai', 'bad')).rejects.toThrow(/rejected the API key/);
    await expect(listModels('anthropic', '')).rejects.toThrow(/API key first/);
  });
});
