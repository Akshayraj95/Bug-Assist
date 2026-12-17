// Panel-side typed messaging. The panel never calls external URLs; it only talks to the service worker.
import type { SerializedError } from '@/shared/errors';
import {
  PORT_DRAFT,
  PORT_SUBMIT,
  type DraftPortIn,
  type DraftPortOut,
  type Envelope,
  type RequestMap,
  type RequestType,
  type Response,
  type SubmitInput,
  type SubmitPortOut,
} from '@/shared/messages';
import type { BugDraft, Settings, SubmitResult } from '@/shared/types';
import { LLM_HOSTS } from '@/shared/constants';

export class BridgeError extends Error {
  constructor(public error: SerializedError) {
    super(error.message);
  }
}

export async function send<K extends RequestType>(
  type: K,
  payload: RequestMap[K]['req'],
): Promise<Response<K>> {
  const r = (await chrome.runtime.sendMessage({ type, ...payload })) as Envelope<Response<K>> | undefined;
  if (!r)
    throw new BridgeError({
      kind: 'ValidationError',
      message: 'The extension background did not respond. Try again.',
    });
  if (!r.ok) throw new BridgeError(r.error);
  return r.data;
}

export interface DraftHandle {
  cancel(): void;
  done: Promise<BugDraft>;
}

export function startDraft(
  request: Extract<DraftPortIn, { type: 'start' }>['request'],
  onStage: (s: string) => void,
): DraftHandle {
  const requestId = crypto.randomUUID();
  const port = chrome.runtime.connect({ name: PORT_DRAFT });
  let settled = false;
  const done = new Promise<BugDraft>((resolve, reject) => {
    port.onMessage.addListener((m: DraftPortOut) => {
      if (m.requestId !== requestId) return;
      if (m.type === 'progress') onStage(m.stage);
      else {
        settled = true;
        port.disconnect();
        if (m.type === 'result') resolve(m.draft);
        else reject(new BridgeError(m.error));
      }
    });
    port.onDisconnect.addListener(() => {
      if (!settled)
        reject(
          new BridgeError({ kind: 'LlmError', message: 'Connection to the background was lost. Retry.' }),
        );
    });
  });
  port.postMessage({ type: 'start', requestId, request } satisfies DraftPortIn);
  return {
    cancel: () => {
      try {
        port.postMessage({ type: 'cancel', requestId } satisfies DraftPortIn);
      } catch {
        /* already closed */
      }
    },
    done,
  };
}

export function startSubmit(
  input: SubmitInput,
  onProgress: (r: SubmitResult) => void,
): Promise<SubmitResult> {
  const port = chrome.runtime.connect({ name: PORT_SUBMIT });
  let settled = false;
  return new Promise((resolve, reject) => {
    port.onMessage.addListener((m: SubmitPortOut) => {
      if (m.type === 'progress') onProgress(m.result);
      else {
        settled = true;
        port.disconnect();
        if (m.type === 'result') resolve(m.result);
        else reject(new BridgeError(m.error));
      }
    });
    port.onDisconnect.addListener(() => {
      if (!settled)
        reject(
          new BridgeError({
            kind: 'JiraError',
            message: 'Connection to the background was lost. Retry — the issue will not be created twice.',
          }),
        );
    });
    port.postMessage({ type: 'start', input });
  });
}

/** Origins the current settings need (SEC-4). */
export function originsForSettings(s: Settings): string[] {
  const out: string[] = [];
  if (s.jira.authMode === 'oauth') out.push('https://api.atlassian.com/*');
  else if (s.jira.siteUrl) {
    try {
      out.push(new URL(s.jira.siteUrl).origin + '/*');
    } catch {
      /* invalid */
    }
  }
  if (s.aiEnabled) {
    if (s.llm.provider === 'azure-openai' && s.llm.endpoint) {
      try {
        out.push(new URL(s.llm.endpoint).origin + '/*');
      } catch {
        /* invalid */
      }
    } else if (LLM_HOSTS[s.llm.provider]) out.push(LLM_HOSTS[s.llm.provider]!);
  }
  return out;
}

/** Must be called synchronously from a user gesture handler. */
export async function ensureOrigins(origins: string[]): Promise<boolean> {
  if (!origins.length) return true;
  // request() resolves true without prompting when already granted; calling it first keeps the user gesture.
  return chrome.permissions.request({ origins });
}

export function errorMessage(e: unknown): string {
  if (e instanceof BridgeError) return e.error.message;
  if (e instanceof Error) return e.message;
  return String(e);
}
