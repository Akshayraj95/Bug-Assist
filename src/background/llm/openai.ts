// OpenAI Chat Completions adapter: image_url data URL + response_format json_schema (strict).
import { LIMITS } from '@/shared/constants';
import type { DraftRequest, Secrets, Settings } from '@/shared/types';
import {
  httpError,
  requireKey,
  type DraftCallContext,
  type LlmAdapter,
  type StructuredRequest,
} from './adapter';
import { bugStructuredRequest, buildRepairMessage } from './prompt';

const URL_CHAT = 'https://api.openai.com/v1/chat/completions';

type Msg = { role: 'system' | 'user' | 'assistant'; content: string | unknown[] };

export function buildOpenAiBody(req: DraftRequest, settings: Settings, repair?: DraftCallContext['repair']) {
  return buildOpenAiStructuredBody(bugStructuredRequest(req), settings, repair);
}

export function buildOpenAiStructuredBody(
  req: StructuredRequest,
  settings: Settings,
  repair?: DraftCallContext['repair'],
) {
  const max = req.maxTokens ?? LIMITS.maxOutputTokens;
  const messages: Msg[] = [
    { role: 'system', content: req.system },
    {
      role: 'user',
      content: [
        { type: 'text', text: req.user },
        ...req.images.map((s) => ({
          type: 'image_url',
          image_url: { url: `data:${s.mimeType};base64,${s.base64}`, detail: 'high' },
        })),
      ],
    },
  ];
  if (repair) {
    messages.push({ role: 'assistant', content: repair.invalidOutput });
    messages.push({ role: 'user', content: buildRepairMessage(repair.invalidOutput, repair.error) });
  }
  return {
    model: settings.llm.model,
    // Reasoning models (o-series, gpt-5*) reject a non-default temperature.
    ...(isReasoningModel(settings.llm.model) ? {} : { temperature: settings.llm.temperature }),
    max_completion_tokens: isReasoningModel(settings.llm.model) ? max * 4 : max,
    messages,
    response_format: {
      type: 'json_schema',
      json_schema: { name: req.schemaName, strict: true, schema: req.schema },
    },
  };
}

export function isReasoningModel(model: string): boolean {
  return /^(o\d|gpt-5)/i.test(model);
}

export function chatUrl(settings: Settings): {
  url: string;
  headers: (key: string) => Record<string, string>;
} {
  if (settings.llm.provider === 'azure-openai') {
    const base = (settings.llm.endpoint ?? '').replace(/\/+$/, '');
    const url = `${base}/openai/deployments/${encodeURIComponent(settings.llm.azureDeployment ?? '')}/chat/completions?api-version=${encodeURIComponent(settings.llm.apiVersion || '2024-10-21')}`;
    return { url, headers: (key) => ({ 'api-key': key }) };
  }
  return { url: URL_CHAT, headers: (key) => ({ Authorization: `Bearer ${key}` }) };
}

function makeAdapter(id: 'openai' | 'azure-openai', label: string): LlmAdapter {
  return {
    id,
    async testConnection(settings: Settings, secrets: Secrets, signal?: AbortSignal) {
      try {
        const key = requireKey(secrets, label);
        const { url, headers } = chatUrl(settings);
        const res = await fetch(url, {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json', ...headers(key) },
          body: JSON.stringify({
            model: settings.llm.model,
            max_completion_tokens: 16,
            messages: [{ role: 'user', content: 'ping' }],
          }),
        });
        if (!res.ok) return { ok: false, error: (await httpError(label, res)).message };
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    async draftBug(req, signal, ctx) {
      return this.complete(bugStructuredRequest(req), signal, ctx);
    },
    async complete(req, signal, ctx) {
      const key = requireKey(ctx.secrets, label);
      const { url, headers } = chatUrl(ctx.settings);
      const res = await fetch(url, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', ...headers(key) },
        body: JSON.stringify(buildOpenAiStructuredBody(req, ctx.settings, ctx.repair)),
      });
      if (!res.ok) throw await httpError(label, res);
      const json = (await res.json()) as {
        choices?: { message?: { content?: string; refusal?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const m = json.choices?.[0]?.message;
      return {
        text: m?.content ?? m?.refusal ?? '',
        usage: { input: json.usage?.prompt_tokens, output: json.usage?.completion_tokens },
      };
    },
  };
}

export const openAiAdapter = makeAdapter('openai', 'OpenAI');
/** Azure OpenAI shares the request shape; wired for Phase 2 but usable now if configured. */
export const azureOpenAiAdapter = makeAdapter('azure-openai', 'Azure OpenAI');
