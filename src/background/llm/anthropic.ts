// Anthropic Messages adapter: base64 image block + forced tool use for JSON enforcement.
import { ANTHROPIC_VERSION, isModernClaude, LIMITS } from '@/shared/constants';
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
  const tools = [{ name: tool, description: req.description, input_schema: req.schema }];
  const maxTokens = req.maxTokens ?? LIMITS.maxOutputTokens;
  if (isModernClaude(settings.llm.model)) {
    // Thinking is always on and counts toward max_tokens; sampling parameters and forced tool use return 400.
    // Effort "low" keeps drafts quick; the model is told to answer through the tool (text JSON is accepted too).
    return {
      model: settings.llm.model,
      max_tokens: maxTokens + MODERN_THINKING_TOKENS,
      system: `${req.system}\n\nAlways answer by calling the ${tool} tool exactly once, with the complete result.`,
      tools,
      tool_choice: { type: 'auto' },
      output_config: { effort: 'low' },
      messages,
    };
  }
  return {
    model: settings.llm.model,
    max_tokens: maxTokens,
    temperature: settings.llm.temperature,
    system: req.system,
    tools,
    tool_choice: { type: 'tool', name: tool },
    messages,
  };
}

/** Extra output budget for the model's thinking on newer Claude models (stays under the non-streaming limit). */
export const MODERN_THINKING_TOKENS = 12000;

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
          max_tokens: isModernClaude(settings.llm.model) ? 256 : 5,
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
      content?: { type: string; name?: string; input?: unknown; text?: string }[];
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    // Newer models may start with thinking blocks: take the tool call, else the last text block.
    const tool = json.content?.find((c) => c.type === 'tool_use' && c.input !== undefined);
    const texts = (json.content ?? []).filter((c) => c.type === 'text' && c.text?.trim());
    const text = tool ? JSON.stringify(tool.input) : (texts[texts.length - 1]?.text ?? '');
    if (!text && json.stop_reason === 'max_tokens')
      throw new Error(
        'Anthropic stopped before answering (output limit reached). Try again, or raise the timeout.',
      );
    return { text, usage: { input: json.usage?.input_tokens, output: json.usage?.output_tokens } };
  },
};
