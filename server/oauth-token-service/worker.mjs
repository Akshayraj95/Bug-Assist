// R.Bug Assist — Atlassian OAuth token service, Cloudflare Workers edition.
//
// Same endpoints and responses as server.mjs (the Node version), so the extension works with either. The difference
// is the hand-off: a Worker keeps no memory between requests, so instead of holding the tokens in memory this
// version encrypts them (AES-256-GCM, key derived from the client secret, never leaves the Worker) and puts the
// sealed bundle in the redirect back to the extension. Nothing is stored anywhere.
//
// Flow
//   1. The extension opens Atlassian's consent page with redirect_uri = <this Worker>/oauth/atlassian/callback and a
//      state carrying its extension id and a PKCE-style challenge (sha256 of a random verifier it keeps).
//   2. Atlassian redirects here; we exchange the code (client secret stays here) and seal
//      { tokens, challenge, extension id, expiry } into an encrypted hand-off.
//   3. We redirect to https://<extension-id>.chromiumapp.org/atlassian?handoff=… — Chrome hands that URL to the
//      extension that started the sign-in (chrome.identity.launchWebAuthFlow); the page is never loaded.
//   4. The extension POSTs the hand-off + verifier to /oauth/atlassian/claim. We decrypt it, check the expiry (2 min),
//      that the request comes from the same extension, and that sha256(verifier) matches the challenge, then return
//      the tokens.
//   5. Later, /oauth/atlassian/refresh swaps a refresh token for new tokens.
//
// Unlike the Node version a hand-off is not strictly one-use: within its 2 minutes it could be claimed again, but only
// by someone who also holds the verifier, which never leaves the extension.
//
// Configure with Worker variables/secrets (see wrangler.toml and README.md).

const ATLASSIAN_TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
const DEFAULT_SCOPES = 'read:jira-work write:jira-work read:jira-user offline_access';
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const MAX_BODY = 32 * 1024;
const EXT_ID = /^[a-p]{32}$/;
const HKDF_INFO = 'rbug-assist/oauth-handoff/v1';

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const sha256 = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** Constant-time comparison of two byte arrays. */
function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function loadConfig(env = {}) {
  const cfg = {
    clientId: env.ATLASSIAN_CLIENT_ID ?? '',
    clientSecret: env.ATLASSIAN_CLIENT_SECRET ?? '',
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
    scopes: env.ATLASSIAN_SCOPES || DEFAULT_SCOPES,
    allowedExtensionIds: String(env.ALLOWED_EXTENSION_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
  const missing = ['clientId', 'clientSecret', 'publicUrl'].filter((k) => !cfg[k]);
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')} (see README.md)`);
  return cfg;
}

/** AES-256-GCM key for hand-offs, derived from the client secret with HKDF. */
async function handoffKey(clientSecret) {
  const ikm = await crypto.subtle.importKey('raw', enc.encode(clientSecret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(HKDF_INFO) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function seal(key, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(HKDF_INFO) },
    key,
    enc.encode(JSON.stringify(payload)),
  );
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return b64url(out);
}

async function unseal(key, token) {
  try {
    const raw = fromB64url(token);
    if (raw.length < 13) return null;
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: enc.encode(HKDF_INFO) },
      key,
      raw.slice(12),
    );
    return JSON.parse(dec.decode(pt));
  } catch {
    return null;
  }
}

/** Request handler (exported for tests). `fetchImpl` and `now` are injectable. */
export function createHandler(cfg, { fetchImpl = (...a) => fetch(...a), now = () => Date.now() } = {}) {
  const callbackUrl = `${cfg.publicUrl}/oauth/atlassian/callback`;
  const keyPromise = handoffKey(cfg.clientSecret);

  const extAllowed = (id) =>
    EXT_ID.test(id) && (!cfg.allowedExtensionIds.length || cfg.allowedExtensionIds.includes(id));

  const originExt = (req) => {
    const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(req.headers.get('Origin') ?? '');
    return m && extAllowed(m[1]) ? m[1] : null;
  };
  const corsHeaders = (req) => {
    const ext = originExt(req);
    if (!ext) return {};
    return {
      'Access-Control-Allow-Origin': `chrome-extension://${ext}`,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    };
  };
  const json = (req, status, body) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(req) },
    });
  const redirect = (location) =>
    new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store' } });

  async function readJson(req) {
    const len = Number(req.headers.get('Content-Length') ?? 0);
    if (len > MAX_BODY) throw new Error('too large');
    const text = await req.text();
    if (text.length > MAX_BODY) throw new Error('too large');
    try {
      return JSON.parse(text || '{}');
    } catch {
      throw new Error('bad json');
    }
  }

  async function tokenRequest(body) {
    const r = await fetchImpl(ATLASSIAN_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...body }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || !data.access_token) {
      const err = new Error(data.error_description || data.error || `Atlassian returned HTTP ${r.status}`);
      err.status = r.status === 400 || r.status === 401 || r.status === 403 ? 400 : 502;
      throw err;
    }
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_in: data.expires_in,
      scope: data.scope,
    };
  }

  /** state = base64url(JSON { ext, nonce, challenge }) — created by the extension. */
  function parseState(state) {
    try {
      const s = JSON.parse(dec.decode(fromB64url(state)));
      if (typeof s.ext === 'string' && typeof s.challenge === 'string' && typeof s.nonce === 'string') return s;
    } catch {
      /* invalid */
    }
    return null;
  }

  return async function handle(req) {
    const url = new URL(req.url);
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });
      if (req.method === 'GET' && url.pathname === '/health') return json(req, 200, { ok: true });

      if (req.method === 'GET' && url.pathname === '/oauth/atlassian/config')
        return json(req, 200, { clientId: cfg.clientId, scopes: cfg.scopes, callbackUrl });

      if (req.method === 'GET' && url.pathname === '/oauth/atlassian/callback') {
        const state = url.searchParams.get('state') ?? '';
        const s = parseState(state);
        if (!s || !extAllowed(s.ext)) return json(req, 400, { error: 'Invalid or unknown sign-in request.' });
        const back = new URL(`https://${s.ext}.chromiumapp.org/atlassian`);
        back.searchParams.set('state', state);
        const code = url.searchParams.get('code');
        if (!code) {
          back.searchParams.set('error', url.searchParams.get('error') ?? 'access_denied');
          return redirect(back.toString());
        }
        try {
          const tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl });
          const handoff = await seal(await keyPromise, {
            t: tokens,
            c: s.challenge,
            x: s.ext,
            e: now() + HANDOFF_TTL_MS,
          });
          back.searchParams.set('handoff', handoff);
        } catch (e) {
          back.searchParams.set('error', String(e.message).slice(0, 200));
        }
        return redirect(back.toString());
      }

      if (req.method === 'POST' && url.pathname === '/oauth/atlassian/claim') {
        const { handoff, verifier } = await readJson(req);
        const h = handoff ? await unseal(await keyPromise, String(handoff)) : null;
        if (!h || typeof h.e !== 'number' || h.e < now())
          return json(req, 400, { error: 'This sign-in has expired. Connect again.' });
        // Only the extension that started the sign-in may claim it (when the browser tells us who is asking).
        const ext = originExt(req);
        if (req.headers.get('Origin') && ext !== h.x)
          return json(req, 400, { error: 'Sign-in verification failed.' });
        let expected;
        try {
          expected = fromB64url(h.c);
        } catch {
          return json(req, 400, { error: 'Sign-in verification failed.' });
        }
        if (!sameBytes(expected, await sha256(String(verifier ?? ''))))
          return json(req, 400, { error: 'Sign-in verification failed.' });
        return json(req, 200, h.t);
      }

      if (req.method === 'POST' && url.pathname === '/oauth/atlassian/refresh') {
        const { refresh_token } = await readJson(req);
        if (!refresh_token) return json(req, 400, { error: 'refresh_token is required' });
        return json(req, 200, await tokenRequest({ grant_type: 'refresh_token', refresh_token }));
      }

      return json(req, 404, { error: 'Not found' });
    } catch (e) {
      // Never log tokens or request bodies.
      return json(req, e.status ?? 400, { error: e.message || 'Request failed' });
    }
  };
}

let cached; // { env, handler } — reused while the Worker instance is warm
export default {
  async fetch(request, env) {
    if (!cached || cached.env !== env) {
      let cfg;
      try {
        cfg = loadConfig(env);
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: 500,
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        });
      }
      cached = { env, handler: createHandler(cfg) };
    }
    return cached.handler(request);
  },
};
