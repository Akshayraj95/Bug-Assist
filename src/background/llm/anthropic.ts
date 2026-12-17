// Anthropic Messages adapter: base64 image block + forced tool use for JSON enforcement.
import { ANTHROPIC_VERSION, LIMITS } from '@/shared/constants';
import type { DraftRequest, Secrets, Settings } from '@/shared/types';
import {
  httpError,
  requireKey,
  type DraftCallContext,
  type LlmAdapter,
  type StructuredRequest,
} from './adapter';
import { bugStructuredRequest, buildRepairMessage } from './prompt';

const URL_MESSAGES = 'https://api.anthropic.com/v1/messages';

function headers(key: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-api-key': key,
    'anthropic-version': ANTHROPIC_VERSION,
    'anthropic-dangerous-direct-browser-access': 'true',
  };
}

export function buildAnthropicBody(
  req: DraftRequest,
  settings: Settings,
  repair?: DraftCallContext['repair'],
) {
  return buildAnthropicStructuredBody(bugStructuredRequest(req), settings, repair);
}

export function buildAnthropicStructuredBody(
  req: StructuredRequest,
  settings: Settings,
  repair?: DraftCallContext['repair'],
) {
  const messages: { role: 'user' | 'assistant'; content: unknown }[] = [
    {
      role: 'user',
      content: [
        ...req.images.map((s) => ({
          type: 'image',
          source: { type: 'base64', media_type: s.mimeType, data: s.base64 },
        })),
        { type: 'text', text: req.user },
      ],
    },
  ];
  if (repair) {
    messages.push({
      role: 'assistant',
      content: [{ type: 'text', text: repair.invalidOutput || '(empty)' }],
    });
    messages.push({
      role: 'user',
      content: [{ type: 'text', text: buildRepairMessage(repair.invalidOutput, repair.error) }],
    });
  }
  const tool = `submit_${req.schemaName}`;
  return {
    model: settings.llm.model,
    max_tokens: req.maxTokens ?? LIMITS.maxOutputTokens,
    temperature: settings.llm.temperature,
    system: req.system,
    tools: [{ name: tool, description: req.description, input_schema: req.schema }],
    tool_choice: { type: 'tool', name: tool },
    messages,
  };
}

export const anthropicAdapter: LlmAdapter = {
  id: 'anthropic',
  async testConnection(settings: Settings, secrets: Secrets, signal?: AbortSignal) {
    try {
      const key = requireKey(secrets, 'Anthropic');
      const res = await fetch(URL_MESSAGES, {
        method: 'POST',
        signal,
        headers: headers(key),
        body: JSON.stringify({
          model: settings.llm.model,
          max_tokens: 5,
          messages: [{ role: 'user', content: 'ping' }],
        }),
      });
      if (!res.ok) return { ok: false, error: (await httpError('Anthropic', res)).message };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  },
  async draftBug(req, signal, ctx) {
    return this.complete(bugStructuredRequest(req), signal, ctx);
  },
  async complete(req, signal, ctx) {
    const key = requireKey(ctx.secrets, 'Anthropic');
    const res = await fetch(URL_MESSAGES, {
      method: 'POST',
      signal,
      headers: headers(key),
      body: JSON.stringify(buildAnthropicStructuredBody(req, ctx.settings, ctx.repair)),
    });
    if (!res.ok) throw await httpError('Anthropic', res);
    const json = (await res.json()) as {
      content?: ({ type: 'tool_use'; name: string; input: unknown } | { type: 'text'; text: string })[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const tool = json.content?.find((c) => c.type === 'tool_use');
    const text =
      tool && 'input' in tool
        ? JSON.stringify(tool.input)
        : (json.content
            ?.filter((c) => c.type === 'text')
            .map((c) => ('text' in c ? c.text : ''))
            .join('') ?? '');
    return { text, usage: { input: json.usage?.input_tokens, output: json.usage?.output_tokens } };
  },
};
