// LlmAdapter interface + registry (PRD: LLM integration).
import { LlmError } from '@/shared/errors';
import type { DraftRequest, LlmProvider, Secrets, Settings } from '@/shared/types';

export interface DraftCallContext {
  settings: Settings;
  secrets: Secrets;
  /** Present on the one automatic repair attempt (FR-13). */
  repair?: { invalidOutput: string; error: string };
}

/** Provider-neutral structured (JSON-schema) completion. Used for bug drafts and profile drafts. */
export interface StructuredRequest {
  system: string;
  user: string;
  images: { mimeType: 'image/png'; base64: string }[];
  schema: Record<string, unknown>;
  /** snake_case; becomes the OpenAI schema name / Anthropic tool name. */
  schemaName: string;
  description: string;
  maxTokens?: number;
}

export type CompletionResult = { text: string; usage?: { input?: number; output?: number } };

export interface LlmAdapter {
  id: LlmProvider;
  testConnection(
    settings: Settings,
    secrets: Secrets,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; error?: string }>;
  /** Generic structured completion; returns raw JSON text, validated by the caller. */
  complete(req: StructuredRequest, signal: AbortSignal, ctx: DraftCallContext): Promise<CompletionResult>;
  /** Returns raw model text (expected to be JSON); validated by the caller. */
  draftBug(
    req: DraftRequest,
    signal: AbortSignal,
    ctx: DraftCallContext,
  ): Promise<{ text: string; usage?: { input?: number; output?: number } }>;
}

const registry = new Map<LlmProvider, LlmAdapter>();

export function registerAdapter(a: LlmAdapter): void {
  registry.set(a.id, a);
}

export function getAdapter(id: LlmProvider): LlmAdapter {
  const a = registry.get(id);
  if (!a)
    throw new LlmError(
      `${id} is not available yet (planned for Phase 2). Choose OpenAI or Anthropic in Settings.`,
      undefined,
      undefined,
      'config',
    );
  return a;
}

/** Shared HTTP error mapping for adapters. Never includes request bodies or keys. */
export async function httpError(provider: string, res: Response): Promise<LlmError> {
  let msg = '';
  try {
    const body = (await res.json()) as { error?: { message?: string } | string; message?: string };
    msg = typeof body.error === 'string' ? body.error : (body.error?.message ?? body.message ?? '');
  } catch {
    /* ignore */
  }
  const human =
    res.status === 401 || res.status === 403
      ? `${provider} rejected the API key (${res.status}).`
      : res.status === 429
        ? `${provider} rate limit or quota exceeded (429).`
        : `${provider} returned HTTP ${res.status}.`;
  return new LlmError(msg ? `${human} ${msg}` : human, msg, res.status, 'http');
}

export function requireKey(secrets: Secrets, provider: string): string {
  if (!secrets.llmApiKey)
    throw new LlmError(
      `No API key saved for ${provider}. Add it in Settings.`,
      undefined,
      undefined,
      'config',
    );
  return secrets.llmApiKey;
}
