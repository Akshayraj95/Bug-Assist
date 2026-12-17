// Jira OAuth 2.0 (3LO) — "Sign in with Atlassian" through the team's token service (server/oauth-token-service),
// which holds the client secret. The extension keeps a random verifier and sends only its SHA-256 challenge, so
// the tokens can be claimed only by the extension that started the sign-in. Tokens live in the encrypted vault and
// are refreshed shortly before they expire.
import { JiraError } from '@/shared/errors';
import type { JiraSite } from '@/shared/messages';
import type { Secrets } from '@/shared/types';

export const ATLASSIAN_AUTHORIZE = 'https://auth.atlassian.com/authorize';
export const ATLASSIAN_API = 'https://api.atlassian.com';
export const apiBase = (cloudId: string) => `${ATLASSIAN_API}/ex/jira/${cloudId}`;

export type OAuthTokens = NonNullable<Secrets['jiraOAuth']>;

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
}

const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  u.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const randomString = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

export function normalizeServer(url: string): string {
  const u = new URL(url.trim());
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname)))
    throw new JiraError('The token service must use https://');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

async function postJson<T>(url: string, body: unknown, fetchImpl: typeof fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit',
    });
  } catch (e) {
    throw new JiraError(
      'Could not reach the sign-in service. Check its address and your network.',
      e instanceof Error ? e.message : String(e),
    );
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok)
    throw new JiraError(data.error || `Sign-in service returned HTTP ${res.status}`, url, res.status);
  return data;
}

const toTokens = (t: TokenResponse, prev: Partial<OAuthTokens>, now: number): OAuthTokens => ({
  accessToken: t.access_token,
  // Atlassian rotates refresh tokens; keep the old one if a response doesn't include a new one.
  refreshToken: t.refresh_token ?? prev.refreshToken ?? '',
  expiresAt: now + (t.expires_in ?? 3600) * 1000,
  cloudId: prev.cloudId ?? '',
});

/** Full sign-in: consent window → hand-off → tokens. */
export async function signIn(
  server: string,
  deps: {
    launch: (url: string) => Promise<string | undefined>;
    extensionId: string;
    fetchImpl?: typeof fetch;
    now?: () => number;
  },
): Promise<OAuthTokens> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const base = normalizeServer(server);
  let cfg: { clientId: string; scopes: string; callbackUrl: string };
  try {
    const r = await fetchImpl(`${base}/oauth/atlassian/config`, { credentials: 'omit' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    cfg = (await r.json()) as typeof cfg;
  } catch (e) {
    throw new JiraError(
      `Could not reach the sign-in service at ${base}. Check the address (ask your Jira admin).`,
      e instanceof Error ? e.message : String(e),
    );
  }
  const verifier = randomString(32);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const nonce = randomString(12);
  const state = b64url(new TextEncoder().encode(JSON.stringify({ ext: deps.extensionId, nonce, challenge })));
  const auth = new URL(ATLASSIAN_AUTHORIZE);
  auth.search = new URLSearchParams({
    audience: 'api.atlassian.com',
    client_id: cfg.clientId,
    scope: cfg.scopes,
    redirect_uri: cfg.callbackUrl,
    state,
    response_type: 'code',
    prompt: 'consent',
  }).toString();

  let redirected: string | undefined;
  try {
    redirected = await deps.launch(auth.toString());
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new JiraError(
      /did not approve|cancel|closed/i.test(msg) ? 'Sign-in was cancelled.' : `Sign-in failed: ${msg}`,
    );
  }
  if (!redirected) throw new JiraError('Sign-in was cancelled.');
  const back = new URL(redirected);
  if (back.searchParams.get('state') !== state)
    throw new JiraError('Sign-in failed: the response did not match.');
  const err = back.searchParams.get('error');
  if (err)
    throw new JiraError(err === 'access_denied' ? 'Access was not allowed.' : `Sign-in failed: ${err}`);
  const handoff = back.searchParams.get('handoff');
  if (!handoff) throw new JiraError('Sign-in failed: no response from the sign-in service.');
  const t = await postJson<TokenResponse>(`${base}/oauth/atlassian/claim`, { handoff, verifier }, fetchImpl);
  return toTokens(t, {}, (deps.now ?? Date.now)());
}

export async function refreshTokens(
  server: string,
  tokens: OAuthTokens,
  fetchImpl: typeof fetch = fetch,
  now = Date.now(),
): Promise<OAuthTokens> {
  if (!tokens.refreshToken)
    throw new JiraError('Jira sign-in expired. Sign in with Atlassian again.', '', 401);
  try {
    const t = await postJson<TokenResponse>(
      `${normalizeServer(server)}/oauth/atlassian/refresh`,
      { refresh_token: tokens.refreshToken },
      fetchImpl,
    );
    return toTokens(t, tokens, now);
  } catch (e) {
    if (e instanceof JiraError && e.status === 400)
      throw new JiraError(
        'Jira sign-in expired. Sign in with Atlassian again in Settings → Connectors.',
        '',
        401,
      );
    throw e;
  }
}

/** Sites (Jira Cloud instances) the signed-in account allowed. */
export async function accessibleSites(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<JiraSite[]> {
  const r = await fetchImpl(`${ATLASSIAN_API}/oauth/token/accessible-resources`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
    credentials: 'omit',
  });
  if (!r.ok) throw new JiraError(`Could not list your Jira sites (HTTP ${r.status}).`);
  const list = (await r.json()) as { id: string; url: string; name: string; scopes?: string[] }[];
  return list
    .filter((s) => !s.scopes || s.scopes.some((x) => x.includes('jira')))
    .map((s) => ({ id: s.id, url: s.url.replace(/\/+$/, ''), name: s.name }));
}

/** Refresh when less than a minute is left. */
export const needsRefresh = (t: OAuthTokens, now = Date.now()) => t.expiresAt - now < 60_000;
