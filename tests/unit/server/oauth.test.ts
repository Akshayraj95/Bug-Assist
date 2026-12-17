// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createHash } from 'node:crypto';
// @ts-expect-error plain ESM JavaScript (no types)
import { createHandler, loadConfig } from '../../../server/oauth-token-service/server.mjs';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const cfg = loadConfig({
  ATLASSIAN_CLIENT_ID: 'cid',
  ATLASSIAN_CLIENT_SECRET: 'shh',
  PUBLIC_URL: 'https://oauth.test/',
  ALLOWED_EXTENSION_IDS: EXT,
});
const atlassian = vi.fn(async (_url: string, init: { body: string }) => {
  const body = JSON.parse(init.body);
  if (body.code === 'bad') return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 403 });
  return new Response(
    JSON.stringify({
      access_token: `at-${body.grant_type}`,
      refresh_token: 'rt2',
      expires_in: 3600,
      scope: 's',
    }),
    { status: 200 },
  );
});
let server: Server;
let base = '';
beforeAll(async () => {
  server = createServer(createHandler(cfg, { fetchImpl: atlassian }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

const verifier = 'v'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = (ext = EXT) =>
  Buffer.from(JSON.stringify({ ext, nonce: 'n1', challenge })).toString('base64url');

describe('OAuth token service', () => {
  it('serves config with the callback URL', async () => {
    const r = await (await fetch(`${base}/oauth/atlassian/config`)).json();
    expect(r).toMatchObject({ clientId: 'cid', callbackUrl: 'https://oauth.test/oauth/atlassian/callback' });
    expect(r.clientSecret).toBeUndefined();
  });
  it('callback → hand-off redirect → claim once with the verifier', async () => {
    const cb = await fetch(`${base}/oauth/atlassian/callback?code=c1&state=${state()}`, {
      redirect: 'manual',
    });
    expect(cb.status).toBe(302);
    const loc = new URL(cb.headers.get('location')!);
    expect(loc.origin).toBe(`https://${EXT}.chromiumapp.org`);
    const handoff = loc.searchParams.get('handoff')!;
    expect(handoff).toBeTruthy();
    expect(loc.searchParams.get('access_token')).toBeNull(); // tokens never travel in the URL
    const sent = JSON.parse((atlassian.mock.calls[0]![1] as { body: string }).body);
    expect(sent).toMatchObject({
      client_secret: 'shh',
      redirect_uri: 'https://oauth.test/oauth/atlassian/callback',
    });

    const wrong = await fetch(`${base}/oauth/atlassian/claim`, {
      method: 'POST',
      body: JSON.stringify({ handoff, verifier: 'nope' }),
    });
    expect(wrong.status).toBe(400);
    const ok = await fetch(`${base}/oauth/atlassian/claim`, {
      method: 'POST',
      body: JSON.stringify({ handoff, verifier }),
    });
    expect(await ok.json()).toMatchObject({ access_token: 'at-authorization_code', refresh_token: 'rt2' });
    const again = await fetch(`${base}/oauth/atlassian/claim`, {
      method: 'POST',
      body: JSON.stringify({ handoff, verifier }),
    });
    expect(again.status).toBe(400);
  });
  it('rejects unknown extensions and reports Atlassian errors back to the extension', async () => {
    const bad = await fetch(`${base}/oauth/atlassian/callback?code=c1&state=${state('p'.repeat(32))}`, {
      redirect: 'manual',
    });
    expect(bad.status).toBe(400);
    const err = await fetch(`${base}/oauth/atlassian/callback?code=bad&state=${state()}`, {
      redirect: 'manual',
    });
    expect(new URL(err.headers.get('location')!).searchParams.get('error')).toBe('invalid_grant');
  });
  it('refreshes tokens and answers CORS only for allowed extensions', async () => {
    const r = await fetch(`${base}/oauth/atlassian/refresh`, {
      method: 'POST',
      headers: { Origin: `chrome-extension://${EXT}` },
      body: JSON.stringify({ refresh_token: 'rt1' }),
    });
    expect(r.headers.get('access-control-allow-origin')).toBe(`chrome-extension://${EXT}`);
    expect(await r.json()).toMatchObject({ access_token: 'at-refresh_token' });
    const other = await fetch(`${base}/health`, { headers: { Origin: 'https://evil.test' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });
});
