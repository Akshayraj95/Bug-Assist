// R.Bug Assist — Atlassian OAuth token service.
//
// A tiny service whose only job is to keep the Atlassian OAuth app's client secret off testers' machines. It swaps
// the authorization code for tokens and refreshes tokens; it never sees screenshots, logs or issue data, and it
// stores nothing except a one-time hand-off (≤ 2 minutes, in memory) between the Atlassian redirect and the
// extension picking up its tokens.
//
// Flow
//   1. The extension opens Atlassian's consent page with redirect_uri = <this service>/oauth/atlassian/callback and a
//      state carrying its extension id and a PKCE-style challenge (sha256 of a random verifier it keeps).
//   2. Atlassian redirects here; we exchange the code (client secret stays here) and keep the tokens under a random
//      hand-off id, bound to the challenge.
//   3. We redirect to https://<extension-id>.chromiumapp.org/atlassian?handoff=… — Chrome hands that URL to the
//      extension that started the sign-in (chrome.identity.launchWebAuthFlow); the page is never loaded.
//   4. The extension POSTs the hand-off id + verifier to /oauth/atlassian/claim and receives the tokens once.
//   5. Later, /oauth/atlassian/refresh swaps a refresh token for new tokens.
//
// Node 18+ only, no dependencies. Configure with environment variables (see .env.example).

import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ATLASSIAN_TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
const DEFAULT_SCOPES = 'read:jira-work write:jira-work read:jira-user offline_access';
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const MAX_BODY = 16 * 1024;
const EXT_ID = /^[a-p]{32}$/;

export function loadConfig(env = process.env) {
  const cfg = {
    clientId: env.ATLASSIAN_CLIENT_ID ?? '',
    clientSecret: env.ATLASSIAN_CLIENT_SECRET ?? '',
    publicUrl: (env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
    scopes: env.ATLASSIAN_SCOPES || DEFAULT_SCOPES,
    allowedExtensionIds: (env.ALLOWED_EXTENSION_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    port: Number(env.PORT) || 8787,
  };
  const missing = ['clientId', 'clientSecret', 'publicUrl'].filter((k) => !cfg[k]);
  if (missing.length) throw new Error(`Missing configuration: ${missing.join(', ')} (see .env.example)`);
  return cfg;
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (s) => createHash('sha256').update(s).digest();

/** Request handler (exported for tests). `fetchImpl` and `now` are injectable. */
export function createHandler(cfg, { fetchImpl = fetch, now = () => Date.now() } = {}) {
  const callbackUrl = `${cfg.publicUrl}/oauth/atlassian/callback`;
  /** handoff id → { tokens, challenge, ext, expires } */
  const handoffs = new Map();
  const sweep = () => {
    const t = now();
    for (const [k, v] of handoffs) if (v.expires < t) handoffs.delete(k);
  };

  const extAllowed = (id) =>
    EXT_ID.test(id) && (!cfg.allowedExtensionIds.length || cfg.allowedExtensionIds.includes(id));

  const cors = (req, res) => {
    const origin = req.headers.origin ?? '';
    const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin);
    if (m && extAllowed(m[1])) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
  };
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const readJson = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('too large'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          reject(new Error('bad json'));
        }
      });
      req.on('error', reject);
    });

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
      const s = JSON.parse(Buffer.from(String(state), 'base64url').toString('utf8'));
      if (typeof s.ext === 'string' && typeof s.challenge === 'string' && typeof s.nonce === 'string')
        return s;
    } catch {
      /* invalid */
    }
    return null;
  }

  return async function handle(req, res) {
    cors(req, res);
    const url = new URL(req.url ?? '/', 'http://local');
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true });

      if (req.method === 'GET' && url.pathname === '/oauth/atlassian/config')
        return json(res, 200, { clientId: cfg.clientId, scopes: cfg.scopes, callbackUrl });

      if (req.method === 'GET' && url.pathname === '/oauth/atlassian/callback') {
        sweep();
        const state = url.searchParams.get('state') ?? '';
        const s = parseState(state);
        if (!s || !extAllowed(s.ext)) return json(res, 400, { error: 'Invalid or unknown sign-in request.' });
        const back = new URL(`https://${s.ext}.chromiumapp.org/atlassian`);
        back.searchParams.set('state', state);
        const code = url.searchParams.get('code');
        if (!code) {
          back.searchParams.set('error', url.searchParams.get('error') ?? 'access_denied');
          res.writeHead(302, { Location: back.toString(), 'Cache-Control': 'no-store' });
          return res.end();
        }
        try {
          const tokens = await tokenRequest({
            grant_type: 'authorization_code',
            code,
            redirect_uri: callbackUrl,
          });
          const id = b64url(randomBytes(24));
          handoffs.set(id, { tokens, challenge: s.challenge, ext: s.ext, expires: now() + HANDOFF_TTL_MS });
          back.searchParams.set('handoff', id);
        } catch (e) {
          back.searchParams.set('error', String(e.message).slice(0, 200));
        }
        res.writeHead(302, { Location: back.toString(), 'Cache-Control': 'no-store' });
        return res.end();
      }

      if (req.method === 'POST' && url.pathname === '/oauth/atlassian/claim') {
        sweep();
        const { handoff, verifier } = await readJson(req);
        const h = handoffs.get(String(handoff));
        if (!h) return json(res, 400, { error: 'This sign-in has expired. Connect again.' });
        const expected = Buffer.from(h.challenge, 'base64url');
        const got = sha256(String(verifier ?? ''));
        if (expected.length !== got.length || !timingSafeEqual(expected, got))
          return json(res, 400, { error: 'Sign-in verification failed.' });
        handoffs.delete(String(handoff)); // one use
        return json(res, 200, h.tokens);
      }

      if (req.method === 'POST' && url.pathname === '/oauth/atlassian/refresh') {
        const { refresh_token } = await readJson(req);
        if (!refresh_token) return json(res, 400, { error: 'refresh_token is required' });
        return json(res, 200, await tokenRequest({ grant_type: 'refresh_token', refresh_token }));
      }

      return json(res, 404, { error: 'Not found' });
    } catch (e) {
      // Never log tokens or request bodies.
      return json(res, e.status ?? 400, { error: e.message || 'Request failed' });
    }
  };
}

// Run directly: node server.mjs
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cfg = loadConfig();
  createServer(createHandler(cfg)).listen(cfg.port, () => {
    console.log(`R.Bug Assist OAuth token service on :${cfg.port}`);
    console.log(`Atlassian callback URL: ${cfg.publicUrl}/oauth/atlassian/callback`);
  });
}
