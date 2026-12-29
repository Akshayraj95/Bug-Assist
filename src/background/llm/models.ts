// Models the provider offers to this API key, for the Model dropdown in Settings → Connectors.
// Anthropic: GET /v1/models. OpenAI: GET /v1/models, narrowed to models that can draft (chat/reasoning).
import { ANTHROPIC_VERSION } from '@/shared/constants';
import type { LlmProvider } from '@/shared/types';
import { httpError } from './adapter';

export interface ModelOption {
  id: string;
  label: string;
}

/** OpenAI lists every model (audio, images, embeddings…): keep the ones the Chat Completions call can use. */
export function pickOpenAiModels(data: { id: string; created?: number }[]): ModelOption[] {
  const skip =
    /(audio|realtime|tts|transcribe|whisper|dall-e|image|embedding|moderation|search|instruct|babbage|davinci|computer-use|codex)/i;
  return data
    .filter((m) => /^(gpt-|o\d|chatgpt-)/i.test(m.id) && !skip.test(m.id))
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
    .map((m) => ({ id: m.id, label: m.id }));
}

export function pickAnthropicModels(
  data: { id: string; display_name?: string; created_at?: string }[],
): ModelOption[] {
  return [...data]
    .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
    .map((m) => ({ id: m.id, label: m.display_name ? `${m.display_name} (${m.id})` : m.id }));
}

export async function listModels(
  provider: LlmProvider,
  key: string,
  signal?: AbortSignal,
): Promise<ModelOption[]> {
  if (!key) throw new Error('Enter the API key first.');
  if (provider === 'anthropic') {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      signal,
      headers: {
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    });
    if (!res.ok) throw await httpError('Anthropic', res);
    const json = (await res.json()) as {
      data?: { id: string; display_name?: string; created_at?: string }[];
    };
    return pickAnthropicModels(json.data ?? []);
  }
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/models', {
      signal,
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!res.ok) throw await httpError('OpenAI', res);
    const json = (await res.json()) as { data?: { id: string; created?: number }[] };
    return pickOpenAiModels(json.data ?? []);
  }
  throw new Error('This provider has no model list — type the model or deployment name.');
}
