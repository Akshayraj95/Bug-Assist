// Jira Cloud REST v3 client: Basic auth, 429 Retry-After backoff, typed errors (PRD: Jira integration).
import { LIMITS } from '@/shared/constants';
import { JiraError, LockedError } from '@/shared/errors';
import type { Secrets, Settings } from '@/shared/types';

export interface BasicAuth {
  kind?: 'basic';
  siteUrl: string;
  email: string;
  apiToken: string;
}
/** OAuth (3LO): requests go to api.atlassian.com/ex/jira/<cloudId>; `refresh` forces a new access token. */
export interface OAuthAuth {
  kind: 'oauth';
  siteUrl: string;
  baseUrl: string;
  accessToken: string;
  refresh?: () => Promise<string>;
}
export type JiraAuth = BasicAuth | OAuthAuth;

export function authFrom(settings: Settings, secrets: Secrets): BasicAuth {
  if (!settings.jira.siteUrl || !settings.jira.email)
    throw new JiraError('Jira site URL and email are not set. Open Settings.');
  if (!secrets.jiraApiToken) throw new JiraError('No Jira API token saved. Open Settings.');
  return {
    siteUrl: settings.jira.siteUrl.replace(/\/+$/, ''),
    email: settings.jira.email,
    apiToken: secrets.jiraApiToken,
  };
}

export function basicHeader(email: string, token: string): string {
  const bytes = new TextEncoder().encode(`${email}:${token}`);
  let s = '';
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return `Basic ${btoa(s)}`;
}

export interface RequestOpts {
  method?: 'GET' | 'POST' | 'PUT';
  json?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type AuthProvider = () => Promise<JiraAuth>;

export function createClient(getAuth: AuthProvider) {
  async function request<T>(path: string, opts: RequestOpts = {}): Promise<T> {
    let auth: JiraAuth;
    try {
      auth = await getAuth();
    } catch (e) {
      if (e instanceof LockedError) throw e;
      throw e instanceof JiraError ? e : new JiraError(String(e));
    }
    const sleep = opts.sleep ?? defaultSleep;
    const oauth = auth.kind === 'oauth';
    const base = auth.kind === 'oauth' ? auth.baseUrl : auth.siteUrl;
    const headers: Record<string, string> = {
      Authorization:
        auth.kind === 'oauth' ? `Bearer ${auth.accessToken}` : basicHeader(auth.email, auth.apiToken),
      Accept: 'application/json',
      // Required for attachments; also avoids XSRF rejection on POSTs from an extension origin.
      'X-Atlassian-Token': 'no-check',
    };
    let body: BodyInit | undefined;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    } else if (opts.form) body = opts.form;

    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetch(base + path, {
          method: opts.method ?? 'GET',
          headers,
          body,
          signal: opts.signal,
          credentials: 'omit',
        });
      } catch (e) {
        throw new JiraError(
          `Could not reach Jira at ${auth.siteUrl}. Check the site URL and your network.`,
          e instanceof Error ? e.message : String(e),
        );
      }
      if (res.status === 429 && attempt < LIMITS.maxRetries429) {
        const ra = Number(res.headers.get('Retry-After'));
        await sleep(
          (Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000 * 2 ** attempt) + Math.floor(Math.random() * 250),
        );
        continue;
      }
      // OAuth: an access token can expire mid-session — refresh once and retry.
      if (res.status === 401 && auth.kind === 'oauth' && auth.refresh && !refreshed) {
        refreshed = true;
        headers.Authorization = `Bearer ${await auth.refresh()}`;
        continue;
      }
      if (res.ok) {
        if (res.status === 204) return undefined as T;
        const t = await res.text();
        return (t ? JSON.parse(t) : undefined) as T;
      }
      throw await toJiraError(res, path, oauth);
    }
  }
  return { request };
}

export async function toJiraError(res: Response, path: string, oauth = false): Promise<JiraError> {
  let messages: string[] = [];
  let fieldErrors: Record<string, string> | undefined;
  try {
    const b = (await res.json()) as {
      errorMessages?: string[];
      errors?: Record<string, string>;
      message?: string;
    };
    messages = b.errorMessages ?? (b.message ? [b.message] : []);
    if (b.errors && Object.keys(b.errors).length) fieldErrors = b.errors;
  } catch {
    /* non-JSON */
  }
  const detail = `${res.status} ${path}`;
  if (res.status === 401 && oauth)
    return new JiraError(
      'Your Jira sign-in has expired (401). Sign in with Atlassian again in Settings → Connectors.',
      detail,
      401,
    );
  if (res.status === 401)
    return new JiraError(
      'Jira rejected your credentials (401). Re-enter your email and API token in Settings.',
      detail,
      401,
    );
  if (res.status === 403)
    return new JiraError(
      `Jira denied access (403). ${messages.join(' ') || 'Check your project permissions.'}`,
      detail,
      403,
      fieldErrors,
    );
  if (res.status === 404)
    return new JiraError(`Not found in Jira (404). ${messages.join(' ')}`.trim(), detail, 404);
  const summary = [...messages, ...Object.entries(fieldErrors ?? {}).map(([k, v]) => `${k}: ${v}`)].join(' ');
  return new JiraError(summary || `Jira returned HTTP ${res.status}.`, detail, res.status, fieldErrors);
}

export type JiraClient = ReturnType<typeof createClient>;
