// Draft orchestration: call → parse (strip fences) → Zod → one repair retry (FR-13), timeout + cancel (FR-14).
import { LlmBugDraftSchema } from '@/shared/schemas';
import { LlmError } from '@/shared/errors';
import type { BugDraft, DraftRequest, Secrets, Settings } from '@/shared/types';
import { getAdapter, type CompletionResult, type LlmAdapter } from './adapter';

export function stripCodeFences(text: string): string {
  const t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence) return fence[1]!.trim();
  const first = t.indexOf('{');
  const last = t.lastIndexOf('}');
  return first >= 0 && last > first ? t.slice(first, last + 1) : t;
}

export type ParseResult = { ok: true; draft: BugDraft } | { ok: false; error: string };

export function parseDraft(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(stripCodeFences(text));
  } catch (e) {
    return { ok: false, error: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  const r = LlmBugDraftSchema.safeParse(raw);
  if (!r.success)
    return {
      ok: false,
      error: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    };
  return { ok: true, draft: r.data };
}

export interface DraftDeps {
  settings: Settings;
  secrets: Secrets;
  adapter?: LlmAdapter;
  onStage?: (s: 'calling' | 'validating' | 'repairing') => void;
  log?: (event: string, meta: Record<string, string | number | boolean | undefined>) => void;
}

/** Runs a bug draft. `external` is the cancel signal; a timeout is layered on top. */
export async function runDraft(req: DraftRequest, external: AbortSignal, deps: DraftDeps): Promise<BugDraft> {
  const adapter = deps.adapter ?? getAdapter(deps.settings.llm.provider);
  return runWithRepair(
    (signal, repair) =>
      adapter.draftBug(req, signal, { settings: deps.settings, secrets: deps.secrets, repair }),
    (text) => {
      const r = parseDraft(text);
      return r.ok ? { ok: true, value: r.draft } : r;
    },
    external,
    deps,
    { event: 'llm.draft', what: 'draft', fallback: 'Retry or fill the form manually.' },
  );
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Generic call → validate → one repair retry, with timeout and cancel (FR-13, FR-14).
 * Shared by bug drafts and profile drafts. Logs metadata only.
 */
export async function runWithRepair<T>(
  call: (signal: AbortSignal, repair?: { invalidOutput: string; error: string }) => Promise<CompletionResult>,
  parse: (text: string) => Parsed<T>,
  external: AbortSignal,
  deps: Omit<DraftDeps, 'adapter'>,
  labels: { event: string; what: string; fallback: string },
): Promise<T> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, deps.settings.llm.timeoutMs);
  const onExternal = () => ctrl.abort();
  if (external.aborted) ctrl.abort();
  external.addEventListener('abort', onExternal);
  const started = Date.now();
  const meta = { provider: deps.settings.llm.provider, model: deps.settings.llm.model };

  try {
    deps.onStage?.('calling');
    const first = await call(ctrl.signal);
    deps.onStage?.('validating');
    let parsed = parse(first.text);
    let tokens = (first.usage?.input ?? 0) + (first.usage?.output ?? 0);
    if (!parsed.ok) {
      deps.log?.('llm.invalid_output', { ...meta, attempt: 1 });
      deps.onStage?.('repairing');
      const second = await call(ctrl.signal, { invalidOutput: first.text, error: parsed.error });
      tokens += (second.usage?.input ?? 0) + (second.usage?.output ?? 0);
      parsed = parse(second.text);
      if (!parsed.ok) {
        deps.log?.('llm.invalid_output', { ...meta, attempt: 2 });
        throw new LlmError(
          `The AI returned an invalid ${labels.what} twice. ${labels.fallback}`,
          parsed.error,
          undefined,
          'invalid_output',
        );
      }
    }
    deps.log?.(labels.event, { ...meta, latencyMs: Date.now() - started, tokens, success: true });
    return parsed.value;
  } catch (e) {
    if (ctrl.signal.aborted) {
      const err = timedOut
        ? new LlmError(
            `The AI did not respond within ${Math.round(deps.settings.llm.timeoutMs / 1000)} s.`,
            undefined,
            undefined,
            'timeout',
          )
        : new LlmError('Drafting cancelled.', undefined, undefined, 'cancelled');
      deps.log?.(labels.event, { ...meta, latencyMs: Date.now() - started, success: false, code: err.code });
      throw err;
    }
    if (e instanceof LlmError) {
      deps.log?.(labels.event, {
        ...meta,
        latencyMs: Date.now() - started,
        success: false,
        code: e.code,
        status: e.status,
      });
      throw e;
    }
    deps.log?.(labels.event, { ...meta, latencyMs: Date.now() - started, success: false, code: 'network' });
    throw new LlmError(
      `Could not reach ${deps.settings.llm.provider}. Check your network and endpoint.`,
      e instanceof Error ? e.message : String(e),
      undefined,
      'network',
    );
  } finally {
    clearTimeout(timer);
    external.removeEventListener('abort', onExternal);
  }
}
