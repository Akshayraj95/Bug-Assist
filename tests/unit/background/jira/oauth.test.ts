import { describe, expect, it, vi } from 'vitest';
import { accessibleSites, needsRefresh, refreshTokens, signIn } from '@/background/jira/oauth';
import { createClient } from '@/background/jira/client';

const SERVER = 'https://oauth.test';
const cfg = {
  clientId: 'cid',
  scopes: 'read:jira-work offline_access',
  callbackUrl: `${SERVER}/oauth/atlassian/callback`,
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

describe('Jira OAuth sign-in (extension side)', () => {
  it('opens Atlassian consent with the service callback and claims tokens with the verifier', async () => {
    let claimed: { handoff: string; verifier: string } | undefined;
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/config')) return json(cfg);
      if (url.endsWith('/claim')) {
        claimed = JSON.parse(String(init!.body));
        return json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
      }
      return json({}, 404);
    }) as unknown as typeof fetch;
    let opened = '';
    const t = await signIn(SERVER, {
      extensionId: 'abcdefghijklmnopabcdefghijklmnop',
      fetchImpl,
      now: () => 1000,
      launch: async (url) => {
        opened = url;
        const u = new URL(url);
        expect(u.origin + u.pathname).toBe('https://auth.atlassian.com/authorize');
        expect(u.searchParams.get('redirect_uri')).toBe(cfg.callbackUrl);
        expect(u.searchParams.get('audience')).toBe('api.atlassian.com');
        const state = u.searchParams.get('state')!;
        const s = JSON.parse(atob(state.replace(/-/g, '+').replace(/_/g, '/')));
        expect(s.ext).toBe('abcdefghijklmnopabcdefghijklmnop');
        expect(s.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
        return `https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/atlassian?handoff=h1&state=${state}`;
      },
    });
    expect(opened).toContain('client_id=cid');
    expect(t).toEqual({ accessToken: 'at', refreshToken: 'rt', expiresAt: 1000 + 3600_000, cloudId: '' });
    expect(claimed!.handoff).toBe('h1');
    // The verifier hashes to the challenge sent in the state.
    const state = new URL(opened).searchParams.get('state')!;
    const s = JSON.parse(atob(state.replace(/-/g, '+').replace(/_/g, '/')));
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(claimed!.verifier)),
    );
    expect(
      btoa(String.fromCharCode(...digest))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, ''),
    ).toBe(s.challenge);
  });
  it('reports cancellation, denial and a mismatched state', async () => {
    const fetchImpl = vi.fn(async () => json(cfg)) as unknown as typeof fetch;
    const base = { extensionId: 'abcdefghijklmnopabcdefghijklmnop', fetchImpl };
    await expect(signIn(SERVER, { ...base, launch: async () => undefined })).rejects.toThrow('cancelled');
    await expect(
      signIn(SERVER, {
        ...base,
        launch: async (url) =>
          `https://x.chromiumapp.org/atlassian?error=access_denied&state=${new URL(url).searchParams.get('state')}`,
      }),
    ).rejects.toThrow('Access was not allowed');
    await expect(
      signIn(SERVER, {
        ...base,
        launch: async () => 'https://x.chromiumapp.org/atlassian?handoff=h&state=other',
      }),
    ).rejects.toThrow('did not match');
    await expect(signIn('http://evil.test', { ...base, launch: async () => '' })).rejects.toThrow('https');
  });
  it('refreshes (keeping the refresh token if none is returned) and maps rejection to "sign in again"', async () => {
    const ok = vi.fn(async () => json({ access_token: 'at2', expires_in: 60 })) as unknown as typeof fetch;
    const t = await refreshTokens(
      SERVER,
      { accessToken: 'a', refreshToken: 'rt', expiresAt: 0, cloudId: 'c' },
      ok,
      0,
    );
    expect(t).toEqual({ accessToken: 'at2', refreshToken: 'rt', expiresAt: 60_000, cloudId: 'c' });
    const bad = vi.fn(async () => json({ error: 'invalid_grant' }, 400)) as unknown as typeof fetch;
    await expect(
      refreshTokens(SERVER, { accessToken: 'a', refreshToken: 'rt', expiresAt: 0, cloudId: 'c' }, bad),
    ).rejects.toThrow('Sign in with Atlassian again');
    expect(needsRefresh({ accessToken: '', refreshToken: '', expiresAt: 100_000, cloudId: '' }, 50_000)).toBe(
      true,
    );
    expect(needsRefresh({ accessToken: '', refreshToken: '', expiresAt: 200_000, cloudId: '' }, 50_000)).toBe(
      false,
    );
  });
  it('lists Jira sites', async () => {
    const f = vi.fn(async () =>
      json([{ id: 'c1', url: 'https://acme.atlassian.net/', name: 'acme', scopes: ['read:jira-work'] }]),
    ) as unknown as typeof fetch;
    expect(await accessibleSites('at', f)).toEqual([
      { id: 'c1', url: 'https://acme.atlassian.net', name: 'acme' },
    ]);
  });
});

describe('Jira client with OAuth', () => {
  it('calls api.atlassian.com with a Bearer token and refreshes once on 401', async () => {
    const calls: { url: string; auth: string }[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: string, init: RequestInit) => {
      const auth = (init.headers as Record<string, string>).Authorization!;
      calls.push({ url, auth });
      return auth === 'Bearer old' ? new Response('', { status: 401 }) : json({ accountId: 'me' });
    }) as unknown as typeof fetch;
    try {
      const refresh = vi.fn(async () => 'new');
      const c = createClient(async () => ({
        kind: 'oauth',
        siteUrl: 'https://acme.atlassian.net',
        baseUrl: 'https://api.atlassian.com/ex/jira/c1',
        accessToken: 'old',
        refresh,
      }));
      expect(await c.request('/rest/api/3/myself')).toEqual({ accountId: 'me' });
      expect(calls.map((x) => x.url)).toEqual([
        'https://api.atlassian.com/ex/jira/c1/rest/api/3/myself',
        'https://api.atlassian.com/ex/jira/c1/rest/api/3/myself',
      ]);
      expect(calls[1]!.auth).toBe('Bearer new');
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = orig;
    }
  });
});
