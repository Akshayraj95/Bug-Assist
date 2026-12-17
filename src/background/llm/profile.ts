// AI profile drafting in the service worker.
import {
  buildProfilePrompt,
  PROFILE_DRAFT_JSON_SCHEMA,
  ProfileDraftSchema,
  type ProfileDraft,
  type ProfileDraftInput,
} from '@/shared/profileDraft';
import type { Secrets, Settings } from '@/shared/types';
import { getAdapter, type LlmAdapter } from './adapter';
import { runWithRepair, stripCodeFences } from './draft';

export function parseProfileDraft(
  text: string,
): { ok: true; value: ProfileDraft } | { ok: false; error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(stripCodeFences(text));
  } catch (e) {
    return { ok: false, error: `Invalid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  const r = ProfileDraftSchema.safeParse(raw);
  if (!r.success)
    return {
      ok: false,
      error: r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    };
  return { ok: true, value: r.data };
}

export async function runProfileDraft(
  input: ProfileDraftInput,
  screenshot: string | undefined,
  external: AbortSignal,
  deps: {
    settings: Settings;
    secrets: Secrets;
    adapter?: LlmAdapter;
    log?: (event: string, meta: Record<string, string | number | boolean | undefined>) => void;
  },
): Promise<ProfileDraft> {
  const adapter = deps.adapter ?? getAdapter(deps.settings.llm.provider);
  const p = buildProfilePrompt(input, !!screenshot);
  const req = {
    system: p.system,
    user: p.user,
    images: screenshot ? [{ mimeType: 'image/png' as const, base64: screenshot }] : [],
    schema: PROFILE_DRAFT_JSON_SCHEMA as unknown as Record<string, unknown>,
    schemaName: 'app_profile',
    description: 'Submit the drafted application profile.',
    maxTokens: 4000,
  };
  // Profiles are longer than bug drafts: allow at least 90 s.
  const settings = {
    ...deps.settings,
    llm: { ...deps.settings.llm, timeoutMs: Math.max(deps.settings.llm.timeoutMs, 90_000) },
  };
  return runWithRepair(
    (signal, repair) => adapter.complete(req, signal, { settings, secrets: deps.secrets, repair }),
    parseProfileDraft,
    external,
    { settings, secrets: deps.secrets, log: deps.log },
    { event: 'llm.profile', what: 'profile', fallback: 'Retry, or fill the profile in yourself.' },
  );
}
